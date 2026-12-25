/** The pages that have proved themselves, what each can be asked, and the questions on their way to them. */
import { type Grant, type PageManifest, type PageNamespace, type PageTool, readManifest, TIERS } from "../manifest";
import { ERRORS, failure, isRecord, isTool, type ListedTool, MAX_BYTES, type Reply, type TabInfo, TOOLS } from "../protocol";

/** A way to one page: a WebSocket, or the event stream of a development route */
export interface Line {
  send(text: string): void;
  close(refused: boolean): void;
}

type State = Omit<TabInfo, "tabId" | "bootEpoch" | "namespaces" | "problems">;

interface Tab extends State {
  readonly tabId: string;
  readonly bootEpoch: string;
  readonly line: Line;
  usedAt: number;
  /** Null for a page of debugsy 27.1 and before: it has debugsy's nine tools, and says what it refuses by itself */
  manifest: PageManifest | null;
  /** Of the list, which may come out of order through a development route */
  revision: number;
  /** Where tabs differ about a tool, the list that came last counts */
  listedAt: number;
}

const OWN = "debugsy";
/** The nine a page answers, by the names it knows them by itself */
const OWN_TOOLS = TOOLS.filter(({ name }) => name !== "debugsy_tabs").map((tool) => ({ ...tool, local: tool.name.slice(OWN.length + 1) }));
/** Only this one of them does more than read */
const tierOf = (local: string): PageTool["tier"] => (local === "control" ? "control" : "read");

const clip = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");
const rank = (grant: Grant): number => TIERS.indexOf(grant);

/** Only the fields that are known, in the types they must have: a page may send anything */
function stateOf(frame: Record<string, unknown>): State {
  return {
    url: clip(frame.url, 500),
    title: clip(frame.title, 200),
    focused: frame.focused === true,
    errorCount: Number.isInteger(frame.errorCount) ? (frame.errorCount as number) : 0,
    permission: frame.permission === "control" ? "control" : "read",
  };
}

const revisionOf = (frame: Record<string, unknown>): number => (Number.isInteger(frame.revision) ? (frame.revision as number) : 0);

/** `doodl_list_notes` is `list_notes` of `doodl`: a namespace has no `_` */
export function partsOf(method: string): { namespace: string; name: string } | null {
  const [, namespace, name] = /^([a-z][a-z0-9]{1,23})_([a-z][a-z0-9_]{0,38})$/.exec(method) ?? [];
  return namespace && name ? { namespace, name } : null;
}

const allNamespaces = ({ manifest, permission }: Tab): readonly (Omit<PageNamespace, "tools"> & { readonly tools?: PageNamespace["tools"] })[] =>
  manifest ? [...manifest.namespaces.values()] : [{ namespace: OWN, label: "Debugsy", version: "2", permission: permission as Grant }];

/** Whether the tab has the tool, and what it takes there. debugsy's nine are the broker's to describe, not the page's. */
function toolIn(tab: Tab, method: string): { tier: PageTool["tier"]; granted: Grant | null; timeoutMs?: number } | undefined {
  const parts = partsOf(method);
  if (!parts) return undefined;
  if (!tab.manifest) return isTool(method) ? { tier: tierOf(parts.name), granted: null } : undefined;
  const found = tab.manifest.namespaces.get(parts.namespace);
  const tool = found?.tools.get(parts.name);
  if (!found || !tool) return undefined;
  if (parts.namespace !== OWN) return { tier: tool.tier, granted: found.permission, timeoutMs: tool.timeoutMs };
  return isTool(method) ? { tier: tierOf(parts.name), granted: found.permission } : undefined;
}

export class Tabs {
  #tabs = new Map<Line, Tab>();
  #waiting = new Map<number, { line: Line; settle: (reply: Reply) => void }>();
  #nextId = 1;
  /** Grows with each use, which a clock doesn't within a millisecond */
  #uses = 0;
  #revision = 0;
  #known = "";
  #listeners = new Set<() => void>();

