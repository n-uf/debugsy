/**
 * A list that only makes the rows in sight. Rows are measured, may have any height and are known by their event's
 * `seq`: when one opens or the oldest are evicted, what's on screen stays where it is. At its newest end, the bottom or
 * the top, it follows the log.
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
import { Key } from "./controls";
import { anchoredScroll, indexAt, indexOfSeq, layoutRows, nearestIndex, pruneHeights, ROW_HEIGHT, type RowLayout } from "./row-layout";

const OVERSCAN = 8;
const NO_HEIGHTS: ReadonlyMap<number, number> = new Map();

export interface VirtualListHandle {
  /** Scrolls by so many px to keep the rows in place, where something beside the list took its room or gave it back */
  shift(delta: number): void;
}

interface VirtualListProps<T extends { readonly seq: number }> {
  /** In the order of their `seq`, either way */
  readonly items: readonly T[];
  readonly expanded: ReadonlySet<number>;
  readonly label: string;
  /** The newest row at the top, whichever way `items` run. Default false */
  readonly newestFirst?: boolean;
  /** For whoever shows another way back to the newest row. Default false */
  readonly hideLatestButton?: boolean;
  /** The element that scrolls */
  readonly scrollerRef?: RefObject<HTMLDivElement | null>;
  readonly handleRef?: RefObject<VirtualListHandle | null>;
  /** Hears of the reader's scrolls, and not of those the list makes itself to keep its rows in place */
  readonly onScrollEvent?: (event: UIEvent<HTMLDivElement>) => void;
  onExpand(seq: number, open: boolean): void;
  onCopy(item: T): void;
  children(item: T, open: boolean): ReactNode;
}

