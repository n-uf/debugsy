/** An agent's side of the broker: joins the one that runs, or, when asked to, runs one until another is needed. */
import { ERRORS, failure, isRecord, type Reply } from "../protocol";
import { type Broker, type BrokerOptions, startBroker } from "./broker";
import { type BrokerSession, readSessions } from "./session";

const HEALTH_MS = 1000;

export interface BrokerLink {
  /** Finds or starts a broker now, so that pages can connect before the first question */
  ready(): Promise<void>;
  /** Never rejects. `signal` lets go of a question that waits. */
  call(method: string, params?: unknown, signal?: AbortSignal): Promise<Reply>;
  /** Stops the broker if this link started it */
  close(): Promise<void>;
}

const request = (session: BrokerSession, path: string, init: RequestInit = {}): Promise<Response> =>
  fetch(`http://127.0.0.1:${session.port}${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${session.agentToken}` } });

/** The oldest broker that answers. A process may have died and left its number to another. */
export async function findBroker(dir?: string): Promise<BrokerSession | null> {
  for (const session of readSessions(dir)) {
    try {
      if ((await request(session, "/health", { signal: AbortSignal.timeout(HEALTH_MS) })).ok) return session;
    } catch {
      // that one is gone
    }
  }
  return null;
}

/** With `start: false` it only joins a broker that is there */
export function linkToBroker({ start = true, ...options }: BrokerOptions & { readonly start?: boolean } = {}): BrokerLink {
  type Way = { own: Broker } | { session: BrokerSession } | null;
  let way: Promise<Way> | undefined;
  let closed = false;

  const find = async (): Promise<Way> => {
    const running = await findBroker(options.sessionsDir);
    if (running) return { session: running };
    if (!start || closed) return null;
    const own = await startBroker(options);
    // Two may start at once. Both then see the same oldest one, and the other makes way.
    const first = await findBroker(options.sessionsDir);
    if (!first || first.port === own.session.port) return { own };
    await own.close();
    return { session: first };
  };
  const look = (): Promise<Way> => {
    const found = (way ??= find());
    // A failure isn't kept: the next question tries again
    found.catch(() => (way = undefined));
    return found;
  };

  const ask = async (session: BrokerSession, method: string, params: unknown, signal?: AbortSignal): Promise<Reply> => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
    const response = await request(session, "/rpc", { method: "POST", headers: { "content-type": "application/json" }, body, signal });
    const answer: unknown = await response.json();
    if (!response.ok || !isRecord(answer) || !("result" in answer || "error" in answer)) throw new Error("Not a broker's answer");
    return answer as unknown as Reply;
  };

  return {
    ready: async () => void (await look()),
    async call(method, params, signal) {
      try {
        for (let attempt = 0; attempt < 2 && !signal?.aborted; attempt++) {
          const found = await look();
          if (!found) {
            way = undefined;
            return failure(ERRORS.noTab, "No broker is running. Start one with `debugsy serve` or an agent's debugsy-mcp server");
          }
          if ("own" in found) return await found.own.call(method, params);
          try {
            return await ask(found.session, method, params, signal);
          } catch {
            // It has stopped: look again. Or it was let go of, and is there for the next question.
            if (!signal?.aborted) way = undefined;
          }
        }
        return failure(ERRORS.internal, "The broker went away");
      } catch (error) {
        return failure(ERRORS.internal, `No broker could be started: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    },
    async close() {
      closed = true;
      const found = await way?.catch(() => null);
      if (found && "own" in found) await found.own.close();
    },
  };
}