  /** False when the page didn't say which one it is */
  add(line: Line, hello: Record<string, unknown>): boolean {
    const [tabId, bootEpoch] = [clip(hello.tabId, 64), clip(hello.bootEpoch, 64)];
    if (!tabId || !bootEpoch) return false;
    // One that speaks of namespaces has none but those it lists, though it may list them later
    const isNew = Array.isArray(hello.namespaces) || hello.protocol === 3;
    const [usedAt, listedAt] = [++this.#uses, ++this.#uses];
    const manifest = isNew ? readManifest(hello.namespaces) : null;
    this.#tabs.set(line, { ...stateOf(hello), tabId, bootEpoch, line, usedAt, manifest, revision: revisionOf(hello), listedAt });
    this.#compare();
    return true;
  }

  remove(line: Line): void {
    if (!this.#tabs.delete(line)) return;
    for (const { line: asked, settle } of [...this.#waiting.values()]) {
      if (asked === line) settle(failure(ERRORS.noTab, "The tab went away before it answered: closed, reloaded or cut off by its user"));
    }
    this.#compare();
  }

  receive(line: Line, frame: Record<string, unknown>): void {
    const tab = this.#tabs.get(line);
    if (!tab) return;
    if (frame.type === "state") {
      const state = stateOf(frame);
      if (state.focused && !tab.focused) tab.usedAt = ++this.#uses;
      Object.assign(tab, state);
      return;
    }
    if (frame.type === "tools_changed") {
      const revision = revisionOf(frame);
      if (!Array.isArray(frame.namespaces) || revision < tab.revision) return;
      tab.manifest = readManifest(frame.namespaces);
      tab.revision = revision;
      tab.listedAt = ++this.#uses;
      this.#compare();
      return;
    }
    const waiting = this.#waiting.get(frame.id as number);
    // One page can't answer for another
    if (waiting?.line !== line) return;
    const { result } = frame;
    if (isRecord(result) && isRecord(result.error) && typeof result.error.code === "number") {
      waiting.settle(failure(result.error.code, clip(result.error.message, 1000)));
    } else if (Buffer.byteLength(JSON.stringify(result ?? null)) > MAX_BYTES) {
      waiting.settle(failure(ERRORS.internal, "The page's answer was too long"));
    } else waiting.settle({ result: result ?? null });
  }

  /** The one in use last comes first */
  list(): TabInfo[] {
    return this.#inOrder().map((tab) => {
      const { tabId, bootEpoch, url, title, focused, errorCount, permission, manifest } = tab;
      const namespaces = allNamespaces(tab).map(({ namespace, label, version, permission }) => ({ namespace, label, version, permission }));
      const problems = manifest?.problems ?? [];
      return { tabId, bootEpoch, url, title, focused, errorCount, permission, namespaces, ...(problems.length > 0 && { problems }) };
    });
  }

  #inOrder(): Tab[] {
    return [...this.#tabs.values()].sort((a, b) => Number(b.focused) - Number(a.focused) || b.usedAt - a.usedAt);
  }

  // What can be asked

  /** debugsy's nine, on whatever tabs, then what other libraries on the tabs offer, by name */
  tools(): ListedTool[] {
    const tabs = [...this.#tabs.values()].sort((a, b) => a.listedAt - b.listedAt);
    const having = (method: string): string[] => tabs.filter((tab) => toolIn(tab, method)).map(({ tabId }) => tabId);
    const others = new Map<string, ListedTool>();
    for (const { manifest } of tabs) {
      for (const { namespace, tools } of manifest?.namespaces.values() ?? []) {
        if (namespace === OWN) continue;
        for (const { name, description, inputSchema, tier } of tools.values()) {
          const method = `${namespace}_${name}`;
          others.set(method, { name: method, namespace, tier, description, inputSchema: withTab(inputSchema), tabs: having(method) });
        }
      }
    }
    return [
      ...OWN_TOOLS.map(({ local, name, description, inputSchema }) => ({
        name,
        namespace: OWN,
        tier: tierOf(local),
        description,
        inputSchema,
        tabs: having(name),
      })),
      ...[...others.values()].sort((a, b) => (a.name < b.name ? -1 : 1)),
    ];
  }

  /** Another number after each change to `tools()` */
  get revision(): number {
    return this.#revision;
  }

  /** Resolves at the next change of `revision`, or after `timeoutMs` */
  async changed(timeoutMs: number): Promise<void> {
    await new Promise<void>((resolve) => {
      const settle = (): void => {
        clearTimeout(timer);
        this.#listeners.delete(settle);
        resolve();
      };
      const timer = setTimeout(settle, timeoutMs);
      this.#listeners.add(settle);
    });
  }

  /** Lets go of everybody who waits for a change */
  close(): void {
    for (const settle of [...this.#listeners]) settle();
  }

  #compare(): void {
    const now = JSON.stringify(this.tools());
    if (now === this.#known) return;
    this.#known = now;
    this.#revision++;
    this.close();
  }

  // Questions

  /**
   * The tab for a question: the one named, else the one in use last of those that have the tool. `which` is a tabId
   * or, where a duplicated tab has the same one, a bootEpoch.
   */
  #find(which: string | undefined, method: string): Tab | Reply {
    const all = this.#inOrder();
    const tabs = all.filter(({ tabId, bootEpoch }) => which === undefined || which === tabId || which === bootEpoch);
    const able = (tab: Tab): boolean => toolIn(tab, method) !== undefined;
    const having = all.filter(able);
    if (having.length === 0 && !isTool(method)) return failure(ERRORS.unknownMethod, "Unknown tool: no connected tab has it");
    if (tabs.length === 0) {
      const message = which === undefined ? "No tab is connected. debugsy_tabs says how to connect one" : "No such tab. debugsy_tabs lists them";
      return failure(ERRORS.noTab, message);
    }
    const others = having.length > 0 ? `these do: ${having.map(({ tabId }) => tabId).join(", ")}` : "no other tab does";
    return tabs.find(able) ?? failure(ERRORS.notMounted, `ERR_NAMESPACE_NOT_MOUNTED: ${which ?? "The page"} doesn't answer ${method}; ${others}`);
  }

  /** `timeoutMs`: how long the tab may take by the tool's own limit, if it has one */
  ask(which: string | undefined, method: string, params: Record<string, unknown>, timeOf: (own?: number) => number): Promise<Reply> {
    const tab = this.#find(which, method);
    if (!("line" in tab)) return Promise.resolve(tab);
    const { tier, granted, timeoutMs } = toolIn(tab, method)!;
    // The page refuses it too. Here it needn't be asked.
    if (granted !== null && rank(granted) < rank(tier)) {
      const message = `The app grants agents "${granted}" in ${partsOf(method)!.namespace}, and ${method} needs "${tier}". Only a developer can change that, in the app's enableAgent()`;
      return Promise.resolve(failure(ERRORS.forbidden, message));
    }
    const id = this.#nextId++;
    return new Promise((resolve) => {
      const settle = (reply: Reply): void => {
        clearTimeout(timer);
        this.#waiting.delete(id);
        resolve(reply);
      };
      const timer = setTimeout(() => settle(failure(ERRORS.timeout, "The tab didn't answer in time; it may be asleep")), timeOf(timeoutMs));
      this.#waiting.set(id, { line: tab.line, settle });
      tab.line.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }
}

/** A page doesn't know that there are others. `cleanSchema` has seen to it that this name is free. */
function withTab(schema: PageTool["inputSchema"]): ListedTool["inputSchema"] {
  const tabId = { type: "string", description: "The tab to ask, by its tabId or bootEpoch from debugsy_tabs. Default: the one in use last that has this tool." };
  const { properties, ...rest } = schema as unknown as ListedTool["inputSchema"];
  return { ...rest, properties: { tabId, ...properties } };
}
