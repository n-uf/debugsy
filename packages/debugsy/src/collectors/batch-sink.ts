/**
 * `createBatchSink`: sends the log on, in batches, to where the app says. Nothing makes one by itself, and without a
 * `send` or a `url` it does nothing at all. It gets what every collector gets: redacted, frozen events.
 */
// Not the store's sinks by hand: only a collector also gets what a v2 copy of debugsy on the page logs
import { addCollector } from "../core-ext/collectors";
import { randomHex } from "../kernel/env";
import type { DebugEvent } from "../kernel/types";

/** What a browser keeps sending after its page is gone: 64 KB, with room to spare */
const KEEPALIVE_BYTES = 60_000;
/** What a request carries is UTF-8, which a string's `length` doesn't count */
const encoder = /* @__PURE__ */ new TextEncoder();
const bytesOf = (event: DebugEvent | undefined): number => encoder.encode(JSON.stringify(event)).byteLength;

export interface BatchSinkOptions {
  /** Delivers one batch. A throw or a rejection counts as a failure. Wins over `url` */
  readonly send?: (batch: readonly DebugEvent[]) => unknown;
  /** Gets each batch as a JSON array by `POST`, and by `sendBeacon` as the page goes away */
  readonly url?: string;
  /** Default 50 */
  readonly maxBatchSize?: number;
  /** How long a batch that isn't full waits; default 5000 */
  readonly flushIntervalMs?: number;
  /** Events that wait at most; the oldest go first. Default 500 */
  readonly maxQueueSize?: number;
  /** Tries after the first before a batch is given up; default 3 */
  readonly maxRetries?: number;
  /** The wait before the first retry, doubled for each one after; default 1000 */
  readonly retryDelayMs?: number;
  /** No wait is longer; default 30000 */
  readonly maxRetryDelayMs?: number;
}

export interface BatchSink {
  /** Sends what waits, now. Ends early at a batch that fails. */
  flush(): Promise<void>;
  /** Stops listening and drops what waits. `await flush()` first to send it. */
  dispose(): void;
}

/** `leaving`: the page is going, and may be gone before an answer comes */
type Transport = (batch: readonly DebugEvent[], leaving: boolean) => unknown;

const posts =
  (url: string): Transport =>
  async (batch, leaving) => {
    const body = JSON.stringify(batch);
    const blob = new Blob([body], { type: "application/json" });
    const fits = blob.size <= KEEPALIVE_BYTES;
    if (leaving && fits) {
      try {
        if (navigator.sendBeacon?.(url, blob)) return;
      } catch {
        // some browsers refuse a JSON beacon to another origin: `fetch` asks first
      }
    }
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: fits });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  };

/** Sends the log on in batches. Returns the calls that send now and that end it. */
export function createBatchSink(options: BatchSinkOptions): BatchSink {
  const { send, url, flushIntervalMs = 5000, maxRetries = 3, retryDelayMs = 1000, maxRetryDelayMs = 30_000 } = options;
  const maxQueue = Math.max(1, options.maxQueueSize ?? 500);
  const maxBatch = Math.max(1, Math.min(maxQueue, options.maxBatchSize ?? 50));
  const transport: Transport | undefined = send ? (batch) => send(batch) : url ? posts(url) : undefined;
  if (!transport) return { flush: () => Promise.resolve(), dispose: () => {} };

  const queue: DebugEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending: Promise<boolean> | null = null;
  let failures = 0;
  let disposed = false;

  const cap = (): void => {
    if (queue.length > maxQueue) queue.splice(0, queue.length - maxQueue);
  };
  const cancel = (): void => {
    clearTimeout(timer);
    timer = undefined;
  };
  /** The next batch off the queue; for a `url`, no bigger than a leaving page can send */
  const take = (): DebugEvent[] => {
    let count = 1;
    if (!send) {
      let bytes = bytesOf(queue[0]) + 2;
      while (count < maxBatch && count < queue.length && (bytes += bytesOf(queue[count]) + 1) <= KEEPALIVE_BYTES) count++;
    } else count = maxBatch;
    return queue.splice(0, count);
  };

  const deliver = async (batch: DebugEvent[], leaving: boolean): Promise<boolean> => {
    try {
      await transport(batch, leaving);
      failures = 0;
      return true;
    } catch {
      if (disposed) return false;
      // A page that is hidden may come back, so what didn't get out waits, and costs no retry
      if (leaving) failures ||= 1;
      else if (++failures > maxRetries) {
        failures = 0;
        return false;
      }
      queue.push(...batch);
      // Back in the order they were logged, so that the oldest still go first
      queue.sort((a, b) => a.seq - b.seq);
      cap();
      return false;
    }
  };

  const next = (): Promise<boolean> => {
    if (sending) return sending;
    cancel();
    if (disposed || queue.length === 0) return Promise.resolve(true);
    sending = deliver(take(), false).then((sent) => {
      sending = null;
      schedule();
      return sent;
    });
    return sending;
  };

  const later = (ms: number): void => {
    timer ??= setTimeout(() => {
      timer = undefined;
      void next();
    }, ms);
  };
  function schedule(): void {
    if (disposed || sending || queue.length === 0) return;
    if (failures) later(Math.min(retryDelayMs * 2 ** (failures - 1), maxRetryDelayMs));
    else if (queue.length >= maxBatch) void next();
    else later(flushIntervalMs);
  }

  const remove = addCollector({
    // Unlike any other sink's, also one of another copy of debugsy
    id: `batch-sink:${randomHex(4)}`,
    onBatch(events) {
      if (disposed) return;
      queue.push(...events);
      cap();
      schedule();
    },
  });

  /** All that waits, at once: nothing can be awaited in a page that is going */
  const leave = (): void => {
    cancel();
    const batches: DebugEvent[][] = [];
    while (!disposed && queue.length > 0) batches.push(take());
    for (const batch of batches) void deliver(batch, true).then(schedule);
  };
  const onVisibility = (): void => {
    if (document.visibilityState === "hidden") leave();
  };
  const page = typeof window !== "undefined" && typeof document !== "undefined";
  if (page) {
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", onVisibility);
  }

  return {
    async flush() {
      // What was logged just now reaches the queue first
      await null;
      // As many rounds as there are events at most, so that a busy log can't hold it for ever
      for (let rounds = queue.length; rounds >= 0 && (sending || queue.length > 0); rounds--) {
        if (!(await next())) break;
      }
    },
    dispose() {
      disposed = true;
      cancel();
      remove();
      queue.length = 0;
      if (page) {
        window.removeEventListener("pagehide", leave);
        document.removeEventListener("visibilitychange", onVisibility);
      }
    },
  };
}
