/**
 * What changed between two logs, or between two marks of one, and whether a log keeps within a budget.
 *
 * A log is a ring: old events make way for new ones, and `clear` empties it. A count over a window with a hole in it is
 * too low, and would pass for good news. So each answer says whether its window is whole, and why not.
 */
import type { Trace, TraceEvent } from "./trace";

/** Its own reports of a broken budget would break the next one */
const BUDGETS_POINT = "system:budgets";
const LONG_TASKS_POINT = "perf:longtasks";
const RENDERS_POINT = "perf:renders";
/** On the lines of a watch, which sees the same commits as a hook in the component */
const WATCH_TAG = "agent-watch";
const FILTERED_TAG = "filtered";
/** As in debugsy's own fan-out view: at least this many components within this time */
const FANOUT_MS = 2;
const FANOUT_COMPONENTS = 3;
const MAX_ROWS = 50;

const round = (ms: number): number => Math.round(ms * 10) / 10;
const numberOf = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const isProblem = ({ kind, level }: TraceEvent): boolean => kind === "error" || level === "error" || level === "critical";

interface Renders {
  readonly component: string;
  commits: number;
  avoidable: number;
}
interface Spans {
  readonly name: string;
  readonly point: string;
  readonly count: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
}
interface Problem {
  readonly message: string;
  readonly point: string;
  readonly level: string;
  count: number;
}
interface Tally {
  readonly events: number;
  readonly kinds: ReadonlyMap<string, number>;
  readonly points: ReadonlyMap<string, number>;
  readonly errors: ReadonlyMap<string, Problem>;
  readonly renders: ReadonlyMap<string, Renders>;
  readonly spans: ReadonlyMap<string, Spans>;
}

function isAvoidable({ phase, tags, changes }: TraceEvent): boolean {
  if (phase === "mount" || !Array.isArray(changes) || (Array.isArray(tags) && tags.includes(FILTERED_TAG))) return false;
  return (changes as { verdict?: unknown }[]).every((change) => change?.verdict === "equal-recreated" || change?.verdict === "fn-recreated");
}

function tally(all: readonly TraceEvent[]): Tally {
  const events = all.filter(({ point }) => point !== BUDGETS_POINT);
  const [kinds, points] = [new Map<string, number>(), new Map<string, number>()];
  const errors = new Map<string, Problem>();
  const renders = new Map<string, Renders & { watched: number; hooks: number }>();
  const times = new Map<string, { name: string; point: string; ms: number[] }>();
  const add = (counts: Map<string, number>, key: string): void => void counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const event of events) {
    const { kind, point, level, message, component, tags } = event;
    add(kinds, kind);
    add(points, point);
    if (isProblem(event)) {
      const key = JSON.stringify([kind === "error" ? event.source : point, message]);
      const known = errors.get(key) ?? { message, point, level, count: 0 };
      known.count++;
      errors.set(key, known);
    }
    // A warning about too many commits is no commit
    if (kind === "render" && typeof component === "string" && level !== "warn") {
      const known = renders.get(component) ?? { component, commits: 0, avoidable: 0, watched: 0, hooks: 0 };
      const commits = numberOf(event.commits) ?? 1;
      known[Array.isArray(tags) && tags.includes(WATCH_TAG) ? "watched" : "hooks"] += commits;
      if (isAvoidable(event)) known.avoidable += commits;
      renders.set(component, known);
    }
    const ms = numberOf(event.durationMs);
    if (kind === "span" && ms !== undefined) {
      const key = JSON.stringify([point, message]);
      const known = times.get(key) ?? { name: message, point, ms: [] };
      known.ms.push(ms);
      times.set(key, known);
    }
  }
  for (const known of renders.values()) {
    known.commits = Math.max(known.watched, known.hooks);
    known.avoidable = Math.min(known.avoidable, known.commits);
  }
  const spans = new Map<string, Spans>();
  for (const [key, { name, point, ms }] of times) {
    ms.sort((a, b) => a - b);
    const at = (share: number): number => round(ms[Math.max(0, Math.ceil(ms.length * share) - 1)]!);
    spans.set(key, { name, point, count: ms.length, p50: at(0.5), p95: at(0.95), max: at(1) });
  }
  return { events: events.length, kinds, points, errors, renders, spans };
}