export function VirtualList<T extends { readonly seq: number }>(props: VirtualListProps<T>): ReactElement {
  const { expanded, label, newestFirst = false, hideLatestButton = false, onScrollEvent, onExpand, onCopy, children } = props;
  const items = useMemo(() => {
    const given = props.items;
    const ascends = given.length > 1 && given[0]!.seq < given[given.length - 1]!.seq;
    return newestFirst && ascends ? [...given].reverse() : given;
  }, [props.items, newestFirst]);
  const scroller = useRef<HTMLDivElement>(null);
  useImperativeHandle<HTMLDivElement | null, HTMLDivElement | null>(props.scrollerRef, () => scroller.current, []);
  const [heights, setHeights] = useState(NO_HEIGHTS);
  const [view, setView] = useState({ top: 0, height: 0 });
  const [active, setActive] = useState<number | null>(null);
  const [follows, setFollows] = useState(true);
  const layout = useMemo(() => layoutRows(items, heights), [items, heights]);
  /** The layout and position on screen, and what to do after the next commit */
  const now = useRef<{
    layout: RowLayout | null;
    top: number;
    pinned: boolean;
    focused: boolean;
    refocus: boolean;
    /** Where the list has put itself. The scroll event that tells of it is still to come. */
    placed: number | null;
  }>({ layout: null, top: 0, pinned: true, focused: false, refocus: false, placed: null });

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
   * Notes the rows whose height isn't the known one, and forgets those before `oldest`: at a zoom where no row has the
   * nominal height, every row that ever was in sight would stay noted
   */
  const measure = useCallback((oldest = -Infinity): void => {
    const rows = [...(scroller.current?.querySelectorAll<HTMLElement>("[data-seq]") ?? [])];
    const sizes = rows.map((row) => [Number(row.dataset.seq), row.getBoundingClientRect().height] as const);
    setHeights((old) => {
      const kept = pruneHeights(old, oldest);
      const off = sizes.filter(([seq, height]) => height > 0 && Math.abs((kept.get(seq) ?? ROW_HEIGHT) - height) > 0.05);
      if (off.length === 0) return kept;
      const next = new Map(kept);
      for (const [seq, height] of off) {
        if (Math.abs(height - ROW_HEIGHT) > 0.05) next.set(seq, height);
        else next.delete(seq);
      }
      return next;
    });
  }, []);

  // Whoever opens a row reads it: the list stops following, however it was opened
  const wasExpanded = useRef(expanded);
  useLayoutEffect(() => {
    if ([...expanded].some((seq) => !wasExpanded.current.has(seq))) now.current.pinned = false;
    wasExpanded.current = expanded;
  }, [expanded]);

  // Before the browser paints: first the heights, and with a new layout the position that keeps the rows in place
  useLayoutEffect(() => measure((newestFirst ? items[items.length - 1] : items[0])?.seq ?? Infinity));
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const at = now.current;
    const max = Math.max(0, layout.total - el.clientHeight);
    // A list that got shorter was already pushed up by the browser: then the last known position is the true one
    const pushed = el.scrollTop >= el.scrollHeight - el.clientHeight - 1;
    const top = pushed ? Math.max(el.scrollTop, at.top) : el.scrollTop;
    const next =
      at.pinned || !at.layout ? (newestFirst ? 0 : max) : Math.min(max, Math.max(0, anchoredScroll(at.layout, layout, top)));
    const moves = Math.abs(el.scrollTop - next) > 0.01;
    if (moves) el.scrollTop = next;
    const placed = moves || (pushed && el.scrollTop < at.top) ? el.scrollTop : at.placed;
    // At the top a row that has just opened leaves the position as it is: only a scroll says that it follows again
    now.current = { ...at, layout, top: next, pinned: newestFirst ? at.pinned : next >= max - 1, placed };
    look();
  }, [layout, look, newestFirst]);

  // One observer for the list and all its rows, for whatever changes size outside a render of this component
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    if (typeof ResizeObserver !== "function" || !scroller.current) return;
    const watch = new ResizeObserver(() =>
      flushSync(() => {
        measure();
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
   * The browser reports a loop error, which debugsy would log as the app's, when the observer's own callback adds a row
   * to it or takes an observed one off the page. So a row is added later, and dropped in the commit that removes it.
   */
  const watchRow = useCallback((row: HTMLElement | null) => {
    if (!row) return;
    const timer = setTimeout(() => observer.current?.observe(row));
    return () => {
      clearTimeout(timer);
      observer.current?.unobserve(row);
    };
  }, []);

  // Where the row with the focus was evicted or filtered out, the nearest one takes over
  const activeIndex = active === null || items.length === 0 ? -1 : nearestIndex(layout, active);
  const activeSeq = layout.seqs[activeIndex] ?? null;
  useLayoutEffect(() => {
    const replaced = active !== null && activeSeq !== active && now.current.focused;
    if (activeSeq === null || (!now.current.refocus && !replaced)) return;
    now.current.refocus = false;
    scroller.current?.querySelector<HTMLElement>(`[data-seq="${activeSeq}"]`)?.focus({ preventScroll: true });
  }, [active, activeSeq]);

  const scrollTo = (top: number): void => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = top;
    now.current.placed = null;
    noteScroll(el);
  };
  const noteScroll = (el: HTMLElement): void => {
    now.current.top = el.scrollTop;
    now.current.pinned = newestFirst ? el.scrollTop <= 1 : el.scrollTop >= layout.total - el.clientHeight - 1;
    look();
  };
  const onScroll = (event: UIEvent<HTMLDivElement>): void => {
    const { placed } = now.current;
    const isOwn = placed !== null && Math.abs(event.currentTarget.scrollTop - placed) < 0.5;
    now.current.placed = null;
    noteScroll(event.currentTarget);
    if (!isOwn) onScrollEvent?.(event);
  };
  const moveTo = (index: number): void => {
    const el = scroller.current;
    const target = Math.min(items.length - 1, Math.max(0, index));
    const seq = layout.seqs[target];
    if (!el || seq === undefined) return;
    const top = layout.tops[target]!;
    const bottom = layout.tops[target + 1]!;
    if (top < el.scrollTop) scrollTo(top);
    else if (bottom > el.scrollTop + el.clientHeight) scrollTo(Math.min(top, bottom - el.clientHeight));
    now.current.refocus = true;
    setActive(seq);
  };
  const expand = (seq: number, open: boolean): void => {
    if (expanded.has(seq) !== open) onExpand(seq, open);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const row = event.target as HTMLElement;
    // Keys on a control inside a row are that control's
    if (row.dataset.seq === undefined || event.ctrlKey || event.metaKey || event.altKey) return;
    const seq = Number(row.dataset.seq);
    const index = indexOfSeq(layout, seq);
    const page = Math.max(1, Math.floor(view.height / ROW_HEIGHT) - 1);
    const actions: Readonly<Record<string, () => void>> = {
      ArrowDown: () => moveTo(index + 1),
      ArrowUp: () => moveTo(index - 1),
      PageDown: () => moveTo(index + page),
      PageUp: () => moveTo(index - page),
      Home: () => moveTo(0),
      End: () => moveTo(items.length - 1),
      ArrowRight: () => expand(seq, true),
      Enter: () => expand(seq, true),
      ArrowLeft: () => expand(seq, false),
      c: () => items[index] && onCopy(items[index]),
    };
    const action = Object.hasOwn(actions, event.key) ? actions[event.key] : undefined;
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
  const away = newestFirst ? view.top > 1 : layout.total - view.height - view.top > 1;
  const offersLatest = away && !follows && !hideLatestButton;

  return (
    <div className="dbg-list" data-newest={newestFirst ? "first" : undefined}>
      <div
        ref={scroller}
        className="dbg-scroller"
        role="treegrid"
        aria-label={label}
        aria-rowcount={items.length}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onFocus={() => void (now.current.focused = true)}
        onBlur={() => void (now.current.focused = false)}
      >
        <div className="dbg-rows" role="presentation" style={{ height: layout.total }}>
          {indexes.map((index) => {
            const item = items[index]!;
            const open = expanded.has(item.seq);
            return (
              <div
                key={item.seq}
                ref={watchRow}
                data-seq={item.seq}
                className="dbg-row"
                role="row"
                aria-level={1}
                aria-rowindex={index + 1}
                aria-expanded={open}
                tabIndex={index === tabStop ? 0 : -1}
                style={{ transform: `translateY(${layout.tops[index]!}px)` }}
                onFocus={() => setActive(item.seq)}
                onClick={(event) => {
                  const head = (event.target as Element).closest(".dbg-row-head");
                  if (head && !String(window.getSelection() ?? "")) expand(item.seq, !open);
                }}
              >
                {children(item, open)}
              </div>
            );
          })}
        </div>
      </div>
      <Key
        className={`dbg-latest ${offersLatest ? "dbg-shown" : ""}`}
        disabled={!offersLatest}
        title="Go to the newest line and follow the log"
        onClick={() => scrollTo(newestFirst ? 0 : layout.total)}
      >
        Latest
      </Key>
    </div>
  );
}
