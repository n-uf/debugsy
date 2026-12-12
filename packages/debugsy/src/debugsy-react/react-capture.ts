/**
 * React warning capture: `captureReactWarnings(true)` puts React's own render warnings and errors in the panel,
 * one entry per kind and names, with a count for repeats, and logs the page's uncaught errors and unhandled
 * rejections to the `errors` point.
 *
 * What React 19.3.1 reports, and how (react-dom, `packages/react-reconciler/src/ReactFiberWorkLoop.js`,
 * `ReactFiberHooks.js`, `ReactFiberErrorLogger.js`, `shared/reportGlobalError.js`):
 * - "Cannot update a component (`%s`) while rendering a different component (`%s`)…": `console.error` with
 *   the names as `%s` arguments, once per rendering component.
 * - "Cannot update during an existing state transition (such as within `render`)…": `console.error`, the class
 *   component variant, no names.
 * - "Too many re-renders…": thrown from render.
 * - "Maximum update depth exceeded…": thrown when setState nests in componentDidUpdate or a layout effect;
 *   `console.error` (not thrown) when it nests in `useEffect`, and again every 50 nested updates.
 * - A thrown error with no error boundary goes to the root's `onUncaughtError`, by default `reportError` (a
 *   `window` `error` event) followed by `console.warn("An error occurred in the <X> component.")`. Under an error
 *   boundary it goes to `onCaughtError`, by default `console.error("%o\n\n%s\n\n%s\n", error, "The above error
 *   occurred in the <X> component.", …)`. Either way the component's name comes from that second message.
 *   A root created with its own `onUncaughtError` / `onCaughtError` (some frameworks and error reporters set
 *   them) reports neither, so its thrown errors aren't captured; the console.error warnings still are.
 *
 * While React reports any of these it also knows which components created the one concerned (its owner stack). An
 * entry keeps the first one any of its occurrences had, read inside the console call or the error event.
 *
 * Only calls whose text names one of those messages (or that pass an Error) are read; no argument is ever
 * serialised, so logging a big object costs nothing extra.
 *
 * The console wrappers always call the original first, with the same arguments, and never swallow a call; what
 * they read is recorded a microtask later, outside React's render. The wrappers, the listeners and the grouping
 * live under a `Symbol.for` key, so a second copy of debugsy or an HMR reload finds them installed and doesn't
 * wrap twice. `captureReactWarnings(false)` puts the console methods back (or, if something wrapped them since,
 * leaves ours as a pass-through) and removes the listeners. Development only: production builds install nothing.
 */
import { notifySubscribers } from "../debugsy-logs/hooks/debugsy-notifications";
import type { DebugLogEntry, DebugPoint, LogLevel } from "../debugsy-space/debugsy-constants";
import { getDebugsy } from "../debugsy-space/debugsy-space";
import { carryEntryId } from "../debugsy-space/log-entry-id";
import { isDevelopment } from "../shared/dev-mode";
import { readOwnerStack } from "./owner-stack";

const CAPTURE_KEY = Symbol.for("@n-uf/debugsy/react-capture");

export const REACT_POINT = "react";
export const ERRORS_POINT = "errors";

export type ReactWarningKind = "update-while-rendering" | "too-many-re-renders" | "max-update-depth";

/** What a captured line says, read from its arguments */
export interface ReactWarning {
  kind: ReactWarningKind;
  /** The component whose state was set (update-while-rendering) */
  updated?: string;
  /** The component rendering at the time (update-while-rendering), or the one that threw */
  component?: string;
  /** React's message, `%s` arguments filled in */
  message: string;
}

type ConsoleMethod = (...args: unknown[]) => void;

interface Handlers {
  consoleError: (args: unknown[]) => void;
  consoleWarn: (args: unknown[]) => void;
  windowError: (event: ErrorEvent) => void;
  rejection: (event: PromiseRejectionEvent) => void;
}

/** A thrown error waiting a microtask for the message that names its component */
interface PendingThrow {
  error: unknown;
  warning: ReactWarning;
  route: string;
  ownerStack: string | undefined;
}

