/** The log in 24px rows with the newest at the top, as a list or on a timeline, and what the reader has to know of it */
import { memo, type ReactElement, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DebugEvent } from "../core/types";
import { useLogsSelection, useLongPress } from "../panel-ux";
import { explainRender } from "../react/explain";
import { Notice, Word } from "./controls";
import { clockOf, msOf, previewOf } from "./format";
import { useView } from "./hooks";
import { countLabel, useLogControls } from "./use-log";
import { ChangePills, DebugValueTree } from "./value-tree";
import { VirtualList, type VirtualListHandle } from "./virtual-list";

/** As long as the stylesheet's `dbg-log-copied` and `dbg-k-drop` */
const COPIED_MS = 1500;
const DROP_MS = 180;

/** A log this long keeps Copy all in reach while a filter hides lines */
const LONG_LOG = 500;

/** The stretch of the monotonic clock the timeline covers */
interface Range {
  readonly start: number;
  readonly length: number;
}

/** A span is logged as it ends */
const startOf = (event: DebugEvent): number => (event.kind === "span" ? event.monoMs - event.durationMs : event.monoMs);

function rangeOf(events: readonly DebugEvent[]): Range {
  let start = Infinity;
  let end = -Infinity;
  for (const event of events) {
    start = Math.min(start, startOf(event));
    end = Math.max(end, event.monoMs);
  }
  return start === Infinity ? { start: 0, length: 1 } : { start, length: Math.max(1, end - start) };
}

const percent = (part: number): string => `${Math.min(100, Math.max(0, part * 100)).toFixed(2)}%`;

