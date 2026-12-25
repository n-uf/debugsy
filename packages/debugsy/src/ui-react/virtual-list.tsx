/**
 * A list that only makes the rows in sight. Rows are measured, may have any height and are known by a key of their
 * own, never by index: when one opens, or others come and go around it, what's on screen stays where it is. It can
 * follow the end where new items come in.
 */
import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type UIEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { type Tone, Word } from "./shell";

const OVERSCAN = 8;
/** Less is the browser's rounding */
const SAME_PX = 0.05;

export type RowKey = string | number;

const NO_HEIGHTS: ReadonlyMap<RowKey, number> = /* @__PURE__ */ new Map();
const NONE_OPEN: ReadonlySet<RowKey> = /* @__PURE__ */ new Set();

interface RowLayout {
  readonly keys: readonly RowKey[];
  readonly index: ReadonlyMap<RowKey, number>;
  /** Top of each row, and one more: the end of the last */
  readonly tops: Float64Array;
  readonly total: number;
}

function layoutRows(keys: readonly RowKey[], index: ReadonlyMap<RowKey, number>, heights: ReadonlyMap<RowKey, number>, rowHeight: number): RowLayout {
  const tops = new Float64Array(keys.length + 1);
  keys.forEach((key, i) => (tops[i + 1] = tops[i]! + (heights.get(key) ?? rowHeight)));
  return { keys, index, tops, total: tops[keys.length]! };
}

