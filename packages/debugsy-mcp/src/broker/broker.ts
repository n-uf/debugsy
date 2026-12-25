/**
 * The broker: a server on 127.0.0.1 that pages connect to from one side and agents from the other.
 *
 * What keeps strangers out, in the order it is checked:
 * 1. It listens on 127.0.0.1 only, and answers no request whose `Host` isn't this machine's (DNS rebinding).
 * 2. A page's WebSocket must have an `Origin` on this machine, or one that was allowed by its exact name, and no
 *    query: a credential in an address ends up in logs.
 * 3. A page's first frame must hold the `browserNonce` or the pairing code. It is told nothing before that.
 * 4. A program must send the `agentToken`, which no page has; and no browser may ask, token or not.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { type WebSocket, WebSocketServer } from "ws";
import { ERRORS, failure, isRecord, LIST_TOOLS, MAX_BYTES, MAX_WAIT_MS, type Reply, type TabInfo } from "../protocol";
import { type BrokerSession, sessionsDir, writeSession } from "./session";
import { type Line, partsOf, Tabs } from "./tabs";

/** Closes a line whose credential is wrong, missing or late */
const REFUSED = 4003;
const MAX_FRAME = 1024 * 1024;
const ANSWER_MS = 10_000;
/** Under the five minutes of silence after which Node's `fetch` gives up on a stream */
const HEARTBEAT_MS = 25_000;
/** After this many wrong pairing codes there is a new one, and none counts for a while */
const MAX_WRONG_CODES = 5;
const CODE_PAUSE_MS = 10_000;
/** Without 0, O, 1 and I */
const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|[a-z\d-]+(\.[a-z\d-]+)*\.localhost)(:\d+)?$/i;

export interface BrokerOptions {
  /** Default 0: any free one */
  readonly port?: number;
  /** Exact origins besides this machine's */
  readonly allowOrigins?: readonly string[];
  readonly sessionsDir?: string;
  /** How long a page has for its first frame. Default 3000 */
  readonly helloTimeoutMs?: number;
}

export interface Broker {
  /** As it is in the file */
  readonly session: BrokerSession;
  readonly sessionFile: string;
  tabs(): TabInfo[];
  /** Answers one tool. Never rejects. */
  call(method: string, params?: unknown): Promise<Reply>;
  close(): Promise<void>;
}

const secret = (): string => randomBytes(32).toString("hex");
const newCode = (): string => Array.from(randomBytes(6), (byte) => CODE_LETTERS[byte % CODE_LETTERS.length]).join("");

function equal(given: unknown, wanted: string): boolean {
  if (typeof given !== "string") return false;
  const [a, b] = [Buffer.from(given), Buffer.from(wanted)];
  return a.length === b.length && timingSafeEqual(a, b);
}

const parse = (text: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
};

