import type { DepsStore } from "../inspect/deps-control";
import { currentStore } from "../kernel/page";
import type { DebugsyStore, ReactFields } from "../kernel/types";
import type { HighlightRuntime } from "./highlight";

export { FILTERED_TAG, putBounded } from "../inspect/shared";

/**
 * Fields of the store itself and no slice: a v2 copy of debugsy on the page, and the agent tools, find them there by
 * these names. The settings of `configureDeps` and the labels are each made by their own module when first needed.
 */
export type ReactStore = DepsStore & ReactFields & { labels?: HighlightRuntime };

export const HIGHLIGHT_KEY = "debugsy:highlight";

/** Whether the store may use the page's storage, for a setting of its own */
export const usesStorage = (s: DebugsyStore): boolean => typeof window !== "undefined" && s.config.persistKey !== false;

/** On, unless it was turned off on an earlier visit */
function savedHighlight(s: DebugsyStore): boolean {
  try {
    return !usesStorage(s) || localStorage.getItem(HIGHLIGHT_KEY) !== "0";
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
      // `errors.ts` makes these two by itself: a live site that only reports errors needs none of the others
      warningGroups: s.warningGroups ?? new Map(),
      seenErrors: s.seenErrors ?? new WeakSet(),
      internalRoots: new WeakSet(),
      mountTimes: new Map(),
      nextInstance: 1,
      highlight: process.env.NODE_ENV === "production" || savedHighlight(s),
      flashes: new Map(),
      commitObservers: new Set(),
    };
    Object.assign(s, fields);
  }
  return s as ReactStore;
}

export const MAX_TRACKERS = 500;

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
