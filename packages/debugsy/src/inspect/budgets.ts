/**
 * Performance budgets: plain JSON limits, checked against the log. Only reads, so checking one renders nothing.
 *
 * Whoever logs a breach does so in the point `system:budgets`, and nothing in that point counts here: a breach that
 * is logged as an error can't break the budget again.
 */
import type { DebugEvent, RuntimeSnapshot } from "../kernel/types";
import { commitsIn } from "./commits";
import { fanoutsIn } from "./fanout";
import { isError } from "./shared";
import { type IncompleteReason, type SnapshotWindow, windowOf } from "./window";

const BUDGETS_POINT = "system:budgets";
const LONG_TASKS = "perf:longtasks";
/** Spans that the browser measured, not the app */
const OBSERVED = [LONG_TASKS, "perf:resources"];

/** Each is the most there may be. A point that is off logs nothing, and nothing is within every budget. */
export interface BudgetSpec {
  /** Errors, and React's warnings */
  readonly maxErrors?: number;
  /** Commits of all tracked components together. Renders React threw away, and Strict Mode's second ones, are none */
  readonly maxRenders?: number;
  /** Commits of one component, by its name */
  readonly maxRendersByComponent?: Readonly<Record<string, number>>;
  /** 0 to 1: of the commits that `useWhyRendered` explained, those where every changed value was only made anew */
  readonly maxAvoidableRenderRatio?: number;
  /** The slowest commit in a `<DebugsyProfiler>`, in ms */
  readonly maxProfilerActualMs?: number;
  /** The longest span the app logged, in ms */
  readonly maxSpanDurationMs?: number;
  /** The longest task `longTasksCollector` saw, in ms */
  readonly maxLongTaskMs?: number;
  /** Times that three or more components rendered together */
  readonly maxFanouts?: number;
  /** Updates of the stores that `attachStore` follows */
  readonly maxStoreChanges?: number;
}

export interface BudgetVerdict {
  readonly budget: keyof BudgetSpec;
  /** With `maxRendersByComponent`, whose budget it is */
  readonly component?: string;
  readonly limit: number;
  readonly measured: number;
  readonly unit: "count" | "ms" | "ratio";
  /** Whether what was measured is within the limit. In an incomplete window more may have happened */
  readonly pass: boolean;
  readonly incompleteWindow: boolean;
}

export interface BudgetReport {
  /** Every verdict passes, in a window that has all its events */
  readonly pass: boolean;
  readonly incompleteWindow: boolean;
  readonly reasons: readonly IncompleteReason[];
  readonly verdicts: readonly BudgetVerdict[];
}

/** What `assertBudget` throws */
export interface BudgetError extends Error {
  readonly name: "BudgetError";
  readonly report: BudgetReport;
}

type Rule = readonly [unit: BudgetVerdict["unit"], measure: (events: readonly DebugEvent[]) => number];

const longest = (all: readonly number[]): number => all.reduce((max, ms) => Math.max(max, ms), 0);

const total = (events: readonly DebugEvent[], field: "commits" | "explained" | "avoidable"): number =>
  [...commitsIn(events).values()].reduce((sum, count) => sum + count[field], 0);

const RULES: Readonly<Record<Exclude<keyof BudgetSpec, "maxRendersByComponent">, Rule>> = {
  maxErrors: ["count", (events) => events.filter(isError).length],
  maxRenders: ["count", (events) => total(events, "commits")],
  maxAvoidableRenderRatio: ["ratio", (events) => total(events, "avoidable") / Math.max(1, total(events, "explained"))],
  maxProfilerActualMs: ["ms", (events) => longest(events.map((event) => (event.kind === "render" ? (event.actualMs ?? 0) : 0)))],
  maxSpanDurationMs: [
    "ms",
    (events) => longest(events.map((event) => (event.kind === "span" && !OBSERVED.includes(event.point) ? event.durationMs : 0))),
  ],
  maxLongTaskMs: ["ms", (events) => longest(events.map((event) => (event.kind === "span" && event.point === LONG_TASKS ? event.durationMs : 0)))],
  maxFanouts: ["count", (events) => fanoutsIn(events).length],
  maxStoreChanges: ["count", (events) => events.filter(({ kind }) => kind === "store").length],
};

/**
 * Checks each budget against the log, or against the part of it that `window` names. Throws where a budget isn't one:
 * a name with a typo in it would otherwise pass for ever.
 */
export function evaluateBudgets(snapshot: RuntimeSnapshot, budgets: BudgetSpec, window?: SnapshotWindow): BudgetReport {
  const { events: all, reasons } = windowOf(snapshot, window);
  const events = all.filter(({ point }) => point !== BUDGETS_POINT);
  const incompleteWindow = reasons.length > 0;
  const verdict = (budget: keyof BudgetSpec, limit: unknown, [unit, measure]: Rule, component?: string): BudgetVerdict => {
    if (typeof limit !== "number" || !Number.isFinite(limit) || limit < 0) throw new TypeError(`Budget ${budget} needs a number of 0 or more`);
    const measured = measure(events);
    return { budget, ...(component !== undefined && { component }), limit, measured, unit, pass: measured <= limit, incompleteWindow };
  };
  const verdicts = Object.entries(budgets).flatMap(([name, limit]: [string, unknown]): BudgetVerdict[] => {
    if (limit === undefined) return [];
    if (name === "maxRendersByComponent") {
      if (typeof limit !== "object" || !limit || Array.isArray(limit)) throw new TypeError(`Budget ${name} needs a limit for each component`);
      const counts = commitsIn(events);
      return Object.entries(limit).map(([component, most]) =>
        verdict(name, most, ["count", () => counts.get(component)?.commits ?? 0], component),
      );
    }
    if (!Object.hasOwn(RULES, name)) throw new TypeError(`Unknown budget ${JSON.stringify(name)}`);
    const budget = name as keyof typeof RULES;
    return [verdict(budget, limit, RULES[budget])];
  });
  return { pass: !incompleteWindow && verdicts.every(({ pass }) => pass), incompleteWindow, reasons, verdicts };
}

const inWords = ({ budget, component, limit, measured, unit }: BudgetVerdict): string => {
  const show = (n: number): string => `${Number(n.toFixed(2))}${unit === "ms" ? " ms" : ""}`;
  return `${budget}${component === undefined ? "" : `[${component}]`} is ${show(measured)}, at most ${show(limit)}`;
};

export interface AssertBudgetOptions extends SnapshotWindow {
  /** Accept a window that has lost events: a breach still throws, and one among the lost events goes unseen. Default false */
  readonly allowIncomplete?: boolean;
}

/**
 * Throws a `BudgetError` with the report on it when a budget is exceeded, or when events are missing, so that nobody
 * can say. After a `clear()`, or in a long session, start the window at a mark.
 */
export function assertBudget(
  snapshot: RuntimeSnapshot,
  budget: BudgetSpec,
  { allowIncomplete = false, ...window }: AssertBudgetOptions = {},
): void {
  const report = evaluateBudgets(snapshot, budget, window);
  const problems = report.verdicts.filter(({ pass }) => !pass).map(inWords);
  if (report.incompleteWindow && !allowIncomplete) problems.push(`events are missing (${report.reasons.join(", ")})`);
  if (problems.length === 0) return;
  throw Object.assign(new Error(`Budget failed: ${problems.join("; ")}`), { name: "BudgetError", report }) as BudgetError;
}
