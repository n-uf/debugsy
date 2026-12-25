/** Renders by component, problems by what they say, components that rendered together, and how the page is doing. */
import { type ReactElement, type ReactNode, useEffect, useMemo, useState } from "react";
import { explainRender } from "../../inspect/explain";
import { type Fanout, fanoutsIn } from "../../inspect/fanout";
import { dedupErrors, type ErrorGroup, groupEvents, type RenderGroup } from "../../inspect/groups";
import { type HealthPage, readHealthMetrics } from "../../inspect/health-model";
import { dsy } from "../../kernel/api";
import { copy } from "../actions";
import { Block, Facts, Notice, toneOf, Word } from "../controls";
import { errorPacket, renderPacket } from "../copy";
import { clockOf, counted, msOf, timeOf, unitOf } from "../format";
import { useModel } from "../hooks";
import { useRows } from "../rows";
import { useLogState } from "../use-log";
import { DebugValueTree, VALUES_CSS } from "../value-tree";
import { Changes, Stack } from "./inspector";

/** More lines than this say no more */
const MAX_GROUPS = 200;

interface GroupListProps<T> {
  readonly groups: readonly T[];
  readonly label: string;
  readonly empty: string;
  /** Keep it the same function */
  keyOf(group: T): string;
  packet(group: T): string;
  head(group: T): ReactNode;
  details(group: T): ReactNode;
}

function GroupList<T>({ groups, label, empty, keyOf, packet, head, details }: GroupListProps<T>): ReactElement {
  const model = useModel();
  const shown = useMemo(() => groups.slice(0, MAX_GROUPS), [groups]);
  const { expanded, onExpand } = useRows(useMemo(() => shown.map(keyOf), [shown, keyOf]));
  if (!shown.length) return <p className="dbg-empty">{empty}</p>;
  return (
    <ul className="dbg-groups dbg-scroll" aria-label={label}>
      {shown.map((group) => {
        const key = keyOf(group);
        const open = expanded.has(key);
        return (
          <li key={key}>
            <div className="dbg-group-line">
              <button type="button" className="dbg-group-head" aria-expanded={open} onClick={() => onExpand(key, !open)}>
                <span className="dbg-caret" />
                {head(group)}
              </button>
              <Word tone="led" title="Copy what's known of it, as text for an agent" onClick={() => void copy(model, packet(group), "for the agent")}>
                Copy for Agent
              </Word>
            </div>
            {open ? <div className="dbg-details dbg-box">{details(group)}</div> : null}
          </li>
        );
      })}
      {groups.length > MAX_GROUPS ? <li className="dbg-faint">… {groups.length - MAX_GROUPS} more</li> : null}
    </ul>
  );
}

type Count = readonly [value: number | string, unit?: string, tone?: "warn" | "err"];

const Counts = ({ of }: { readonly of: readonly Count[] }): ReactNode =>
  of.map(([value, unit, tone], i) => (
    <span key={i} className="dbg-count dbg-faint" data-tone={tone}>
      <b>{value}</b>
      {unit ? ` ${unit}` : null}
    </span>
  ));

const Name = ({ children, short }: { readonly children: string; readonly short?: boolean }): ReactElement => (
  <span className="dbg-group-name dbg-cut" title={children} data-short={short || undefined}>
    {children}
  </span>
);

// =============================================================================
// Renders
// =============================================================================

/** What is wrong with a component's renders, and nothing where nothing is */
const troublesOf = ({ avoidable, slow, alerts }: RenderGroup): readonly Count[] =>
  ([[avoidable, "avoidable", "warn"], [slow, "slow", "err"], [alerts, unitOf(alerts, "alert"), "warn"]] as const).filter(([value]) => value > 0);

function RenderDetails({ group }: { readonly group: RenderGroup }): ReactElement {
  const { commits, alerts, worst, last, lastSeq, lastMessage, changes } = group;
  const facts = [counted(commits, "commit"), ...troublesOf(group).map(([value, unit]) => `${value} ${unit}`)];
  // The sentence has the time of a commit; of a single one only the time without memoisation is news
  const tellsWorst = worst && (commits > 1 || msOf(worst.baseMs) !== msOf(worst.actualMs));
  return (
    <>
      <p className="dbg-full">{explainRender(last)}</p>
      {commits > 1 || alerts > 0 ? <p className="dbg-faint">{facts.join(" · ")}</p> : null}
      {last.seq === lastSeq ? null : <p className="dbg-faint">{lastMessage}</p>}
      {tellsWorst ? <p className="dbg-faint">{`Slowest commit ${msOf(worst.actualMs)}, ${msOf(worst.baseMs)} without memoisation`}</p> : null}
      <Changes title="Last changes" changes={changes} />
    </>
  );
}

