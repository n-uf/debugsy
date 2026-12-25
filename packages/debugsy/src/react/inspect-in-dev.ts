/**
 * What `/react` has had of the analysis since before `@n-uf/debugsy/inspect`: the same functions in development, and
 * in production, where the hooks log nothing to analyse, stubs that say so. `/inspect` works everywhere.
 */
import * as deps from "../inspect/deps-control";
import * as diff from "../inspect/diff";
import * as explain from "../inspect/explain";
import * as fanout from "../inspect/fanout";

export { FANOUT_MIN_COMPONENTS, FANOUT_WINDOW_MS } from "../inspect/fanout";

export const diffDebugValues: typeof diff.diffDebugValues =
  process.env.NODE_ENV === "production"
    ? () => ({ entries: [], summary: "hidden", truncated: 0, unknown: 0, hidden: "hidden" })
    : diff.diffDebugValues;

export const analyzeChangeDelta: typeof diff.analyzeChangeDelta =
  process.env.NODE_ENV === "production" ? () => ({ kind: "hidden", delta: "hidden", impact: "low" }) : diff.analyzeChangeDelta;

export const explainRender: typeof explain.explainRender =
  process.env.NODE_ENV === "production" ? () => "" : explain.explainRender;

export const fanoutsIn: typeof fanout.fanoutsIn = process.env.NODE_ENV === "production" ? () => [] : fanout.fanoutsIn;

export const configureDeps: typeof deps.configureDeps =
  process.env.NODE_ENV === "production" ? () => {} : deps.configureDeps;

export const resetDepsControl: typeof deps.resetDepsControl =
  process.env.NODE_ENV === "production" ? () => {} : deps.resetDepsControl;

export const subscribeDepsControl: typeof deps.subscribeDepsControl =
  process.env.NODE_ENV === "production" ? () => () => {} : deps.subscribeDepsControl;

const never = { function: 0, object: 0, primitive: 0 };
/** One object for good, as `useSyncExternalStore` wants it */
const silent: deps.DepsControlState = {
  level: "silent",
  filter: "all",
  allowedComponents: null,
  excludedComponents: [],
  initPhaseMs: 0,
  thresholds: { init: never, runtime: never },
  phase: "runtime",
};
export const getDepsControl: typeof deps.getDepsControl =
  process.env.NODE_ENV === "production" ? () => silent : deps.getDepsControl;