/** Why some events of `(from, to]` aren't in this log; empty when all of them are. `from` 0: since the page loaded. */
function lossIn(trace: Trace, from = 0, to = Infinity): string[] {
  const { events } = trace;
  const oldest = numberOf(trace.oldestSeq) ?? events[0]?.seq ?? 1;
  const head = (numberOf(trace.nextSeq) ?? (events.at(-1)?.seq ?? 0) + 1) - 1;
  /** The first event there could be in the window. The mark it starts after may be gone. */
  const start = from + 1;
  const reasons: string[] = [];
  // A window with no place for an event has lost none
  if (to > from) {
    if ((numberOf(trace.clearedBeforeSeq) ?? 0) > start) reasons.push("cleared");
    // What is gone was evicted, but for what `clear` took
    if (oldest > Math.max(start, numberOf(trace.clearedBeforeSeq) ?? 0)) reasons.push("evicted");
  }
  const wanted = Math.min(to, head) - Math.max(from, oldest - 1);
  const there = events.filter(({ seq }) => seq > from && seq <= to).length;
  if (there < wanted) reasons.push("missing-events");
  return reasons;
}

export interface Window {
  /** Events after this one count. Default 0: from the start */
  readonly from?: number;
  /** Up to and with this one. Default: to the end */
  readonly to?: number;
  /** The page loads the marks were made in, where that is known */
  readonly bootEpochs?: readonly string[];
}

/** `mark-12` stands for the seq 12, also when the mark itself has left the log */
export function seqOf(mark: string | number): number {
  const seq = typeof mark === "number" ? mark : Number(/^mark-(\d+)$/.exec(mark)?.[1] ?? NaN);
  if (!Number.isInteger(seq) || seq < 0) throw new Error(`"${mark}" is neither a seq nor a markId`);
  return seq;
}

function cut(trace: Trace, { from = 0, to = Infinity, bootEpochs = [] }: Window): { events: readonly TraceEvent[]; reasons: string[] } {
  const reasons = lossIn(trace, from, to);
  // Another page load has counted from 1 again: the same numbers, other events; or numbers this one hasn't reached
  const next = numberOf(trace.nextSeq) ?? Infinity;
  if (bootEpochs.some((epoch) => epoch !== trace.bootEpoch) || from >= next || (to !== Infinity && to >= next)) reasons.push("another-page-load");
  else if (to < from) throw new Error("The window ends before it starts: the marks are the wrong way round");
  return { events: trace.events.filter(({ seq }) => seq > from && seq <= to), reasons };
}

const top = <T>(rows: T[], by: (row: T) => number): T[] => rows.sort((a, b) => by(b) - by(a)).slice(0, MAX_ROWS);

export interface WindowDiff {
  readonly from: number;
  readonly to: number;
  /** Some of the window's events are gone: every count here may be too low */
  readonly incompleteWindow: boolean;
  readonly reasons: readonly string[];
  readonly events: number;
  readonly kinds: Readonly<Record<string, number>>;
  readonly points: Readonly<Record<string, number>>;
  /** `isNew`: not in the log before the window, as far as that goes back */
  readonly errors: readonly { readonly message: string; readonly point: string; readonly level: string; readonly count: number; readonly isNew: boolean }[];
  readonly renders: readonly { readonly component: string; readonly commits: number; readonly avoidable: number }[];
  readonly spans: readonly Spans[];
}

/** What happened between two marks of one page load */
export function diffWindow(trace: Trace, window: Window): WindowDiff {
  const { from = 0, to = (numberOf(trace.nextSeq) ?? 1) - 1 } = window;
  const { events, reasons } = cut(trace, window);
  const within = tally(events);
  const before = tally(trace.events.filter(({ seq }) => seq <= from));
  return {
    from,
    to,
    incompleteWindow: reasons.length > 0,
    reasons,
    events: within.events,
    kinds: Object.fromEntries(within.kinds),
    points: Object.fromEntries(within.points),
    errors: top([...within.errors].map(([key, problem]) => ({ ...problem, isNew: !before.errors.has(key) })), ({ count }) => count),
    renders: top([...within.renders.values()].map(({ component, commits, avoidable }) => ({ component, commits, avoidable })), ({ commits }) => commits),
    spans: top([...within.spans.values()], ({ max }) => max),
  };
}

interface Change {
  readonly before: number;
  readonly after: number;
  readonly delta: number;
}
const changeOf = (before = 0, after = 0): Change => ({ before, after, delta: after - before });

function changesIn(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): Record<string, Change> {
  const keys = [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.get(key) !== after.get(key));
  return Object.fromEntries(keys.map((key) => [key, changeOf(before.get(key), after.get(key))]));
}

