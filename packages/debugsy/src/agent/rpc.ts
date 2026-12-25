/**
 * DebugsyRPC v2: the nine questions an agent may ask, in one closed list, for both ways in (the page's own kernel
 * and the broker on this machine).
 *
 * - An answer is one line of JSON of at most `maxBytes` UTF-8 bytes (default 32 KB, never over 48 KB).
 * - Everything in it was redacted on its way into the log, or is here. Nothing runs code that came from outside,
 *   writes to the app, or reads its cookies or storage.
 * - A cursor is the `seq` of the last event seen: every `nextSeq` goes back in as `sinceSeq`, and counts from there.
 */
import { createApi } from "../core/api";
import { matches } from "../core/glob";
import { cleanText, hidesValues } from "../core/snapshot";
import { isEnabled, LEVELS } from "../core/store";
import type { AgentStateSlice, DebugEvent, DebugsyStore, LogLevel } from "../core/types";
import { inspectFiberComponent } from "../react/fiber";
import {
  entryOf,
  eventsBetween,
  groupsOf,
  headOf,
  isProblem,
  type Problem,
  problemsIn,
  rendersIn,
  round,
  slowCommitsIn,
  storeChangesIn,
} from "./analysis";
import { outline, reactInspector } from "./fibers";
import { byteLength, cut, DEFAULT_BYTES, MAX_BYTES, plain, shrink, squeeze } from "./json";
import { MAX_WATCHES, type Overrides } from "./overrides";

export const ERRORS = {
  invalidParams: -32602,
  unknownMethod: -32601,
  internal: -32603,
  /** The agent has `read` only */
  forbidden: -32001,
  /** A human has cut the agent off */
  killed: -32003,
} as const;

const OVERVIEW_BYTES = 2047;
const MAX_WAIT_MS = 30_000;

interface Refusal {
  readonly refused: { readonly code: number; readonly message: string };
}
const refuse = (code: number, message: string): Refusal => ({ refused: { code, message } });

type Params = Readonly<Record<string, unknown>>;

export interface RpcContext {
  readonly s: DebugsyStore;
  readonly slice: AgentStateSlice;
  readonly permission: "read" | "control";
  readonly overrides: Overrides;
  /** Aborted when the agent is cut off or the app turns it off */
  readonly ended: AbortSignal;
}

// =============================================================================
// Input
// =============================================================================

const bad = (key: string, what: string): Refusal => refuse(ERRORS.invalidParams, `"${key}" must be ${what}`);

function numberIn(params: Params, key: string, fallback: number, min: number, max: number): number {
  const value = params[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number") throw bad(key, "a number");
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function textIn(params: Params, key: string): string | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw bad(key, "a string");
  return value;
}

function flagIn(params: Params, key: string): boolean | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw bad(key, "true or false");
  return value;
}

/** A list of strings, or a single one */
function listIn(params: Params, key: string): string[] | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  const list: unknown[] = Array.isArray(value) ? value : [value];
  if (!list.every((item) => typeof item === "string" && item !== "")) throw bad(key, "a list of strings");
  return list as string[];
}

function oneOf<T extends string>(params: Params, key: string, allowed: readonly T[]): T | undefined {
  const value = textIn(params, key);
  if (value !== undefined && !allowed.includes(value as T)) throw bad(key, `one of ${allowed.join(", ")}`);
  return value as T | undefined;
}

const capOf = (params: Params): number => {
  const { maxBytes } = params;
  return typeof maxBytes === "number" ? Math.min(MAX_BYTES, Math.max(0, Math.floor(maxBytes))) : DEFAULT_BYTES;
};

// =============================================================================
// Cursors and pages
// =============================================================================

const ids = ({ tabId, bootEpoch }: DebugsyStore): { tabId: string; bootEpoch: string } => ({ tabId, bootEpoch });

/** What a mark or a `seq` stands for. A mark's id names its `seq`, so one that has left the log still works. */
function positionIn(s: DebugsyStore, params: Params, key: string): number | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") return Math.max(0, Math.floor(value));
  const seq = typeof value === "string" ? Number(/^mark-(\d+)$/.exec(value)?.[1] ?? NaN) : NaN;
  if (!(seq < s.nextSeq)) throw bad(key, "a seq or a markId of this page load");
  return seq;
}

