/**
 * A `.debugsy.json` file read back into the panel. The file is anybody's, so it is checked through and through before
 * a view sees it: a size cap, no key that reaches a prototype, the schema's version, a bounded list of events, and in
 * each the fields the views read, checked for its kind. An event keeps those and no others. It becomes a snapshot of
 * its own; the app's log is never touched.
 */
import { LEVELS } from "../core/store";
import type { DebugEvent, LogLevel, RuntimeSnapshot } from "../core/types";
import type { PanelModel } from "./model";

export const MAX_TRACE_BYTES = 10 * 1024 * 1024;
export const MAX_TRACE_EVENTS = 20_000;
/** Deeper than any snapshot goes */
const MAX_DEPTH = 64;
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface Replay {
  /** The file's */
  readonly name: string;
  readonly trace: RuntimeSnapshot;
}

type Check = (value: unknown) => boolean;
type Fields = Readonly<Record<string, Check>>;

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const str: Check = (value) => typeof value === "string";
const num: Check = (value) => Number.isFinite(value);
const bool: Check = (value) => typeof value === "boolean";
/** Within what `Date` can say */
const time: Check = (value) => num(value) && Math.abs(value as number) <= 8.64e15;
const maybe = (check: Check): Check => (value) => value === undefined || check(value);
const list = (check: Check): Check => (value) => Array.isArray(value) && value.every((item) => check(item));
const holds = (fields: Fields, value: Record<string, unknown>): boolean =>
  Object.entries(fields).every(([key, check]) => check(value[key]));
const shape = (fields: Fields): Check => (value) => record(value) && holds(fields, value);

/** A `DebugValue`, all the way down */
function debugValue(value: unknown, depth = 0): boolean {
  if (value === null || str(value) || bool(value) || num(value)) return true;
  if (!record(value) || depth > MAX_DEPTH) return false;
  const inner: Check = (item) => debugValue(item, depth + 1);
  const pairs = (first: Check): Check =>
    list((pair) => Array.isArray(pair) && pair.length === 2 && first(pair[0]) && inner(pair[1]));
  const { $t, v, name, size } = value;
  switch ($t) {
    case "undefined":
    case "getter":
    case "opaque":
      return true;
    case "number":
    case "bigint":
    case "symbol":
    case "date":
    case "regexp":
      return str(v);
    case "string":
      return str(v) && num(value.length);
    case "function":
      return str(name) && num(value.arity);
    case "error":
      return str(name) && str(value.message) && maybe(str)(value.stack) && maybe(inner)(value.cause);
    case "array":
    case "set":
      return num(size) && list(inner)(value.items);
    case "map":
      return num(size) && pairs(inner)(value.entries);
    case "object":
      return num(size) && maybe(str)(name) && pairs(str)(value.entries);
    case "bytes":
      return str(value.type) && num(value.byteLength) && list(num)(value.preview);
    case "element":
    case "dom":
    case "fiber":
      return str(name);
    case "ref":
      return num(value.id);
    case "redacted":
      return str(value.reason);
    case "cut":
    case "hidden":
      return str(value.shape);
    default:
      return false;
  }
}

const value: Check = (item) => debugValue(item);
const change = shape({ key: str, verdict: str, from: maybe(value), to: maybe(value), count: maybe(num), frequent: maybe(bool) });
const BASE: Fields = {
  kind: str, seq: num, ts: time, monoMs: num, point: str, message: str, level: (level) => LEVELS.includes(level as LogLevel),
  tags: maybe(list(str)), traceId: maybe(str), spanId: maybe(str), data: maybe(value),
};
/** Every field an event of a kind may have, as `core/types` lists them */
const KINDS = new Map<unknown, Fields>(
  Object.entries<Fields>({
    log: { cause: maybe(value) },
    span: { status: str, durationMs: num, parentSpanId: maybe(str), annotations: maybe(list(value)), result: maybe(value) },
    render: { component: str, commits: maybe(num), changes: maybe(list(change)), phase: maybe(str), actualMs: maybe(num), baseMs: maybe(num) },
    error: {
      source: str, count: num, componentStack: maybe(str), ownerStack: maybe(str),
      breadcrumbs: maybe(list(shape({ ts: time, type: str, target: str }))),
    },
    store: { store: str, changes: list(change) },
    mark: { markId: str },
  }).map(([kind, own]) => [kind, { ...BASE, ...own }]),
);

/**
 * The event with the fields checked for its kind and no others, or null. A field of another kind would reach a view
 * unchecked: `plainEvent` and `pruneEvent` read `changes` or `breadcrumbs` off any event that has them.
 */
function eventOf(event: unknown): DebugEvent | null {
  if (!record(event)) return null;
  const fields = KINDS.get(event.kind);
  if (!fields || !holds(fields, event)) return null;
  return Object.fromEntries(Object.entries(event).filter(([key]) => Object.hasOwn(fields, key))) as unknown as DebugEvent;
}

const fail = (why: string): never => {
  throw new Error(why);
};

/** The file's text as a snapshot. Throws with what is wrong, in a few words. */
export function parseReplay(json: string): RuntimeSnapshot {
  let trace: unknown;
  try {
    trace = JSON.parse(json, (key, item: unknown) => (UNSAFE_KEYS.has(key) ? undefined : item));
  } catch {
    fail("it isn't JSON");
  }
  if (!record(trace) || trace.schemaVersion !== 2 || !Array.isArray(trace.events)) return fail("not a debugsy v2 trace");
  if (trace.events.length > MAX_TRACE_EVENTS) fail(`more than ${MAX_TRACE_EVENTS} events`);
  let seq = 0;
  const events = (trace.events as unknown[]).map((item) => {
    const event = eventOf(item);
    // In the order they were logged, each with a number of its own
    if (!event || !(event.seq > seq)) return fail(`event after seq ${seq} is malformed`);
    seq = event.seq;
    return event;
  });
  return {
    schemaVersion: 2,
    bootEpoch: "replay",
    tabId: "",
    revision: 0,
    nextSeq: seq + 1,
    oldestSeq: events[0]?.seq ?? 1,
    // Nothing of the app's log is gone, so nothing here offers to clear it
    evictedCount: 0,
    clearedBeforeSeq: 0,
    droppedCount: 0,
    events,
    modules: {},
    activation: { mode: "selective", patterns: [], excluded: [] },
  };
}

/** Shows a trace file in the panel, or says in the tray why not */
export async function importTrace(model: PanelModel, file: File): Promise<void> {
  try {
    if (file.size > MAX_TRACE_BYTES) fail("it is over 10 MB");
    const trace = parseReplay(await file.text());
    const { tab } = model.get();
    model.set({ replay: { name: file.name, trace }, frozen: null, picking: false, ...(tab === "help" && { tab: "stream" }) });
    model.setMode("full");
    model.note(`Viewing ${file.name}`, { tone: "ok" });
  } catch (error) {
    model.note(`Trace not imported: ${error instanceof Error ? error.message : "it can't be read"}`, { tone: "warn" });
  }
}
