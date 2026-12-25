/** The log in 24px rows with the newest at the top, as a list or on a timeline, and what the reader has to know of it */
import { memo, type ReactElement, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { previewOf } from "../inspect/text";
import type { DebugEvent } from "../kernel/types";
import { useLogsSelection, useLongPress } from "../ui-react/log-hooks";
import { VirtualList, type VirtualListHandle } from "../ui-react/virtual-list";
import { copyAll, copyEvent } from "./actions";
import { Notice, toneOf, Word } from "./controls";
import { countLabel, evictedIn, msOf, queuedIn, timeOf } from "./format";
import { useModel, useView } from "./hooks";
import { clearLog } from "./log";
import { Part } from "./part";
import { useRows } from "./rows";
import { useLogState } from "./use-log";

/** As long as the stylesheet's `dbg-copied` */
const COPIED_MS = 1500;

/** A log this long keeps Copy all in reach while a filter hides lines */
const LONG_LOG = 500;

const seqOf = ({ seq }: DebugEvent): number => seq;

/** The stretch of the monotonic clock the timeline covers */
interface Range {
  readonly start: number;
  readonly length: number;
}

/** A span is logged as it ends */
const startOf = (event: DebugEvent): number => (event.kind === "span" ? event.monoMs - event.durationMs : event.monoMs);

function rangeOf(events: readonly DebugEvent[]): Range {
  if (events.length === 0) return { start: 0, length: 1 };
  const start = events.reduce((min, event) => Math.min(min, startOf(event)), Infinity);
  const end = events.reduce((max, event) => Math.max(max, event.monoMs), -Infinity);
  return { start, length: Math.max(1, end - start) };
}

const percent = (part: number): string => `${Math.min(100, Math.max(0, part * 100)).toFixed(2)}%`;

// =============================================================================
// Rows
// =============================================================================

/** How many occurrences one line stands for: a throttled burst of commits, or the same error again */
const burstOf = (event: DebugEvent): number => (event.kind === "error" ? event.count : event.kind === "render" && event.commits) || 1;

interface RowProps {
  readonly event: DebugEvent;
  readonly open: boolean;
  readonly copied: boolean;
  /** The timeline's stretch; the list has none */
  readonly range: Range | null;
  readonly activeTags: ReadonlySet<string>;
  /** The plugin that draws rows of this kind or point, and the name it does so under */
  readonly drawnBy: string | undefined;
  readonly drawnAs: string;
  onTag(tag: string): void;
  onCopy(event: DebugEvent): void;
}

const Row = memo(function Row(props: RowProps): ReactElement {
  const { event, open, copied, range, activeTags, drawnBy, drawnAs, onTag, onCopy } = props;
  const { kind, level, point, message, tags = [], data } = event;
  const from = startOf(event);
  const burst = burstOf(event);
  const press = useLongPress(() => onCopy(event));
  const draw = (expanded: boolean, by = drawnBy, as = drawnAs): ReactElement => (
    <Part of={by!} kind="rowRenderers" view={as} props={{ event, expanded }} />
  );
  return (
    <>
      <div
        {...press}
        // The list opens a row by a click on what is marked so
        data-row-head=""
        className="dbg-log-row"
        data-level={level}
        data-kind={kind}
        data-copied={copied || undefined}
      >
        <span className="dbg-caret" />
        <span className="dbg-log-time dbg-faint" role="gridcell">
          {range ? `+${msOf(from - range.start)}` : timeOf(event.ts)}
        </span>
        <span className="dbg-log-point dbg-point dbg-cut" role="gridcell" title={point}>
          {point}
        </span>
        <span className="dbg-log-main" role="gridcell">
          {drawnBy ? (
            draw(false)
          ) : (
            <>
              {range
                ? null
                : tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className="dbg-tag"
                      title={`Only lines tagged ${tag}`}
                      aria-pressed={activeTags.has(tag)}
                      onClick={(click) => {
                        // The row opens by a click of its own
                        click.stopPropagation();
                        onTag(tag);
                      }}
                    >
                      {tag}
                    </button>
                  ))}
              <span className="dbg-log-msg dbg-cut" title={message}>
                <span className="dbg-hidden">{level}: </span>
                {message}
              </span>
              {burst > 1 ? <span className="dbg-log-freq">×{burst}</span> : null}
              {kind === "span" ? <span className="dbg-faint">{msOf(event.durationMs)}</span> : null}
              {range || data === undefined || kind === "error" || open ? null : (
                <span className="dbg-log-data dbg-cut dbg-faint">{previewOf(data)}</span>
              )}
            </>
          )}
        </span>
        {range ? (
          <span className="dbg-track" role="gridcell">
            <span
              className="dbg-bar"
              style={{ left: percent((from - range.start) / range.length), width: percent((event.monoMs - from) / range.length) }}
            />
          </span>
        ) : null}
        {copied ? <span className="dbg-log-copied dbg-tag">Copied</span> : null}
      </div>
      {open ? (
        <div className="dbg-log-expand dbg-box" role="gridcell">
          {drawnBy ? draw(true) : draw(true, "inspector", "*")}
        </div>
      ) : null}
    </>
  );
});

