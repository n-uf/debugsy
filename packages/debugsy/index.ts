/**
 * `@n-uf/debugsy`: the core. No React, no import-time work, safe on a server.
 *
 * On a page all state sits in one versioned store on `globalThis`, made on first use, so every copy of debugsy
 * there works on the same log. On a server nothing is kept: events go to the collectors you add, or nowhere.
 * `createDebugsy()` and `runWithDebugsyScope()` (from `@n-uf/debugsy/node`) make a log of its own.
 *
 * Each name comes from the module that has it, so an app that takes `dsy` and `defineModule` bundles `src/kernel` and
 * nothing of `src/core-ext`.
 */
export { defineModule, dsy } from "./src/kernel/api";
export {
  addRedactor,
  defineSlice,
  emitCustomEvent,
  getKernel,
  registerEventKind,
  usePlugin,
} from "./src/kernel/extend";
export { attachStore } from "./src/core-ext/attach-store";
export { addCollector } from "./src/core-ext/collectors";
export { configureDebugsy } from "./src/core-ext/configure";
export { exposeConsole } from "./src/core-ext/expose-console";
export { createDebugsy } from "./src/core-ext/instance";
export { exportTrace, parseTrace } from "./src/core-ext/trace";
export { redactString, snapshotValue } from "./src/core-ext/values";
export { computeChangeVerdict } from "./src/core-ext/verdict";
export type {
  AgentStateSlice,
  Breadcrumb,
  ChangeRecord,
  ChangeVerdict,
  CustomEventPayload,
  CustomEventSchema,
  CustomRedactor,
  DebugCollector,
  DebugEvent,
  DebugEventBase,
  DebugSpan,
  DebugsyConfig,
  DebugsyEventKindMap,
  DebugsyGlobal,
  DebugsyInstance,
  DebugsyKernel,
  DebugsyPlugin,
  DebugsyTrace,
  DebugValue,
  ErrorEvent,
  ExtEvent,
  ExtEventKind,
  ExternalStoreAdapter,
  LogEvent,
  LogLevel,
  LogOptions,
  MarkEvent,
  MarkStamp,
  ModuleDef,
  ModuleHandle,
  PointDef,
  PointHandle,
  PointId,
  RenderEvent,
  RuntimeSnapshot,
  SliceDef,
  SliceHandle,
  SnapshotOptions,
  SpanEvent,
  StoreEvent,
} from "./src/kernel/types";
