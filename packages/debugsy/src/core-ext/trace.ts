/** `.debugsy.json` files: the log as text, and that text read back */
import { currentStore } from "../kernel/page";
import { LEVELS, runtimeSnapshot } from "../kernel/store";
import type { DebugEvent, DebugsyInstance, DebugsyTrace } from "../kernel/types";

/** The current log as the text of a `.debugsy.json` file, redacted like everything else */
export const exportTrace: DebugsyInstance["exportTrace"] = () => JSON.stringify(runtimeSnapshot(currentStore()));

type Raw = Record<string, unknown>;

/**
 * The fields of an event, by kind: `name:type`, or `name?type` for one that may be missing. The types are the keys of
 * `CHECKS`. An event with a field of another type is dropped, and so is any field not listed.
 */
const BASE = "kind:s seq:n ts:n monoMs:n point:s level:l message:s tags?S traceId?s spanId?s data?v ";
const KINDS: Raw = {
  log: "cause?v",
  span: "status:s durationMs:n parentSpanId?s annotations?V result?v",
  render: "component:s commits?n changes?C phase?s actualMs?n baseMs?n",
  error: "source:s count:n componentStack?s ownerStack?s breadcrumbs?B",
  store: "store:s changes:C",
  mark: "markId:s",
};

const isRecord = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);

const CHECKS: Record<string, (value: unknown) => boolean> = {
  s: (value) => typeof value === "string",
  n: (value) => Number.isFinite(value),
  l: (value) => LEVELS.includes(value as DebugEvent["level"]),
  /** A `DebugValue`, by its outside */
  v: (value) => (isRecord(value) ? typeof value.$t === "string" : !Array.isArray(value)),
  C: (value) => isRecord(value) && !!pick(value, "key:s verdict:s from?v to?v count?n frequent?b phase?s"),
  B: (value) => isRecord(value) && !!pick(value, "ts:n type:s target:s"),
  b: (value) => typeof value === "boolean",
};
/** A capital letter that isn't a check of one item's own is a list of the small one */
const check = (type: string, value: unknown): boolean =>
  /[A-Z]/.test(type)
    ? Array.isArray(value) && value.every(CHECKS[type] ?? CHECKS[type.toLowerCase()]!)
    : CHECKS[type]!(value);

/** The listed fields and no others, in the order they came, or nothing when one of them is wrong */
function pick(raw: Raw, fields: string): Raw | undefined {
  const names = new Set<string>();
  for (const [, name, need, type] of fields.matchAll(/(\w+)([:?])(\w)/g)) {
    const value = raw[name!];
    if (value === undefined ? need === ":" : !check(type!, value)) return undefined;
    names.add(name!);
  }
  return Object.fromEntries(Object.entries(raw).filter(([key]) => names.has(key)));
}

/** One event of a file as it may be used, or nothing */
function readEvent(raw: unknown, last: number): Raw | undefined {
  if (!isRecord(raw)) return undefined;
  const kind = String(raw.kind);
  // In the order they were logged, each with a number of its own
  if (!((raw.seq as number) > last)) return undefined;
  if (Object.hasOwn(KINDS, kind)) return pick(raw, `${BASE}${KINDS[kind] as string}`);
  const base = pick(raw, BASE);
  const schema = kind.startsWith("ext:") && base && currentStore().customEventSchemas?.get(kind);
  if (!schema) return undefined;
  try {
    const own: unknown = schema.validate(raw);
    // What every event has isn't the schema's to change
    return isRecord(own) ? { ...base, ...own, ...base } : undefined;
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
  const trace = JSON.parse(json) as DebugsyTrace | null;
  if (trace?.schemaVersion !== 2 || !Array.isArray(trace.events)) throw new Error("Not a debugsy v2 trace");
  const events: DebugEvent[] = [];
  for (const raw of trace.events as unknown[]) {
    const event = readEvent(raw, events.at(-1)?.seq ?? 0);
    if (event) events.push(event as unknown as DebugEvent);
  }
  const dropped = trace.events.length - events.length;
  return { ...trace, events, ...(dropped && { droppedCount: (trace.droppedCount || 0) + dropped }) };
}