const Ruler = ({ length }: { readonly length: number }): ReactElement => (
  <div className="dbg-ruler" aria-hidden="true">
    <span className="dbg-track">
      {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
        <span key={tick} className="dbg-tick dbg-faint" style={{ left: percent(tick) }}>
          {msOf(tick * length)}
        </span>
      ))}
    </span>
  </div>
);

// =============================================================================
// Notices
// =============================================================================

function CopyAll({ hint }: { readonly hint: string }): ReactElement {
  const model = useModel();
  const log = useLogState();
  return (
    <Word tone="led" hint={hint} disabled={!log.events.length} onClick={() => copyAll(model, log)}>
      Copy all
    </Word>
  );
}

/** Lines the log had no more room for, since it was last cleared. A trace file has none that could be cleared. */
const useEvicted = (): number => {
  const { replay } = useView();
  const { shown } = useLogState();
  return replay ? 0 : evictedIn(shown);
};

/** What holds the log still, and how to let it go. They stay above the rows, wherever those are scrolled. */
function Banners(): ReactElement {
  const { live } = useView();
  const { shown, events, isPaused, isFiltered, scroll, confirming, resume, clear } = useLogState();
  const evicted = useEvicted();
  const total = shown.events.length;
  const held = countLabel(events.length, total);
  return (
    <>
      {isPaused ? (
        <Notice tone="warn" onClick={resume}>
          Log rendering paused - {held} logs frozen · Click to resume
        </Notice>
      ) : null}
      {!scroll.isFollowing && !isPaused ? (
        <Notice tone="led" onClick={resume}>
          Viewing snapshot at {held} logs ({queuedIn(shown, live)} new) · Click to return to live stream
        </Notice>
      ) : null}
      {confirming ? (
        <Notice tone="warn" onClick={clear}>
          Storage cleared. Press Clear again to clear the snapshot and resume following.
        </Notice>
      ) : null}
      {isFiltered && (evicted > 0 || total > LONG_LOG) && events.length > 0 && events.length < total ? (
        <Notice tone="led" actions={<CopyAll hint={`Copy the ${events.length} lines the filters leave`} />}>
          Showing {held} logs (filters on)
        </Notice>
      ) : null}
    </>
  );
}

/** Below the oldest line: the log had no room for what came before it */
function TruncationPanel(): ReactElement | null {
  const model = useModel();
  const { events, resume } = useLogState();
  const evicted = useEvicted();
  if (evicted === 0) return null;
  return (
    <Notice
      tone="warn"
      className="dbg-trunc"
      actions={
        <>
          <CopyAll hint="Copy every line shown" />
          <Word
            tone="caution"
            hint="Empty the log and follow it again"
            onClick={() => {
              clearLog();
              resume();
              model.note("All logs cleared", { tone: "ok" });
            }}
          >
            Clear all
          </Word>
        </>
      }
    >
      Showing latest {events.length} logs ({evicted} older evicted)
    </Notice>
  );
}

