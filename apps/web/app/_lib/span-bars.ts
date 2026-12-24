/** Recorded spans as the bars a card draws: the demos' small version of the panel's timeline. */

import type { DebugEvent, SpanEvent } from "@n-uf/debugsy";

export interface Bar {
  readonly name: string;
  readonly from: number;
  readonly took: number;
}

/** By start; of two that start together, the longer first: a parent above its child */
export const inTimeOrder = (a: Bar, b: Bar): number => a.from - b.from || b.took - a.took;

/** The ended spans of one trace */
export function spanBars(events: readonly DebugEvent[], traceId: string): Bar[] {
  return events
    .filter((e): e is SpanEvent => e.kind === "span" && e.traceId === traceId)
    .map((e) => ({ name: e.message, from: e.monoMs - e.durationMs, took: e.durationMs }))
    .sort(inTimeOrder);
}
