/**
 * The agent's side of the page as the panel sees it. Two sources: the page's bridge (`../bridge`), which every library's
 * tools go through, and `store.agent`, where debugsy's own tools say what they are doing. Those are another entry's,
 * which may not be loaded or may be another version, so every field beyond the core's two is optional and read with care.
 *
 * Agents have no way into a live site, so a production bundle keeps none of this.
 */
import { pageAgentBridge } from "../bridge/kernel";
import type { PageAgentBridge, PageAgentState } from "../bridge/types";
import { currentStore } from "../kernel/page";
import { touch } from "../kernel/store";
import type { AgentStateSlice } from "../kernel/types";

/** The part of `store.agent` that `@n-uf/debugsy/agent` fills in */
export interface PanelAgentView extends Omit<AgentStateSlice, "overridesActive" | "watchedComponents"> {
  readonly connected?: boolean;
  /** The points or watches an agent has changed, or whether there are any */
  readonly overridesActive?: boolean | number | readonly string[];
  /** Component names, with the time each watch ends */
  readonly watchedComponents?: ReadonlyMap<string, unknown> | readonly unknown[];
  readonly pairingCode?: string | null;
  kill?(): void;
  reconnect?(): unknown;
  submitPairingCode?(code: string): unknown;
  /** What the element picker chose last */
  pickedElement?: Element | null;
}

export interface AgentWatch {
  readonly name: string;
  /** Wall clock, ms since the epoch */
  readonly endsAt: number | null;
}

/** What the panel shows: a copy, since the slice itself changes in place */
export interface AgentStatus {
  /** The most an agent may do in any library's tools. debugsy's own have no `write` */
  readonly state: "off" | "read" | "write" | "control" | "killed";
  readonly connected: boolean;
  readonly overriding: boolean;
  readonly overrides: readonly string[];
  readonly watches: readonly AgentWatch[];
  readonly canPair: boolean;
  /** An agent is there and has shown its code, which nobody has entered yet */
  readonly awaitsCode: boolean;
  readonly canReconnect: boolean;
  /** Every library that has registered tools, and what agents may do with them */
  readonly namespaces: PageAgentState["namespaces"];
}

const KILLED_KEY = "debugsy:agent-killed";

const slice = (): PanelAgentView | undefined => currentStore().agent;

/** Null in production, on a server, and where values may not show */
export const bridge: () => PageAgentBridge | null = process.env.NODE_ENV === "production" ? () => null : pageAgentBridge;

/** A time by either of the page's clocks, on the wall clock */
const wallTime = (time: unknown): number | null =>
  typeof time !== "number" || !Number.isFinite(time) ? null : time > 1e11 ? time : performance.timeOrigin + time;

function watchOf(entry: unknown): AgentWatch | null {
  if (typeof entry === "string") return { name: entry, endsAt: null };
  if (Array.isArray(entry)) {
    const [name, value] = entry as [unknown, unknown];
    const times = typeof value === "object" && value ? (value as Record<string, unknown>) : { expiresAt: value };
    return { name: String(name), endsAt: wallTime(times.expiresAt ?? times.endsAt) };
  }
  if (typeof entry !== "object" || entry === null) return null;
  const { name, component, expiresAt, endsAt } = entry as Record<string, unknown>;
  return { name: String(name ?? component ?? "?"), endsAt: wallTime(expiresAt ?? endsAt) };
}

const GRANTS = ["off", "read", "write", "control"] as const;

function read(): AgentStatus {
  const agent = slice();
  const page = bridge()?.getState();
  const overrides = agent?.overridesActive;
  // Another library may let an agent do more than debugsy does, or be the only one that lets it in
  const granted = page?.active ? page.namespaces.map(({ permission }) => permission) : [];
  const most = Math.max(...[agent?.permission ?? "off", ...granted].map((grant) => GRANTS.indexOf(grant)), 0);
  return {
    state: agent?.killed || page?.killed ? "killed" : GRANTS[most]!,
    connected: agent?.connected ?? page?.connected ?? false,
    overriding: Array.isArray(overrides) ? overrides.length > 0 : !!overrides,
    overrides: Array.isArray(overrides) ? overrides.map(String) : [],
    watches: [...(agent?.watchedComponents ?? [])].map(watchOf).filter((watch) => watch !== null),
    canPair: !!page?.canPair || typeof agent?.submitPairingCode === "function",
    awaitsCode: !!page?.canPair && page.pairingCode === null,
    canReconnect: !!agent?.killed || !!page?.killed || typeof agent?.reconnect === "function",
    namespaces: page?.namespaces ?? [],
  };
}

const NOBODY: AgentStatus = {
  state: "off", connected: false, overriding: false, overrides: [], watches: [], canPair: false, awaitsCode: false,
  canReconnect: false, namespaces: [],
};

export const agentStatus: () => AgentStatus = process.env.NODE_ENV === "production" ? () => NOBODY : read;

export const agentIsIn = ({ state }: AgentStatus): boolean => state !== "off" && state !== "killed";

function setLatch(killed: boolean): void {
  const s = currentStore();
  s.agent ??= { permission: "off", killed };
  s.agent.killed = killed;
  if (killed) s.agent.permission = "off";
  try {
    if (killed) sessionStorage.setItem(KILLED_KEY, "1");
    else sessionStorage.removeItem(KILLED_KEY);
  } catch {
    // storage is blocked: the latch holds until the page reloads
  }
}

/** The app's own agent tools must not break the panel. An answer of `false` is a no. */
export async function attempt(run: () => unknown): Promise<boolean> {
  try {
    return (await run()) !== false;
  } catch {
    return false;
  }
}

/** Locks agents out of this tab, in every library's tools at once, whatever becomes of debugsy's own `kill` */
export function killAgent(): void {
  const agent = slice();
  void attempt(() => agent?.kill?.());
  setLatch(true);
  const page = bridge();
  // debugsy's own `kill` is the bridge's, where its tools are loaded: once is enough
  if (page && !page.getState().killed) page.kill();
  touch(currentStore());
}

/** Lets agents back in, where there are tools to let them */
export function reconnectAgent(): void {
  const agent = slice();
  if (agent?.reconnect) void attempt(() => agent.reconnect?.());
  else setLatch(false);
  const page = bridge();
  if (page?.getState().killed) page.reconnect();
  touch(currentStore());
}

/**
 * Says that the page has a place for the agent's state and a KILL, so the headless pill makes way, and hears of what
 * changes there. debugsy's agent tools take it back as they go, though the panel is still here: then it says so again.
 */
function own(onChange: () => void): () => void {
  const page = bridge();
  if (!page) return () => {};
  const stop = page.subscribe(({ hostOwned }) => {
    if (!hostOwned) page.setHostOwner(true);
    onChange();
  });
  page.setHostOwner(true);
  return () => {
    stop();
    page.setHostOwner(false);
  };
}

export const ownAgentUi: typeof own = process.env.NODE_ENV === "production" ? () => () => {} : own;

/** Through the bridge, where there is a line to a broker; else by the agent tools' own way */
export function pairAgent(code: string): Promise<boolean> {
  const page = bridge();
  return attempt(() => (page?.getState().canPair ? page.submitPairingCode(code) : slice()?.submitPairingCode?.(code)));
}

/** Offers the picked element to the agent, where one is */
export function handToAgent(element: Element | null): void {
  const agent = slice();
  if (!agent) return;
  agent.pickedElement = element;
  touch(currentStore());
}