/**
 * A notice that comes or goes takes its height from the list. Scrolled away, the list gives way by as much, so that
 * every row stays where it was, which is no scroll of the reader's; at the top the rows glide to their new place.
 */
function useSteadyRows(
  bannersRef: RefObject<HTMLElement | null>,
  scrollerRef: RefObject<HTMLElement | null>,
  listRef: RefObject<VirtualListHandle | null>,
): void {
  const height = useRef<number | null>(null);
  useLayoutEffect(() => {
    const next = bannersRef.current?.offsetHeight ?? 0;
    const delta = next - (height.current ?? next);
    height.current = next;
    const list = scrollerRef.current;
    if (!list || delta === 0) return;
    if (list.scrollTop > 0) listRef.current?.shift(delta);
    else if (typeof list.animate === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      list.animate([{ transform: `translateY(${-delta}px)` }, { transform: "none" }], { duration: 180, easing: "ease-out" });
    }
  });
}

// =============================================================================
// The view
// =============================================================================

/** The row last copied, until its badge has faded */
function useCopied(): readonly [seq: number | undefined, flash: (event: DebugEvent) => void] {
  // A new object each time: the same row copied again flashes anew
  const [copied, setCopied] = useState<{ readonly seq: number } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return [copied?.seq, useCallback(({ seq }) => setCopied({ seq }), [])];
}

export function StreamView(): ReactElement {
  const model = useModel();
  const { shown, events, isPaused, isFiltered, scroll, scrollerRef, clearFilters } = useLogState();
  const { timeline, tags, loaded } = useView();
  const newestFirst = useMemo(() => [...events].reverse(), [events]);
  const { expanded, onExpand } = useRows(useMemo(() => newestFirst.map(seqOf), [newestFirst]));
  /** Which plugin draws a kind of event or a point, of those that have been fetched */
  const renderers = useMemo(
    () => new Map(Object.entries(loaded).flatMap(([id, { rowRenderers = {} }]) => Object.keys(rowRenderers).map((name) => [name, id] as const))),
    [loaded],
  );
  const [copied, flash] = useCopied();
  const range = useMemo(() => (timeline ? rangeOf(events) : null), [timeline, events]);
  const bannersRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<VirtualListHandle>(null);
  useSteadyRows(bannersRef, scrollerRef, listRef);
  useLogsSelection(scrollerRef);

  // Out of sight nothing is being read: the next look starts at the newest line
  const { returnToFollowing } = scroll;
  useEffect(() => returnToFollowing, [returnToFollowing]);

  // The rows are memoised, so what they are given has to stay the same
  const onCopy = useCallback((event: DebugEvent): void => void copyEvent(model, event).then((done) => done && flash(event)), [model, flash]);
  const onTag = useCallback(
    (tag: string): void => {
      const { tags: now } = model.get();
      const active = new Set(now.active);
      if (!active.delete(tag)) active.add(tag);
      model.set({ tags: { ...now, active } });
    },
    [model],
  );

  return (
    <div className="dbg-log" data-timeline={timeline || undefined}>
      <div ref={bannersRef} className="dbg-log-banners">
        <Banners />
      </div>
      {range ? <Ruler length={range.length} /> : null}
      <VirtualList
        items={newestFirst}
        getKey={seqOf}
        follow="start"
        tone={({ kind, level }) => (kind === "mark" ? "led" : toneOf(level))}
        // The notice above the rows is the way back then
        hideLatestButton={isPaused || !scroll.isFollowing}
        scrollerRef={scrollerRef}
        handleRef={listRef}
        onScrollEvent={scroll.onScroll}
        expanded={expanded}
        label="Log"
        onExpand={(seq, open) => {
          onExpand(seq, open);
          if (open) scroll.unpin();
        }}
        onCopy={onCopy}
      >
        {(event, open) => {
          const drawnAs = renderers.has(event.kind) ? event.kind : event.point;
          return (
            <Row
              event={event}
              open={open}
              copied={event.seq === copied}
              range={range}
              activeTags={tags.active}
              drawnBy={renderers.get(drawnAs)}
              drawnAs={drawnAs}
              onTag={onTag}
              onCopy={onCopy}
            />
          );
        }}
      </VirtualList>
      {events.length === 0 ? (
        <div className="dbg-log-empty">
          <div className="dbg-empty">
            {shown.events.length > 0
              ? "No logs match the filters."
              : "No debug logs yet. Enable debug points and interact with the page to see logs here."}
            {isFiltered && shown.events.length > 0 ? (
              <Word
                tone="caution"
                hint="Clear the text, the level and the chosen tags"
                onClick={() => {
                  clearFilters();
                  model.set({ wantsFind: true });
                }}
              >
                Clear filters
              </Word>
            ) : null}
          </div>
        </div>
      ) : null}
      <TruncationPanel />
    </div>
  );
}

