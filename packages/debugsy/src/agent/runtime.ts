/**
 * debugsy's side of the page's bridge: its nine tools as the namespace `debugsy`, the page's kernel over them, and what
 * the panel shows of it all in `store.agent`. Whether an agent may look, and how it gets here, is the bridge's to say.
 */
import { claimOwn, type Owner, pageAgentBridge } from "../bridge/kernel";
import { ERRORS } from "../bridge/errors";
import { isLoopback } from "../bridge/transport";
import type { PageAgentState } from "../bridge/types";
import { revealsValues } from "../kernel/env";
import { currentStore } from "../kernel/page";
import { touch } from "../kernel/store";
import type { AgentStateSlice } from "../kernel/types";
import { installEarlyReactHook } from "../react/fiber";
import { answerDevToolsMcp } from "./devtools-mcp";
import { createOverrides } from "./overrides";
import { answer, errorCountOf, pageOf } from "./rpc";
import { DEBUGSY_TOOLS, fitTo } from "./tools";
import type { AgentKernel, AgentOptions } from "./types";

const KERNEL = "__DEBUGSY_AGENT__";
/** On `globalThis`, so that a second copy of debugsy finds the agent the first one let in */
const RUNTIME = "@n-uf/debugsy.agent.v2";
/** The panel's own element, which shows the agent's state and a KILL */
const PANEL = "debugsy-host";
/** Of the shape of the store's data and the tools' answers */
const VERSION = "2";

interface Runtime {
  readonly kernel: AgentKernel;
  /** The `enableAgent` call it came from, over reconnects */
  readonly owner: object;
  stop(): void;
}

const slots = (): Record<symbol, Runtime | undefined> => globalThis as unknown as Record<symbol, Runtime | undefined>;
const running = (): Runtime | undefined => slots()[Symbol.for(RUNTIME)];

/** Exactly the origin the app named: a `*` equals none */
const mayRunHere = (allowed?: string): boolean => isLoopback(location.hostname) || (!!allowed && location.origin === allowed);

/** Tells the bridge while a panel is on the page. Only what changes: another library's host may have said so before. */
function watchPanel(ended: AbortSignal): void {
  // Under automation there is no pill to make way for the panel
  if (navigator.webdriver) return;
  const bridge = pageAgentBridge()!;
  let isThere = false;
  const tell = (now: boolean): void => {
    if (now === isThere) return;
    isThere = now;
    bridge.setHostOwner(now);
  };
  const look = (): void => tell(!ended.aborted && !!document.querySelector(PANEL));
  const start = (): void => {
    const observer = new MutationObserver(look);
    observer.observe(document.body, { childList: true });
    ended.addEventListener("abort", () => {
      observer.disconnect();
      tell(false);
    });
    look();
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true, signal: ended });
}

