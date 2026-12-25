import { currentStore } from "../kernel/page";
import { deliver, enqueue } from "../kernel/store";
import type { CollectorRuntime, DebugCollector, DebugEvent, DebugsyInstance, DebugsyStore } from "../kernel/types";

/**
 * A collector listens to the store twice: as a sink, for the events, and as a subscriber, for the end of a burst. The
 * list by id is what lets a later one, of any copy of debugsy, take the place of an earlier one. A v2 copy knows the
 * list only: it neither calls `remove` on the one it replaces nor makes one for its own.
 */
export function collect(s: DebugsyStore, collector: DebugCollector): () => void {
  const { collectors, subscribers } = s;
  const { id } = collector;
  const sinks = (s.sinks ??= new Set());
  const unlisten = (): void => {
    sinks.delete(sink);
    subscribers.delete(flush);
  };
  /** Whether it is still the one with its id. One replaced by a v2 copy finds out here, and stops listening. */
  const isCurrent = (): boolean => {
    if (collectors.get(id) === runtime) return true;
    unlisten();
    return false;
  };
  const runtime: CollectorRuntime = {
    collector,
    queue: [],
    remove() {
      deliver(runtime);
      unlisten();
      // A later collector with the same id has replaced this one
      if (collectors.get(id) === runtime) collectors.delete(id);
    },
  };
  const sink = (event: DebugEvent): void => {
    if (isCurrent()) enqueue(runtime, event);
  };
  const flush = (): void => {
    if (isCurrent() && !runtime.timer) deliver(runtime);
  };
  const known = collectors.get(id);
  if (known?.remove) known.remove();
  // A v2 copy's gets the last of its events as well
  else if (known) deliver(known);
  collectors.set(id, runtime);
  sinks.add(sink);
  subscribers.add(flush);
  return runtime.remove!;
}

/** Sends redacted events somewhere. Returns the call that removes it, after a last batch. */
export const addCollector: DebugsyInstance["addCollector"] = (collector) => collect(currentStore(), collector);
