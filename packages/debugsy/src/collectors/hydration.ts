/**
 * React's hydration mismatches, as `system:errors` lines tagged `hydration`. React 18 and 19 tell of them through
 * `console.error` and `console.warn`, and React 19 also through `reportError`, which the page hears as `error`. The
 * two console methods are wrapped while a collector is on: the original always runs first, with the same arguments.
 *
 * The message says what differed and in which element, and no value of the app's: what the server and the client had
 * goes into the event's data, which shows in development and test only.
 */
import { guard } from "../kernel/env";
import { currentStore } from "../kernel/page";
import { own, text } from "../kernel/read";
import { snapshot } from "../kernel/snapshot";
import { emit, isEnabled } from "../kernel/store";
import type { LogLevel } from "../kernel/types";

const ERRORS = "system:errors";
const INSTALL = Symbol.for("@n-uf/debugsy.hydration");
const MAX_GROUPS = 200;
const BREADCRUMBS = 5;

export interface HydrationMismatch {
  readonly kind: "text" | "attribute" | "element" | "failed";
  /** The element or component React names, where it names one */
  readonly element?: string;
  /** As React printed them; the app's own values */
  readonly server?: string;
  readonly client?: string;
}

export interface HydrationCollectorOptions {
  /** Default `error` */
  readonly level?: LogLevel;
  readonly onMismatch?: (mismatch: HydrationMismatch) => void;
}