function start(options: AgentOptions, owner: object): void {
  running()?.stop();
  const bridge = pageAgentBridge()!;
  const s = currentStore();
  const slice: AgentStateSlice = (s.agent ??= { permission: "off", killed: false });

  let stopListening: (() => void) | undefined;
  const again = (): void => {
    stopListening?.();
    slice.killed = false;
    start(options, owner);
  };
  const reconnect = (): void => {
    stopListening?.();
    slice.killed = false;
    bridge.reconnect();
    again();
  };
  slice.reconnect = reconnect;
  /** The latch may be lifted from another library's side */
  const awaitReconnect = (): void => {
    stopListening = bridge.subscribe(({ killed }) => {
      const isCurrent = slice.reconnect === reconnect && currentStore().agent === slice;
      if (!isCurrent) stopListening?.();
      else if (!killed) again();
    });
  };

  // The panel may have set its own latch where the bridge can't have heard of it
  if (slice.killed && !bridge.getState().killed) bridge.kill();

  const end = new AbortController();
  // Only what was left out is the default. Anything that isn't a permission is none, here as in the bridge.
  const { mode = "read", namespacePermissions } = options;
  const { debugsy: asked = mode } = namespacePermissions ?? {};
  // `write` adds nothing here: debugsy's tools read the log or steer it
  const permission = asked === "control" ? asked : asked === "read" || asked === "write" ? "read" : "off";
  const update = (): void => {
    slice.overridesActive = overrides.active;
    slice.watchedComponents = overrides.watched;
    touch(s);
  };
  const overrides = createOverrides(s, update);

  /** What the bridge knows of the line, for the panel */
  const mirror = ({ connected, pairingCode, canPair }: PageAgentState): void => {
    slice.connected = connected;
    slice.pairingCode = pairingCode;
    slice.submitPairingCode = canPair ? bridge.submitPairingCode : undefined;
    touch(s);
  };
  const stopMirroring = bridge.subscribe((state) => end.signal.aborted || mirror(state));

  let endSession = (): void => {};
  const stop = (): void => {
    if (end.signal.aborted) return;
    if (running() === runtime) {
      Reflect.deleteProperty(globalThis, Symbol.for(RUNTIME));
      Reflect.deleteProperty(globalThis, KERNEL);
    }
    slice.permission = "off";
    slice.kill = undefined;
    stopMirroring();
    endSession();
    handle.unregister();
    // After the session: a panel that is no longer looked for would bring the pill up for a moment
    end.abort();
    slice.connected = false;
    slice.pairingCode = slice.submitPairingCode = undefined;
    overrides.revert();
  };

  const kernel: AgentKernel = Object.freeze({
    version: 2,
    permission,
    call: async (method: string, params?: unknown) => {
      if (end.signal.aborted) return JSON.stringify({ error: { code: ERRORS.killed, message: "The agent was cut off" } });
      // Only its own: other libraries' tools are asked through the bridge
      return bridge.call(typeof method === "string" && method.startsWith("debugsy_") ? method : "", params);
    },
    kill: bridge.kill,
  });
  const runtime: Runtime = { kernel, owner, stop };

  const log: Owner = {
    page: () => ({
      tabId: s.tabId,
      bootEpoch: s.bootEpoch,
      ...pageOf(s),
      permission: permission === "control" ? "control" : "read",
      errorCount: errorCountOf(s),
    }),
    watch(listener) {
      s.subscribers.add(listener);
      return () => void s.subscribers.delete(listener);
    },
    config: () => s.config,
    fit: ({ inputSchema }, params) => fitTo(inputSchema, params) as typeof params,
  };
  const context = { s, slice, permission, overrides } as const;
  const def = {
    version: VERSION,
    label: "Debugsy",
    tools: DEBUGSY_TOOLS.map((tool) => ({
      ...tool,
      handler: (params: Record<string, unknown>, { signal, maxBytes }: { signal: AbortSignal; maxBytes: number }) =>
        answer({ ...context, ended: signal }, `debugsy_${tool.name}`, params, maxBytes),
    })),
    onKill() {
      slice.killed = true;
      stop();
      awaitReconnect();
      touch(s);
    },
  };

  // Both first: no pill comes up beside a panel, and a broker hears of the tools in its first frame
  watchPanel(end.signal);
  const handle = claimOwn(def, log);
  endSession = bridge.enable({
    mode,
    namespacePermissions: { ...namespacePermissions, debugsy: permission },
    bridgeUrl: options.bridgeUrl,
    pairingNonce: options.pairingNonce,
    allowRemoteDevOrigin: options.allowRemoteDevOrigin,
    headlessPill: options.headlessBadge,
  });
  if (bridge.getState().killed) return def.onKill();

  Object.defineProperty(globalThis, Symbol.for(RUNTIME), { configurable: true, value: runtime });
  Object.defineProperty(globalThis, KERNEL, { configurable: true, value: kernel });
  slice.killed = false;
  slice.permission = permission;
  slice.kill = kernel.kill;
  mirror(bridge.getState());
  update();
  // React looks for the hook once, as it loads: by the time an agent asks for a watch it would be too late
  if (permission === "control") installEarlyReactHook();
  if (options.enableDevToolsMcpAdapter) answerDevToolsMcp(kernel, end.signal);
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