interface CaptureHolder {
  active: boolean;
  originalError?: ConsoleMethod;
  originalWarn?: ConsoleMethod;
  wrappedError?: ConsoleMethod;
  wrappedWarn?: ConsoleMethod;
  onError?: (event: ErrorEvent) => void;
  onRejection?: (event: PromiseRejectionEvent) => void;
  /** The handlers of the copy that called captureReactWarnings last (an HMR reload takes over) */
  handlers?: Handlers;
  /** The entry each kind + names (or error + place) grouped into */
  groups: Map<string, DebugLogEntry>;
  /** Errors already counted, whichever route saw them first */
  seen: WeakSet<object>;
  pending: PendingThrow[];
  /** Set while debugsy itself logs, so its own console echo isn't captured */
  busy: boolean;
  /** The debug space the points were turned on in (a copy of debugsy loaded later makes a new one) */
  shownIn?: object;
}

function holder(): CaptureHolder {
  const page = globalThis as unknown as Record<symbol, CaptureHolder | undefined>;
  let h = page[CAPTURE_KEY];
  if (!h) {
    h = { active: false, groups: new Map(), seen: new WeakSet(), pending: [], busy: false };
    page[CAPTURE_KEY] = h;
  }
  return h;
}

// =============================================================================
// Reading console arguments
// =============================================================================

/** Fills `%s`, `%d`, `%i`, `%f`, `%o`, `%O` and `%c` in a console format string, as the console would */
export function formatConsoleArgs(args: readonly unknown[]): string {
  if (args.length === 0) return "";
  const [first, ...rest] = args;
  if (typeof first !== "string") return args.map(describe).join(" ");
  let next = 0;
  const filled = first.replace(/%([sdifoOc%])/g, (match, spec: string) => {
    if (spec === "%") return "%";
    if (next >= rest.length) return match;
    const value = rest[next++];
    if (spec === "c") return ""; // a style
    if (spec === "d" || spec === "i") return String(Math.trunc(Number(value)));
    if (spec === "f") return String(Number(value));
    return describe(value);
  });
  const extra = rest.slice(next).map(describe);
  return extra.length > 0 ? `${filled} ${extra.join(" ")}` : filled;
}

/**
 * A cheap stand-in for one argument: strings and errors as text, primitives with String, every other object as
 * its tag only. Never serialises an object, so the app's big states and getters (`toJSON`, proxies) aren't run.
 */
function describe(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if ((typeof value === "object" && value !== null) || typeof value === "function") {
    return Object.prototype.toString.call(value);
  }
  return String(value);
}

/**
 * The component stack React DevTools appends to React's warnings when it wraps the console: text, or (DevTools 6
 * and later) an Error made only to print it. It says nothing about which warning this is.
 */
function isAppendedStack(arg: unknown): boolean {
  if (typeof arg === "string") return /^\s*\n\s+(?:at|in) /.test(arg);
  return arg instanceof Error && arg.message === "" && /\bStack$/.test(arg.name);
}

/** Words every message capture reads contains: anything else is left alone before any formatting */
const WORTH_READING = /Cannot update|Too many re-renders|Maximum update depth|error occurred in/;

function worthReading(args: readonly unknown[]): boolean {
  const first = args[0];
  return typeof first === "string" && WORTH_READING.test(first)
    ? true
    : args.some((arg) => typeof arg === "string" && WORTH_READING.test(arg));
}

const UPDATE_WHILE_RENDERING =
  /Cannot update a component \(`([^`]*)`\) while rendering a different component \(`([^`]*)`\)/;
const UPDATE_IN_CLASS_RENDER = /Cannot update during an existing state transition \(such as within `render`\)/;
const TOO_MANY_RE_RENDERS = /Too many re-renders\. React limits the number of renders/;
const MAX_UPDATE_DEPTH = /Maximum update depth exceeded\./;
/** onUncaughtError's note (console.warn) and onCaughtError's (console.error) */
const COMPONENT_NOTE = /An error occurred in the <([^>]+)> component\.|The above error occurred in the <([^>]+)> component\./;

/** Which of React's warnings a message is, with the names it carries */
export function parseReactWarning(message: string): ReactWarning | null {
  const update = UPDATE_WHILE_RENDERING.exec(message);
  if (update) {
    return { kind: "update-while-rendering", updated: update[1], component: update[2], message };
  }
  if (UPDATE_IN_CLASS_RENDER.test(message)) return { kind: "update-while-rendering", message };
  if (TOO_MANY_RE_RENDERS.test(message)) return { kind: "too-many-re-renders", message };
  if (MAX_UPDATE_DEPTH.test(message)) return { kind: "max-update-depth", message };
  return null;
}

function componentNote(message: string): string | undefined {
  const note = COMPONENT_NOTE.exec(message);
  return note ? (note[1] ?? note[2]) : undefined;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && typeof (error as { message?: unknown }).message === "string") {
    return (error as { message: string }).message;
  }
  return String(error);
}