export function Block({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactElement {
  return (
    <section className="dbg-block">
      <h3 className="dbg-label">{title}</h3>
      {children}
    </section>
  );
}

export const Stack = ({ title, text }: { readonly title: string; readonly text: string | undefined }): ReactElement | null =>
  text?.trim() ? (
    <Block title={title}>
      <pre className="dbg-pre">{text.trim().replace(/^[^\S\n]+/gm, "")}</pre>
    </Block>
  ) : null;

// =============================================================================
// Rows
// =============================================================================

/** How many occurrences one line stands for: a throttled burst of commits, or the same error again */
const burstOf = (event: DebugEvent): number =>
  event.kind === "error" ? event.count : event.kind === "render" ? (event.commits ?? 1) : 1;

function Details({ event }: { readonly event: DebugEvent }): ReactElement {
  const facts = [
    `seq ${event.seq}`,
    `+${msOf(event.monoMs)}`,
    event.kind,
    event.level,
    event.kind === "span" && `${event.status}, ${msOf(event.durationMs)}`,
    event.kind === "error" && event.source,
    event.kind === "render" && event.actualMs !== undefined && `${msOf(event.actualMs)} of ${msOf(event.baseMs ?? 0)}`,
    event.traceId && `trace ${event.traceId.slice(0, 8)}`,
    event.spanId && `span ${event.spanId.slice(0, 8)}`,
  ].filter(Boolean);
  const values = [
    ["Data", event.data],
    ["Cause", event.kind === "log" ? event.cause : undefined],
    ["Result", event.kind === "span" ? event.result : undefined],
  ] as const;
  return (
    <div className="dbg-log-expand" role="gridcell">
      <p className="dbg-full">{event.message}</p>
      <p className="dbg-faint">{facts.join(" · ")}</p>
      {event.kind === "render" && event.changes ? <p className="dbg-full">{explainRender(event)}</p> : null}
      {"changes" in event && event.changes?.length ? (
        <Block title="Changes">
          <ChangePills changes={event.changes} />
        </Block>
      ) : null}
      {values.map(([title, value]) =>
        value === undefined ? null : (
          <Block key={title} title={title}>
            <DebugValueTree value={value} defaultOpen />
          </Block>
        ),
      )}
      {event.kind === "span" && event.annotations?.length ? (
        <Block title="Annotations">
          {event.annotations.map((note, i) => (
            <DebugValueTree key={i} value={note} />
          ))}
        </Block>
      ) : null}
      {event.kind === "error" ? (
        <>
          <Stack title="Component stack" text={event.componentStack} />
          <Stack title="Owner stack" text={event.ownerStack} />
        </>
      ) : null}
    </div>
  );
}

interface RowProps {
  readonly event: DebugEvent;
  readonly open: boolean;
  readonly copied: boolean;
  /** Null in the list; the timeline's stretch otherwise */
  readonly start: number | null;
  readonly length: number;
  readonly activeTags: ReadonlySet<string>;
  onTag(tag: string): void;
  onCopy(event: DebugEvent): void;
}

const Row = memo(function Row({ event, open, copied, start, length, activeTags, onTag, onCopy }: RowProps): ReactElement {
  const from = start === null ? 0 : startOf(event);
  const burst = burstOf(event);
  const press = useLongPress(() => onCopy(event));
  return (
    <>
      <div
        {...press}
        // The list opens a row by a click on its `dbg-row-head`
        className="dbg-row-head dbg-log-row"
        data-level={event.level}
        data-kind={event.kind}
        data-alt={event.seq % 2 === 1 || undefined}
        data-expanded={open || undefined}
        data-copied={copied || undefined}
      >
        <span className="dbg-log-chev" aria-hidden="true">
          <svg viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 1 L5.5 4 L2.5 7" />
          </svg>
        </span>
        <span className="dbg-log-time" role="gridcell">
          {start === null ? clockOf(event.ts).slice(0, 8) : `+${msOf(from - start)}`}
        </span>
        <span className="dbg-log-point" role="gridcell" title={event.point}>
          {event.point}
        </span>
        <span className="dbg-log-main" role="gridcell">
          {start === null && event.tags?.length ? (
            <span className="dbg-log-tags">
              {event.tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="dbg-log-tag"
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
            </span>
          ) : null}
          <span className="dbg-log-msg" title={event.message}>
            <span className="dbg-hidden">{event.level}: </span>
            {event.message}
          </span>
          {burst > 1 ? <span className="dbg-log-freq">×{burst}</span> : null}
          {event.kind === "span" ? <span className="dbg-log-took">{msOf(event.durationMs)}</span> : null}
          {start === null && event.data !== undefined && event.kind !== "error" && !open ? (
            <span className="dbg-log-data">{previewOf(event.data)}</span>
          ) : null}
        </span>
        {start === null ? null : (
          <span className="dbg-track" role="gridcell">
            <span className="dbg-bar" style={{ left: percent((from - start) / length), width: percent((event.monoMs - from) / length) }} />
          </span>
        )}
        {copied ? <span className="dbg-log-copied">Copied</span> : null}
      </div>
      {open ? <Details event={event} /> : null}
    </>
  );
});

const TICKS = [0, 0.25, 0.5, 0.75, 1];

const Ruler = ({ length }: { readonly length: number }): ReactElement => (
  <div className="dbg-ruler" aria-hidden="true">
    <span className="dbg-track">
      {TICKS.map((tick) => (
        <span key={tick} className="dbg-tick" style={{ left: percent(tick) }}>
          {msOf(tick * length)}
        </span>
      ))}
    </span>
  </div>
);

// =============================================================================
// Notices
// =============================================================================

/** What holds the log still, and how to let it go. They stay above the rows, wherever those are scrolled. */
function Banners(): ReactElement {
  const { shown, events, evicted, queued, isPaused, isFiltered, scroll, confirming, resume, clear, copyAll } = useLogControls();
  const total = shown.events.length;
  const held = countLabel(events.length, total);
  const isLong = evicted > 0 || total > LONG_LOG;
  return (
    <>
      {isPaused ? (
        <Notice tone="warn" onClick={resume}>
          Log rendering paused - {held} logs frozen · Click to resume
        </Notice>
      ) : null}
      {!scroll.isFollowing && !isPaused ? (
        <Notice tone="info" onClick={resume}>
          Viewing snapshot at {held} logs (+{queued} new) · Click to return to live stream
        </Notice>
      ) : null}
      {confirming ? (
        <Notice tone="warn" onClick={clear}>
          Storage cleared. Press Clear again to clear the snapshot and resume following.
        </Notice>
      ) : null}
      {isFiltered && isLong && events.length > 0 && events.length < total ? (
        <Notice
          tone="info"
          actions={
            <Word size="sm" tone="led" hint={`Copy the ${events.length} lines the filters leave`} onClick={copyAll}>
              Copy all
            </Word>
          }
        >
          Showing {held} logs (filters on)
        </Notice>
      ) : null}
    </>
  );
}

/** Below the oldest line: the log had no room for what came before it */
function TruncationPanel(): ReactElement | null {
  const { events, evicted, copyAll, clearAll } = useLogControls();
  if (evicted === 0) return null;
  return (
    <Notice
      tone="warn"
      className="dbg-trunc"
      actions={
        <>
          <Word size="sm" tone="led" hint="Copy every line shown" disabled={events.length === 0} onClick={copyAll}>
            Copy all
          </Word>
          <Word size="sm" tone="caution" hint="Empty the log and follow it again" onClick={clearAll}>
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
      list.animate([{ transform: `translateY(${-delta}px)` }, { transform: "none" }], { duration: DROP_MS, easing: "ease-out" });
    }
  });
}

// =============================================================================
// The view
// =============================================================================

const NONE_OPEN: ReadonlySet<number> = new Set();

/** The row last copied, until its badge has faded */
function useCopied(): readonly [seq: number | null, flash: (seq: number) => void] {
  // A new object each time: the same row copied again flashes anew
  const [copied, setCopied] = useState<{ readonly seq: number } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return [copied?.seq ?? null, useCallback((seq: number) => setCopied({ seq }), [])];
}

interface StreamViewProps {
  /** Puts the focus into the find field */
  onFind(): void;
}

export function StreamView({ onFind }: StreamViewProps): ReactElement {
  const log = useLogControls();
  const { shown, events, isPaused, isFiltered, tags, scroll, scrollerRef, clearFilters, copyEvent } = log;
  const { timeline } = useView();
  const [expanded, setExpanded] = useState(NONE_OPEN);
  const [copied, flash] = useCopied();
  const range = useMemo(() => rangeOf(events), [events]);
  const bannersRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<VirtualListHandle>(null);
  useSteadyRows(bannersRef, scrollerRef, listRef);
  useLogsSelection(scrollerRef);

  // Out of sight nothing is being read: the next look starts at the newest line
  const { returnToFollowing } = scroll;
  useEffect(() => returnToFollowing, [returnToFollowing]);

  // The rows are memoised, so what they are given has to stay the same
  const copyLatest = useRef(copyEvent);
  useEffect(() => {
    copyLatest.current = copyEvent;
  });
  const onCopy = useCallback(
    (event: DebugEvent): void => void copyLatest.current(event).then((done) => done && flash(event.seq)),
    [flash],
  );

  return (
    <div className="dbg-log" data-timeline={timeline || undefined}>
      <div ref={bannersRef} className="dbg-log-banners">
        <Banners />
      </div>
      {timeline ? <Ruler length={range.length} /> : null}
      <VirtualList
        items={events}
        newestFirst
        // The notice above the rows is the way back then
        hideLatestButton={isPaused || !scroll.isFollowing}
        scrollerRef={scrollerRef}
        handleRef={listRef}
        onScrollEvent={scroll.onScroll}
        expanded={expanded}
        label="Log"
        onExpand={(seq, open) => {
          const next = new Set(expanded);
          if (open) next.add(seq);
          else next.delete(seq);
          setExpanded(next);
          if (open) scroll.unpin();
        }}
        onCopy={onCopy}
      >
        {(event, open) => (
          <Row
            event={event}
            open={open}
            copied={event.seq === copied}
            start={timeline ? range.start : null}
            length={timeline ? range.length : 1}
            activeTags={tags.activeTags}
            onTag={tags.toggleTag}
            onCopy={onCopy}
          />
        )}
      </VirtualList>
      {events.length === 0 ? (
        <div className="dbg-log-empty">
          {shown.events.length > 0 ? (
            <>
              <p>No logs match the filters.</p>
              {isFiltered ? (
                <Word
                  size="sm"
                  tone="caution"
                  hint="Clear the text, the level and the chosen tags"
                  onClick={() => {
                    clearFilters();
                    onFind();
                  }}
                >
                  Clear filters
                </Word>
              ) : null}
            </>
          ) : (
            <p>No debug logs yet. Enable debug points and interact with the page to see logs here.</p>
          )}
        </div>
      ) : null}
      <TruncationPanel />
    </div>
  );
}