const componentOf = ({ component }: RenderGroup): string => component;

const sharedIn = ({ sharedKeys }: Fanout): string => (sharedKeys.length > 0 ? ` · shared: ${sharedKeys.join(", ")}` : "");

function RendersView(): ReactElement {
  const model = useModel();
  const { shown } = useLogState();
  const groups = useMemo(() => groupEvents(shown.events).renders, [shown]);
  const fanouts = useMemo(() => fanoutsIn(shown.events), [shown]);
  const last = fanouts.at(-1);
  return (
    <>
      {last ? (
        <Notice tone="warn" className="dbg-fanout" onClick={() => model.set({ tab: "fanout" })}>
          <b>Fan-out: {last.components.length} components in 1 tick</b>
          {sharedIn(last)} · {last.components.slice(0, 6).join(", ")}
          {last.components.length > 6 ? " …" : null}
          {fanouts.length > 1 ? ` (+${fanouts.length - 1} earlier)` : null}
        </Notice>
      ) : null}
      <GroupList
        groups={groups}
        label="Renders by component"
        empty="No renders logged. Turn perf:renders on for useWhyRendered, or perf:profiler for <DebugsyProfiler>."
        keyOf={componentOf}
        packet={renderPacket}
        head={(group) => (
          <>
            <Name>{group.component}</Name>
            <Counts
              of={[
                [group.commits, unitOf(group.commits, "commit")],
                ...troublesOf(group),
                ...(group.worst ? [[msOf(group.worst.actualMs), group.commits > 1 ? "worst" : undefined] as const] : []),
              ]}
            />
          </>
        )}
        details={(group) => <RenderDetails group={group} />}
      />
    </>
  );
}

function FanoutView(): ReactElement {
  const { shown } = useLogState();
  const fanouts = useMemo(() => fanoutsIn(shown.events).reverse().slice(0, MAX_GROUPS), [shown]);
  if (!fanouts.length) return <p className="dbg-empty">Nothing made three or more tracked components render in one tick.</p>;
  return (
    <div className="dbg-page dbg-scroll">
      {fanouts.map((fanout) => (
        <p key={fanout.seq} className="dbg-full">
          <Counts of={[[fanout.components.length, `components, seq ${fanout.seq}–${fanout.lastSeq}`, "warn"]]} />
          {` ${fanout.components.join(", ")}${sharedIn(fanout)}`}
        </p>
      ))}
    </div>
  );
}

// =============================================================================
// Errors
// =============================================================================

/** On one line, it is read in the row itself */
const isShort = (message: string): boolean => !message.includes("\n") && message.length <= 80;

const ErrorDetails = ({ group }: { readonly group: ErrorGroup }): ReactElement => {
  const { message, point, lastTs, lastSeq, count, componentStack, ownerStack, breadcrumbs, data } = group;
  return (
    <>
      {isShort(message) ? null : <p className="dbg-full">{message}</p>}
      <p className="dbg-faint">{[point, clockOf(lastTs), `seq ${lastSeq}`, counted(count, "occurrence")].join(" · ")}</p>
      <Stack title="Component stack" text={componentStack} />
      <Stack title="Owner stack" text={ownerStack} />
      <Stack title="Before it" text={breadcrumbs.map(({ ts, type, target }) => `${clockOf(ts)} ${type} ${target}`).join("\n")} />
      {data === undefined ? null : (
        <Block title="Data">
          <DebugValueTree value={data} defaultOpen />
        </Block>
      )}
    </>
  );
};

const keyOfError = ({ key }: ErrorGroup): string => key;

