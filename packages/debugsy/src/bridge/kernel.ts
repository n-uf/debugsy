/**
 * The page's one door for coding agents. Libraries register what they can be asked, each under a name of its own;
 * the app says how much of it agents may do; and every call, from the page or through the broker, goes through `call`:
 * who may, does the question fit, how long, what must not get out, and how much of it.
 *
 * Development and test only, on this machine's addresses only, and not in a tab where a human has said no.
 */
import { hidesValues } from "../kernel/snapshot";
import { redactText } from "../kernel/redact";
import type { StoreConfig } from "../kernel/types";
import { type AgentPill, mountHeadlessAgentPill } from "../ui-dom/agent-pill";
import { seal, sealLogged } from "./egress";
import { bridgeError, ERRORS, type Refusal, refuse } from "./errors";
import { DEFAULT_BYTES, squeeze } from "./json";
import { checkNamespace, type Manifest, manifestOf, MAX_MANIFEST, MAX_NAMESPACES, TIERS, type Tool } from "./manifest";
import { mismatch } from "./schema";
import { addressOf, isLoopback, openTransport, randomHex, type Transport } from "./transport";
import type {
  AgentGrant,
  BridgeNamespaceDef,
  BridgeNamespaceHandle,
  BridgeToolInfo,
  PageAgentBridge,
  PageAgentOptions,
  PageAgentState,
  ToolTier,
} from "./types";

declare const __DEBUGSY_DEV_BRIDGE__: { url?: string; nonce?: string } | undefined;

/** The contract: any copy of this module, and any library without one, finds the page's bridge here */
const BRIDGE = "n-uf.page-agent.v1";
/**
 * debugsy's own way in, for its agent tools in another copy of the package; those of this copy use `ownDoors`. It
 * opens the namespace `debugsy` and no other, whatever it is asked, and a copy of the bridge's fields leaves it behind.
 * Code on the page that means harm needs no agent to do it.
 */
const OWNER = "n-uf.page-agent.v1.debugsy";
const OWN_NAMESPACE = "debugsy";
const KILLED_KEY = "debugsy:agent-killed";
const TAB_KEY = "debugsy:tab";
/** The broker's side learns by it that this was no accident */
const KILL_CODE = 4001;

type Params = Readonly<Record<string, unknown>>;

/** What debugsy's log has over other libraries: it knows the tab, and has redacted what it holds by the app's settings */
export interface Owner {
  /** What the broker is told of the tab, in place of the bridge's own */
  page(): object;
  /** Calls back when `page` may say something else. Only while there is a line to a broker. */
  watch(listener: () => void): () => void;
  /** The app's settings. What they add to redact goes for every namespace; what they allow, for the log only. */
  config(): StoreConfig;
  /** What debugsy has always put up with in a question, made to fit the tool's schema */
  fit(tool: Tool, params: Params): Params;
}

type Definition = Omit<BridgeNamespaceDef, "namespace">;
type ClaimOwn = (def: Definition, owner: Owner) => BridgeNamespaceHandle;
type Bridge = PageAgentBridge & { readonly [key: symbol]: ClaimOwn };

/** The way in to the bridges that this copy has made */
const ownDoors = /*#__PURE__*/ new WeakMap<PageAgentBridge, ClaimOwn>();

interface Entry extends Manifest {
  readonly namespace: string;
  /** Known to its handle alone */
  readonly lock: symbol;
  readonly owner?: Owner;
  onKill(): void;
  onDisconnect(): void;
}

/** A copy of what a host allowed, which it can't change afterwards */
interface Session {
  readonly mode?: AgentGrant;
  readonly grants: ReadonlyMap<string, AgentGrant>;
  readonly address: URL | null;
  readonly nonce?: string;
  readonly pill: boolean;
}

const rank = (grant: AgentGrant): number => TIERS.indexOf(grant);
/** Anything that isn't a permission is none */
const grantOf = (value: unknown): AgentGrant => (TIERS.includes(value as AgentGrant) ? (value as AgentGrant) : "off");
const lowest = (grants: readonly AgentGrant[]): AgentGrant | undefined =>
  grants.length > 0 ? grants.reduce((a, b) => (rank(a) < rank(b) ? a : b)) : undefined;

