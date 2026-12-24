import { currentStore } from "../core/store";
import type { DebugsyStore, ReactFields } from "../core/types";
import type { DepsRuntime } from "./deps-control";
import type { HighlightRuntime } from "./highlight";

/** On a render event from which the level or the filter of `configureDeps` left changes out */
export const FILTERED_TAG = "filtered";

/** The last two are each made by their own module, when it first needs them */
export type ReactStore = DebugsyStore & ReactFields & { deps?: DepsRuntime; labels?: HighlightRuntime };

export const HIGHLIGHT_KEY = "debugsy:highlight";

/** Whether the store may use the page's storage, for a setting of its own */
export const usesStorage = (s: DebugsyStore): boolean => typeof window !== "undefined" && s.config.persistKey !== false;

/** On, unless it was turned off on an earlier visit */
function savedHighlight(s: DebugsyStore): boolean {
  try {
    return process.env.NODE_ENV === "production" || !usesStorage(s) || localStorage.getItem(HIGHLIGHT_KEY) !== "0";
  } catch {
    return true; // storage blocked
  }
}

/** The current store, with the fields `/react` keeps in it */
export function reactStore(): ReactStore {
  const s = currentStore();
  if (!s.componentTrackers) {
    const fields: ReactFields = {
      componentTrackers: new Map(),
      warningGroups: new Map(),
      internalRoots: new WeakSet(),
      mountTimes: new Map(),
      nextInstance: 1,
      highlight: savedHighlight(s),
      flashes: new Map(),
      seenErrors: new WeakSet(),
      commitObservers: new Set(),
    };
    Object.assign(s, fields);
  }
  return s as ReactStore;
}

export const MAX_TRACKERS = 500;
export const MAX_WARNING_GROUPS = 200;

/** Adds to a bounded Map as its newest entry; the oldest go first */
export function putBounded<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  for (const oldest of map.keys()) {
    if (map.size <= max) break;
    map.delete(oldest);
  }
}

/**
 * Notes a moment in a sliding window. Returns how many the window holds once that is `limit` or more, and starts it
 * over, so a long burst reports once per `limit` and not on every moment after.
 */
export function noteInWindow(times: number[], at: number, windowMs: number, limit: number): number {
  while (times.length > 0 && at - times[0]! >= windowMs) times.shift();
  const count = times.push(at);
  if (count < limit) return 0;
  times.length = 0;
  return count;
}

/** Per second, over the whole window: finite even when every moment is the same one */
export const ratePerSecond = (count: number, windowMs: number): number => (count * 1000) / Math.max(1, windowMs);
