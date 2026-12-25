/**
 * `@n-uf/debugsy/inspect`: what the log says, worked out. Diffs of values, traces and marks, budgets, queries, groups
 * and health. No React and no DOM, and the same in development, in production, in Node and in a test.
 *
 * It reads snapshots and events, which are redacted already, and logs nothing itself.
 */
export {
  assertBudget,
  type AssertBudgetOptions,
  type BudgetError,
  type BudgetReport,
  type BudgetSpec,
  type BudgetVerdict,
  evaluateBudgets,
} from "./src/inspect/budgets";
export { type DepthSetting, pruneDebugValue } from "./src/inspect/depth-prune";
export {
  configureDeps,
  type DepsConfig,
  type DepsControlState,
  type DepsFilter,
  type DepsLevel,
  type DepsPhase,
  type DepsThresholds,
  type DepsValueType,
  getDepsControl,
  resetDepsControl,
  subscribeDepsControl,
} from "./src/inspect/deps-control";
export {
  analyzeChangeDelta,
  type ChangeDelta,
  diffDebugValues,
  type DiffEntry,
  type DiffOptions,
  type DiffResult,
} from "./src/inspect/diff";
export { explainRender } from "./src/inspect/explain";
export { type Fanout, FANOUT_MIN_COMPONENTS, FANOUT_WINDOW_MS, fanoutsIn } from "./src/inspect/fanout";
export {
  dedupErrors,
  type ErrorGroup,
  type EventGroups,
  groupEvents,
  type Overview,
  type OverviewOptions,
  type RenderGroup,
  summarizeOverview,
} from "./src/inspect/groups";
export { type HealthPage, type HealthSnapshot, type HealthSource, readHealthMetrics } from "./src/inspect/health-model";
export { parseQuery, type Query, queryEvents } from "./src/inspect/query";
export {
  type ChurnDelta,
  type CountDelta,
  diffEventWindows,
  diffMarks,
  diffTraces,
  type ErrorDelta,
  type EventWindowsOptions,
  type MarkDiff,
  type PointDelta,
  type RenderDelta,
  type SpanDelta,
  type SpanStats,
  type TraceDiffOptions,
  type WindowBounds,
  type WindowDiff,
} from "./src/inspect/trace-diff";
export type { IncompleteReason, SnapshotWindow } from "./src/inspect/window";
