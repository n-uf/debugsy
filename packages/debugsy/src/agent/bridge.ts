/**
 * The page's end of the line to the broker on this machine: a WebSocket, or, for an app whose content security policy
 * allows its own origin only, server-sent events and POSTs through `@n-uf/debugsy-mcp/next-route`.
 *
 * The first frame is `hello` with the credential, which is never part of an address. Until the broker has answered
 * `welcome` it is told nothing else.
 */
import { randomHex } from "../core/env";
import type { AgentStateSlice, DebugsyStore } from "../core/types";
import { errorCountOf, pageOf } from "./rpc";
import type { AgentOptions } from "./types";

declare const __DEBUGSY_DEV_BRIDGE__: { url?: string; nonce?: string } | undefined;

/** Kept for this tab, so that a reload doesn't ask again */
const CODE_KEY = "debugsy:agent-pairing";
/** The broker's "wrong credential": trying again wouldn't help */
const REFUSED = 4003;
const RETRY_MS = [1000, 2000, 5000, 15_000, 30_000];
const STATE_MS = 200;

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z\d-]+(\.[a-z\d-]+)*\.localhost)$/i;
export const isLoopback = (hostname: string): boolean => LOOPBACK.test(hostname);

interface Line {
  send(text: string): void;
  close(): void;
}
interface LineEvents {
  open(): void;
  message(text: string): void;
  close(refused: boolean): void;
}

function overSocket(url: string, on: LineEvents): Line {
  const socket = new WebSocket(url);
  socket.addEventListener("open", () => on.open());
  socket.addEventListener("message", ({ data }) => typeof data === "string" && on.message(data));
  socket.addEventListener("close", ({ code }) => on.close(code === REFUSED));
  return {
    send: (text) => socket.readyState === WebSocket.OPEN && socket.send(text),
    close: () => socket.close(1000),
  };
}

/** The page picks the channel's name, which nobody else can guess */
function overEvents(url: string, on: LineEvents): Line {
  const channel = randomHex(16);
  const source = new EventSource(`${url}?channel=${channel}`);
  let open = true;
  const end = (refused: boolean): void => {
    if (!open) return;
    open = false;
    source.close();
    on.close(refused);
  };
  source.addEventListener("open", () => on.open());
  source.addEventListener("message", ({ data }) => on.message(String(data)));
  source.addEventListener("refused", () => end(true));
  source.addEventListener("error", () => end(false));
  return {
    send(text) {
      const request = { method: "POST", headers: { "content-type": "application/json", "x-debugsy-channel": channel }, body: text };
      fetch(url, request).then(({ ok }) => ok || end(false), () => end(false));
    },
    close() {
      open = false;
      source.close();
    },
  };
}

/** Where to call, or null: only this machine, the page's own origin or the one the app named */
function addressOf(url: string, allowed?: string): URL | null {
  try {
    const address = new URL(url, location.href);
    const origin = address.origin.replace(/^ws/, "http");
    if (!isLoopback(address.hostname) && address.host !== location.host && origin !== allowed) return null;
    address.search = address.hash = "";
    if (/^http/.test(address.protocol) && address.pathname.endsWith("/ws")) address.protocol = address.protocol.replace("http", "ws");
    return address;
  } catch {
    return null;
  }
}

function saved(code?: string | null): string | null {
  try {
    if (code === null) sessionStorage.removeItem(CODE_KEY);
    else if (code !== undefined) sessionStorage.setItem(CODE_KEY, code);
    return sessionStorage.getItem(CODE_KEY);
  } catch {
    return code ?? null; // storage is blocked: good for this page load
  }
}

export interface BridgeContext {
  readonly s: DebugsyStore;
  readonly slice: AgentStateSlice;
  readonly ended: AbortSignal;
  call(method: unknown, params: unknown): Promise<string>;
  onChange(): void;
}