interface Cursor {
  readonly since: number;
  readonly given: boolean;
  /** The cursor was another page load's: everything here is new to its owner */
  readonly reset: boolean;
}

function cursorIn(s: DebugsyStore, params: Params): Cursor {
  const since = positionIn(s, params, "sinceSeq") ?? positionIn(s, params, "fromMark");
  const epoch = textIn(params, "bootEpoch");
  const reset = since !== undefined && (since > headOf(s) || (epoch !== undefined && epoch !== s.bootEpoch));
  return { since: reset ? 0 : (since ?? 0), given: since !== undefined, reset };
}

const gapsAfter = (s: DebugsyStore, { since, given, reset }: Cursor): object => ({
  oldestSeq: s.oldestSeq,
  /** Events after the cursor that are gone */
  droppedCount: Math.max(0, s.oldestSeq - 1 - since),
  cleared: given && since < s.clearedBeforeSeq - 1,
  ...(reset && { cursorReset: true }),
});

interface Row {
  /** The last event it stands for */
  readonly lastSeq: number;
  readonly value: object;
}

interface PageOptions {
  readonly cursor: Cursor;
  readonly until?: number;
  readonly limit: number;
  readonly cap: number;
  readonly head?: object;
}

/**
 * As many whole rows as fit: the first ones after a cursor, or, without one, the newest. A row too large to fit
 * alone is made smaller, so that a reader never gets stuck behind it.
 */
function page(s: DebugsyStore, rows: readonly Row[], { cursor, until = Infinity, limit, cap, head }: PageOptions): string {
  const end = Math.max(cursor.since, Math.min(until, headOf(s)));
  const answer = (items: string[], nextSeq: number, truncated: boolean): string => {
    const rest = JSON.stringify({ nextSeq, ...gapsAfter(s, cursor), truncated });
    return `${JSON.stringify({ ...head, ...ids(s) }).slice(0, -1)},"items":[${items.join(",")}],${rest.slice(1)}`;
  };
  const wanted = cursor.given ? rows.slice(0, limit) : limit > 0 ? rows.slice(-limit).reverse() : [];
  // "false" is the longer one
  let room = cap - byteLength(answer([], end, false));
  const items: string[] = [];
  for (const { value } of wanted) {
    let text: string | null = JSON.stringify(value);
    if (byteLength(text) > room && items.length === 0) text = shrink({ cut: true, ...value }, room);
    if (text === null) break;
    room -= byteLength(text) + 1;
    if (room < -1) break;
    items.push(text);
  }
  const truncated = items.length < rows.length;
  const last = truncated && cursor.given ? (wanted[items.length - 1]?.lastSeq ?? cursor.since) : end;
  const text = answer(cursor.given ? items : items.reverse(), last, truncated);
  return byteLength(text) <= cap ? text : squeeze({ truncated: true }, cap);
}

// =============================================================================
// Events
// =============================================================================

/** Some of the names an event goes by */
const componentOf = (event: DebugEvent): string | undefined => (event.kind === "render" ? event.component : undefined);

function hasText(event: DebugEvent, text: string): boolean {
  const wanted = text.toLowerCase();
  return (
    event.message.toLowerCase().includes(wanted) ||
    (event.data !== undefined && JSON.stringify(event.data).toLowerCase().includes(wanted))
  );
}

function filterIn(params: Params): (event: DebugEvent) => boolean {
  const points = listIn(params, "points");
  const levels = listIn(params, "levels");
  const tags = listIn(params, "tags");
  const text = textIn(params, "text");
  const traceId = textIn(params, "traceId");
  const spanId = textIn(params, "spanId");
  return (event) =>
    (!points || points.some((pattern) => matches(pattern, event.point))) &&
    (!levels || levels.includes(event.level)) &&
    (!tags || tags.some((tag) => event.tags?.includes(tag))) &&
    (traceId === undefined || event.traceId === traceId) &&
    (spanId === undefined || event.spanId === spanId || (event.kind === "span" && event.parentSpanId === spanId)) &&
    (!text || hasText(event, text));
}

