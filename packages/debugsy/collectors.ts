/** `@n-uf/debugsy/collectors`: what the page does, listened to and never patched, and adapters for state libraries. */
export { breadcrumbsCollector } from "./src/collectors/breadcrumbs";
export { wrapFetch, type WrapFetchOptions } from "./src/collectors/fetch";
export { longTasksCollector, resourceTimingCollector } from "./src/collectors/performance";
export {
  type QueryStates,
  type StoreAdapterOptions,
  tanStackQueryAdapter,
  zustandAdapter,
} from "./src/collectors/stores";