/** Keeps the line open until `ended`. Does nothing when nobody said where the broker is. */
export function connectBridge({ s, slice, ended, call, onChange }: BridgeContext, options: AgentOptions): void {
  const injected = typeof __DEBUGSY_DEV_BRIDGE__ === "undefined" ? undefined : __DEBUGSY_DEV_BRIDGE__;
  const url = options.bridgeUrl ?? injected?.url;
  const address = url ? addressOf(url, options.allowRemoteDevOrigin) : null;
  if (!address) return;

  let nonce = options.pairingNonce ?? injected?.nonce;
  let code = saved();
  let line: Line | undefined;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stateTimer: ReturnType<typeof setTimeout> | undefined;
  let told = "";

  const set = (connected: boolean): void => {
    slice.connected = connected;
    slice.pairingCode = nonce ? undefined : code;
    onChange();
  };

  const state = (): object => ({
    tabId: s.tabId,
    bootEpoch: s.bootEpoch,
    ...pageOf(s),
    focused: document.hasFocus(),
    permission: slice.permission,
    errorCount: errorCountOf(s),
  });
  const tellState = (): void => {
    clearTimeout(stateTimer);
    stateTimer = undefined;
    if (!slice.connected) return;
    const now = JSON.stringify({ type: "state", ...state() });
    if (now !== told) line?.send((told = now));
  };
  const queueState = (): void => void (stateTimer ??= setTimeout(tellState, STATE_MS));

  const onMessage = async (from: Line, text: string): Promise<void> => {
    let frame: { type?: unknown; id?: unknown; method?: unknown; params?: unknown } | null;
    try {
      frame = JSON.parse(text) as typeof frame;
    } catch {
      return;
    }
    if (frame?.type === "welcome") {
      attempt = 0;
      told = "";
      set(true);
      tellState();
    } else if (slice.connected && (typeof frame?.id === "number" || typeof frame?.id === "string")) {
      const result = await call(frame.method, frame.params);
      tellState();
      // The answer is JSON already: it goes in as it is
      if (line === from) from.send(`{"jsonrpc":"2.0","id":${JSON.stringify(frame.id)},"result":${result}}`);
    }
  };

  const connect = (): void => {
    clearTimeout(retry);
    line?.close();
    line = undefined;
    if (ended.aborted) return;
    if (!nonce && !code) return set(false);
    const again = (): void => {
      retry = setTimeout(connect, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
    };
    const open = address.protocol.startsWith("ws") ? overSocket : overEvents;
    try {
      const mine: Line = open(address.href, {
        open: () => {
          const credential = nonce ? { browserNonce: nonce } : { pairingCode: code };
          mine.send(JSON.stringify({ type: "hello", ...credential, ...state() }));
        },
        message: (text) => void (line === mine && onMessage(mine, text)),
        close: (refused) => {
          if (line !== mine) return;
          line = undefined;
          // What was refused belongs to another run of the broker: from here on only its code helps
          if (refused && nonce) nonce = undefined;
          else if (refused) code = saved(null);
          set(false);
          if (nonce || code) again();
        },
      });
      line = mine;
    } catch {
      again(); // blocked by a content security policy, perhaps
    }
  };

  slice.submitPairingCode = (typed) => {
    const clean = String(typed).toUpperCase().replace(/[^A-Z\d]/g, "");
    if (ended.aborted || clean.length !== 6) return;
    nonce = undefined;
    code = clean;
    saved(clean);
    attempt = 0;
    set(false);
    connect();
  };

  const listen = { signal: ended };
  for (const type of ["focus", "blur", "popstate", "hashchange"]) window.addEventListener(type, queueState, listen);
  document.addEventListener("visibilitychange", queueState, listen);
  s.subscribers.add(queueState);
  ended.addEventListener("abort", () => {
    clearTimeout(retry);
    clearTimeout(stateTimer);
    s.subscribers.delete(queueState);
    const last = line;
    line = undefined;
    last?.close();
    slice.connected = false;
    slice.pairingCode = slice.submitPairingCode = undefined;
  });
  set(false);
  connect();
}