/** Another library's code: neither a throw nor a rejected promise of it gets any further */
function attempt(run: () => unknown): void {
  try {
    Promise.resolve(run()).catch(() => {});
  } catch {
    // its own affair
  }
}

/** The kill latch in storage. Undefined where storage is blocked. */
function stored(on?: boolean): boolean | undefined {
  try {
    if (on) sessionStorage.setItem(KILLED_KEY, "1");
    else if (on === false) sessionStorage.removeItem(KILLED_KEY);
    return sessionStorage.getItem(KILLED_KEY) === "1";
  } catch {
    return undefined;
  }
}

/** The tab's id, which debugsy keeps under the same key */
function tabIdOr(id: string): string {
  try {
    const known = sessionStorage.getItem(TAB_KEY) ?? id;
    sessionStorage.setItem(TAB_KEY, known);
    return known;
  } catch {
    return id;
  }
}

function sessionOf(options: PageAgentOptions): Session {
  const { namespacePermissions, allowRemoteDevOrigin } = options;
  const injected = typeof __DEBUGSY_DEV_BRIDGE__ === "undefined" ? undefined : __DEBUGSY_DEV_BRIDGE__;
  const url = options.bridgeUrl ?? injected?.url;
  return {
    mode: options.mode !== undefined ? grantOf(options.mode) : namespacePermissions ? undefined : "read",
    grants: new Map(Object.entries(namespacePermissions ?? {}).map(([namespace, grant]) => [namespace, grantOf(grant)])),
    address: url ? addressOf(url, allowRemoteDevOrigin) : null,
    nonce: options.pairingNonce ?? injected?.nonce,
    pill: options.headlessPill !== false,
  };
}

/** A plain copy, so that nothing the caller holds is read twice or runs code later */
function paramsOf(input: unknown): Record<string, unknown> {
  let params: unknown;
  try {
    params = JSON.parse(JSON.stringify(input ?? {}));
  } catch {
    // a cycle or a BigInt
  }
  if (typeof params !== "object" || params === null || Array.isArray(params)) {
    throw refuse(ERRORS.invalidParams, "The parameters must be a JSON object");
  }
  return params as Record<string, unknown>;
}