/** Two logs, each as a whole: a run before a change and one after it, or one page at two moments. Only what differs. */
export function diffTraces(before: Trace, after: Trace): object {
  const [a, b] = [tally(before.events), tally(after.events)];
  const reasons = [...lossIn(before).map((reason) => `before: ${reason}`), ...lossIn(after).map((reason) => `after: ${reason}`)];
  // Two runs have two tabs. The same tab at another page load has lost what came between the two files.
  if (before.tabId && before.tabId === after.tabId && before.bootEpoch !== after.bootEpoch) reasons.push("another-page-load");
  const side = ({ bootEpoch, events }: Trace, { events: count }: Tally): object => ({ bootEpoch, events: count, fromSeq: events[0]?.seq, toSeq: events.at(-1)?.seq });
  const only = (one: Tally, other: Tally): Problem[] =>
    top([...one.errors].filter(([key]) => !other.errors.has(key)).map(([, problem]) => problem), ({ count }) => count);
  const renders = [...new Set([...a.renders.keys(), ...b.renders.keys()])].map((component) => {
    const [was, is] = [a.renders.get(component), b.renders.get(component)];
    return { component, commits: changeOf(was?.commits, is?.commits), avoidable: changeOf(was?.avoidable, is?.avoidable) };
  });
  const spans = [...new Set([...a.spans.keys(), ...b.spans.keys()])].map((key) => {
    const [was, is] = [a.spans.get(key), b.spans.get(key)];
    const { name, point } = (is ?? was)!;
    const at = (field: "count" | "p50" | "p95" | "max"): Change => {
      const change = changeOf(was?.[field], is?.[field]);
      return { ...change, delta: round(change.delta) };
    };
    return { name, point, count: at("count"), p50: at("p50"), p95: at("p95"), max: at("max") };
  });
  return {
    incompleteWindow: reasons.length > 0,
    reasons,
    before: side(before, a),
    after: side(after, b),
    kinds: changesIn(a.kinds, b.kinds),
    points: changesIn(a.points, b.points),
    errors: { new: only(b, a), resolved: only(a, b) },
    renders: top(
      renders.filter(({ commits, avoidable }) => commits.delta !== 0 || avoidable.delta !== 0),
      ({ commits }) => Math.abs(commits.delta),
    ),
    spans: top(
      spans.filter(({ count, p50, p95, max }) => [count, p50, p95, max].some(({ delta }) => delta !== 0)),
      ({ p95 }) => Math.abs(p95.delta),
    ),
  };
}

// =============================================================================
// Budgets
// =============================================================================

/** The most there may be of each */
export interface BudgetSpec {
  readonly maxErrors?: number;
  /** Commits of all components together */
  readonly maxRenders?: number;
  /** By component name */
  readonly maxRendersByComponent?: Readonly<Record<string, number>>;
  /** From 0 to 1: commits in which no passed value changed, or was only made anew */
  readonly maxAvoidableRenderRatio?: number;
  /** The slowest commit that a `DebugsyProfiler` measured */
  readonly maxProfilerActualMs?: number;
  /** The slowest span. Long tasks and loaded files are no spans of the app's */
  readonly maxSpanDurationMs?: number;
  /** The longest task, where `longTasksCollector` runs */
  readonly maxLongTaskMs?: number;
  /** Times that three or more components rendered again at once */
  readonly maxFanouts?: number;
  readonly maxStoreChanges?: number;
}

export interface BudgetReport {
  /** Every budget holds, over a log that is whole */
  readonly passed: boolean;
  readonly incompleteWindow: boolean;
  readonly reasons: readonly string[];
  readonly checks: readonly { readonly budget: string; readonly limit: number; readonly actual: number; readonly passed: boolean }[];
  /** Budgets that hold only because nothing was recorded that could break them */
  readonly warnings: readonly string[];
}

function fanoutsIn(events: readonly TraceEvent[]): number {
  let found = 0;
  let start = 0;
  let tick = new Set<string>();
  const close = (): void => {
    if (tick.size >= FANOUT_COMPONENTS) found++;
    tick = new Set();
  };
  for (const { kind, level, phase, component, monoMs } of events) {
    const at = numberOf(monoMs);
    if (kind !== "render" || level === "warn" || phase === "mount" || typeof component !== "string" || at === undefined) continue;
    if (at < start || at - start > FANOUT_MS) close();
    if (tick.size === 0) start = at;
    tick.add(component);
  }
  close();
  return found;
}

/** Undefined where the file doesn't say */
function isOn(trace: Trace, point: string): boolean | undefined {
  const { mode, patterns, excluded } = (trace.activation ?? {}) as { mode?: unknown; patterns?: unknown; excluded?: unknown };
  const names = [point, point.replace(/:.*/, ":*"), point.replace(/:.*/, ""), "*"];
  const has = (list: unknown): boolean => Array.isArray(list) && names.some((name) => list.includes(name));
  if (mode !== "all" && mode !== "selective") return undefined;
  return (mode === "all" || has(patterns)) && !has(excluded);
}