/** In this order: React 19's "Hydration failed because …" goes on to say which kind it was */
const PATTERNS: readonly (readonly [HydrationMismatch["kind"], RegExp])[] = [
  ["text", /Text content (did|does) not match|server rendered text didn't match/i],
  ["attribute", /Prop `[^`]*` did not match\. Server|Extra attributes from the server|attributes of the server rendered HTML didn't match/i],
  ["element", /(Expected|Did not expect) server HTML to contain|server rendered HTML didn't match|will cause a hydration error/i],
  ["failed", /Hydration failed because|error (occurred )?(during|while) hydrat|Minified React error #(418|423|425)\b/i],
];

/** A string, or an Error's message. Nothing else is read. */
const readable = (value: unknown): string => (typeof value === "string" ? value : value instanceof Error ? text(value, "message") : "");

/** Fills in `%s` and drops the styles of `%c`. An object is its tag only: none of its code runs. */
function format(first: string, rest: unknown[]): string {
  return first.replace(/%([sdifoOc])/g, (_match, kind: string) => {
    const value = rest.shift();
    if (kind === "c") return "";
    if (value instanceof Error) return text(value, "message");
    return value instanceof Object ? "object" : String(value);
  });
}

const unquoted = (value: string | undefined): string | undefined => value?.replace(/^"(.*)"$/, "$1");

/** Reads one call to the console, or one error. Null when it is about something else. */
function mismatchIn(args: readonly unknown[]): { found: HydrationMismatch; warning: string } | null {
  const at = args.slice(0, 4).findIndex((value) => PATTERNS.some(([, words]) => words.test(readable(value))));
  if (at < 0) return null;
  const warning = format(readable(args[at]), args.slice(at + 1));
  const kind = PATTERNS.find(([, words]) => words.test(warning))?.[0] ?? "failed";
  // React 19 puts a diff of the tree behind its link; `+` is the client's line, `-` the server's
  const diff = warning.split("hydration-mismatch")[1] ?? "";
  const above = diff.slice(0, Math.max(0, diff.search(/^\s*[+-]\s/m)));
  const sides = /Server: (.*?) Client: (.*)/.exec(warning);
  const node = /(Did not expect server HTML to contain the|matching) text node (?:for )?"(.*?)"/.exec(warning);
  const element =
    [...above.matchAll(/<([A-Za-z][\w.-]*)/g)].pop()?.[1] ??
    /<([A-Za-z][\w.-]*)>/.exec(warning)?.[1] ??
    /^\s+(?:at|in) ([\w.-]+)/m.exec(warning)?.[1];
  return {
    found: {
      kind,
      element,
      server: unquoted(sides?.[1]) ?? (node?.[1] !== "matching" ? node?.[2] : undefined) ?? /^\s*-\s+(.*)/m.exec(diff)?.[1],
      client: unquoted(sides?.[2]) ?? (node?.[1] === "matching" ? node?.[2] : undefined) ?? /^\s*\+\s+(.*)/m.exec(diff)?.[1],
    },
    warning,
  };
}

interface Install {
  readonly collectors: Set<HydrationCollectorOptions>;
  readonly restore: () => void;
}

type Page = typeof globalThis & { [INSTALL]?: Install };

function record(found: HydrationMismatch, warning: string, level: LogLevel, counts: Map<string, number>): void {
  const s = currentStore();
  if (!isEnabled(s, ERRORS)) return;
  const message = `Hydration mismatch (${found.kind})${found.element ? ` in <${found.element}>` : ""}`;
  const count = (counts.get(message) ?? 0) + 1;
  if (counts.size < MAX_GROUPS || counts.has(message)) counts.set(message, count);
  const stack = warning.match(/^\s+(at|in) .+$/gm)?.join("\n");
  const breadcrumbs = s.breadcrumbs?.slice(-BREADCRUMBS);
  emit(s, {
    kind: "error",
    point: ERRORS,
    level,
    message,
    source: "hydration",
    count,
    tags: ["hydration"],
    componentStack: stack,
    breadcrumbs: breadcrumbs?.length ? breadcrumbs : undefined,
    data: snapshot({ element: found.element, server: found.server, client: found.client, warning }, s.config),
  });
}

/** One wrapper per page, whichever copy of debugsy put it there */
function install(): Install {
  const collectors = new Set<HydrationCollectorOptions>();
  const counts = new Map<string, number>();
  /** An error that was both printed and thrown counts once */
  const seen = new WeakSet<object>();
  let on = true;
  let busy = false;

  const read = (args: readonly unknown[]): void => {
    // Not what debugsy echoes, and not what a callback prints while it is told
    if (!on || busy || currentStore().echoing) return;
    busy = true;
    try {
      const mismatch = mismatchIn(args);
      if (!mismatch) return;
      const error = args.find((value) => value instanceof Error);
      if (error) {
        if (seen.has(error)) return;
        seen.add(error);
      }
      const [first] = collectors;
      record(mismatch.found, mismatch.warning, first?.level ?? "error", counts);
      for (const { onMismatch } of collectors) void guard(() => onMismatch?.(mismatch.found));
    } catch {
      // reading a warning must never break the page
    } finally {
      busy = false;
    }
  };

  const restores = (["error", "warn"] as const).map((method) => {
    const original = console[method];
    const wrapped = function (this: unknown, ...args: unknown[]): void {
      Reflect.apply(original, this ?? console, args);
      read(args);
    };
    console[method] = wrapped;
    return (): void => {
      // Someone may have wrapped ours since: then it stays, and only passes on
      if (own(console, method) === wrapped) console[method] = original;
    };
  });
  const onError = (event: ErrorEvent): void => read([event.error ?? event.message]);
  window.addEventListener("error", onError);

  return {
    collectors,
    restore() {
      on = false;
      for (const restore of restores) restore();
      window.removeEventListener("error", onError);
    },
  };
}

/**
 * Logs React's hydration mismatches in `system:errors`. Call it before `hydrateRoot`. Returns the call that ends it;
 * the last one to end puts `console.error` and `console.warn` back.
 *
 * It overlaps `<DebugsyPanel />` on purpose. The panel captures React's warnings and the page's uncaught errors by
 * default (`captureReactWarnings`), so while both are on, one mismatch can show twice: here, tagged `hydration`, and
 * as the panel's own line (`system:react` for a printed warning, `system:errors` for a reported error). To have
 * hydration errors in `system:errors` from this collector only, pass `captureReactWarnings={false}` to the panel,
 * which also turns off the rest of that capture.
 */
export function hydrationCollector(options: HydrationCollectorOptions = {}): () => void {
  if (typeof window === "undefined") return () => {};
  const page = globalThis as Page;
  const installed = (page[INSTALL] ??= install());
  // A copy of its own, so that two calls with the same options are two collectors
  const entry = { ...options };
  installed.collectors.add(entry);
  return () => {
    if (!installed.collectors.delete(entry) || installed.collectors.size > 0) return;
    installed.restore();
    delete page[INSTALL];
  };
}