async function bodyOf(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    if ((size += chunk.length) > MAX_FRAME) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function startBroker(options: BrokerOptions = {}): Promise<Broker> {
  const { port = 0, allowOrigins = [], helloTimeoutMs = 3000 } = options;
  const dir = options.sessionsDir ?? sessionsDir();
  const name = `${process.pid}-${randomBytes(6).toString("hex")}`;
  const tabs = new Tabs();
  const channels = new Map<string, { receive(text: string): void }>();
  let wrongCodes = 0;
  let codesFrom = 0;

  const server = createServer((request, response) => {
    void serve(request, response).catch(() => response.destroy());
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const bound = (server.address() as AddressInfo).port;
  const hosts = ["127.0.0.1", "localhost", "[::1]"].map((host) => `${host}:${bound}`);
  let session: BrokerSession = {
    pid: process.pid,
    port: bound,
    host: "127.0.0.1",
    browserNonce: secret(),
    agentToken: secret(),
    pairingCode: newCode(),
    createdAt: Date.now(),
  };
  let sessionFile: string;
  try {
    sessionFile = writeSession(name, session, dir);
  } catch (error) {
    server.close();
    throw error;
  }
  const forget = (): void => rmSync(sessionFile, { force: true });
  process.once("exit", forget);

  // Pages

  function mayJoin({ browserNonce, pairingCode }: Record<string, unknown>): boolean {
    if (browserNonce !== undefined) return equal(browserNonce, session.browserNonce);
    if (pairingCode === undefined || Date.now() < codesFrom) return false;
    if (equal(pairingCode, session.pairingCode)) {
      wrongCodes = 0;
      return true;
    }
    if (++wrongCodes >= MAX_WRONG_CODES) {
      wrongCodes = 0;
      codesFrom = Date.now() + CODE_PAUSE_MS;
      session = { ...session, pairingCode: newCode() };
      writeSession(name, session, dir);
    }
    return false;
  }

  /** Runs a line from its first frame on. Returns what to do with each text and at its end. */
  function join(line: Line): { receive(text: string): void; end(): void } {
    let joined = false;
    const timer = setTimeout(() => line.close(true), helloTimeoutMs);
    return {
      receive(text) {
        const frame = parse(text);
        if (joined) return frame ? tabs.receive(line, frame) : undefined;
        clearTimeout(timer);
        if (frame?.type !== "hello" || !mayJoin(frame) || !tabs.add(line, frame)) return line.close(true);
        joined = true;
        line.send('{"type":"welcome"}');
      },
      end() {
        clearTimeout(timer);
        tabs.remove(line);
      },
    };
  }

  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    const { host = "", origin = "" } = request.headers;
    const allowed = LOOPBACK_ORIGIN.test(origin) || allowOrigins.includes(origin);
    if (!hosts.includes(host.toLowerCase()) || !allowed || request.url !== "/ws") {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, (ws: WebSocket) => {
      const { receive, end } = join({
        send: (text) => ws.send(text),
        close: (refused) => ws.close(refused ? REFUSED : 1001, refused ? "refused" : "closing"),
      });
      ws.on("message", (data, isBinary) => (isBinary ? ws.close(1003) : receive(String(data))));
      ws.on("close", end);
      ws.on("error", () => ws.terminate());
    });
  });

  // Programs

  async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const reply = (status: number, body?: unknown): void => {
      response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const { host = "", origin, authorization = "" } = request.headers;
    // A browser says where it comes from, and has no business here
    if (!hosts.includes(host.toLowerCase()) || origin !== undefined || request.headers["sec-fetch-site"]) return reply(403);
    if (!equal(authorization, `Bearer ${session.agentToken}`)) return reply(401);
    const route = `${request.method} ${request.url}`;
    if (route === "GET /health") return reply(200, { ok: true });
    if (route === "GET /tab") return stream(request, response);
    if (route !== "POST /rpc" && route !== "POST /tab") return reply(404);
    const text = await bodyOf(request);
    if (text === null) return reply(413);
    if (route === "POST /tab") {
      const channel = channels.get(String(request.headers["x-debugsy-channel"]));
      channel?.receive(text);
      return reply(channel ? 202 : 404);
    }
    const asked = parse(text);
    const id = typeof asked?.id === "number" || typeof asked?.id === "string" ? asked.id : null;
    const answer = typeof asked?.method === "string" ? await call(asked.method, asked.params) : failure(ERRORS.invalidRequest, "Not a JSON-RPC request");
    reply(200, { jsonrpc: "2.0", id, ...answer });
  }

  /** A page that comes through a development route: the route holds this stream open for it, and posts its frames */
  function stream(request: IncomingMessage, response: ServerResponse): void {
    const channel = String(request.headers["x-debugsy-channel"]);
    if (!/^[\da-f]{32}$/.test(channel) || channels.has(channel)) {
      response.writeHead(400).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
    response.write(":\n\n");
    const heartbeat = setInterval(() => response.write(":\n\n"), HEARTBEAT_MS);
    /** At once, not when the socket is done: nothing may be written after the end, nor received after a refusal */
    const leave = (): void => {
      clearInterval(heartbeat);
      // The name may be another stream's by the time this one's socket closes
      if (channels.get(channel) === entry) channels.delete(channel);
    };
    const { receive, end } = join({
      // JSON has no line breaks
      send: (text) => {
        if (!response.writableEnded) response.write(`data: ${text}\n\n`);
      },
      close: (refused) => {
        leave();
        if (!response.writableEnded) response.end(refused ? "event: refused\ndata: 4003\n\n" : undefined);
      },
    });
    const entry = { receive };
    channels.set(channel, entry);
    response.on("close", () => {
      leave();
      end();
    });
  }

  // Tools

  function listTabs(params: Record<string, unknown>): Reply {
    const list = tabs.list();
    const cap = typeof params.maxBytes === "number" ? Math.min(params.maxBytes, MAX_BYTES) : MAX_BYTES;
    const hint =
      "No tab is connected. The page has to call enableAgent() from @n-uf/debugsy/agent and know this broker, by debugsyVite({ agentBridge: true }) or by its bridgeUrl; without a nonce a developer enters pairingCode in the debugsy panel's Agent drawer.";
    for (let count = list.length; ; count--) {
      const result = {
        tabs: list.slice(0, count),
        ...(count < list.length && { truncated: true }),
        ...(list.length === 0 && { hint }),
        pairingCode: session.pairingCode,
      };
      if (count === 0 || Buffer.byteLength(JSON.stringify(result)) <= cap) return { result };
    }
  }

  async function call(method: string, params: unknown = {}): Promise<Reply> {
    if (method !== LIST_TOOLS && !partsOf(method)) return failure(ERRORS.unknownMethod, "Unknown tool");
    if (!isRecord(params)) return failure(ERRORS.invalidParams, "The parameters must be an object");
    if (method === "debugsy_tabs") return listTabs(params);
    const { tabId, ...rest } = params;
    if (tabId !== undefined && typeof tabId !== "string") return failure(ERRORS.invalidParams, '"tabId" must be a string');
    const asked = typeof rest.timeoutMs === "number" ? rest.timeoutMs : 5000;
    const waits = Math.min(MAX_WAIT_MS, Math.max(0, asked));
    if (method === LIST_TOOLS) return listTools(tabId, rest.since, waits);
    // How long one of debugsy's may take is in the question; another library says it with the tool
    return tabs.ask(tabId, method, rest, (own) => ANSWER_MS + (own ?? (method === "debugsy_wait" ? waits : 0)));
  }

  /** With `since`, waits until there is another list than that one, so that nobody has to ask again and again */
  async function listTools(tabId: string | undefined, since: unknown, timeoutMs: number): Promise<Reply> {
    // Another broker's numbers mean nothing here
    const revision = (): string => `${session.port}-${session.createdAt}-${tabs.revision}`;
    if (since === revision()) await tabs.changed(timeoutMs);
    const tools = tabs.tools().filter((tool) => tabId === undefined || tool.tabs.includes(tabId));
    return { result: { revision: revision(), tools } };
  }

  let closing: Promise<void> | undefined;
  return {
    get session() {
      return session;
    },
    sessionFile,
    tabs: () => tabs.list(),
    call,
    close: () =>
      (closing ??= new Promise((resolve) => {
        process.off("exit", forget);
        forget();
        tabs.close();
        for (const ws of sockets.clients) ws.terminate();
        server.close(() => resolve());
        server.closeAllConnections();
      })),
  };
}
