import { currentStore } from "../core/store";
import type { DebugsyStore, ReactFields } from "../core/types";

export type ReactStore = DebugsyStore & ReactFields;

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
      highlight: true,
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
