/**
 * The page's end of the line to the broker on this machine: a WebSocket, or, for an app whose content security policy
 * allows its own origin only, server-sent events and POSTs through `@n-uf/debugsy-mcp/next-route`.
 *
 * The first frame is `hello` with the credential, which is never part of an address. Until the broker has answered
 * `welcome` it is told nothing else.
 *
 * `hello` says `protocol: 3` and lists the namespaces with their tools. A broker of before that reads past both, and
 * asks for debugsy's nine tools, which it knows by itself. `tools_changed` lists the namespaces anew.
 */
import { byteLength } from "./json";

/** Kept for this tab, so that a reload doesn't ask again */
const CODE_KEY = "debugsy:agent-pairing";
/** The broker's "wrong credential": trying again wouldn't help */
const REFUSED = 4003;
const RETRY_MS = [1000, 2000, 5000, 15_000, 30_000];
const STATE_MS = 200;
/** The development servers' relay reads a first frame of up to 64 KB. A longer list comes after the `welcome`. */
const MAX_HELLO = 60_000;

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z\d-]+(\.[a-z\d-]+)*\.localhost)$/i;
export const isLoopback = (hostname: string): boolean => LOOPBACK.test(hostname);

interface Line {
  send(text: string): void;
  close(code: number): void;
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
    close: (code) => socket.close(code),
  };
}

export const randomHex = (bytes: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => (byte + 256).toString(16).slice(1)).join("");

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
export function addressOf(url: string, allowed?: string): URL | null {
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

export interface TransportHost {
  /** The tab, for the broker's list */
  page(): object;
  /** The namespaces and their tools */
  namespaces(): readonly object[];
  call(method: unknown, params: unknown): Promise<string>;
  /** `connected` or `pairingCode` is another */
  changed(): void;
  /** A line that was up went down, by itself or by `stop` */
  dropped(): void;
}

export interface Transport {
  readonly connected: boolean;
  /** `null`: the broker needs its 6-character code, by `submit` */
  readonly pairingCode: string | null | undefined;
  submit(code: string): void;
  /** What `page` or `namespaces` say may be another now */
  tell(): void;
  stop(code: number): void;
}

/** Keeps the line open until `stop` */
export function openTransport(host: TransportHost, address: URL, firstNonce: string | undefined): Transport {
  let nonce = firstNonce;
  let code = saved();
  let line: Line | undefined;
  let connected = false;
  let stopped = false;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stateTimer: ReturnType<typeof setTimeout> | undefined;
  let toldState = "";
  let toldNamespaces = "";
  /** Of the lists sent, since POSTs may overtake each other */
  let revision = 0;

  const set = (now: boolean): void => {
    const was = connected;
    connected = now;
    host.changed();
    if (was && !now) host.dropped();
  };

  const hello = (): string => {
    const frame = { type: "hello", protocol: 3, ...(nonce ? { browserNonce: nonce } : { pairingCode: code }), ...host.page() };
    const namespaces = host.namespaces();
    const whole = JSON.stringify({ ...frame, revision: ++revision, namespaces });
    const isShort = byteLength(whole) <= MAX_HELLO;
    toldNamespaces = isShort ? JSON.stringify(namespaces) : "";
    return isShort ? whole : JSON.stringify({ ...frame, namespaces: [] });
  };

  const tellNow = (): void => {
    clearTimeout(stateTimer);
    stateTimer = undefined;
    if (!connected) return;
    const namespaces = host.namespaces();
    const list = JSON.stringify(namespaces);
    if (list !== toldNamespaces) {
      toldNamespaces = list;
      line?.send(JSON.stringify({ type: "tools_changed", revision: ++revision, namespaces }));
    }
    const state = JSON.stringify({ type: "state", ...host.page() });
    if (state !== toldState) line?.send((toldState = state));
  };
  const tell = (): void => {
    if (!stopped) stateTimer ??= setTimeout(tellNow, STATE_MS);
  };

  const onMessage = async (from: Line, text: string): Promise<void> => {
    let frame: { type?: unknown; id?: unknown; method?: unknown; params?: unknown } | null;
    try {
      frame = JSON.parse(text) as typeof frame;
    } catch {
      return;
    }
    if (frame?.type === "welcome") {
      attempt = 0;
      toldState = "";
      set(true);
      tellNow();
    } else if (connected && (typeof frame?.id === "number" || typeof frame?.id === "string")) {
      const result = await host.call(frame.method, frame.params);
      tellNow();
      // The answer is JSON already: it goes in as it is
      if (line === from) from.send(`{"jsonrpc":"2.0","id":${JSON.stringify(frame.id)},"result":${result}}`);
    }
  };

  const connect = (): void => {
    clearTimeout(retry);
    line?.close(1000);
    line = undefined;
    if (stopped) return;
    if (!nonce && !code) return set(false);
    const again = (): void => {
      retry = setTimeout(connect, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
    };
    const open = address.protocol.startsWith("ws") ? overSocket : overEvents;
    try {
      const mine: Line = open(address.href, {
        open: () => line === mine && mine.send(hello()),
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

  const end = new AbortController();
  const listen = { signal: end.signal };
  for (const type of ["focus", "blur", "popstate", "hashchange"]) window.addEventListener(type, tell, listen);
  document.addEventListener("visibilitychange", tell, listen);
  connect();

  return {
    get connected() {
      return connected;
    },
    get pairingCode() {
      return nonce ? undefined : code;
    },
    submit(typed) {
      const clean = String(typed).toUpperCase().replace(/[^A-Z\d]/g, "");
      if (stopped || clean.length !== 6) return;
      nonce = undefined;
      code = clean;
      saved(clean);
      attempt = 0;
      set(false);
      connect();
    },
    tell,
    stop(closeCode) {
      if (stopped) return;
      stopped = true;
      clearTimeout(retry);
      clearTimeout(stateTimer);
      end.abort();
      const last = line;
      line = undefined;
      last?.close(closeCode);
      const was = connected;
      connected = false;
      if (was) host.dropped();
    },
  };
}
