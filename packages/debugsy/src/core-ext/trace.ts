/** `.debugsy.json` files: the log as text, and that text read back */
import { RESERVED } from "../kernel/extend";
import { currentStore } from "../kernel/page";
import { LEVELS, runtimeSnapshot } from "../kernel/store";
import type { DebugEvent, DebugsyInstance, DebugsyTrace } from "../kernel/types";

/** The current log as the text of a `.debugsy.json` file, redacted like everything else */
export const exportTrace: DebugsyInstance["exportTrace"] = () => JSON.stringify(runtimeSnapshot(currentStore()));

type Raw = Record<string, unknown>;

/**
 * What may be in a file: `name:type`, or `name?type` for a field that may be missing, and `*` after the type for a
 * list. The type is a letter that `read` knows or that is a shape below. An event with a field of another type is
 * dropped, and a field that isn't listed is left out, all the way down.
 */
const BASE = "kind:s seq:n ts:n monoMs:n point:s level:l message:s tags?s* traceId?s spanId?s data?v ";
const SHAPES: Readonly<Record<string, string>> = {
  // Events, by kind
  log: "cause?v",
  span: "status:o durationMs:n parentSpanId?s annotations?v* result?v",
  render: "component:s commits?n changes?c* phase?s actualMs?n baseMs?n",
  error: "source:s count:n componentStack?s ownerStack?s breadcrumbs?u*",
  store: "store:s changes:c*",
  mark: "markId:s",
  // What is in them: a change, a user's action, and the entries of a map and of an object
  c: "key:s verdict:s from?v to?v count?n frequent?b phase?s",
  u: "ts:n type:t target:s",
  m: "0:v 1:v",
  e: "0:s 1:v",
};
/** The shapes of a tagged `DebugValue`, and the `$t`s that have it */
const TAGGED = [
  ["", "undefined getter opaque"],
  ["v:s", "number bigint symbol date regexp"],
  ["v:s length:n", "string"],
  ["name:s", "element dom fiber"],
  ["name:s arity:n", "function"],
  ["name:s message:s stack?s cause?v", "error"],
  ["size:n items:v*", "array set"],
  ["size:n entries:m*", "map"],
  ["name?s size:n entries:e*", "object"],
  ["type:s byteLength:n preview:n*", "bytes"],
  ["id:n", "ref"],
  ["reason:s", "redacted"],
  ["shape:s", "cut hidden"],
] as const;
const WORDS: Readonly<Record<string, readonly unknown[]>> = {
  l: LEVELS,
  o: ["ok", "error", "cancelled", "expired"],
  t: ["click", "navigation", "nav", "input", "visibility", "focus"],
};
/** Deeper than any snapshot goes. An entry of a map or an object is a step of its own. */
const MAX_DEPTH = 128;

/** The value as it may be used, or undefined, which no JSON value is, when it's of another type */
function read(type: string, value: unknown, depth: number): unknown {
  if (type === "n") return Number.isFinite(value) ? value : undefined;
  if (WORDS[type]) return WORDS[type].includes(value) ? value : undefined;
  if (typeof value !== "object" || value === null) {
    return type === "v" || typeof value === { s: "string", b: "boolean" }[type] ? value : undefined;
  }
  const isPair = type === "m" || type === "e";
  if (Array.isArray(value) ? !isPair || value.length !== 2 : isPair) return undefined;
  if (depth > MAX_DEPTH) return undefined;
  const raw = value as Raw;
  const shape = type === "v" ? TAGGED.find(([, tags]) => tags.split(" ").includes(raw.$t as string)) : [SHAPES[type]];
  const kept = shape?.[0] !== undefined && pick(raw, type === "v" ? `$t:s id?n ${shape[0]}` : shape[0], depth + 1);
  return kept ? (isPair ? Object.values(kept) : kept) : undefined;
}

/** The listed fields and no others, in the order they came, or nothing when one of them is wrong */
function pick(raw: Raw, fields: string, depth = 0): Raw | undefined {
  const kept = new Map<string, unknown>();
  for (const [, name, need, type, many] of fields.matchAll(/([$\w]+)([:?])(\w)(\*?)/g)) {
    const value = raw[name!];
    if (value === undefined && need === "?") continue;
    const all = (many ? value : [value]) as unknown[];
    const found = Array.isArray(all) ? all.map((one) => read(type!, one, depth)) : [undefined];
    if (found.includes(undefined)) return undefined;
    kept.set(name!, many ? found : found[0]);
  }
  return Object.fromEntries(Object.keys(raw).flatMap((key) => (kept.has(key) ? [[key, kept.get(key)]] : [])));
}

/** One event of a file as it may be used, or nothing */
function readEvent(raw: Raw | null, last: number): Raw | undefined {
  // In the order they were logged, each with a number of its own
  if (typeof raw?.kind !== "string" || typeof raw.seq !== "number" || !(raw.seq > last)) return undefined;
  const { kind } = raw;
  // The names of events are longer than those of their parts
  if (kind[1] && Object.hasOwn(SHAPES, kind)) return pick(raw, BASE + SHAPES[kind]);
  const base = pick(raw, BASE);
  const schema = base && currentStore().customEventSchemas?.get(kind);
  if (!schema) return undefined;
  try {
    const own: unknown = schema.validate(raw);
    if (typeof own !== "object" || !own || Array.isArray(own)) return undefined;
    // What every event has isn't the schema's to say, not even where the file has nothing
    return { ...Object.fromEntries(Object.entries(own).filter(([key]) => !RESERVED.test(key) && key !== "data")), ...base };
  } catch {
    return undefined;
  }
}

/**
 * Reads the text of a `.debugsy.json` file back. Throws when it isn't one. The file may be anybody's: an event that
 * isn't what its kind says is left out and counted in `droppedCount`, and so is one of a custom kind that
 * `registerEventKind` doesn't know or whose schema turns it down.
 */
export function parseTrace(json: string): DebugsyTrace {
  // No key that reaches a prototype once an object is copied
  const trace = JSON.parse(json, (key, value: unknown) =>
    /^(__proto__|constructor|prototype)$/.test(key) ? undefined : value,
  ) as DebugsyTrace | null;
  if (trace?.schemaVersion !== 2 || !Array.isArray(trace.events)) throw new Error("Not a debugsy v2 trace");
  const events: DebugEvent[] = [];
  for (const raw of trace.events as (Raw | null)[]) {
    const event = readEvent(raw, events.at(-1)?.seq ?? 0);
    if (event) events.push(event as unknown as DebugEvent);
  }
  const before = Number.isFinite(trace.droppedCount) ? trace.droppedCount : 0;
  return { ...trace, events, droppedCount: before + trace.events.length - events.length };
}