function createBridge(): Bridge {
  const entries = new Map<string, Entry>();
  const sessions = new Set<Session>();
  const listeners = new Set<(state: PageAgentState) => void>();
  /** The calls under way, and what ends each with the agent cut off */
  const running = new Map<() => void, Entry>();
  const bootEpoch = randomHex(8);
  /** Holds for this page load where storage is blocked, or is emptied by the app: only `reconnect` lifts it */
  let killed = false;
  let hostOwned = false;
  let transport: Transport | undefined;
  let transportKey = "";
  let unwatch: (() => void) | undefined;
  let pill: AgentPill | undefined;
  let pillPairs = false;

  const isActive = (): boolean => sessions.size > 0 && !killed;
  const owner = (): Owner | undefined => entries.get(OWN_NAMESPACE)?.owner;

  /** What the hosts say of this namespace by name; else what they say of all. Where they differ, the lower. */
  const permissionOf = (namespace: string): AgentGrant => {
    const all = [...sessions];
    const named = all.map(({ grants }) => grants.get(namespace)).filter((grant) => grant !== undefined);
    return lowest(named) ?? lowest(all.map(({ mode }) => mode).filter((mode) => mode !== undefined)) ?? "off";
  };
  const highest = (): AgentGrant =>
    TIERS[Math.max(0, ...Array.from(entries.keys(), (namespace) => rank(permissionOf(namespace))))]!;

  // ---------------------------------------------------------------------------------------------------------------
  // What others see
  // ---------------------------------------------------------------------------------------------------------------

  const getState = (): PageAgentState => ({
    active: isActive(),
    killed,
    connected: transport?.connected ?? false,
    pairingCode: transport?.pairingCode,
    canPair: transport !== undefined,
    hostOwned,
    namespaces: Array.from(entries.values(), ({ namespace, label, version }) => ({
      namespace,
      label,
      version,
      permission: killed ? "off" : permissionOf(namespace),
    })),
  });

  let tabId: string | undefined;
  const page = (): object => ({
    tabId: (tabId ??= tabIdOr(randomHex(8))),
    bootEpoch,
    url: redactText(location.href, {}).slice(0, 300),
    title: redactText(document.title, {}).slice(0, 120),
    errorCount: 0,
    // For a broker that knows no namespaces, and only these two words
    permission: highest() === "control" ? "control" : "read",
    ...owner()?.page(),
    focused: document.hasFocus(),
  });

  const manifests = (): readonly object[] =>
    Array.from(entries.values(), ({ namespace, version, label, tools }) => ({
      namespace,
      version,
      label,
      permission: permissionOf(namespace),
      tools: Array.from(tools.values(), ({ name, description, inputSchema, tier, timeoutMs }) => ({ name, description, inputSchema, tier, timeoutMs })),
    }));

  const updatePill = (): void => {
    const isWanted = isActive() && !hostOwned && !navigator.webdriver && [...sessions].some((session) => session.pill);
    const pairs = transport !== undefined;
    if (pill && (!isWanted || pairs !== pillPairs)) {
      pill.remove();
      pill = undefined;
    }
    if (!isWanted) return;
    const mode = highest();
    const state = { mode: mode === "off" ? "read" : mode, connected: transport?.pairingCode !== null } as const;
    if (pill) return pill.update(state);
    pillPairs = pairs;
    const onPair = (): void => {
      const code = window.prompt("The pairing code your coding agent shows");
      if (code) transport?.submit(code);
    };
    pill = mountHeadlessAgentPill({ ...state, onKill: kill, ...(pairs && { onPair }) });
  };

  const notify = (): void => {
    updatePill();
    for (const listener of [...listeners]) attempt(() => listener(getState()));
  };

  // ---------------------------------------------------------------------------------------------------------------
  // The line to the broker
  // ---------------------------------------------------------------------------------------------------------------

  const closeTransport = (code: number): void => {
    unwatch?.();
    const last = transport;
    unwatch = transport = undefined;
    transportKey = "";
    last?.stop(code);
  };

  /** One line for all, by the address given last */
  const updateTransport = (): void => {
    const session = isActive() ? [...sessions].reverse().find(({ address }) => address) : undefined;
    if (!session?.address) return closeTransport(killed ? KILL_CODE : 1000);
    const tab = page() as Record<string, unknown>;
    // With debugsy's log the tab goes by another name, which only a new `hello` can say
    const key = JSON.stringify([session.address.href, session.nonce, tab.tabId, tab.bootEpoch]);
    if (key === transportKey) return transport?.tell();
    closeTransport(1000);
    transportKey = key;
    transport = openTransport(
      {
        page,
        namespaces: manifests,
        call: (method, params) => call(method as string, params),
        // Not while it opens: `refresh` tells of that once, when it's all in place
        changed: () => transport && notify(),
        dropped: () => {
          for (const entry of [...entries.values()]) attempt(() => entry.onDisconnect());
        },
      },
      session.address,
      session.nonce,
    );
    unwatch = owner()?.watch(transport.tell);
  };

  /** After any change to who is registered, who is let in and whether anyone is */
  const refresh = (): void => {
    killed ||= stored() === true;
    if (!isActive()) for (const stop of [...running.keys()]) stop();
    updateTransport();
    notify();
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Calls
  // ---------------------------------------------------------------------------------------------------------------

  const wireNames = (): string[] => [...entries.values()].flatMap(({ namespace, tools }) => Array.from(tools.keys(), (name) => `${namespace}_${name}`));

  function find(method: unknown): [Entry, Tool] {
    const [, namespace, name] = (typeof method === "string" && /^([a-z0-9]+)_(.+)$/.exec(method)) || [];
    const entry = entries.get(namespace ?? "");
    const tool = entry?.tools.get(name ?? "");
    if (!entry || !tool) throw refuse(ERRORS.unknownMethod, `Unknown method. There are: ${wireNames().join(", ")}`);
    return [entry, tool];
  }

  function permit({ namespace }: Entry, { tier }: Tool): ToolTier {
    const granted = permissionOf(namespace);
    if (granted !== "off" && rank(granted) >= rank(tier)) return granted;
    const how = namespace === OWN_NAMESPACE ? `mode: "${tier}"` : `namespacePermissions: { ${namespace}: "${tier}" }`;
    const may = granted === "off" ? "nothing" : `"${granted}" only`;
    throw refuse(ERRORS.forbidden, `The app grants agents ${may} in ${namespace}. A developer can allow this with enableAgent({ ${how} })`);
  }

  /** Runs the handler until it has answered, its time is up or it is stopped, and doesn't wait for one that won't stop */
  function run(entry: Entry, tool: Tool, params: Params, grantedTier: ToolTier, maxBytes: number): Promise<unknown> {
    const end = new AbortController();
    const wire = `${entry.namespace}_${tool.name}`;
    return new Promise((resolve, reject) => {
      const clock = AbortSignal.timeout(tool.timeoutMs);
      const finish = (settle: () => void): void => {
        clock.removeEventListener("abort", onTime);
        running.delete(stop);
        settle();
      };
      const stop = (): void => {
        finish(() => reject(refuse(ERRORS.killed, "The agent was cut off")));
        end.abort(new DOMException("The agent was cut off", "AbortError"));
      };
      // What is thrown may quote the app's values
      let failure = refuse(ERRORS.internal, `${wire} failed`);
      const fail = (): void => finish(() => reject(failure));
      const onTime = (): void => {
        failure = refuse(ERRORS.timeout, `${wire} took longer than ${tool.timeoutMs} ms`);
        end.abort(new DOMException("Out of time", "TimeoutError"));
        // A handler that answers as its signal goes has still answered
        setTimeout(fail, 0);
      };
      running.set(stop, entry);
      const answer = async (): Promise<unknown> =>
        tool.handler(params, { signal: end.signal, grantedTier, namespace: entry.namespace, maxBytes });
      answer().then((value) => finish(() => resolve(value)), fail);
      clock.addEventListener("abort", onTime);
    });
  }

  async function call(method: string, input?: unknown): Promise<string> {
    let cap = DEFAULT_BYTES;
    try {
      if (killed) throw refuse(ERRORS.killed, "The agent was cut off");
      if (!isActive()) throw refuse(ERRORS.forbidden, "The app hasn't let agents in");
      const [entry, tool] = find(method);
      const params = paramsOf(input);
      // Every tool takes it, whether or not its schema says so
      const { maxBytes: asked } = params;
      cap = typeof asked === "number" ? Math.min(tool.maxBytes, Math.max(0, Math.floor(asked))) : tool.usualBytes;
      if (!Object.hasOwn(tool.inputSchema.properties!, "maxBytes")) delete params.maxBytes;
      const granted = permit(entry, tool);
      // Only debugsy's own answers may skip what every other library's go through
      const own = entry.namespace === OWN_NAMESPACE ? entry.owner : undefined;
      const fitted = own?.fit(tool, params) ?? params;
      const problem = mismatch(tool.inputSchema, fitted);
      if (problem) throw refuse(ERRORS.invalidParams, problem);
      const answer = await run(entry, tool, fitted, granted, cap);
      // Cut off between the handler's answer and here: nothing goes out any more
      if (killed) throw refuse(ERRORS.killed, "The agent was cut off");
      if (own) return sealLogged(answer as string, cap, own.config());
      return seal(answer, cap, { ...owner()?.config(), redactAllowKeys: undefined });
    } catch (error) {
      const { refused = { code: ERRORS.internal, message: "The answer couldn't be read" } } = (error ?? {}) as Partial<Refusal>;
      return squeeze({ error: refused }, cap);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Who is there
  // ---------------------------------------------------------------------------------------------------------------

  function claim(namespace: string, def: Definition, by?: Owner): BridgeNamespaceHandle {
    checkNamespace(namespace);
    if (entries.has(namespace)) throw bridgeError("ERR_NAMESPACE_TAKEN", `"${namespace}" is registered already. Change it by the handle that first registration gave`);
    if (entries.size >= MAX_NAMESPACES) throw bridgeError("ERR_MANIFEST_LIMIT", `at most ${MAX_NAMESPACES} namespaces on a page`);
    const lock = Symbol(namespace);
    const put = (next: Definition): void => {
      const before = entries.get(namespace);
      const entry: Entry = {
        namespace,
        lock,
        owner: by,
        ...manifestOf(next),
        onKill: () => next.onKill?.(),
        onDisconnect: () => next.onDisconnect?.(),
      };
      entries.set(namespace, entry);
      if (JSON.stringify(manifests()).length > MAX_MANIFEST) {
        if (before) entries.set(namespace, before);
        else entries.delete(namespace);
        throw bridgeError("ERR_MANIFEST_LIMIT", `the tools of all namespaces together are over ${MAX_MANIFEST} characters`);
      }
      refresh();
    };
    put(def);
    const isMine = (): boolean => entries.get(namespace)?.lock === lock;
    return Object.freeze({
      update(next: Definition) {
        if (!isMine()) throw bridgeError("ERR_NAMESPACE_GONE", `"${namespace}" was unregistered by this handle`);
        put(next);
      },
      unregister() {
        if (!isMine()) return;
        entries.delete(namespace);
        for (const [stop, entry] of [...running]) if (entry.lock === lock) stop();
        refresh();
      },
    });
  }

  function register(def: BridgeNamespaceDef): BridgeNamespaceHandle {
    // Read once: a getter could say another name the next time
    const { namespace } = def;
    if (namespace === OWN_NAMESPACE) {
      throw bridgeError("ERR_NAMESPACE_TAKEN", '"debugsy" belongs to @n-uf/debugsy/agent, whether or not that is loaded yet');
    }
    return claim(namespace, def);
  }

  function enable(options: PageAgentOptions = {}): () => void {
    // Exactly the origin the app named: a `*` equals none
    if (!isLoopback(location.hostname) && !(options.allowRemoteDevOrigin && location.origin === options.allowRemoteDevOrigin)) return () => {};
    const session = sessionOf(options);
    sessions.add(session);
    refresh();
    return () => void (sessions.delete(session) && refresh());
  }

  function kill(): void {
    // First, so that nothing that follows can let the agent back in
    killed = true;
    stored(true);
    for (const stop of [...running.keys()]) stop();
    for (const entry of [...entries.values()]) attempt(() => entry.onKill());
    refresh();
  }

  const bridge: PageAgentBridge = {
    version: 1,
    register,
    enable,
    listTools: () =>
      [...entries.values()].flatMap(({ namespace, tools }) =>
        Array.from(tools.values(), ({ name, description, inputSchema, tier }): BridgeToolInfo => {
          const allowed = isActive() && rank(permissionOf(namespace)) >= rank(tier);
          return { name: `${namespace}_${name}`, namespace, description, inputSchema, tier, allowed };
        }),
      ),
    call,
    setHostOwner(owned: boolean) {
      if (hostOwned === owned) return;
      hostOwned = owned;
      notify();
    },
    kill,
    reconnect() {
      killed = false;
      stored(false);
      refresh();
    },
    submitPairingCode: (code: string) => transport?.submit(code),
    getState,
    subscribe(listener: (state: PageAgentState) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const claimOwnHere: ClaimOwn = (def, by) => claim(OWN_NAMESPACE, def, by);
  ownDoors.set(bridge, claimOwnHere);
  Object.defineProperty(bridge, Symbol.for(OWNER), { enumerable: false, value: claimOwnHere });
  return Object.freeze(bridge) as Bridge;
}

/** The page's bridge, made when first asked for. Null on a server, and wherever values may not show. */
function bridgeOrNull(): Bridge | null {
  if (typeof window === "undefined" || hidesValues({})) return null;
  const globals = globalThis as unknown as Record<symbol, Bridge | undefined>;
  const key = Symbol.for(BRIDGE);
  if (!globals[key]) Object.defineProperty(globalThis, key, { configurable: true, value: createBridge() });
  return globals[key]!;
}

export const pageAgentBridge: () => PageAgentBridge | null = bridgeOrNull;

export const register = (def: BridgeNamespaceDef): BridgeNamespaceHandle =>
  bridgeOrNull()?.register(def) ?? { update() {}, unregister() {} };

/** For debugsy's agent tools */
export const claimOwn: ClaimOwn = (def, owner) => {
  const bridge = bridgeOrNull()!;
  return (ownDoors.get(bridge) ?? bridge[Symbol.for(OWNER)]!)(def, owner);
};
