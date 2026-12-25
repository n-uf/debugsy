/** Runs on live sites too, where every byte of `/react` counts: what only development needs is behind `NODE_ENV` */
import * as React from "react";
import { putBounded } from "../inspect/shared";
import { currentStore } from "../kernel/page";
import { text } from "../kernel/read";
import { hidesValues, snapshot } from "../kernel/snapshot";
import { emit, isEnabled } from "../kernel/store";
import type { DebugsyStore, DebugValue, LogLevel, PointId } from "../kernel/types";
import { reactStore } from "./state";

/**
 * In development the store with all the fields of `/react`: making those reads the saved highlight setting, which has
 * to have happened before an agent's first call, because an agent's call reads no storage
 */
const errorStore: () => DebugsyStore = process.env.NODE_ENV === "production" ? currentStore : reactStore;

/** How many of the user's last actions go with an error */
const BREADCRUMBS = 5;
const MAX_WARNING_GROUPS = 200;

/** The components that created the one React is working on. Only while React renders or reports, so never later. */
export function ownerStack(): string | undefined {
  // React's production builds have none to tell of
  if (process.env.NODE_ENV === "production") return undefined;
  try {
    // From React 19.1 on. Read off a copy: webpack takes `React["captureOwnerStack"]` for a named import too, and
    // fails a production build because React's has no such export.
    const { captureOwnerStack } = { ...React } as { captureOwnerStack?: () => unknown };
    const stack = captureOwnerStack?.();
    return typeof stack === "string" && stack !== "" ? stack : undefined;
  } catch {
    return undefined;
  }
}

export interface ErrorDetails {
  readonly componentStack?: string | null;
  readonly level?: LogLevel;
  readonly point?: PointId;
}

/** Records an error once, whichever route reports it first */
export function recordError(source: string, error: unknown, details?: ErrorDetails): void {
  const { level = "error", point = "system:errors", componentStack } = details ?? {};
  const s = errorStore();
  if (!isEnabled(s, point)) return;
  const isObject = error instanceof Object;
  if (isObject) {
    const seen = (s.seenErrors ??= new WeakSet());
    if (seen.has(error)) return;
    seen.add(error);
  }
  const data = snapshot(error, s.config);
  // What a live site throws may hold its users' values: there the name has to do
  let message = (isObject && text(error, "name")) || "Error";
  if (process.env.NODE_ENV !== "production") {
    if (typeof error === "string" && !hidesValues(s.config)) message = error;
    else if (typeof data === "object" && data !== null && "$t" in data && data.$t === "error") message = `${data.name}: ${data.message}`;
  }
  recordProblem(source, message, { level, point, componentStack, data });
}

/** Adds a problem to the log with what led to it, and how many like it there have been */
export function recordProblem(
  source: string,
  message: string,
  details?: ErrorDetails & { readonly data?: DebugValue },
): void {
  // By name, not spread: a field that is there and undefined is no answer either
  const { level = "warn", point = "system:react", componentStack, data } = details ?? {};
  const s = errorStore();
  if (!isEnabled(s, point)) return;
  const groups = (s.warningGroups ??= new Map());
  const group = `${source}|${message}`;
  const count = (groups.get(group) ?? 0) + 1;
  // On a server the groups would outlive the request
  if (!s.stateless) putBounded(groups, group, count, MAX_WARNING_GROUPS);
  emit(s, {
    kind: "error",
    level,
    point,
    data,
    message,
    source,
    count,
    componentStack: componentStack ?? undefined,
    ownerStack: ownerStack(),
    breadcrumbs: s.breadcrumbs?.slice(-BREADCRUMBS),
  });
}

type RootErrorHandler = (error: unknown, errorInfo: { componentStack?: string }) => void;

export interface ReactErrorHandlers {
  onUncaughtError: RootErrorHandler;
  onCaughtError: RootErrorHandler;
  onRecoverableError: RootErrorHandler;
}

const print: RootErrorHandler = (error) => console.error(error);

/** What React does itself when a root has no handler of its own */
const reportByDefault: RootErrorHandler = (error, info) => (typeof reportError === "function" ? reportError(error) : print(error, info));

/**
 * Options for `createRoot` and `hydrateRoot` that log what React reports, then hand it to `delegate`, or, where that
 * has no handler, do what React would have done.
 */
export function createReactErrorHandlers(delegate: Partial<ReactErrorHandlers> = {}): ReactErrorHandlers {
  const handler =
    (source: string, level: LogLevel, next: RootErrorHandler): RootErrorHandler =>
    (error, errorInfo) => {
      try {
        recordError(source, error, { level, componentStack: errorInfo?.componentStack });
      } finally {
        next(error, errorInfo);
      }
    };
  return {
    onUncaughtError: handler("uncaught", "critical", delegate.onUncaughtError ?? reportByDefault),
    onCaughtError: handler("caught", "error", delegate.onCaughtError ?? print),
    onRecoverableError: handler("recoverable", "warn", delegate.onRecoverableError ?? reportByDefault),
  };
}

/** For an error boundary's `componentDidCatch` */
export function captureBoundaryError(error: unknown, info: { componentStack?: string | null }): void {
  recordError("boundary", error, { componentStack: info?.componentStack });
}
