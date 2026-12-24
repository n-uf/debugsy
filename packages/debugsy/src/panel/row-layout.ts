/** Where the rows of a virtual list are. Rows go by their event's `seq`, never by index: indexes move on eviction. */

/** A closed row's height; the stylesheet has the same */
export const ROW_HEIGHT = 24;

export interface RowLayout {
  /** Ascending, or descending where the newest is at the top */
  readonly seqs: readonly number[];
  /** Top of each row, and one more: the end of the last */
  readonly tops: Float64Array;
  readonly total: number;
}

export function layoutRows(items: readonly { readonly seq: number }[], heights: ReadonlyMap<number, number>): RowLayout {
  const tops = new Float64Array(items.length + 1);
  items.forEach(({ seq }, i) => (tops[i + 1] = tops[i]! + (heights.get(seq) ?? ROW_HEIGHT)));
  return { seqs: items.map(({ seq }) => seq), tops, total: tops[items.length]! };
}

/** Without the rows before `first`, which were evicted; the same map where there are none */
export function pruneHeights(heights: ReadonlyMap<number, number>, first: number): ReadonlyMap<number, number> {
  const kept = [...heights].filter(([seq]) => seq >= first);
  return kept.length === heights.size ? heights : new Map(kept);
}

/** The last index whose value is at most `wanted`, or 0 */
function lastAtMost(values: ArrayLike<number>, length: number, wanted: number): number {
  let low = 0;
  let high = length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (values[middle]! <= wanted) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Whether the newest row is at the top */
const descends = (seqs: readonly number[]): boolean => seqs.length > 1 && seqs[0]! > seqs[seqs.length - 1]!;

/** The row at a height */
export const indexAt = ({ seqs, tops }: RowLayout, y: number): number => lastAtMost(tops, seqs.length, y);

export function indexOfSeq(layout: RowLayout, seq: number): number {
  const index = nearestIndex(layout, seq);
  return layout.seqs[index] === seq ? index : -1;
}

/** The row nearest to a `seq` that may be gone: the newest that isn't newer, else the oldest. The same row either way up. */
export function nearestIndex({ seqs }: RowLayout, seq: number): number {
  if (!descends(seqs)) return lastAtMost(seqs, seqs.length, seq);
  let low = 0;
  let high = seqs.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (seqs[middle]! <= seq) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** The scroll position that leaves the first visible row that is still there exactly where it was on screen */
export function anchoredScroll(before: RowLayout, after: RowLayout, scrollTop: number): number {
  /** Undefined where the row is gone */
  const keeping = (i: number): number | undefined => {
    const index = indexOfSeq(after, before.seqs[i]!);
    if (index < 0) return undefined;
    const offset = before.tops[i]! - scrollTop;
    const height = after.tops[index + 1]! - after.tops[index]!;
    // A row that closed while its top was out of sight comes back to the top edge
    return after.tops[index]! - (offset <= -height ? 0 : offset);
  };
  const first = indexAt(before, scrollTop);
  for (let i = first; i < before.seqs.length; i++) {
    const top = keeping(i);
    if (top !== undefined) return top;
  }
  // Newest first, eviction takes all that is below: then the row above has to do
  if (descends(before.seqs)) {
    for (let i = first - 1; i >= 0; i--) {
      const index = indexOfSeq(after, before.seqs[i]!);
      if (index >= 0) return after.tops[index]! + scrollTop - before.tops[i]!;
    }
  }
  return scrollTop;
}