const MEASURES: Readonly<Record<Exclude<keyof BudgetSpec, "maxRendersByComponent">, (events: readonly TraceEvent[], all: Tally) => number>> = {
  maxErrors: (events) => events.filter(isProblem).length,
  maxRenders: (_events, { renders }) => sum(renders, ({ commits }) => commits),
  maxAvoidableRenderRatio: (_events, { renders }) => {
    const commits = sum(renders, (render) => render.commits);
    return commits === 0 ? 0 : sum(renders, ({ avoidable }) => avoidable) / commits;
  },
  maxProfilerActualMs: (events) => largest(events.filter(({ kind }) => kind === "render").map(({ actualMs }) => numberOf(actualMs))),
  maxSpanDurationMs: (events) =>
    largest(events.filter(({ kind, point }) => kind === "span" && point !== LONG_TASKS_POINT && point !== "perf:resources").map(({ durationMs }) => numberOf(durationMs))),
  maxLongTaskMs: (events) => largest(events.filter(({ point }) => point === LONG_TASKS_POINT).map(({ durationMs }) => numberOf(durationMs))),
  maxFanouts: fanoutsIn,
  maxStoreChanges: (events) => events.filter(({ kind }) => kind === "store").length,
};
const sum = (renders: Tally["renders"], of: (render: Renders) => number): number => [...renders.values()].reduce((all, one) => all + of(one), 0);
const largest = (values: readonly (number | undefined)[]): number => values.reduce<number>((most, value) => Math.max(most, value ?? 0), 0);

export const BUDGETS = Object.keys(MEASURES) as (keyof typeof MEASURES)[];

/** Throws for a budget there isn't: a typo must not pass for a budget that holds */
export function readBudgets(value: unknown): BudgetSpec {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Budgets must be an object, such as { maxErrors: 0 }");
  const isLimit = (limit: unknown): boolean => typeof limit === "number" && Number.isFinite(limit) && limit >= 0;
  const entries = Object.entries(value).filter(([, limit]) => limit !== undefined);
  let checks = 0;
  for (const [name, limit] of entries) {
    if (name === "maxRendersByComponent") {
      const limits: unknown[] | null = typeof limit === "object" && limit !== null && !Array.isArray(limit) ? Object.values(limit) : null;
      if (!limits?.every(isLimit)) throw new Error('"maxRendersByComponent" must be numbers by component name');
      checks += limits.length;
      continue;
    }
    if (!Object.hasOwn(MEASURES, name)) throw new Error(`There is no budget "${name}". There are: ${[...BUDGETS, "maxRendersByComponent"].join(", ")}`);
    if (!isLimit(limit)) throw new Error(`"${name}" must be a number from 0`);
    checks++;
  }
  // An empty list of components checks nothing, and nothing would pass
  if (checks === 0) throw new Error("No budget was given");
  return Object.fromEntries(entries) as BudgetSpec;
}

/** A window with a hole passes only with `allowIncomplete`: what is gone might have been what breaks the budget */
export function evaluateBudgets(trace: Trace, spec: BudgetSpec, options: Window & { readonly allowIncomplete?: boolean } = {}): BudgetReport {
  const { maxRendersByComponent = {}, ...limits } = readBudgets(spec);
  const { events: all, reasons } = cut(trace, options);
  const events = all.filter(({ point }) => point !== BUDGETS_POINT);
  const counts = tally(events);
  const check = (budget: string, limit: number, actual: number): BudgetReport["checks"][number] => ({
    budget,
    limit,
    actual: Math.round(actual * 1000) / 1000,
    passed: actual <= limit,
  });
  const checks = [
    ...Object.entries(limits).map(([name, limit]) => check(name, limit, MEASURES[name as keyof typeof limits](events, counts))),
    ...Object.entries(maxRendersByComponent).map(([component, limit]) =>
      check(`maxRendersByComponent ${component}`, limit, counts.renders.get(component)?.commits ?? 0),
    ),
  ];
  const warnings: string[] = [];
  const looksAt = (point: string, names: RegExp): void => {
    const budgets = checks.filter(({ budget, actual }) => names.test(budget) && actual === 0).map(({ budget }) => budget);
    if (budgets.length > 0 && isOn(trace, point) === false) warnings.push(`${point} is off, so nothing was recorded for ${budgets.join(", ")}`);
  };
  looksAt(RENDERS_POINT, /Render|Fanout/);
  looksAt(LONG_TASKS_POINT, /LongTask/);
  const incompleteWindow = reasons.length > 0;
  const passed = checks.every((one) => one.passed) && (!incompleteWindow || options.allowIncomplete === true);
  return { passed, incompleteWindow, reasons, checks, warnings };
}
