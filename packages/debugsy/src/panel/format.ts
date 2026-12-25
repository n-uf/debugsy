/** Times and counts as text. Values as text are `../inspect/text`'s. */
import type { RuntimeSnapshot } from "../kernel/types";

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

/** `12:00:01`, by the reader's clock */
export function timeOf(ts: number): string {
  const at = new Date(ts);
  return [at.getHours(), at.getMinutes(), at.getSeconds()].map((n) => pad(n)).join(":");
}

/** `12:00:01.123` */
export const clockOf = (ts: number): string => `${timeOf(ts)}.${pad(new Date(ts).getMilliseconds(), 3)}`;

export function msOf(ms: number): string {
  if (ms >= 10_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${ms >= 100 ? Math.round(ms) : Number(ms.toFixed(1))} ms`;
}

export const unitOf = (count: number, one: string): string => (count === 1 ? one : `${one}s`);
export const counted = (count: number, one: string): string => `${count} ${unitOf(count, one)}`;

export const titled = (name: string): string => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

/** `12`, or `3 of 12` where a filter leaves some out */
export const countLabel = (shown: number, total: number): string => (shown === total ? String(total) : `${shown} of ${total}`);

/** The core counts evictions over the page's whole life; what a clear took is no loss to tell of */
export const evictedIn = ({ evictedCount, oldestSeq, clearedBeforeSeq }: RuntimeSnapshot): number =>
  clearedBeforeSeq > 0 ? Math.min(evictedCount, Math.max(0, oldestSeq - clearedBeforeSeq)) : evictedCount;

/** Logged since the snapshot on screen, or since a clear behind it */
export const queuedIn = (shown: RuntimeSnapshot, live: RuntimeSnapshot): string =>
  `+${Math.max(0, live.nextSeq - Math.max(shown.nextSeq, live.clearedBeforeSeq))}`;
