/**
 * Whether an agent may look at this page, decided here and nowhere else: in development and test only, on this
 * machine's own addresses only, and not in a tab where a human has said no.
 */
import { revealsValues } from "../core/env";
import { currentStore, touch } from "../core/store";
import type { AgentStateSlice } from "../core/types";
import { installEarlyReactHook } from "../react/fiber";
import { showBadge } from "./badge";
import { connectBridge, isLoopback } from "./bridge";
import { answerDevToolsMcp } from "./devtools-mcp";
import { createOverrides } from "./overrides";
import { answer, type RpcContext } from "./rpc";
import type { AgentKernel, AgentOptions } from "./types";

const KERNEL = "__DEBUGSY_AGENT__";
const KILLED_KEY = "debugsy:agent-killed";
/** On `globalThis`, so that a second copy of debugsy finds the agent the first one let in */
const RUNTIME = "@n-uf/debugsy.agent.v2";

interface Runtime {
  readonly kernel: AgentKernel;
  /** The `enableAgent` call it came from, over reconnects */
  readonly owner: object;
  stop(): void;
}

const slots = (): Record<symbol, Runtime | undefined> => globalThis as unknown as Record<symbol, Runtime | undefined>;
const running = (): Runtime | undefined => slots()[Symbol.for(RUNTIME)];

/** Reads the latch, or sets it */
function latch(on?: boolean): boolean {
  try {
    if (on) sessionStorage.setItem(KILLED_KEY, "1");
    else if (on === false) sessionStorage.removeItem(KILLED_KEY);
    return sessionStorage.getItem(KILLED_KEY) === "1";
  } catch {
    return on ?? false; // storage is blocked: the store remembers it for this page load
  }
}

/** Exactly the origin the app named: a `*` equals none */
const mayRunHere = (allowed?: string): boolean => isLoopback(location.hostname) || (!!allowed && location.origin === allowed);

function start(options: AgentOptions, owner: object): void {
  running()?.stop();
  const s = currentStore();
  const slice: AgentStateSlice = (s.agent ??= { permission: "off", killed: false });
  slice.reconnect = () => {
    latch(false);
    slice.killed = false;
    start(options, owner);
  };
  if (slice.killed || latch()) {
    slice.killed = true;
    return touch(s);
  }

  const end = new AbortController();
  const permission = options.mode === "control" ? "control" : "read";
  const update = (): void => {
    slice.overridesActive = overrides.active;
    slice.watchedComponents = overrides.watched;
    touch(s);
  };
  const overrides = createOverrides(s, update);
  const context: RpcContext = { s, slice, permission, overrides, ended: end.signal };

  const stop = (): void => {
    if (end.signal.aborted) return;
    if (running() === runtime) {
      Reflect.deleteProperty(globalThis, Symbol.for(RUNTIME));
      Reflect.deleteProperty(globalThis, KERNEL);
    }
    slice.permission = "off";
    slice.kill = undefined;
    end.abort();
    overrides.revert();
  };
  const kill = (): void => {
    // First, so that nothing that follows can let the agent back in
    slice.killed = true;
    latch(true);
    stop();
    touch(s);
  };
  const kernel: AgentKernel = Object.freeze({
    version: 2,
    permission,
    call: (method: string, params?: unknown) => answer(context, method, params),
    kill,
  });
  const runtime: Runtime = { kernel, owner, stop };
  Object.defineProperty(globalThis, Symbol.for(RUNTIME), { configurable: true, value: runtime });
  Object.defineProperty(globalThis, KERNEL, { configurable: true, value: kernel });

  slice.permission = permission;
  slice.connected = false;
  slice.kill = kill;
  update();
  // React looks for the hook once, as it loads: by the time an agent asks for a watch it would be too late
  if (permission === "control") installEarlyReactHook();
  if (options.enableDevToolsMcpAdapter) answerDevToolsMcp(kernel, end.signal);
  if (options.headlessBadge !== false && !navigator.webdriver) showBadge(permission, kill, end.signal);
  connectBridge({ s, slice, ended: end.signal, call: (method, params) => answer(context, method, params), onChange: () => touch(s) }, options);
  console.info(`[debugsy] A coding agent may ${permission} this page's debug log. To cut it off: ${KERNEL}.kill()`);
}

export function enable(options: AgentOptions = {}): () => void {
  if (typeof window === "undefined" || !revealsValues() || !mayRunHere(options.allowRemoteDevOrigin)) return () => {};
  const owner = {};
  start(options, owner);
  return () => {
    // With none running a human has cut it off, and may still have the button to let it in again
    if ((running()?.owner ?? owner) === owner) disable();
  };
}

export function disable(): void {
  running()?.stop();
  // Nothing to reconnect to: the app itself has turned it off
  if (typeof window === "undefined" || !revealsValues()) return;
  const s = currentStore();
  if (!s.agent?.reconnect) return;
  s.agent.reconnect = undefined;
  touch(s);
}

export const kernelOf = (): AgentKernel | null => running()?.kernel ?? null;
