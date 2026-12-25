import type { DebugEvent } from "../kernel/types";

/** On a render event from which the level or the filter of `configureDeps` left changes out */
export const FILTERED_TAG = "filtered";

/** On render events that an agent's watch recorded, to tell them from a hook's own in the same component */
export const WATCH_TAG = "agent-watch";

/** What `system:errors` and `system:react` hold, and whatever the app logged as an error */
export const isError = (event: DebugEvent): boolean =>
  event.kind === "error" || event.level === "error" || event.level === "critical";

/** Adds to a bounded Map as its newest entry; the oldest go first */
export function putBounded<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  for (const oldest of map.keys()) {
    if (map.size <= max) break;
    map.delete(oldest);
  }
}