/** One row per event, or per run of the same one with `repeatCount` */
function rowsOf(events: readonly DebugEvent[], raw: boolean): Row[] {
  if (raw) return events.map((event) => ({ lastSeq: event.seq, value: event }));
  const runs: { first: DebugEvent; last: DebugEvent; count: number }[] = [];
  for (const event of events) {
    const run = runs.at(-1);
    const { first } = run ?? {};
    if (
      run &&
      first?.kind === event.kind &&
      first.point === event.point &&
      first.level === event.level &&
      first.message === event.message
    ) {
      run.last = event;
      run.count++;
    } else runs.push({ first: event, last: event, count: 1 });
  }
  return runs.map(({ first, last, count }) => ({
    lastSeq: last.seq,
    value: count === 1 ? entryOf(first) : { ...entryOf(first), repeatCount: count, lastSeq: last.seq, lastTs: last.ts },
  }));
}

const brief = ({ message, level, source, count, lastSeq }: Problem): object => ({
  message: String(cut(message, 160, 0, 0)),
  level,
  source,
  count,
  lastSeq,
});

/** Errors before warnings, and the newest first */
const byWeight = (a: Problem, b: Problem): number =>
  LEVELS.indexOf(b.level as LogLevel) - LEVELS.indexOf(a.level as LogLevel) || b.lastSeq - a.lastSeq;

function pointsOf(s: DebugsyStore): { active: string[]; inactive: string[] } {
  const active: string[] = [];
  const inactive: string[] = [];
  for (const [id, { points }] of s.modules) {
    for (const name of Object.keys(points)) (isEnabled(s, `${id}:${name}`) ? active : inactive).push(`${id}:${name}`);
  }
  return { active, inactive };
}

const watchedIn = ({ overrides }: RpcContext): object[] =>
  overrides.watched.map(({ name, expiresAt }) => ({ name, ttlRemainingMs: Math.max(0, expiresAt - Date.now()) }));

/** The page's address and title, scrubbed; where values are hidden, only where it is served from */
export function pageOf({ config }: DebugsyStore): { url: string; title: string } {
  if (hidesValues(config)) return { url: location.origin, title: "" };
  return { url: String(cut(cleanText(location.href, config), 300, 0, 0)), title: String(cut(cleanText(document.title, config), 120, 0, 0)) };
}

export const errorCountOf = (s: DebugsyStore): number => eventsBetween(s).filter(isProblem).length;

// =============================================================================
// The tools
// =============================================================================

type Tool = (context: RpcContext, params: Params, cap: number) => string | Promise<string>;

const overview: Tool = ({ s, permission, overrides }, _params, cap) => {
  const events = eventsBetween(s);
  return squeeze(
    {
      ...ids(s),
      ...pageOf(s),
      permission,
      overridesActive: overrides.active,
      headSeq: headOf(s),
      oldestSeq: s.oldestSeq,
      droppedCount: s.oldestSeq - 1,
      enabledPoints: pointsOf(s).active,
      errors: problemsIn(s, events).sort(byWeight).slice(0, 5).map(brief),
      hotspots: rendersIn(s, events, true)
        .slice(0, 5)
        .map(({ component, commits, avoidable }) => ({ component, commits, avoidable })),
      slowCommits: slowCommitsIn(events).slice(0, 5),
    },
    Math.min(cap, OVERVIEW_BYTES),
  );
};

const status: Tool = (context, _params, cap) => {
  const { s, slice, permission, overrides } = context;
  const { maxEvents = 4096 } = s.config;
  return squeeze(
    {
      ...ids(s),
      permission,
      killed: slice.killed,
      connected: !!slice.connected,
      overridesActive: overrides.active,
      ...(s.stopped && { stopped: true }),
      points: pointsOf(s),
      watchedComponents: watchedIn(context),
      ring: {
        size: s.events.size,
        maxEvents,
        estimatedBytes: s.estimatedBytes,
        oldestSeq: s.oldestSeq,
        nextSeq: headOf(s),
        evictedCount: s.evictedCount,
        clearedBeforeSeq: s.clearedBeforeSeq,
      },
      reactInspector: reactInspector(),
      errorCount: errorCountOf(s),
    },
    cap,
  );
};

