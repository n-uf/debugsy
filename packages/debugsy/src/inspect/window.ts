/** A stretch of a log, and whether all of it is still there */
import type { DebugEvent, MarkStamp, RuntimeSnapshot } from "../kernel/types";

/**
 * Why a window can't be trusted to hold all that happened in it.
 * - `mark-missing`: no such mark among the last 32
 * - `mark-order`: the window ends before it starts, or right there
 * - `boot-changed`: the page was loaded again since the marks were made
 * - `cleared`: the log was cleared after the window's start
 * - `evicted`: the log has had to drop events since the window's start, or the start itself
 * - `gap`: events are missing from the list, whoever took them out: a filter, a cursor, a file with invalid lines
 * - `stopped`: the log is stopped, and nobody knows what it would have recorded
 */
export type IncompleteReason = "mark-missing" | "mark-order" | "boot-changed" | "cleared" | "evicted" | "gap" | "stopped";

export interface SnapshotWindow {
  /** The window starts after this mark. Default the page's load */
  readonly fromMarkId?: string;
  /** And ends with this one. Default the last event */
  readonly toMarkId?: string;
  /**
   * The snapshot's `bootEpoch` when the marks were made. A page counts its marks from the start again when it reloads,
   * so without this a mark of the new page can pass for one of the old
   */
  readonly bootEpoch?: string;
}

export interface LogWindow {
  readonly events: readonly DebugEvent[];
  /** Empty: every event of the window is here */
  readonly reasons: readonly IncompleteReason[];
  readonly from?: MarkStamp;
  readonly to?: MarkStamp;
}

/** Whether these are the events after one `seq` up to another, each of them. Every event has the next `seq`. */
export const isWhole = (events: readonly DebugEvent[], after: number, until: number): boolean =>
  events.length === until - after && events.every(({ seq }, i) => seq === after + 1 + i);

export function windowOf(log: RuntimeSnapshot, { fromMarkId, toMarkId, bootEpoch }: SnapshotWindow = {}): LogWindow {
  const { events, clearedBeforeSeq, oldestSeq } = log;
  if (bootEpoch !== undefined && bootEpoch !== log.bootEpoch) return { events: [], reasons: ["boot-changed"] };
  const stampOf = (id: string | undefined): MarkStamp | undefined => log.marks?.find(({ markId }) => markId === id);
  const [from, to] = [stampOf(fromMarkId), stampOf(toMarkId)];
  if ((fromMarkId !== undefined && !from) || (toMarkId !== undefined && !to)) {
    return { events: [], reasons: ["mark-missing"], from, to };
  }
  const after = from?.seq ?? 0;
  // A file may say anything of itself: its events count too
  const until = to?.seq ?? Math.max(log.nextSeq - 1, events.at(-1)?.seq ?? 0);
  if (to && until <= after) return { events: [], reasons: ["mark-order"], from, to };

  const inside = events.filter(({ seq }) => seq > after && seq <= until);
  const reasons: IncompleteReason[] = [];
  // Nothing has a `seq` below 1, so a log that was cleared or starts there has lost nothing
  const start = Math.max(1, after);
  if (clearedBeforeSeq > start) reasons.push("cleared");
  if (oldestSeq > Math.max(start, clearedBeforeSeq || 0)) reasons.push("evicted");
  // Where one of the two is missing no comparison holds, and that must not pass for a log that has lost nothing
  const isKnown = Number.isFinite(clearedBeforeSeq) && Number.isFinite(oldestSeq);
  if (!isKnown || (reasons.length === 0 && !isWhole(inside, after, until))) reasons.push("gap");
  if (log.stopped && !to) reasons.push("stopped");
  return { events: inside, reasons, from, to };
}
