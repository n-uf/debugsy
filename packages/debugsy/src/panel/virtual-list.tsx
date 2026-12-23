/**
 * A list that only makes the rows in sight. Rows are measured, may have any height and are known by their event's
 * `seq`: when one opens or the oldest are evicted, what's on screen stays where it is. At the end it follows the log.
 */
import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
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

interface VirtualListProps<T extends { readonly seq: number }> {
  /** By `seq`, ascending */
  readonly items: readonly T[];
  readonly expanded: ReadonlySet<number>;
  readonly label: string;
  onExpand(seq: number, open: boolean): void;
  onCopy(item: T): void;
  children(item: T, open: boolean): ReactNode;
}

export function VirtualList<T extends { readonly seq: number }>(props: VirtualListProps<T>): ReactElement {
  const { items, expanded, label, onExpand, onCopy, children } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [heights, setHeights] = useState(NO_HEIGHTS);
  const [view, setView] = useState({ top: 0, height: 0 });
  const [active, setActive] = useState<number | null>(null);
  const [follows, setFollows] = useState(true);
  const layout = useMemo(() => layoutRows(items, heights), [items, heights]);
  /** The layout and position on screen, and what to do after the next commit */
  const now = useRef<{ layout: RowLayout | null; top: number; pinned: boolean; focused: boolean; refocus: boolean }>({
    layout: null, top: 0, pinned: true, focused: false, refocus: false,
  });

  const look = useCallback((): void => {
    const el = scroller.current;
    if (!el) return;
    const top = el.scrollTop;
    const height = el.clientHeight;
    setView((old) => (old.top === top && old.height === height ? old : { top, height }));
    setFollows(now.current.pinned);
  }, []);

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

  // Before the browser paints: first the heights, and with a new layout the position that keeps the rows in place
  useLayoutEffect(() => measure(items[0]?.seq ?? Infinity));
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const at = now.current;
    const max = Math.max(0, layout.total - el.clientHeight);
    // A list that got shorter was already pushed up by the browser: then the last known position is the true one
    const pushed = el.scrollTop >= el.scrollHeight - el.clientHeight - 1;
    const top = pushed ? Math.max(el.scrollTop, at.top) : el.scrollTop;
    const next = at.pinned || !at.layout ? max : Math.min(max, Math.max(0, anchoredScroll(at.layout, layout, top)));
    if (Math.abs(el.scrollTop - next) > 0.01) el.scrollTop = next;
    now.current = { ...at, layout, top: next, pinned: next >= max - 1 };
    look();
  }, [layout, look]);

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
    onScroll();
  };
  const onScroll = (): void => {
    const el = scroller.current;
    if (!el) return;
    now.current.top = el.scrollTop;
    now.current.pinned = el.scrollTop >= layout.total - el.clientHeight - 1;
    look();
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
    if (expanded.has(seq) === open) return;
    // Whoever opens a row reads it: the list stops following
    now.current.pinned = false;
    onExpand(seq, open);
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

  return (
    <div className="dbg-list">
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
        className={`dbg-latest ${follows ? "" : "dbg-shown"}`}
        disabled={follows}
        title="Go to the newest line and follow the log"
        onClick={() => scrollTo(layout.total)}
      >
        Latest
      </Key>
    </div>
  );
}
