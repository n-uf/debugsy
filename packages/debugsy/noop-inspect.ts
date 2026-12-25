/**
 * `@n-uf/debugsy/noop/inspect`: the names of `@n-uf/debugsy/inspect` with nothing behind them. What it can't know it
 * doesn't claim: a value reads as hidden, a window as incomplete, and no budget passes. `assertBudget` never throws.
 */
import type * as real from "./inspect";

export type * from "./inspect";

const nothing = (): void => {};
const none = () => [];

export const diffDebugValues: typeof real.diffDebugValues = () => ({
  entries: [],
  summary: "hidden",
  truncated: 0,
  unknown: 0,
  hidden: "hidden",
});
export const analyzeChangeDelta: typeof real.analyzeChangeDelta = () => ({ kind: "hidden", delta: "hidden", impact: "low" });
export const explainRender: typeof real.explainRender = () => "";
export const FANOUT_WINDOW_MS: typeof real.FANOUT_WINDOW_MS = 2;
export const FANOUT_MIN_COMPONENTS: typeof real.FANOUT_MIN_COMPONENTS = 3;
export const fanoutsIn: typeof real.fanoutsIn = none;

const never = { function: 0, object: 0, primitive: 0 };
const deps: real.DepsControlState = {
  level: "silent",
  filter: "all",
  allowedComponents: null,
  excludedComponents: [],
  initPhaseMs: 0,
  thresholds: { init: never, runtime: never },
  phase: "runtime",
};
export const configureDeps: typeof real.configureDeps = nothing;
export const getDepsControl: typeof real.getDepsControl = () => deps;
export const resetDepsControl: typeof real.resetDepsControl = nothing;
export const subscribeDepsControl: typeof real.subscribeDepsControl = () => nothing;

export const dedupErrors: typeof real.dedupErrors = none;
export const groupEvents: typeof real.groupEvents = () => ({ renders: [], errors: [] });
export const summarizeOverview: typeof real.summarizeOverview = () => ({
  eventCount: 0,
  errorKinds: 0,
  componentCount: 0,
  renders: [],
  errors: [],
  last: [],
});
export const parseQuery: typeof real.parseQuery = () => ({ test: () => false, error: null });
export const queryEvents: typeof real.queryEvents = () => ({ events: [], error: null });
export const pruneDebugValue: typeof real.pruneDebugValue = (value) => value;
export const readHealthMetrics: typeof real.readHealthMetrics = () => ({
  timestamp: "",
  uptimeMs: 0,
  debugsy: { activePoints: 0, eventCount: 0, evictedCount: 0, errorCount: 0, renderCount: 0, stopped: false },
});

const zero = { before: 0, after: 0, delta: 0 };
const nowhere: real.WindowDiff = {
  incompleteWindow: true,
  incomplete: { before: [], after: [] },
  totals: { events: zero, errors: zero, commits: zero },
  points: [],
  errors: [],
  renders: [],
  churn: [],
  spans: [],
};
export const diffEventWindows: typeof real.diffEventWindows = () => nowhere;
export const diffTraces: typeof real.diffTraces = () => nowhere;
export const diffMarks: typeof real.diffMarks = () => ({
  incompleteWindow: true,
  reasons: [],
  from: null,
  to: null,
  recorded: null,
  changes: nowhere,
});
export const evaluateBudgets: typeof real.evaluateBudgets = () => ({ pass: false, incompleteWindow: true, reasons: [], verdicts: [] });
export const assertBudget: typeof real.assertBudget = nothing;