function isObject(value: unknown): value is object {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

// =============================================================================
// Recording
// =============================================================================

const KIND_TITLE: Record<ReactWarningKind, string> = {
  "update-while-rendering": "Cannot update a component while rendering a different one",
  "too-many-re-renders": "Too many re-renders",
  "max-update-depth": "Maximum update depth exceeded",
};

/** The panel line for a warning: what happened and in which components */
export function reactWarningTitle(warning: ReactWarning): string {
  if (warning.kind === "update-while-rendering" && warning.updated && warning.component) {
    return `Cannot update ${warning.updated} while rendering ${warning.component}`;
  }
  const title = KIND_TITLE[warning.kind];
  return warning.component ? `${title} in ${warning.component}` : title;
}

function withCount(message: string, count: number): string {
  return count > 1 ? `${message} (×${count})` : message;
}

/**
 * Logs one occurrence: the first of its key as a new entry, a repeat as the same entry with its count raised and
 * moved to the newest place. A point that's off logs nothing, as for any log call.
 */
function record(
  h: CaptureHolder,
  key: string,
  point: DebugPoint,
  level: LogLevel,
  message: string,
  data: Record<string, unknown>,
  tags: string[]
): void {
  const space = getDebugsy();
  // The same gates as any log call, repeats included
  if (globalThis.__DEBUGSY_EMERGENCY_STOP?.active || !space.isEnabled(point)) return;
  const state = space.getDebugState() as { logs: DebugLogEntry[] };
  const known = h.groups.get(key);
  if (known && state.logs.lastIndexOf(known) === -1) h.groups.delete(key); // cleared or trimmed away
  else if (known) {
    const earlier = known.data as { count?: number; ownerStack?: string } | undefined;
    const count = (earlier?.count ?? 1) + 1;
    const updated: DebugLogEntry = {
      ...known,
      timestamp: Date.now(),
      message: withCount(message, count),
      // The first owner stack stays: an occurrence without one doesn't remove it, nor does a later one replace it
      data: { ...earlier, ...data, ...(earlier?.ownerStack ? { ownerStack: earlier.ownerStack } : {}), count },
    };
    carryEntryId(known, updated); // the same line to the panel: an open row stays open
    state.logs = [...state.logs.filter((entry) => entry !== known), updated];
    h.groups.delete(key); // re-inserted: the Map keeps the most recent last
    h.groups.set(key, updated);
    notifySubscribers();
    return;
  }
  h.busy = true;
  try {
    space.log(point, message, { ...data, count: 1 }, level, tags);
  } finally {
    h.busy = false;
  }
  const logs = (space.getDebugState() as { logs: DebugLogEntry[] }).logs;
  const logged = logs[logs.length - 1];
  if (logged && logged.point === point && logged.message === message) {
    h.groups.set(key, logged);
    // A storm of distinct errors can't grow the map without end: the oldest groups go first
    while (h.groups.size > MAX_GROUPS) h.groups.delete(h.groups.keys().next().value!);
  }
}

/** Groups remembered for counting repeats */
const MAX_GROUPS = 200;

function recordReact(
  h: CaptureHolder,
  warning: ReactWarning,
  route: string,
  thrown: boolean,
  ownerStack: string | undefined
): void {
  const key = `react|${warning.kind}|${warning.updated ?? ""}|${warning.component ?? ""}`;
  record(
    h,
    key,
    REACT_POINT,
    thrown ? "error" : "warn",
    reactWarningTitle(warning),
    {
      kind: warning.kind,
      ...(warning.updated ? { updated: warning.updated } : {}),
      ...(warning.component ? { component: warning.component } : {}),
      route,
      reactMessage: warning.message,
      ...(ownerStack ? { ownerStack } : {}),
    },
    [warning.kind]
  );
}

/** A thrown React error: counted once, whichever route saw it first; named once its note arrives */
function noteThrown(
  h: CaptureHolder,
  error: unknown,
  warning: ReactWarning,
  route: string,
  ownerStack: string | undefined
): void {
  if (isObject(error)) {
    if (h.seen.has(error)) return;
    h.seen.add(error);
  }
  h.pending.push({ error, warning, route, ownerStack });
  if (h.pending.length === 1) queueMicrotask(() => flushPending(h));
}

function flushPending(h: CaptureHolder): void {
  const pending = h.pending;
  h.pending = [];
  if (!h.active) return;
  for (const item of pending) {
    try {
      recordReact(h, item.warning, item.route, true, item.ownerStack);
    } catch {
      // capturing must never break the page
    }
  }
}

/**
 * A later report of a thrown error (React's component note, the error boundary's) completes the latest error still
 * waiting: its component and its owner stack, each from whichever report has one first
 */
function completeLatestPending(
  h: CaptureHolder,
  component: string | undefined,
  ownerStack: string | undefined,
  error?: unknown
): void {
  for (let i = h.pending.length - 1; i >= 0; i--) {
    const item = h.pending[i]!;
    if (error !== undefined && item.error !== error) continue;
    if (component && !item.warning.component) item.warning = { ...item.warning, component };
    item.ownerStack ??= ownerStack;
    return;
  }
}

function later(h: CaptureHolder, run: () => void): void {
  // Out of React's render: logging notifies the panel, which mustn't set state while another component renders
  queueMicrotask(() => {
    if (!h.active) return;
    try {
      run();
    } catch {
      // capturing must never break the page
    }
  });
}

function createHandlers(h: CaptureHolder): Handlers {
  return {
    consoleError(all) {
      const args = all.filter((arg) => !isAppendedStack(arg));
      const thrown = args.find((arg) => arg instanceof Error);
      if (thrown === undefined && !worthReading(args)) return;
      const message = formatConsoleArgs(args);
      if (thrown !== undefined) {
        // An error boundary's report (onCaughtError), or the app logging an error it caught
        const warning = parseReactWarning(errorMessage(thrown));
        if (warning) {
          const component = componentNote(message);
          const ownerStack = readOwnerStack();
          if (isObject(thrown) && h.seen.has(thrown)) {
            completeLatestPending(h, component, ownerStack, thrown);
            return;
          }
          noteThrown(h, thrown, component ? { ...warning, component } : warning, "error boundary", ownerStack);
        }
        return;
      }
      const warning = parseReactWarning(message);
      if (!warning) return;
      const ownerStack = readOwnerStack();
      // What DevTools appended stays in the text
      const full = args.length === all.length ? warning : { ...warning, message: formatConsoleArgs(all) };
      later(h, () => recordReact(h, full, "console.error", false, ownerStack));
    },
    consoleWarn(args) {
      if (h.pending.length === 0 || !worthReading(args)) return;
      const component = componentNote(formatConsoleArgs(args));
      if (component) completeLatestPending(h, component, readOwnerStack());
    },
    windowError(event) {
      const error = event.error;
      const message = error !== undefined && error !== null ? errorMessage(error) : event.message;
      const warning = parseReactWarning(message);
      if (warning) {
        noteThrown(h, error ?? message, warning, "uncaught", readOwnerStack());
        return;
      }
      if (isObject(error)) {
        if (h.seen.has(error)) return;
        h.seen.add(error);
      }
      const ownerStack = readOwnerStack(); // React dispatches this event while it reports the error
      const where = event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : "";
      const stack = error instanceof Error ? error.stack : undefined;
      later(h, () =>
        record(
          h,
          `errors|error|${message}|${where}`,
          ERRORS_POINT,
          "error",
          `Uncaught ${error instanceof Error ? error.name : "error"}: ${message}`,
          {
            message,
            ...(where ? { where } : {}),
            ...(stack ? { stack } : {}),
            ...(ownerStack ? { ownerStack } : {}),
          },
          ["uncaught"]
        )
      );
    },
    rejection(event) {
      const reason: unknown = event.reason;
      if (isObject(reason)) {
        if (h.seen.has(reason)) return;
        h.seen.add(reason);
      }
      const message = errorMessage(reason);
      const stack = reason instanceof Error ? reason.stack : undefined;
      later(h, () =>
        record(
          h,
          `errors|rejection|${message}`,
          ERRORS_POINT,
          "error",
          `Unhandled rejection: ${message}`,
          { message, ...(stack ? { stack } : {}) },
          ["unhandled-rejection"]
        )
      );
    },
  };
}

// =============================================================================
// Install / restore
// =============================================================================

function wrap(h: CaptureHolder, original: ConsoleMethod, pick: (handlers: Handlers) => (args: unknown[]) => void) {
  return function debugsyCapture(this: unknown, ...args: unknown[]): void {
    try {
      // The original first, with the same arguments and receiver
      Reflect.apply(original, this === undefined ? console : this, args);
    } finally {
      if (h.active && !h.busy && h.handlers) {
        h.busy = true;
        try {
          pick(h.handlers)(args);
        } catch {
          // capturing must never break the page
        } finally {
          h.busy = false;
        }
      }
    }
  };
}

function install(h: CaptureHolder): void {
  if (!h.wrappedError) {
    h.originalError = console.error;
    h.wrappedError = wrap(h, h.originalError, (handlers) => handlers.consoleError);
    console.error = h.wrappedError;
  } else if (console.error === h.originalError) {
    // Something put the original back over ours (a devtool, a test helper): wrap it again
    console.error = h.wrappedError;
  }
  if (!h.wrappedWarn) {
    h.originalWarn = console.warn;
    h.wrappedWarn = wrap(h, h.originalWarn, (handlers) => handlers.consoleWarn);
    console.warn = h.wrappedWarn;
  } else if (console.warn === h.originalWarn) {
    console.warn = h.wrappedWarn;
  }
  if (typeof window !== "undefined" && !h.onError) {
    h.onError = (event) => {
      if (h.active && h.handlers) h.handlers.windowError(event);
    };
    h.onRejection = (event) => {
      if (h.active && h.handlers) h.handlers.rejection(event);
    };
    window.addEventListener("error", h.onError);
    window.addEventListener("unhandledrejection", h.onRejection);
  }
  h.active = true;
  // Visible without extra clicks: opting in turns both points on, once per debug space (a later call, as from HMR
  // or a remount, leaves a point the user turned off since alone)
  const space = getDebugsy();
  if (h.shownIn !== space) {
    h.shownIn = space;
    space.enable(REACT_POINT);
    space.enable(ERRORS_POINT);
  }
}

function restore(h: CaptureHolder): void {
  h.active = false;
  // Put the originals back unless something wrapped ours since: then ours stays, as a pass-through
  if (h.wrappedError && console.error === h.wrappedError && h.originalError) {
    console.error = h.originalError;
    h.wrappedError = undefined;
    h.originalError = undefined;
  }
  if (h.wrappedWarn && console.warn === h.wrappedWarn && h.originalWarn) {
    console.warn = h.originalWarn;
    h.wrappedWarn = undefined;
    h.originalWarn = undefined;
  }
  if (typeof window !== "undefined" && h.onError && h.onRejection) {
    window.removeEventListener("error", h.onError);
    window.removeEventListener("unhandledrejection", h.onRejection);
  }
  h.onError = undefined;
  h.onRejection = undefined;
  h.pending = [];
  // shownIn stays: turning capture off and on again (a panel remounting, Strict Mode) doesn't turn a point back
  // on that the user switched off
}

/**
 * Captures React's render warnings into the panel's `react` point, and the page's uncaught errors and unhandled
 * rejections into `errors`; turns both points on. Repeats of one warning (same kind, same components) raise the
 * count on one entry. The console still prints everything, first and unchanged. `captureReactWarnings(false)`
 * restores the console and removes the listeners. Development only; calling it again (HMR, a second copy of
 * debugsy) doesn't wrap twice.
 */
export function captureReactWarnings(on: boolean): void {
  if (!isDevelopment() || typeof console === "undefined") return;
  const h = holder();
  h.handlers = createHandlers(h);
  if (on) install(h);
  else restore(h);
}

/** Whether captureReactWarnings is on for this page */
export function isCapturingReactWarnings(): boolean {
  return isDevelopment() && holder().active;
}