export const STREAM_CSS =
  ".dbg-log{position:relative;display:flex;flex-direction:column;flex:1;min-height:0;container:dbg-log/inline-size}" +
  // A closed row is exactly 24px high, its hairline included: the list places its rows by that
  ".dbg-log-row{position:relative;display:flex;align-items:center;gap:8px;height:23px;padding:0 10px;overflow:hidden;white-space:nowrap;cursor:pointer;transition:.12s}" +
  ".dbg-log-row[data-copied]{background:color-mix(in srgb,var(--ui-ok) 7%,#0000)}" +
  ".dbg-caret{flex:none;align-self:center;border:4px solid #0000;border-left-color:var(--ui-dim);border-right:0;transition:rotate .12s}" +
  "[aria-expanded=true]>.dbg-caret,.dbg-row[aria-expanded=true]>*>.dbg-caret{rotate:90deg}" +
  ".dbg-log-time{flex:none;min-width:56px}" +
  ".dbg-log-point{width:112px}" +
  ".dbg-log-main{display:flex;align-items:center;gap:8px;flex:1;min-width:0}" +
  ".dbg-log-msg{min-width:24px}" +
  ":is([data-tone=err],[data-tone=led])>.dbg-log-row .dbg-log-msg{color:var(--tone)}" +
  ".dbg-log-freq{flex:none;color:var(--ui-warn)}" +
  ".dbg-log-data{flex:1 1 0}" +
  ".dbg-log-copied{position:absolute;right:8px;color:var(--ui-ok);animation:dbg-copied 1.5s both}" +
  "@keyframes dbg-copied{0%,100%{opacity:0}8%,85%{opacity:1}}" +
  ".dbg-log-expand{min-height:36px;margin:2px 10px 8px 28px;overflow:auto hidden;font:11px/1.5 var(--mono);scrollbar-width:thin}" +
  ".dbg-log-empty{position:absolute;inset:0;display:flex;pointer-events:none;animation:dbg-in .18s}" +
  ".dbg-empty>.dbg-word{margin:8px auto 0;pointer-events:auto}" +
  "[data-timeline] .dbg-log-row,.dbg-ruler{display:grid;grid-template-columns:4px 62px 112px minmax(0,1fr) minmax(0,1.6fr);padding:0 10px}" +
  ".dbg-ruler{flex:none;gap:8px;height:20px;overflow:hidden;font:10px/20px var(--mono);scrollbar-gutter:stable;scrollbar-width:thin;background:var(--ui-bg)}" +
  ".dbg-track{grid-column:5;position:relative;height:100%}" +
  ".dbg-tick{position:absolute;padding:0 3px;border-left:1px solid var(--ui-line)}" +
  ".dbg-tick:last-child{border-width:0 1px 0 0;translate:-100%}" +
  ".dbg-bar{position:absolute;top:8px;height:7px;min-width:3px;background:var(--tone,var(--ui-accent))}" +
  "@container dbg-log (width<440px){.dbg-log-row .dbg-tag,.dbg-log-data,.dbg-tick:nth-child(even){display:none}.dbg-log-point{width:88px}" +
  "[data-timeline] .dbg-log-row,.dbg-ruler{grid-template-columns:4px 56px 0 minmax(0,1fr) minmax(0,1.4fr)}}" +
  // Beside the rail on a phone: rather what was logged than when
  "@container dbg-log (width<240px){.dbg-log-time{display:none}}";
