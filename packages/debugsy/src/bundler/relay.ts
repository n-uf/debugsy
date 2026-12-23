/**
 * `/_debugsy/ws` on the development server: passes a page's WebSocket on to the broker on this machine, so that a page
 * whose content security policy allows its own origin only can reach it, and a broker started later is found.
 *
 * The page proves itself with a nonce of the development server's own. The relay checks it in the first frame and puts
 * the broker's in its place, which no page ever sees. After that frame both directions are passed on untouched.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { connect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { type BrokerSession, readSessions } from "./sessions";

export const RELAY_PATH = "/_debugsy/ws";
const MAX_HELLO = 65_535;
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z\d.-]+\.localhost)(:\d+)?$/i;
const LOOPBACK_ADDRESS = /^(::1|(::ffff:)?127\.[\d.]+)$/;
/** An unmasked close frame with the code 4003 */
const REFUSED = Buffer.from([0x88, 0x02, 0x0f, 0xa3]);

export interface RelayOptions {
  readonly nonce: string;
  /** One exact origin besides this machine's */
  readonly allowOrigin?: string;
  readonly sessions?: () => BrokerSession[];
}

interface UpgradeServer {
  on(event: "upgrade", listener: (request: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
}

const refuse = (socket: Duplex, status: string): void => {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
};

/** The page is this very server's, asked for by a browser on this machine; or the one origin that was allowed */
function mayPass({ headers, socket }: IncomingMessage, allowOrigin?: string): boolean {
  const { host = "", origin = "" } = headers;
  if (allowOrigin && origin === allowOrigin) return true;
  return (
    LOOPBACK_ADDRESS.test(socket.remoteAddress ?? "") &&
    LOOPBACK_HOST.test(host) &&
    (origin === `http://${host}` || origin === `https://${host}`)
  );
}

function dial(port: number): Promise<Socket | null> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => resolve(socket)).once("error", () => resolve(null));
  });
}

/** A client's first frame out of what has come so far: null while it isn't whole, an error for anything but one text */
export function readFirstFrame(data: Buffer): { text: string; rest: Buffer } | null {
  if (data.length < 2) return null;
  if (data[0] !== 0x81 || !(data[1]! & 0x80)) throw new Error("Not a masked text frame");
  const short = data[1]! & 0x7f;
  if (short === 127) throw new Error("Too long");
  const start = short === 126 ? 4 : 2;
  if (data.length < start + 4) return null;
  const length = short === 126 ? data.readUInt16BE(2) : short;
  const body = start + 4;
  if (data.length < body + length) return null;
  const mask = data.subarray(start, body);
  const text = Buffer.from(data.subarray(body, body + length).map((byte, i) => byte ^ mask[i & 3]!)).toString("utf8");
  return { text, rest: data.subarray(body + length) };
}

export function writeFrame(text: string): Buffer {
  const body = Buffer.from(text);
  if (body.length > MAX_HELLO) throw new Error("Too long");
  const head = body.length < 126 ? Buffer.from([0x81, 0x80 | body.length]) : Buffer.from([0x81, 0xfe, body.length >> 8, body.length & 0xff]);
  const mask = randomBytes(4);
  return Buffer.concat([head, mask, body.map((byte, i) => byte ^ mask[i & 3]!)]);
}

export function equal(given: unknown, wanted: string): boolean {
  if (typeof given !== "string") return false;
  // In bytes: `timingSafeEqual` throws where those differ in number
  const [a, b] = [Buffer.from(given), Buffer.from(wanted)];
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The page's `hello` with the broker's nonce in place of this server's. A pairing code is the broker's own to judge. */
function translate(text: string, nonce: string, session: BrokerSession): string {
  const hello = JSON.parse(text) as { type?: unknown; browserNonce?: unknown; pairingCode?: unknown };
  if (hello.type !== "hello") throw new Error("Not a hello");
  if (hello.browserNonce === undefined && typeof hello.pairingCode === "string") return text;
  if (!equal(hello.browserNonce, nonce)) throw new Error("Wrong nonce");
  return JSON.stringify({ ...hello, browserNonce: session.browserNonce });
}

async function pass(request: IncomingMessage, page: Duplex, head: Buffer, options: RelayOptions): Promise<void> {
  const { key, version, origin } = {
    key: request.headers["sec-websocket-key"],
    version: request.headers["sec-websocket-version"],
    origin: request.headers.origin,
  };
  if (!key || !version) return refuse(page, "400 Bad Request");
  let broker: Socket | null = null;
  let session: BrokerSession | undefined;
  for (session of (options.sessions ?? readSessions)()) {
    broker = await dial(session.port);
    if (broker) break;
  }
  if (!broker || !session || page.destroyed) {
    broker?.destroy();
    return refuse(page, "503 Service Unavailable");
  }
  const line = broker;
  const found = session;
  line.on("error", () => page.destroy()).on("close", () => page.destroy());
  page.on("close", () => line.destroy());
  // No extensions: the first frame has to be readable
  line.write(
    `GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${found.port}\r\nOrigin: ${origin}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: ${version}\r\n\r\n`,
  );
  line.pipe(page);

  let waiting = Buffer.alloc(0);
  const onData = (chunk: Buffer): void => {
    waiting = Buffer.concat([waiting, chunk]);
    try {
      const frame = readFirstFrame(waiting);
      if (!frame) return;
      const hello = writeFrame(translate(frame.text, options.nonce, found));
      page.off("data", onData);
      line.write(Buffer.concat([hello, frame.rest]));
      page.pipe(line);
    } catch {
      page.off("data", onData);
      line.unpipe(page);
      page.end(REFUSED);
      line.destroy();
    }
  };
  page.on("data", onData);
  // What came along with the request may be the whole frame, with nothing to follow it
  if (head.length > 0) onData(head);
}

export function addRelay(server: UpgradeServer, options: RelayOptions): void {
  server.on("upgrade", (request, socket, head) => {
    const url = request.url ?? "";
    // Vite's own socket and the app's proxies are on this event too
    if (url !== RELAY_PATH && !url.startsWith(`${RELAY_PATH}?`)) return;
    socket.on("error", () => socket.destroy());
    if (url !== RELAY_PATH || !mayPass(request, options.allowOrigin)) return refuse(socket, "403 Forbidden");
    void pass(request, socket, head, options).catch(() => socket.destroy());
  });
}
