/** What differs between two moments of the log or two traces, and whether the app keeps within its limits. */
import { type ReactElement, type ReactNode, useEffect, useMemo, useState } from "react";
import { type BudgetReport, type BudgetSpec, type BudgetVerdict, evaluateBudgets } from "../../inspect/budgets";
import { type CountDelta, diffMarks, diffTraces, type SpanStats, type WindowDiff } from "../../inspect/trace-diff";
import type { IncompleteReason } from "../../inspect/window";
import type { RuntimeSnapshot } from "../../kernel/types";
import { mark } from "../actions";
import { Block, Facts, Notice, OneOf, Word } from "../controls";
import { msOf, timeOf } from "../format";
import { useModel, useView } from "../hooks";
import { useLogState } from "../use-log";

/** Between two looks at the budgets, and only while the page has nothing better to do */
const TICK_MS = 250;
const MAX_LINES = 50;

const Incomplete = ({ reasons }: { readonly reasons: readonly IncompleteReason[] }): ReactElement | null =>
  reasons.length > 0 ? (
    <Notice tone="warn">Not all of the log is there ({[...new Set(reasons)].join(", ").replaceAll("-", " ")}): more may have happened.</Notice>
  ) : null;

// =============================================================================
// Differences
// =============================================================================

/** More of it is worse, unless it is only more of the log */
function Delta({ of: { before, after, delta }, show = String, plain }: { readonly of: CountDelta; show?(n: number): string; readonly plain?: boolean }): ReactElement {
  return (
    <span className="dbg-count" data-tone={plain || !delta ? undefined : delta > 0 ? "err" : "ok"}>
      {show(before)} → {show(after)} <b>{`${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${show(Math.abs(delta))}`}</b>
    </span>
  );
}

type Line = readonly [name: string, what: ReactNode];

/** Nothing where nothing differs */
const Lines = ({ title, of }: { readonly title: string; readonly of: readonly Line[] }): ReactElement | null =>
  of.length > 0 ? (
    <Block title={title}>
      <Facts of={of.slice(0, MAX_LINES)} />
      {of.length > MAX_LINES ? <p className="dbg-faint">… {of.length - MAX_LINES} more</p> : null}
    </Block>
  ) : null;

const slow = (stats: SpanStats | null): string => (stats ? msOf(stats.p95) : "none");

const Changes = ({ diff: { totals, errors, renders, churn, spans, points } }: { readonly diff: WindowDiff }): ReactElement => (
  <>
    <Lines title="In all" of={Object.entries(totals).map(([name, delta]) => [name, <Delta key="" of={delta} plain={name === "events"} />])} />
    <Lines title="Errors" of={errors.map((error) => [`${error.source}: ${error.message}`, <>{error.change} <Delta of={error} /></>])} />
    <Lines
      title="Commits"
      of={renders.flatMap(({ component, commits, avoidable }): Line[] => [
        [component, <Delta key="" of={commits} />],
        ...(avoidable.delta ? [[`${component}, avoidable`, <Delta key="" of={avoidable} />] as const] : []),
      ])}
    />
    <Lines title="Changed values" of={churn.map((change) => [`${change.name}: ${change.verdict}`, <Delta key="" of={change} />])} />
    <Lines
      title="Slow spans (95th percentile)"
      of={spans.map(({ point, name, before, after, p95Delta }) => [
        `${point} ${name}`,
        p95Delta === null ? `${slow(before)} → ${slow(after)}` : <Delta key="" of={{ before: before!.p95, after: after!.p95, delta: p95Delta }} show={msOf} />,
      ])}
    />
    <Lines title="Points" of={points.map((point) => [`${point.point} (${point.kind})`, <Delta key="" of={point} plain />])} />
  </>
);

/** Between two marks of the log on screen; or, with a trace file open, between that and the app's log */
function DiffView(): ReactElement {
  const model = useModel();
  const { replay, live } = useView();
  const { shown } = useLogState();
  const [chosen, setChosen] = useState<{ readonly from?: string; readonly to?: string }>({});
  const [byMarks, setByMarks] = useState(false);
  /** By a mark's own words, where the log still has them */
  const marks = useMemo(() => {
    const said = new Map(shown.events.flatMap((event) => (event.kind === "mark" ? [[event.markId, `${event.message} (${timeOf(event.ts)})`]] : [])));
    return (shown.marks ?? []).map(({ markId }) => [markId, said.get(markId) ?? markId] as const);
  }, [shown]);
  /** The last two, until the reader has chosen */
  const idOf = (wanted: string | undefined, at: number): string | undefined => (marks.find(([id]) => id === wanted) ?? marks.at(at))?.[0];
  const [from, to] = [idOf(chosen.from, -2), idOf(chosen.to, -1)];
  const other = replay && !byMarks ? replay : null;
  const traceDiff = useMemo(() => other && diffTraces(other.trace, live), [other, live]);
  const markDiff = useMemo(() => (from && to ? diffMarks(shown, from, to) : null), [shown, from, to]);
  return (
    <div className="dbg-page dbg-scroll">
      {replay ? (
        <OneOf
          label="Compare"
          options={["This file with this page", "Marks in this file"]}
          value={byMarks ? "Marks in this file" : "This file with this page"}
          onChoose={(name) => setByMarks(name.startsWith("Marks"))}
        />
      ) : null}
      {traceDiff ? (
        <>
          <Incomplete reasons={[...traceDiff.incomplete.before, ...traceDiff.incomplete.after]} />
          <Changes diff={traceDiff} />
        </>
      ) : markDiff ? (
        <>
          {(["from", "to"] as const).map((side) => (
            <OneOf key={side} label={side} options={marks} value={side === "from" ? from : to} onChoose={(id) => setChosen({ from, to, [side]: id })}>
              <span className="dbg-label dbg-side">{side}</span>
            </OneOf>
          ))}
          <Incomplete reasons={markDiff.reasons} />
          {markDiff.recorded ? (
            // Only the total: its errors are the captured ones alone, and those under "In all" are the logged ones too
            <p>Events between them: {markDiff.recorded.total}</p>
          ) : null}
          <Changes diff={markDiff.changes} />
        </>
      ) : (
        <div className="dbg-empty">
          Put a mark, use the app, and put another: here is what happened in between. Or open a trace file to compare it with this page.
          {replay ? null : (
            <Word tone="led" onClick={() => mark(model)}>
              Put a mark
            </Word>
          )}
        </div>
      )}
    </div>
  );
}

