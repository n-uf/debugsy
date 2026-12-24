import type { DebugEvent } from "../core/types";

/** The last `count` events by `seq`, in the order they came in: a list may run either way */
export function newestOf(events: readonly DebugEvent[], count: number): readonly DebugEvent[] {
  const newestFirst = events.length > 1 && events[0]!.seq > events[events.length - 1]!.seq;
  return newestFirst ? events.slice(0, count) : events.slice(Math.max(0, events.length - count));
}