const logs: Tool = ({ s }, params, cap) => {
  const cursor = cursorIn(s, params);
  const until = positionIn(s, params, "toMark");
  const events = eventsBetween(s, cursor.since, until).filter(filterIn(params));
  const rows = rowsOf(events, flagIn(params, "raw") ?? false);
  return page(s, rows, { cursor, until, limit: numberIn(params, "limit", 100, 1, 1000), cap });
};

const errors: Tool = ({ s }, params, cap) => {
  const cursor = cursorIn(s, params);
  const rows = problemsIn(s, eventsBetween(s, cursor.since)).map(({ seen: _seen, ...value }) => ({ lastSeq: value.lastSeq, value }));
  return page(s, rows, { cursor, limit: numberIn(params, "limit", 20, 1, 200), cap });
};

/** What to inspect: an element by its selector, what the human picked, or a component's name */
function targetIn({ slice }: RpcContext, params: Params): Element | string | null {
  const selector = textIn(params, "selector");
  if (oneOf(params, "target", ["picked"])) return slice.pickedElement ?? null;
  if (selector === undefined) {
    const component = textIn(params, "component");
    if (!component) throw refuse(ERRORS.invalidParams, 'inspect needs "component", "selector" or "target": "picked"');
    return component;
  }
  try {
    return document.querySelector(selector);
  } catch {
    throw bad("selector", "a valid CSS selector");
  }
}

function inspect(context: RpcContext, params: Params, cap: number): string {
  const { s } = context;
  const target = targetIn(context, params);
  const found = target && inspectFiberComponent(target);
  const head = { mode: "inspect", ...ids(s) };
  if (!found) {
    const reason = target ? "No mounted component of the app there" : "No such element, or nothing picked";
    return squeeze({ ...head, found: false, reason, reactInspector: reactInspector() }, cap);
  }
  const { name, key, parents, props, hooks, contexts } = found;
  const [renders] = rendersIn(s, eventsBetween(s), true).filter(({ component }) => component === name);
  const depth = numberIn(params, "maxDepth", 8, 1, 12);
  const values = {
    props: plain(props),
    hooks: hooks.map(plain),
    contexts: contexts.map((context) => ({ name: context.name, value: plain(context.value) })),
  };
  return squeeze({ ...head, found: true, name, key, parents, ...(cut(values, Infinity, Infinity, depth + 2) as object), renders }, cap);
}

const RENDERS_OFF_HINT =
  'Point "perf:renders" is off; enable it via debugsy_control({ enable: ["perf:renders"] }) or dsy.enable("perf:renders") to record render events.';

const react: Tool = (context, params, cap) => {
  const { s } = context;
  const pointsAt = params.selector !== undefined || params.target !== undefined;
  const mode = oneOf(params, "mode", ["hotspots", "renders", "tree", "inspect"]) ?? (pointsAt ? "inspect" : "hotspots");
  if (mode === "inspect") return inspect(context, params, cap);
  const component = textIn(params, "component");
  if (mode === "tree") {
    const { rows, complete } = outline(s.config, numberIn(params, "maxDepth", 12, 1, 100), component);
    // Shorter from the end: what is left is still a tree
    for (let count = rows.length; ; count = Math.floor(count * 0.8)) {
      const answer = {
        mode,
        ...ids(s),
        reactInspector: reactInspector(),
        items: rows.slice(0, count),
        truncated: !complete || count < rows.length,
      };
      if (count === 0 || byteLength(JSON.stringify(answer)) <= cap) return squeeze(answer, cap);
    }
  }
  const cursor = cursorIn(s, params);
  const events = eventsBetween(s, cursor.since).filter((event) => component === undefined || componentOf(event) === component);
  if (mode === "renders") {
    const rows = rowsOf(events.filter(({ kind }) => kind === "render"), false);
    const hintField = rows.length === 0 && !isEnabled(s, "perf:renders") ? { hint: RENDERS_OFF_HINT } : {};
    return page(s, rows, { cursor, limit: numberIn(params, "limit", 100, 1, 1000), cap, head: { mode, ...hintField } });
  }
  const items = rendersIn(s, events, !cursor.given).filter((stats) => component === undefined || stats.component === component);
  const hintField = items.length === 0 && !isEnabled(s, "perf:renders") ? { hint: RENDERS_OFF_HINT } : {};
  return squeeze(
    { mode, ...ids(s), reactInspector: reactInspector(), ...hintField, items: items.slice(0, 20), nextSeq: headOf(s), truncated: items.length > 20 },
    cap,
  );
};

