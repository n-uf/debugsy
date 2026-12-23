import * as React from "react";
import { text } from "../core/read";
import { hidesValues, snapshot } from "../core/snapshot";
import { emit, isEnabled } from "../core/store";
import type { LogLevel, PointId } from "../core/types";
import { MAX_WARNING_GROUPS, putBounded, reactStore } from "./state";

/** How many of the user's last actions go with an error */
const BREADCRUMBS = 5;

/** The components that created the one React is working on. Only while React renders or reports, so never later. */
export function ownerStack(): string | undefined {
  try {
    // In React 19.1+ development builds only. Read off a copy: webpack takes `React["captureOwnerStack"]` for a named
    // import too, and fails a production build because React's has no such export.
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
export function recordError(source: string, error: unknown, details: ErrorDetails = {}): void {
  const s = reactStore();
  const { level = "error", point = "system:errors", componentStack } = details;
  if (!isEnabled(s, point)) return;
  if (error instanceof Object) {
    if (s.seenErrors.has(error)) return;
    s.seenErrors.add(error);
  }
  const data = snapshot(error, s.config);
  const name = (error instanceof Object && text(error, "name")) || "Error";
  const message =
    typeof error === "string" && !hidesValues(s.config)
      ? error
      : typeof data === "object" && data !== null && "$t" in data && data.$t === "error"
        ? `${data.name}: ${data.message}`
        : name;
  recordProblem(source, message, { level, point, componentStack, data });
}

/** Adds a problem to the log with what led to it, and how many like it there have been */
export function recordProblem(
  source: string,
  message: string,
  { data, componentStack, level = "warn", point = "system:react" }: ErrorDetails & { data?: ReturnType<typeof snapshot> },
): void {
  const s = reactStore();
  if (!isEnabled(s, point)) return;
  const group = `${source}|${message}`;
  const count = (s.warningGroups.get(group) ?? 0) + 1;
  // On a server the groups would outlive the request
  if (!s.stateless) putBounded(s.warningGroups, group, count, MAX_WARNING_GROUPS);
  const breadcrumbs = s.breadcrumbs?.slice(-BREADCRUMBS);
  emit(s, {
    kind: "error",
    point,
    level,
    message,
    source,
    count,
    componentStack: componentStack ?? undefined,
    ownerStack: ownerStack(),
    breadcrumbs: breadcrumbs?.length ? breadcrumbs : undefined,
    data,
  });
}

type RootErrorHandler = (error: unknown, errorInfo: { componentStack?: string }) => void;

export interface ReactErrorHandlers {
  onUncaughtError: RootErrorHandler;
  onCaughtError: RootErrorHandler;
  onRecoverableError: RootErrorHandler;
}

/** What React does itself when a root has no handler of its own */
const reportByDefault = (error: unknown): void => {
  if (typeof reportError === "function") reportError(error);
  else console.error(error);
};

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
    onCaughtError: handler("caught", "error", delegate.onCaughtError ?? ((error) => console.error(error))),
    onRecoverableError: handler("recoverable", "warn", delegate.onRecoverableError ?? reportByDefault),
  };
}

/** For an error boundary's `componentDidCatch` */
export function captureBoundaryError(error: unknown, info: { componentStack?: string | null }): void {
  recordError("boundary", error, { componentStack: info?.componentStack });
}
