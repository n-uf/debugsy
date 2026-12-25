/**
 * `@n-uf/debugsy/core`: the smallest debugsy there is. `dsy`, module handles and spans, and what extensions build on.
 * No React, no import-time work, safe on a server.
 *
 * It works on the same log as `@n-uf/debugsy`, which adds stores, collectors, traces and instances of your own.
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
export type {
  Breadcrumb,
  ChangeRecord,
  ChangeVerdict,
  CustomEventPayload,
  CustomEventSchema,
  CustomRedactor,
  DebugEvent,
  DebugEventBase,
  DebugSpan,
  DebugsyEventKindMap,
  DebugsyGlobal,
  DebugsyKernel,
  DebugsyPlugin,
  DebugValue,
  ErrorEvent,
  ExtEvent,
  ExtEventKind,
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
  SpanEvent,
  StoreEvent,
} from "./src/kernel/types";
