/**
 * The agent tools as the panel sees them. They're another entry's, which may not be loaded or may be another version,
 * so every field beyond the core's two is optional and read with care.
 */
import { currentStore, touch } from "../core/store";
import type { AgentStateSlice } from "../core/types";

/** The part of `store.agent` that `@n-uf/debugsy/agent` fills in */
export interface PanelAgentView extends AgentStateSlice {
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
  readonly state: "off" | "read" | "control" | "killed";
  readonly connected: boolean;
  readonly overriding: boolean;
  readonly overrides: readonly string[];
  readonly watches: readonly AgentWatch[];
  readonly canPair: boolean;
  readonly canReconnect: boolean;
}

const KILLED_KEY = "debugsy:agent-killed";

const slice = (): PanelAgentView | undefined => currentStore().agent;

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

export function agentStatus(): AgentStatus {
  const agent = slice();
  const overrides = agent?.overridesActive;
  return {
    state: agent?.killed ? "killed" : (agent?.permission ?? "off"),
    connected: agent?.connected ?? false,
    overriding: Array.isArray(overrides) ? overrides.length > 0 : !!overrides,
    overrides: Array.isArray(overrides) ? overrides.map(String) : [],
    watches: [...(agent?.watchedComponents ?? [])].map(watchOf).filter((watch) => watch !== null),
    canPair: typeof agent?.submitPairingCode === "function",
    canReconnect: agent?.killed === true || typeof agent?.reconnect === "function",
  };
}

export const agentIsIn = ({ state }: AgentStatus): boolean => state === "read" || state === "control";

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

/** Locks agents out of this tab. Whatever becomes of the tools' own `kill`, the latch is set. */
export function killAgent(): void {
  const agent = slice();
  let done = false;
  try {
    agent?.kill?.();
    done = typeof agent?.kill === "function";
  } catch {
    // it broke halfway
  }
  if (!done) setLatch(true);
  touch(currentStore());
}

/** Lets agents back in, where there are tools to let them */
export function reconnectAgent(): void {
  const agent = slice();
  if (agent?.reconnect) void attempt(() => agent.reconnect?.());
  else setLatch(false);
  touch(currentStore());
}

export function pairAgent(code: string): Promise<boolean> {
  const agent = slice();
  return attempt(() => agent?.submitPairingCode?.(code));
}

/** The app's own agent tools must not break the panel. An answer of `false` is a no. */
async function attempt(run: () => unknown): Promise<boolean> {
  try {
    return (await run()) !== false;
  } catch {
    return false;
  }
}

/** Offers the picked element to the agent, where one is */
export function handToAgent(element: Element | null): void {
  const agent = slice();
  if (!agent) return;
  agent.pickedElement = element;
  touch(currentStore());
}
