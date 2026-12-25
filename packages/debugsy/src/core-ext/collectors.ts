import { guard } from "../kernel/env";
import { matches } from "../kernel/glob";
import { currentStore } from "../kernel/page";
import { LEVELS } from "../kernel/store";
import type { CollectorRuntime, DebugCollector, DebugEvent, DebugsyInstance, DebugsyStore } from "../kernel/types";

/** A slow collector's batch goes out early at this size */
const MAX_BATCH = 999;

function enqueue(runtime: CollectorRuntime, event: DebugEvent): void {
  const { minLevel, points, flushIntervalMs } = runtime.collector;
  if (
    runtime.busy ||
    LEVELS.indexOf(event.level) < LEVELS.indexOf(minLevel!) ||
    (points && !points.some((p) => matches(p, event.point)))
  ) {
    return;
  }
  if (runtime.queue.push(event) > MAX_BATCH) deliver(runtime);
  else if (flushIntervalMs) runtime.timer ??= setTimeout(() => deliver(runtime), flushIntervalMs);
}

function deliver(runtime: CollectorRuntime): void {
  runtime.timer = void clearTimeout(runtime.timer);
  const batch = runtime.queue;
  if (!batch.length) return;
  runtime.queue = [];
  runtime.busy = true;
  void guard(() => runtime.collector.onBatch(batch));
  runtime.busy = false;
}

/**
 * A collector listens to the store twice: as a sink, for the events, and as a subscriber, for the end of a burst. The
 * list by id is what lets a later one, of any copy of debugsy, take the place of an earlier one.
 */
export function collect(s: DebugsyStore, collector: DebugCollector): () => void {
  const { collectors, subscribers } = s;
  const sinks = (s.sinks ??= new Set());
  const runtime: CollectorRuntime = {
    collector,
    queue: [],
    remove() {
      deliver(runtime);
      sinks.delete(sink);
      subscribers.delete(flush);
      // A later collector with the same id has replaced this one
      if (collectors.get(collector.id) === runtime) collectors.delete(collector.id);
    },
  };
  const sink = (event: DebugEvent): void => enqueue(runtime, event);
  const flush = (): void => {
    if (!runtime.timer) deliver(runtime);
  };
  collectors.get(collector.id)?.remove?.();
  collectors.set(collector.id, runtime);
  sinks.add(sink);
  subscribers.add(flush);
  return runtime.remove!;
}

/** Sends redacted events somewhere. Returns the call that removes it, after a last batch. */
export const addCollector: DebugsyInstance["addCollector"] = (collector) => collect(currentStore(), collector);
