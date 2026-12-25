/** `.debugsy.json` files: a page's log as it was, redacted when it was logged. */
import { isRecord } from "./protocol";

export interface Trace {
  readonly schemaVersion: 2;
  readonly events: readonly TraceEvent[];
  readonly [field: string]: unknown;
}

export interface TraceEvent {
  readonly seq: number;
  readonly ts: number;
  readonly kind: string;
  readonly level: string;
  readonly point: string;
  readonly message: string;
  readonly [field: string]: unknown;
}

const isEvent = (value: unknown): value is TraceEvent =>
  isRecord(value) &&
  Number.isFinite(value.seq) &&
  Number.isFinite(value.ts) &&
  ["kind", "level", "point", "message"].every((key) => typeof value[key] === "string");

/** Throws when the text isn't a debugsy v2 trace */
export function readTrace(json: string): Trace {
  let trace: unknown;
  try {
    trace = JSON.parse(json);
  } catch {
    throw new Error("Not a JSON file");
  }
  if (!isRecord(trace) || trace.schemaVersion !== 2 || !Array.isArray(trace.events)) throw new Error("Not a debugsy v2 trace");
  return { ...trace, schemaVersion: 2, events: trace.events.filter(isEvent) };
}

const countBy = <T>(items: readonly T[], keyOf: (item: T) => string): Record<string, number> => {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return Object.fromEntries([...counts].sort(([, a], [, b]) => b - a));
};

/** What a trace holds, in short */
export function summarize({ events, tabId, bootEpoch, evictedCount }: Trace): object {
  const errors = new Map<string, { message: string; level: string; point: string; count: number; firstSeq: number; lastSeq: number }>();
  for (const { kind, level, point, message, seq } of events) {
    if (kind !== "error" && level !== "error" && level !== "critical") continue;
    const known = errors.get(`${point} ${message}`) ?? { message, level, point, count: 0, firstSeq: seq, lastSeq: seq };
    known.count++;
    known.lastSeq = seq;
    errors.set(`${point} ${message}`, known);
  }
  const renders = events.filter(({ kind, component }) => kind === "render" && typeof component === "string");
  const spans = events.filter(({ kind, durationMs }) => kind === "span" && typeof durationMs === "number");
  return {
    tabId,
    bootEpoch,
    events: events.length,
    evictedCount,
    fromSeq: events[0]?.seq,
    toSeq: events.at(-1)?.seq,
    from: events[0] && isoOf(events[0].ts),
    durationMs: events.length > 0 ? events.at(-1)!.ts - events[0]!.ts : 0,
    kinds: countBy(events, ({ kind }) => kind),
    points: countBy(events, ({ point }) => point),
    errors: [...errors.values()],
    renders: Object.entries(countBy(renders, ({ component }) => String(component))).map(([component, lines]) => ({ component, lines })),
    slowestSpans: [...spans]
      .sort((a, b) => Number(b.durationMs) - Number(a.durationMs))
      .slice(0, 10)
      .map(({ message, point, durationMs, status, seq }) => ({ name: message, point, ms: Math.round(Number(durationMs) * 10) / 10, status, seq })),
  };
}

/** Undefined for a moment no calendar has */
function isoOf(ts: number): string | undefined {
  const date = new Date(ts);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