function ErrorsView(): ReactElement {
  const { shown } = useLogState();
  return (
    <GroupList
      groups={useMemo(() => dedupErrors(shown.events), [shown])}
      label="Errors and warnings"
      empty="No errors or warnings."
      keyOf={keyOfError}
      packet={errorPacket}
      head={({ lastTs, level, source, message, count }) => (
        <>
          <span className="dbg-faint">{timeOf(lastTs)}</span>
          <span className="dbg-level" data-tone={toneOf(level)}>
            {level}
          </span>
          <span className="dbg-tag">{source}</span>
          {/* A short one is nowhere else: where the panel is too narrow for it, the open row shows it on more lines */}
          <Name short={isShort(message)}>{message}</Name>
          {count > 1 ? <span className="dbg-log-freq">×{count}</span> : null}
        </>
      )}
      details={(group) => <ErrorDetails group={group} />}
    />
  );
}

// =============================================================================
// Health
// =============================================================================

const measure = (): ReturnType<typeof readHealthMetrics> => readHealthMetrics({ page: window as HealthPage });
const megabytes = (bytes: number): string => `${Math.round(bytes / 1_048_576)} MB`;

/** Puts them into the log, in `system:health`. The counts are in the message too: in production the data shows as its type only. */
export function logHealth(): void {
  const health = measure();
  const { eventCount, errorCount, renderCount, activePoints } = health.debugsy;
  const heap = health.memory ? `, ${megabytes(health.memory.usedBytes)} heap` : "";
  const message = `Health snapshot · ${eventCount} events, ${errorCount} errors, ${renderCount} renders, ${activePoints} points${heap}`;
  dsy.log("system:health", "info", message, health, { tags: ["health"] });
}

/** Read as it opens and every two seconds after. Nothing of it is logged: the word Health beside the log does that. */
function HealthView(): ReactElement {
  const [health, setHealth] = useState(measure);
  useEffect(() => {
    const timer = setInterval(() => setHealth(measure()), 2000);
    return () => clearInterval(timer);
  }, []);
  const { memory, viewport, debugsy } = health;
  const facts: readonly (readonly [string, string | number | false | undefined])[] = [
    ["Up for", msOf(health.uptimeMs)],
    ["Heap", memory && `${megabytes(memory.usedBytes)} of ${megabytes(memory.limitBytes)}`],
    ["Elements", health.domElements],
    ["Window", viewport && `${viewport.width}×${viewport.height}`],
    ["Cores", health.hardwareConcurrency],
    ["Events", debugsy.eventCount],
    ["Evicted", debugsy.evictedCount],
    ["Errors", debugsy.errorCount],
    ["Renders", debugsy.renderCount],
    ["Points on", debugsy.activePoints],
    ["Logging", debugsy.stopped ? "stopped" : "on"],
  ];
  return (
    <div className="dbg-page dbg-scroll">
      <Facts label="Health" of={facts.filter(([, value]) => value !== undefined)} />
    </div>
  );
}

export const views = { renders: RendersView, errors: ErrorsView, fanout: FanoutView, health: HealthView };

export const css =
  VALUES_CSS +
  ".dbg-groups{flex:1;min-height:0;container:dbg-groups/inline-size;font:11.5px/1.45 var(--mono)}" +
  ".dbg-groups>li{border-bottom:1px solid var(--ui-line)}" +
  ".dbg-group-line{display:flex;align-items:start;gap:8px;padding:2px 8px 2px 0}" +
  ".dbg-group-line:hover{background:var(--ui-hover)}" +
  ".dbg-group-head{display:flex;align-items:center;flex:1;gap:10px;min-width:0;min-height:22px;padding-left:10px;cursor:pointer}" +
  "[aria-expanded=true]>[data-short]{white-space:normal}" +
  ".dbg-groups .dbg-details{margin:2px 10px 8px 24px;font-size:11px}" +
  ".dbg-level{flex:none;width:56px;text-align:left;color:var(--tone)}" +
  ".dbg-count{flex:none}" +
  ".dbg-count>b{color:var(--tone,var(--ui-fg))}" +
  ".dbg-page>.dbg-facts{max-width:360px}" +
  // Too narrow for one line: what doesn't fit goes to the next, so that no name is squeezed out by the numbers beside it
  "@container dbg-groups (width<700px){.dbg-group-head{position:relative;flex-wrap:wrap;gap:2px 10px;padding-left:24px}.dbg-group-head>.dbg-caret{position:absolute;inset:7px auto auto 10px}}" +
  "@container dbg-groups (width<470px){.dbg-group-head>.dbg-tag{display:none}}";
