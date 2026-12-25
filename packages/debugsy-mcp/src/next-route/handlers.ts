/**
 * A way to the broker through the app's own origin, for one whose content security policy says `connect-src 'self'`.
 * Next.js gives an app no hold of its server's WebSocket upgrades, so the page listens to an event stream (GET) and
 * posts its frames (POST). In `app/api/debugsy/route.ts`:
 *
 *     export const { GET, POST } = createDebugsyDevHandlers();
 *
 * and in the app `enableAgent({ bridgeUrl: "/api/debugsy" })`.
 *
 * The route has the broker's `agentToken`, which is what lets it open a line there. It never tells the page: that
 * has to prove itself to the broker as over a WebSocket, by its nonce or the pairing code.
 *
 * It passes frames on without a look inside, so those of every version get through: `hello` with or without
 * namespaces, `tools_changed`, answers. Two POSTs may overtake each other, which is why lists of tools are numbered.
 */
import { type BrokerSession, readSessions } from "../broker/session";

export interface DevRouteOptions {
  /** One exact origin besides this machine's */
  readonly allowOrigin?: string;
}

export interface DebugsyDevHandlers {
  GET(request: Request): Promise<Response>;
  POST(request: Request): Promise<Response>;
}

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z\d-]+(\.[a-z\d-]+)*\.localhost)(:\d+)?$/i;
const CHANNEL = /^[\da-f]{32}$/;
const MAX_FRAME = 1024 * 1024;

const refuse = (status: number): Response => new Response(null, { status, headers: { "cache-control": "no-store" } });

/** From a page of this very app, on this machine or at the one origin that was allowed */
function isOwnPage({ headers, method }: Request, allowOrigin?: string): boolean {
  const host = headers.get("host") ?? "";
  const origin = headers.get("origin");
  const isAllowed = !!allowOrigin && allowOrigin.replace(/^https?:\/\//, "") === host;
  if (!isAllowed && !LOOPBACK_HOST.test(host)) return false;
  // Browsers leave the origin out of a GET to the page's own, and say so in the other header
  if (origin === null) return method === "GET" && headers.get("sec-fetch-site") === "same-origin";
  return isAllowed ? origin === allowOrigin : origin === `http://${host}` || origin === `https://${host}`;
}

/** Asks the brokers in turn: one may have crashed, and a channel is known to one only */
async function forward(channel: string, init: RequestInit): Promise<Response | null> {
  const ask = ({ port, agentToken }: BrokerSession): Promise<Response> =>
    fetch(`http://127.0.0.1:${port}/tab`, {
      ...init,
      cache: "no-store",
      headers: { authorization: `Bearer ${agentToken}`, "x-debugsy-channel": channel },
    });
  for (const session of readSessions()) {
    const response = await ask(session).catch(() => null);
    if (response?.ok) return response;
    await response?.body?.cancel();
  }
  return null;
}

export function createDebugsyDevHandlers({ allowOrigin }: DevRouteOptions = {}): DebugsyDevHandlers {
  /** What to answer at once, if anything. Outside development the route isn't there. */
  const stop = (request: Request, channel: string): Response | null => {
    if (process.env.NODE_ENV !== "development") return refuse(404);
    if (!isOwnPage(request, allowOrigin)) return refuse(403);
    return CHANNEL.test(channel) ? null : refuse(400);
  };
  return {
    async GET(request) {
      // An EventSource can send no header. The channel is no credential: a page still has to prove itself on it.
      const channel = new URL(request.url).searchParams.get("channel") ?? "";
      const stopped = stop(request, channel);
      if (stopped) return stopped;
      const upstream = await forward(channel, { signal: request.signal });
      if (!upstream) return refuse(503);
      const headers = { "content-type": "text/event-stream", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" };
      return new Response(upstream.body, { headers });
    },
    async POST(request) {
      const channel = request.headers.get("x-debugsy-channel") ?? "";
      const stopped = stop(request, channel);
      if (stopped) return stopped;
      const body = await request.text();
      if (body.length > MAX_FRAME) return refuse(413);
      return refuse((await forward(channel, { method: "POST", body })) ? 202 : 503);
    },
  };
}
