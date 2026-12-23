import { memo, type ReactElement, type ReactNode, useMemo, useState } from "react";
import type { DebugEvent } from "../core/types";
import { Key, Segmented } from "./controls";
import { eventsText } from "./copy";
import { clockOf, msOf, previewOf } from "./format";
import { useModel, useView } from "./hooks";
import { shownLog } from "./model";
import { ChangePills, DebugValueTree } from "./value-tree";
import { VirtualList } from "./virtual-list";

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

function Details({ event }: { readonly event: DebugEvent }): ReactElement {
  const facts = [
    `seq ${event.seq}`,
    `+${msOf(event.monoMs)}`,
    event.kind,
    event.kind === "span" && `${event.status}, ${msOf(event.durationMs)}`,
    event.kind === "error" && `${event.source}, ${event.count}×`,
    event.kind === "render" && event.actualMs !== undefined && `${msOf(event.actualMs)} of ${msOf(event.baseMs ?? 0)}`,
    event.traceId && `trace ${event.traceId.slice(0, 8)}`,
    event.spanId && `span ${event.spanId.slice(0, 8)}`,
    ...(event.tags ?? []).map((tag) => `#${tag}`),
  ].filter((fact) => typeof fact === "string");
  return (
    <div className="dbg-details" role="gridcell">
      <p className="dbg-full">{event.message}</p>
      <p className="dbg-faint">{facts.join(" · ")}</p>
      {"changes" in event && event.changes?.length ? (
        <Block title="Changes">
          <ChangePills changes={event.changes} />
        </Block>
      ) : null}
      {event.data === undefined ? null : (
        <Block title="Data">
          <DebugValueTree value={event.data} defaultOpen />
        </Block>
      )}
      {event.kind === "log" && event.cause !== undefined ? (
        <Block title="Cause">
          <DebugValueTree value={event.cause} defaultOpen />
        </Block>
      ) : null}
      {event.kind === "span" && event.annotations?.length ? (
        <Block title="Annotations">
          {event.annotations.map((note, i) => (
            <DebugValueTree key={i} value={note} />
          ))}
        </Block>
      ) : null}
      {event.kind === "span" && event.result !== undefined ? (
        <Block title="Result">
          <DebugValueTree value={event.result} defaultOpen />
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
  /** Null in the list; the timeline's stretch otherwise */
  readonly start: number | null;
  readonly length: number;
}

const Row = memo(function Row({ event, open, start, length }: RowProps): ReactElement {
  const from = start === null ? 0 : startOf(event);
  return (
    <>
      <div className="dbg-row-head" data-level={event.level} data-kind={event.kind}>
        <span className="dbg-time" role="gridcell">
          {start === null ? clockOf(event.ts) : `+${msOf(from - start)}`}
        </span>
        <span className="dbg-level" role="gridcell">
          {event.kind === "mark" ? "mark" : event.level}
        </span>
        <span className="dbg-point" role="gridcell" title={event.point}>
          {event.point}
        </span>
        <span className="dbg-message" role="gridcell">
          <span className="dbg-message-text">{event.message}</span>
          {event.kind === "span" ? <span className="dbg-chip">{msOf(event.durationMs)}</span> : null}
          {event.kind === "error" && event.count > 1 ? <span className="dbg-chip">{event.count}×</span> : null}
          {event.tags?.map((tag) => (
            <span key={tag} className="dbg-chip">
              {tag}
            </span>
          ))}
          {start === null && event.data !== undefined && event.kind !== "error" ? <span className="dbg-preview">{previewOf(event.data)}</span> : null}
        </span>
        {start === null ? null : (
          <span className="dbg-track" role="gridcell">
            <span className="dbg-bar" style={{ left: percent((from - start) / length), width: percent((event.monoMs - from) / length) }} />
          </span>
        )}
      </div>
      {open ? <Details event={event} /> : null}
    </>
  );
});

const TICKS = [0, 0.25, 0.5, 0.75, 1];

function Ruler({ length }: { readonly length: number }): ReactElement {
  return (
    <div className="dbg-ruler" aria-hidden="true">
      <span className="dbg-label">Start</span>
      <span />
      <span />
      <span />
      <span className="dbg-track">
        {TICKS.map((tick) => (
          <span key={tick} className="dbg-tick" style={{ left: percent(tick) }}>
            {msOf(tick * length)}
          </span>
        ))}
      </span>
    </div>
  );
}

const NONE_OPEN: ReadonlySet<number> = new Set();

export function StreamView({ events, error }: { readonly events: readonly DebugEvent[]; readonly error: string | null }): ReactElement {
  const model = useModel();
  const view = useView();
  const { query, regex, timeline } = view;
  const [expanded, setExpanded] = useState(NONE_OPEN);
  const range = useMemo(() => rangeOf(events), [events]);
  const empty = shownLog(view).events.length === 0;
  return (
    <div className="dbg-view" data-timeline={timeline || undefined}>
      <div className="dbg-filter">
        <input
          className="dbg-input"
          type="text"
          data-dbg-query=""
          aria-label="Filter the log"
          aria-invalid={error !== null}
          title="point:auth:*  level:warn,error  kind:render  tag:x  -tag:noise  text  /pattern/"
          placeholder="Filter: point:auth:* level:error -tag:noise /pattern/"
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => model.set({ query: event.target.value })}
        />
        <Key pressed={regex} label="Take the text as a pattern" className="dbg-square" onClick={() => model.set({ regex: !regex })}>
          .*
        </Key>
        <Segmented
          label="Show as"
          value={timeline ? "timeline" : "list"}
          options={[
            ["list", "List"],
            ["timeline", "Timeline"],
          ]}
          onChange={(value) => model.set({ timeline: value === "timeline" })}
        />
      </div>
      {timeline ? <Ruler length={range.length} /> : null}
      <VirtualList
        items={events}
        expanded={expanded}
        label="Log"
        onExpand={(seq, open) => {
          const next = new Set(expanded);
          if (open) next.add(seq);
          else next.delete(seq);
          setExpanded(next);
        }}
        onCopy={(event) => void model.copy(eventsText([event], "ndjson"), `event ${event.seq}`)}
      >
        {(event, open) => <Row event={event} open={open} start={timeline ? range.start : null} length={timeline ? range.length : 1} />}
      </VirtualList>
      {events.length === 0 ? (
        <p className="dbg-empty">{empty ? "Nothing logged yet. Turn a point on, or use the app." : "Nothing matches the filter."}</p>
      ) : null}
    </div>
  );
}
