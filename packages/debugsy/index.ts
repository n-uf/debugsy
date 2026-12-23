/**
 * `@n-uf/debugsy`: the core. No React, no import-time work, safe on a server.
 *
 * On a page all state sits in one versioned store on `globalThis`, made on first use, so every copy of debugsy
 * there works on the same log. On a server nothing is kept: events go to the collectors you add, or nowhere.
 * `createDebugsy()` and `runWithDebugsyScope()` (from `@n-uf/debugsy/node`) make a log of its own.
 */
import { createApi } from "./src/core/api";
import { revealsValues } from "./src/core/env";
import { api } from "./src/core/global";
import { redactText } from "./src/core/redact";
import { snapshot } from "./src/core/snapshot";
import { createStore, currentStore } from "./src/core/store";
import type {
  DebugsyConfig,
  DebugsyGlobal,
  DebugsyInstance,
  DebugValue,
  SnapshotOptions,
} from "./src/core/types";

export { parseTrace } from "./src/core/api";
export { computeChangeVerdict } from "./src/core/verdict";
export type {
  AgentStateSlice,
  Breadcrumb,
  ChangeRecord,
  ChangeVerdict,
  DebugCollector,
  DebugEvent,
  DebugEventBase,
  DebugSpan,
  DebugsyConfig,
  DebugsyGlobal,
  DebugsyInstance,
  DebugsyTrace,
  DebugValue,
  ErrorEvent,
  ExternalStoreAdapter,
  LogEvent,
  LogLevel,
  LogOptions,
  MarkEvent,
  ModuleDef,
  ModuleHandle,
  PointDef,
  PointHandle,
  PointId,
  RenderEvent,
  RuntimeSnapshot,
  SnapshotOptions,
  SpanEvent,
  StoreEvent,
} from "./src/core/types";

export const dsy: DebugsyGlobal = api;

/** Registers a module and its points, and returns typed handles to log through */
export const defineModule: DebugsyInstance["defineModule"] = api.defineModule;

/** Changes the given settings and leaves the others */
export const configureDebugsy: DebugsyInstance["configure"] = api.configure;

/** Sends redacted events somewhere. Returns the call that removes it, after a last batch. */
export const addCollector: DebugsyInstance["addCollector"] = api.addCollector;

/** Records what changes in an external store. Returns the call that stops. */
export const attachStore: DebugsyInstance["attachStore"] = api.attachStore;

/** The current log as the text of a `.debugsy.json` file, redacted like everything else */
export const exportTrace: DebugsyInstance["exportTrace"] = api.exportTrace;

/** An instance with a log of its own and every point on, for a test or one server request */
export function createDebugsy(config?: DebugsyConfig): DebugsyInstance {
  const store = createStore(config);
  return createApi(() => store);
}

/** The redacted plain-JSON copy debugsy would store for a value, by the current settings */
export function snapshotValue(value: unknown, options?: SnapshotOptions): DebugValue {
  return snapshot(value, { ...currentStore().config, ...options });
}

/** Scrubs what looks like a secret from a text, by the current settings */
export const redactString = (text: string): string => redactText(text, currentStore().config);

/**
 * Puts `debugsy` on the page's console, or takes it off. Without an argument, in development and test only: a live
 * site shouldn't offer its log to every visitor.
 */
export function exposeConsole(on: boolean = revealsValues()): void {
  if (typeof window !== "undefined") (window as { debugsy?: DebugsyGlobal }).debugsy = on ? dsy : undefined;
}
