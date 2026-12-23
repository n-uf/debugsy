"use client";

/** `@n-uf/debugsy/react`: hooks, profiler, error capture and Fiber inspection for React 19. No UI, no CSS. */
export { captureBoundaryError, createReactErrorHandlers, type ReactErrorHandlers } from "./src/react/errors";
export {
  discoverReactRoots,
  type FiberInspection,
  inspectFiberComponent,
  installEarlyReactHook,
} from "./src/react/fiber";
export { highlightRenders } from "./src/react/highlight";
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
