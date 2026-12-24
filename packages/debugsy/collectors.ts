/**
 * `@n-uf/debugsy/collectors`: what the page does, listened to and never patched; adapters for state libraries; and
 * the page's vital signs and commands for its console.
 */
export { type BatchSink, type BatchSinkOptions, createBatchSink } from "./src/collectors/batch-sink";
export { breadcrumbsCollector } from "./src/collectors/breadcrumbs";
export {
  createDebugsyCli,
  type DebugsyCli,
  type DebugsyCliOptions,
  installDebugsyCli,
  type StatusSummary,
} from "./src/collectors/cli";
export { wrapFetch, type WrapFetchOptions } from "./src/collectors/fetch";
export { captureHealthSnapshot, type HealthSnapshot } from "./src/collectors/health";
export { hydrationCollector, type HydrationCollectorOptions, type HydrationMismatch } from "./src/collectors/hydration";
export { longTasksCollector, resourceTimingCollector } from "./src/collectors/performance";
export {
  type QueryStates,
  type StoreAdapterOptions,
  tanStackQueryAdapter,
  zustandAdapter,
} from "./src/collectors/stores";
