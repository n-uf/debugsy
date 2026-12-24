"use client";

/** `@n-uf/debugsy/react`: hooks, profiler, error capture and Fiber inspection for React 19. No UI, no CSS. */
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
} from "./src/react/deps-control";
export {
  analyzeChangeDelta,
  type ChangeDelta,
  diffDebugValues,
  type DiffEntry,
  type DiffOptions,
  type DiffResult,
} from "./src/react/diff";
export { type EffectTrackerOptions, useEffectTracker } from "./src/react/effect-tracker";
export { captureBoundaryError, createReactErrorHandlers, type ReactErrorHandlers } from "./src/react/errors";
export { explainRender } from "./src/react/explain";
export { type Fanout, fanoutsIn } from "./src/react/fanout";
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
export { DebugsyProfiler, type DebugsyProfilerProps } from "./src/react/profiler";
export { captureReactWarnings } from "./src/react/warnings";