/** The row at a height: the last whose top is at most that, or 0 */
function indexAt({ keys, tops }: RowLayout, y: number): number {
  let low = 0;
  let high = Math.max(0, keys.length - 1);
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (tops[middle]! <= y) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** The nearest row to `from` of an earlier layout that is still there, itself first, then those after it: where it is now */
function survivor(before: RowLayout, after: RowLayout, from: number): { readonly was: number; readonly is: number } | null {
  for (let i = from; i < before.keys.length; i++) {
    const is = after.index.get(before.keys[i]!);
    if (is !== undefined) return { was: i, is };
  }
  for (let i = from - 1; i >= 0; i--) {
    const is = after.index.get(before.keys[i]!);
    if (is !== undefined) return { was: i, is };
  }
  return null;
}

/** The scroll position that leaves the first visible row that is still there exactly where it was on screen */
function anchoredScroll(before: RowLayout, after: RowLayout, scrollTop: number): number {
  const first = indexAt(before, scrollTop);
  const row = survivor(before, after, first);
  if (!row) return scrollTop;
  const offset = before.tops[row.was]! - scrollTop;
  const height = after.tops[row.is + 1]! - after.tops[row.is]!;
  // A row that closed while its top was out of sight comes back to the top edge
  return after.tops[row.is]! - (row.was === first && offset <= -height ? 0 : offset);
}

export interface VirtualListHandle {
  /** Scrolls by so many px to keep the rows in place, where something beside the list took its room or gave it back */
  shift(delta: number): void;
}

export interface VirtualListProps<T> {
  /** From top to bottom */
  readonly items: readonly T[];
  /** What each is known by, for as long as it lives: a sequence number, an id. Keep the function the same. */
  getKey(item: T): RowKey;
  readonly label: string;
  /** Px of a row until it is measured, and the least it has. Default 24 */
  readonly rowHeight?: number;
  /** Where new items come in. At that end the list stays there; scrolled away, it stays put. Default neither */
  readonly follow?: "start" | "end";
  readonly expanded?: ReadonlySet<RowKey>;
  /** For whoever shows another way back to the newest row. Default false */
  readonly hideLatestButton?: boolean;
  /** The element that scrolls */
  readonly scrollerRef?: RefObject<HTMLDivElement | null>;
  readonly handleRef?: RefObject<VirtualListHandle | null>;
  /** Tints a row */
  tone?(item: T): Tone | undefined;
  /** Hears of the reader's scrolls, and not of those the list makes itself to keep its rows in place */
  onScrollEvent?(event: UIEvent<HTMLDivElement>): void;
  /** By a click on what is marked `data-row-head` in a row, or the keyboard */
  onExpand?(key: RowKey, open: boolean): void;
  /** `c` on a row */
  onCopy?(item: T): void;
  children(item: T, open: boolean): ReactNode;
}

export function VirtualList<T>(props: VirtualListProps<T>): ReactElement {
  const { items, getKey, label, rowHeight = 24, follow, expanded = NONE_OPEN, hideLatestButton = false } = props;
  const { tone, onScrollEvent, onExpand, onCopy, children } = props;
  const scroller = useRef<HTMLDivElement>(null);
  useImperativeHandle<HTMLDivElement | null, HTMLDivElement | null>(props.scrollerRef, () => scroller.current, []);
  /** Of the rows that aren't `rowHeight` */
  const [heights, setHeights] = useState(NO_HEIGHTS);
  const [view, setView] = useState({ top: 0, height: 0 });
  const [active, setActive] = useState<RowKey | null>(null);
  const [follows, setFollows] = useState(!!follow);
  const { keys, index } = useMemo(() => {
    const all = items.map(getKey);
    return { keys: all, index: new Map(all.map((key, i) => [key, i])) };
  }, [items, getKey]);
  const layout = useMemo(() => layoutRows(keys, index, heights, rowHeight), [keys, index, heights, rowHeight]);
  /** The layout and position on screen, and what to do after the next commit */
  const now = useRef<{
    layout: RowLayout | null;
    top: number;
    pinned: boolean;
    focused: boolean;
    refocus: boolean;
    /** Where the list has put itself. The scroll event that tells of it is still to come. */
    placed: number | null;
  }>({ layout: null, top: 0, pinned: !!follow, focused: false, refocus: false, placed: null });

  const look = useCallback((): void => {
    const el = scroller.current;
    if (!el) return;
    const top = el.scrollTop;
    const height = el.clientHeight;
    setView((old) => (old.top === top && old.height === height ? old : { top, height }));
    setFollows(now.current.pinned);
  }, []);
  useImperativeHandle(
    props.handleRef,
    () => ({
      shift(delta) {
        const el = scroller.current;
        if (!el) return;
        const before = el.scrollTop;
        el.scrollTop = before + delta;
        now.current.top = el.scrollTop;
        // Where it couldn't move, no scroll event comes
        if (el.scrollTop !== before) now.current.placed = el.scrollTop;
        look();
      },
    }),
    [look],
  );

  /**
   * Notes the rows on screen whose height isn't the known one, and forgets those that are gone: at a zoom where no row
   * has the nominal height, every row that ever was in sight would stay noted
   */
  const measure = useCallback(
    (shown: RowLayout): void => {
      const rows = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-index]") ?? [])];
      const sizes = rows.map((row) => [shown.keys[Number(row.dataset.index)], row.getBoundingClientRect().height] as const);
      setHeights((old) => {
        const next = new Map([...old].filter(([key]) => shown.index.has(key)));
        let changed = next.size !== old.size;
        for (const [key, height] of sizes) {
          if (key === undefined || height <= 0 || Math.abs((next.get(key) ?? rowHeight) - height) <= SAME_PX) continue;
          if (Math.abs(height - rowHeight) > SAME_PX) next.set(key, height);
          else next.delete(key);
          changed = true;
        }
        return changed ? next : old;
      });
    },
    [rowHeight],
  );

  // Whoever opens a row reads it: the list stops following, however it was opened
  const wasExpanded = useRef(expanded);
  useLayoutEffect(() => {
    if ([...expanded].some((key) => !wasExpanded.current.has(key))) now.current.pinned = false;
    wasExpanded.current = expanded;
  }, [expanded]);

  // Before the browser paints: first the heights, and with a new layout the position that keeps the rows in place
  useLayoutEffect(() => measure(layout));
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const at = now.current;
    const max = Math.max(0, layout.total - el.clientHeight);
    // A list that got shorter was already pushed up by the browser: then the last known position is the true one
    const pushed = el.scrollTop >= el.scrollHeight - el.clientHeight - 1;
    const top = pushed ? Math.max(el.scrollTop, at.top) : el.scrollTop;
    const next = at.pinned ? (follow === "end" ? max : 0) : at.layout ? Math.min(max, Math.max(0, anchoredScroll(at.layout, layout, top))) : top;
    const moves = Math.abs(el.scrollTop - next) > 0.01;
    if (moves) el.scrollTop = next;
    const placed = moves || (pushed && el.scrollTop < at.top) ? el.scrollTop : at.placed;
    // At the start a row that has just opened leaves the position as it is: only a scroll says that it follows again
    now.current = { ...at, layout, top: next, pinned: follow === "end" ? next >= max - 1 : at.pinned && !!follow, placed };
    look();
  }, [layout, look, follow]);

  // One observer for the list and all its rows, for whatever changes size outside a render of this component
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    if (typeof ResizeObserver !== "function" || !scroller.current) return;
    const watch = new ResizeObserver(() =>
      flushSync(() => {
        if (now.current.layout) measure(now.current.layout);
        look();
      }),
    );
    watch.observe(scroller.current);
    observer.current = watch;
    return () => {
      watch.disconnect();
      observer.current = null;
    };
  }, [measure, look]);
  /**
   * The browser reports a loop error, which would look like one of the page's, when the observer's own callback adds a
   * row to it or takes an observed one off the page. So a row is added later, and dropped in the commit that removes it.
   */
  const watchRow = useCallback((row: HTMLElement | null) => {
    if (!row) return;
    const timer = setTimeout(() => observer.current?.observe(row));
    return () => {
      clearTimeout(timer);
      observer.current?.unobserve(row);
    };
  }, []);

  // Where the row with the focus is gone, the nearest one takes over
  const activeIndex = active === null ? -1 : (index.get(active) ?? -1);
  const lastLayout = useRef(layout);
  useLayoutEffect(() => {
    const before = lastLayout.current;
    lastLayout.current = layout;
    if (active !== null && !layout.index.has(active)) {
      const heir = survivor(before, layout, before.index.get(active) ?? 0);
      now.current.refocus ||= now.current.focused && heir !== null;
      setActive(heir ? layout.keys[heir.is]! : null);
    } else if (now.current.refocus) {
      now.current.refocus = false;
      scroller.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.focus({ preventScroll: true });
    }
  }, [active, activeIndex, layout]);

  const noteScroll = (el: HTMLElement): void => {
    now.current.top = el.scrollTop;
    now.current.pinned = follow === "start" ? el.scrollTop <= 1 : follow === "end" && el.scrollTop >= layout.total - el.clientHeight - 1;
    look();
  };
  const scrollTo = (top: number): void => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = top;
    now.current.placed = null;
    noteScroll(el);
  };
  const onScroll = (event: UIEvent<HTMLDivElement>): void => {
    const { placed } = now.current;
    const isOwn = placed !== null && Math.abs(event.currentTarget.scrollTop - placed) < 0.5;
    now.current.placed = null;
    noteScroll(event.currentTarget);
    if (!isOwn) onScrollEvent?.(event);
  };
  const moveTo = (to: number): void => {
    const el = scroller.current;
    const target = Math.min(items.length - 1, Math.max(0, to));
    const key = keys[target];
    if (!el || key === undefined || target === activeIndex) return;
    const top = layout.tops[target]!;
    const bottom = layout.tops[target + 1]!;
    if (top < el.scrollTop) scrollTo(top);
    else if (bottom > el.scrollTop + el.clientHeight) scrollTo(Math.min(top, bottom - el.clientHeight));
    now.current.refocus = true;
    setActive(key);
  };
  const expand = (key: RowKey, open: boolean): void => {
    if (expanded.has(key) !== open) onExpand?.(key, open);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const { index: at } = (event.target as HTMLElement).dataset;
    // Keys on a control inside a row are that control's
    if (at === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    const i = Number(at);
    const key = keys[i];
    const item = items[i];
    if (key === undefined || item === undefined) return;
    const page = Math.max(1, Math.floor(view.height / rowHeight) - 1);
    const actions: Readonly<Record<string, (() => void) | false>> = {
      ArrowDown: () => moveTo(i + 1),
      ArrowUp: () => moveTo(i - 1),
      PageDown: () => moveTo(i + page),
      PageUp: () => moveTo(i - page),
      Home: () => moveTo(0),
      End: () => moveTo(items.length - 1),
      ArrowRight: !!onExpand && (() => expand(key, true)),
      Enter: !!onExpand && (() => expand(key, true)),
      ArrowLeft: !!onExpand && (() => expand(key, false)),
      c: !!onCopy && (() => onCopy(item)),
    };
    const action = Object.hasOwn(actions, event.key) && actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const first = Math.max(0, indexAt(layout, view.top) - OVERSCAN);
  const last = Math.min(items.length - 1, indexAt(layout, view.top + view.height) + OVERSCAN);
  const indexes = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
  // The row with the focus stays, or the keyboard would lose its place
  if (activeIndex >= 0 && (activeIndex < first || activeIndex > last)) indexes.push(activeIndex);
  const tabStop = activeIndex >= 0 ? activeIndex : indexAt(layout, view.top);
  // A row opened at the newest end stops the list, with nowhere to go back to yet
  const away = follow === "start" ? view.top > 1 : layout.total - view.height - view.top > 1;
  const offersLatest = !!follow && away && !follows;

  return (
    <div className="dbg-list">
      <div
        ref={scroller}
        className="dbg-scroller dbg-scroll"
        role={onExpand ? "treegrid" : "grid"}
        aria-label={label}
        aria-rowcount={items.length}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onFocus={() => void (now.current.focused = true)}
        onBlur={() => void (now.current.focused = false)}
      >
        <div role="presentation" style={{ position: "relative", height: layout.total }}>
          {indexes.map((i) => {
            const item = items[i]!;
            const key = keys[i]!;
            const open = expanded.has(key);
            return (
              <div
                key={key}
                ref={watchRow}
                data-index={i}
                data-tone={tone?.(item)}
                className="dbg-row"
                role="row"
                aria-level={onExpand ? 1 : undefined}
                aria-rowindex={i + 1}
                aria-expanded={onExpand ? open : undefined}
                tabIndex={i === tabStop ? 0 : -1}
                style={{ minHeight: rowHeight, transform: `translateY(${layout.tops[i]!}px)` }}
                onFocus={() => setActive(key)}
                onClick={(event) => {
                  const head = (event.target as Element).closest("[data-row-head]");
                  if (head && !String(window.getSelection() ?? "")) expand(key, !open);
                }}
              >
                {children(item, open)}
              </div>
            );
          })}
        </div>
      </div>
      {follow && !hideLatestButton ? (
        <Word
          className="dbg-latest"
          style={follow === "start" ? { top: 8 } : { bottom: 8 }}
          disabled={!offersLatest}
          title="Go to the newest line and follow the list"
          onClick={() => scrollTo(follow === "start" ? 0 : layout.total)}
        >
          Latest
        </Word>
      ) : null}
    </div>
  );
}