// =============================================================================
// Budgets
// =============================================================================

/** The verdicts, or why the limits themselves are no good */
type Checked = { readonly report: BudgetReport; readonly error?: undefined } | { readonly report?: undefined; readonly error: string };

function check(log: RuntimeSnapshot, budgets: BudgetSpec): Checked {
  try {
    return { report: evaluateBudgets(log, budgets) };
  } catch (error) {
    return { error: String((error as Error).message) };
  }
}

/** `maxRendersByComponent` of `Card` is `renders of Card` */
const nameOf = ({ budget, component }: BudgetVerdict): string =>
  `${budget.replace(/^max|ByComponent$/g, "").replace(/\B[A-Z]/g, " $&").toLowerCase()}${component === undefined ? "" : ` of ${component}`}`;
const amounts = ({ measured, limit, unit }: BudgetVerdict): string => {
  const show = (n: number): string => (unit === "ms" ? msOf(n) : unit === "ratio" ? `${Math.round(n * 100)}%` : String(n));
  return `${show(measured)}, at most ${show(limit)}`;
};

function BudgetsView(): ReactElement {
  const { budgets } = useView();
  const { shown } = useLogState();
  const checked = useMemo(() => budgets && check(shown, budgets), [shown, budgets]);
  if (!checked?.report) {
    return <p className="dbg-empty">{checked?.error ?? "No budgets are set. Give the panel some: budgets={{ maxErrors: 0, maxProfilerActualMs: 16 }}"}</p>;
  }
  const { reasons, verdicts } = checked.report;
  return (
    <div className="dbg-page dbg-scroll">
      <Incomplete reasons={reasons} />
      <Facts
        label="Budgets"
        of={verdicts.map((verdict) => [
          nameOf(verdict),
          <span key="" className="dbg-count" data-tone={verdict.pass ? "ok" : "err"}>
            {amounts(verdict)} <b>{verdict.pass ? "within" : "over"}</b>
          </span>,
        ])}
      />
    </div>
  );
}

/**
 * In the tray while a limit is broken. It looks at most once a tick, when the page is idle, and only at a log that has
 * changed. It logs nothing itself, and `system:budgets`, where others may log a breach, counts for nothing: neither can
 * set off the next look and the next breach.
 */
function Badge(): ReactElement | null {
  const model = useModel();
  const { budgets } = useView();
  const [checked, setChecked] = useState<Checked>();
  useEffect(() => {
    if (!budgets) return;
    let seen = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = (): void => {
      timer = undefined;
      const { events, clearedBeforeSeq, oldestSeq } = model.get().live;
      let last = events.length - 1;
      while (events[last]?.point === "system:budgets") last--;
      const now = [events[last]?.seq, clearedBeforeSeq, oldestSeq].join();
      if (now !== seen) setChecked(check(model.get().live, budgets));
      seen = now;
    };
    const idle = typeof requestIdleCallback === "function" ? requestIdleCallback : (run: () => void) => setTimeout(run);
    let isOver = false;
    const soon = (): void => void (timer ??= setTimeout(() => idle(() => isOver || look()), TICK_MS));
    soon();
    const unsubscribe = model.subscribe(soon);
    return () => {
      isOver = true;
      unsubscribe();
      clearTimeout(timer);
    };
  }, [model, budgets]);

  const over = checked?.report?.verdicts.filter(({ pass }) => !pass) ?? [];
  if (!checked?.error && !over.length) return null;
  return (
    <div className="dbg-set">
      <Word
        lamp="caution"
        tone="caution"
        label={checked?.error ? "Budgets can't be read" : `Budgets: ${over.length} over`}
        hint={checked?.error ?? over.map((verdict) => `${nameOf(verdict)}: ${amounts(verdict)}`).join(" · ")}
        onClick={() => {
          model.set({ tab: "budgets" });
          model.setMode("full");
        }}
      >
        Budget
      </Word>
      <span className="dbg-label dbg-over">{checked?.error ? "?" : over.length} over</span>
    </div>
  );
}

export const views = { diff: DiffView, budgets: BudgetsView, badge: Badge };

export const css =
  ".dbg-side{width:40px}" +
  ".dbg-page .dbg-facts{max-width:640px}" +
  ".dbg-count>b{color:var(--tone,var(--ui-fg))}" +
  ".dbg-empty>.dbg-word{margin:8px auto 0}" +
  ".dbg-over{min-width:7ch;padding:4px 6px}";
