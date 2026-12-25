"use client";

/** `@n-uf/debugsy/react`: hooks, profiler, error capture and Fiber inspection for React 19. No UI, no CSS. */
export type {
  DepsConfig,
  DepsControlState,
  DepsFilter,
  DepsLevel,
  DepsPhase,
  DepsThresholds,
  DepsValueType,
} from "./src/inspect/deps-control";
export type { ChangeDelta, DiffEntry, DiffOptions, DiffResult } from "./src/inspect/diff";
export type { Fanout } from "./src/inspect/fanout";
export { type EffectTrackerOptions, useEffectTracker } from "./src/react/effect-tracker";
export { captureBoundaryError, createReactErrorHandlers, type ReactErrorHandlers } from "./src/react/errors";
export {
  discoverReactRoots,
  type FiberInspection,
  inspectFiberComponent,
  installEarlyReactHook,
} from "./src/react/fiber";
export { highlightRenders, isHighlightOn, subscribeHighlight } from "./src/react/highlight";
export {
  type ChurnReport,
  type RenderAlertReport,
  type RenderTracker,
  type RenderTrackerOptions,
  useDebugsy,
  useRenderTracker,
  useWhyRendered,
  type WhyRenderedOptions,
} from "./src/react/hooks";
export {
  analyzeChangeDelta,
  configureDeps,
  diffDebugValues,
  explainRender,
  FANOUT_MIN_COMPONENTS,
  FANOUT_WINDOW_MS,
  fanoutsIn,
  getDepsControl,
  resetDepsControl,
  subscribeDepsControl,
} from "./src/react/inspect-in-dev";
export { DebugsyProfiler, type DebugsyProfilerProps } from "./src/react/profiler";
export { captureReactWarnings } from "./src/react/warnings";