const mark: Tool = ({ s }, params, cap) => {
  const label = textIn(params, "label");
  if (!label) throw bad("label", "a string");
  const { markId, seq } = createApi(() => s).mark(label, ...("data" in params ? [params.data] : []));
  return squeeze({ ...ids(s), markId, seq, ts: s.events.get(seq)?.ts ?? Date.now() }, cap);
};

const diff: Tool = ({ s }, params, cap) => {
  const since = positionIn(s, params, "since");
  if (since === undefined) throw bad("since", "a seq or a markId");
  const cursor: Cursor = { since: since > headOf(s) ? 0 : since, given: true, reset: since > headOf(s) };
  const until = Math.min(positionIn(s, params, "until") ?? Infinity, headOf(s));
  const events = eventsBetween(s, cursor.since, until);
  const isKnown = groupsOf(eventsBetween(s, 0, cursor.since));
  const spans = events.filter((event) => event.kind === "span");
  const logged = events.filter((event) => event.kind === "log");
  const byLevel: Partial<Record<LogLevel, number>> = {};
  for (const { level } of logged) byLevel[level] = (byLevel[level] ?? 0) + 1;
  const span = ({ message, point, durationMs, status: ended, seq }: (typeof spans)[number]): object => ({
    name: message,
    point,
    ms: round(durationMs),
    status: ended,
    seq,
  });
  return squeeze(
    {
      ...ids(s),
      since: cursor.since,
      until,
      nextSeq: Math.max(cursor.since, until),
      // A failed span is listed with the spans
      errors: problemsIn(s, events.filter(({ kind }) => kind !== "span"))
        .sort(byWeight)
        .slice(0, 10)
        .map((problem) => ({
          ...brief(problem),
          count: problem.seen,
          // Whether the log already had it before
          isNew: !isKnown(problem),
          componentStack: problem.componentStack,
          ownerStack: problem.ownerStack,
        })),
      renders: rendersIn(s, events).slice(0, 10),
      stores: storeChangesIn(events),
      spans: {
        failed: spans.filter(({ status: ended }) => ended !== "ok").slice(-10).map(span),
        slowest: [...spans].sort((a, b) => b.durationMs - a.durationMs).slice(0, 5).map(span),
      },
      logs: {
        count: logged.length,
        byLevel,
        samples: rowsOf(logged, false)
          .slice(-5)
          .map(({ value }) => cut(value, 200, 5, 3)),
      },
      ...gapsAfter(s, cursor),
      truncated: false,
    },
    cap,
  );
};

const wait: Tool = ({ s, ended }, params, cap) => {
  const cursor = cursorIn(s, params);
  const match = params.match ?? {};
  if (typeof match !== "object" || Array.isArray(match)) throw bad("match", "an object");
  const wanted = match as Params;
  const kind = oneOf(wanted, "kind", ["log", "span", "render", "error", "store", "mark"]);
  const level = oneOf(wanted, "level", LEVELS);
  const point = textIn(wanted, "point");
  const text = textIn(wanted, "text");
  const component = textIn(wanted, "component");
  const timeoutMs = numberIn(params, "timeoutMs", 5000, 0, MAX_WAIT_MS);
  const isWanted = (event: DebugEvent): boolean =>
    (!kind || event.kind === kind) &&
    (!level || LEVELS.indexOf(event.level) >= LEVELS.indexOf(level)) &&
    (!point || matches(point, event.point)) &&
    (!text || hasText(event, text)) &&
    (!component || componentOf(event) === component);

  return new Promise((resolve, reject) => {
    // Without a cursor: from now on
    let seen = cursor.given ? cursor.since : headOf(s);
    const answer = (event?: DebugEvent): void => {
      stop();
      const fields = { matched: !!event, event: event && entryOf(event), ...(!event && { timedOut: true }) };
      resolve(squeeze({ ...ids(s), ...fields, nextSeq: event?.seq ?? seen, ...gapsAfter(s, cursor) }, cap));
    };
    const look = (): void => {
      const event = eventsBetween(s, seen).find(isWanted);
      if (event) answer(event);
      else seen = headOf(s);
    };
    const onEnd = (): void => {
      stop();
      reject(refuse(ERRORS.killed, "The agent was cut off"));
    };
    const timer = setTimeout(answer, timeoutMs);
    const stop = (): void => {
      clearTimeout(timer);
      s.subscribers.delete(look);
      ended.removeEventListener("abort", onEnd);
    };
    ended.addEventListener("abort", onEnd);
    // The store calls its subscribers after each batch of events, so nothing here asks on its own
    s.subscribers.add(look);
    look();
  });
};

const control: Tool = (context, params, cap) => {
  const { s, permission, overrides } = context;
  if (permission !== "control") {
    throw refuse(ERRORS.forbidden, 'The app lets agents read only. A developer can allow this with enableAgent({ mode: "control" })');
  }
  // All of it is checked before any of it is done
  const watch = listIn(params, "watchComponents") ?? [];
  const unwatch = listIn(params, "unwatchComponents") ?? [];
  const left = new Set([...overrides.watched.map(({ name }) => name).filter((name) => !unwatch.includes(name)), ...watch]);
  if (left.size > MAX_WATCHES) throw refuse(ERRORS.invalidParams, `At most ${MAX_WATCHES} components can be watched`);
  const changes = {
    enable: listIn(params, "enable") ?? [],
    disable: listIn(params, "disable") ?? [],
    watch,
    unwatch,
    highlight: flagIn(params, "highlight"),
    ttlMs: numberIn(params, "ttlMs", 60_000, 1000, 300_000),
  };
  const clear = flagIn(params, "clear");
  overrides.apply(changes);
  if (clear) createApi(() => s).clear();
  const inspector = reactInspector();
  const isDeaf = overrides.watched.length > 0 && !inspector.endsWith("hook");
  return squeeze(
    {
      ...ids(s),
      permission,
      overridesActive: overrides.active,
      points: pointsOf(s),
      watchedComponents: watchedIn(context),
      reactInspector: inspector,
      ...(isDeaf && {
        warning:
          "The watches hear no commits: React loaded before enableAgent() ran. Until a developer moves that call before the import of react-dom, use debugsy_react inspect.",
      }),
      nextSeq: headOf(s),
    },
    cap,
  );
};

const TOOLS: Readonly<Record<string, Tool>> = {
  debugsy_overview: overview,
  debugsy_status: status,
  debugsy_logs: logs,
  debugsy_errors: errors,
  debugsy_react: react,
  debugsy_mark: mark,
  debugsy_diff: diff,
  debugsy_wait: wait,
  debugsy_control: control,
};

export const TOOL_NAMES = (): string[] => Object.keys(TOOLS);

/** Answers one call. Never rejects: what goes wrong is `{"error":{"code","message"}}`. */
export async function answer(context: RpcContext, method: unknown, input?: unknown): Promise<string> {
  let cap = DEFAULT_BYTES;
  try {
    if (context.ended.aborted) throw refuse(ERRORS.killed, "The agent was cut off");
    const tool = typeof method === "string" && Object.hasOwn(TOOLS, method) ? TOOLS[method] : undefined;
    if (!tool) throw refuse(ERRORS.unknownMethod, `Unknown method. There are: ${TOOL_NAMES().join(", ")}`);
    const params = paramsOf(input);
    cap = capOf(params);
    return await tool(context, params, cap);
  } catch (error) {
    // Whatever else was thrown may quote the app's values
    const { refused = { code: ERRORS.internal, message: "debugsy failed to answer" } } = (error ?? {}) as Partial<Refusal>;
    return squeeze({ error: refused }, cap);
  }
}

/** A plain copy, so that nothing the caller holds is read twice or runs code later */
function paramsOf(input: unknown): Params {
  let params: unknown;
  try {
    params = JSON.parse(JSON.stringify(input ?? {}));
  } catch {
    // a cycle or a BigInt
  }
  if (typeof params !== "object" || params === null || Array.isArray(params)) {
    throw refuse(ERRORS.invalidParams, "The parameters must be a JSON object");
  }
  return params as Params;
}
