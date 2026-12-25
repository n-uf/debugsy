/** The store as data, and everything that works on one: which points are on, the ring, and telling others */
import { guard, now, randomHex, revealsValues } from "./env";
import { matches, normalizePattern } from "./glob";
import { redactText } from "./redact";
import { cleanText } from "./snapshot";
import type { CollectorRuntime, DebugEvent, DebugsyConfig, DebugsyStore, LogLevel, PointDef, RuntimeSnapshot } from "./types";

export const MAX_OPEN_SPANS = 256;
const MAX_MARKS = 32;
export const LEVELS: readonly LogLevel[] = ["debug", "info", "success", "warn", "error", "critical"];

/** A module's name, then those of its points */
const BUILTINS = ["system errors react stores marks network", "perf renders profiler longtasks resources"];

/** A built-in point, with what the panel says of it. A production build holds none of that. */
function builtin(label: string): PointDef {
  try {
    // The first half is for the bundler, which then drops the whole branch
    if (process.env.NODE_ENV !== "production" && revealsValues()) {
      const descriptions: Record<string, string> = {
        errors: "Errors React caught or didn't, rejected promises, and errors you hand over yourself",
        react: "React's own warnings, one event per warning with a count",
        stores: "What changed in the stores you attached with attachStore",
        marks: "The marks you made with dsy.mark, always recorded",
        network: "Requests sent through wrapFetch",
        renders: "Commits of the components you track, with the props that changed",
        profiler: "Render times from <DebugsyProfiler>",
        longtasks: "Work that kept the main thread busy for more than 50 ms",
        resources: "Files the page loaded, with their timing",
      };
      return { label, description: descriptions[label] };
    }
  } catch {
    // no `process`: a live site
  }
  return { label };
}

export function createStore(config?: DebugsyConfig, stateless = false): DebugsyStore {
  const s: DebugsyStore = {
    schemaVersion: 2,
    // Nothing random on a server's default path: frameworks take that as a dynamic render
    bootEpoch: stateless ? "" : randomHex(16),
    tabId: "",
    stateless,
    config: { ...config },
    nextSeq: 1,
    oldestSeq: 1,
    evictedCount: 0,
    clearedBeforeSeq: 0,
    revision: 0,
    events: new Map(),
    estimatedBytes: 0,
    modules: new Map(),
    activation: { mode: "all", patterns: new Set(), excluded: new Set() },
    enabledCache: new Map(),
    subscribers: new Set(),
    collectors: new Map(),
    openSpans: new Map(),
  };
  for (const names of BUILTINS) {
    const [label, ...points] = names.split(" ") as [string, ...string[]];
    s.modules.set(label, { label, points: Object.fromEntries(points.map((point) => [point, builtin(point)])) });
  }
  return s;
}

// =============================================================================
// Activation
// =============================================================================

export function isEnabled(s: DebugsyStore, point: string): boolean {
  if (s.stopped || (s.stateless && !s.sinks?.size && !s.collectors.size)) return false;
  let on = s.enabledCache.get(point);
  if (on === undefined) {
    const { mode, patterns, excluded } = s.activation;
    // The longest pattern that matches decides, so a single point can differ from its module
    const reach = (set: Set<string>): number =>
      Math.max(-1, ...[...set].map((p) => (p === point ? Infinity : matches(p, point) ? p.length : -1)));
    on = reach(excluded) < Math.max(reach(patterns), mode === "all" ? 0 : -1);
    if (s.enabledCache.size < 999) s.enabledCache.set(point, on);
  }
  return on;
}

/** Turns a pattern on or off in a store, and returns that. It overrides every earlier pattern it covers. */
export function setEnabled(s: DebugsyStore, pattern: string, on: boolean): DebugsyStore {
  const p = normalizePattern(pattern);
  const { patterns, excluded } = s.activation;
  for (const set of [patterns, excluded]) {
    for (const known of set) if (matches(p, known)) set.delete(known);
  }
  if (p === "*") s.activation.mode = on ? "all" : "selective";
  else (on ? patterns : excluded).add(p);
  s.enabledCache.clear();
  touch(s);
  return s;
}

// =============================================================================
// The ring
// =============================================================================

const sizeOfEvent = (event: DebugEvent): number => JSON.stringify(event).length;

/** A limit below zero is zero. What is no number at all (NaN, Infinity) must not lift the limit. */
const limit = (value: number | undefined, otherwise: number): number =>
  Number.isFinite(value) ? Math.max(0, value!) : otherwise;

/** Evicts from the head, one step each, until both limits hold. What the slices may take is not the ring's to use. */
export function fit(s: DebugsyStore): void {
  const maxEvents = limit(s.config.maxEvents, 4096);
  let room = limit(s.config.maxBytes, 2 ** 23);
  s.slices?.forEach((slice) => (room -= limit(slice.maxBytes, 0)));
  while (s.events.size > maxEvents || s.estimatedBytes > Math.max(0, room)) {
    s.estimatedBytes -= sizeOfEvent(s.events.get(s.oldestSeq)!);
    s.events.delete(s.oldestSeq++);
    s.evictedCount++;
  }
}

/** Runs the app's callback of each one. One that throws doesn't keep the others from theirs. */
export const each = <T>(
  all: { forEach(run: (one: T) => void): void } | undefined,
  run: (one: T) => unknown,
): void => all?.forEach((one) => void guard(() => run(one)));

export function clear(s: DebugsyStore): void {
  s.events.clear();
  s.estimatedBytes = 0;
  s.oldestSeq = s.clearedBeforeSeq = s.nextSeq;
  each(s.slices, (slice) => slice.onClear?.(slice.state as never));
  touch(s);
}

export function stop(s: DebugsyStore, on: boolean): void {
  s.stopped = on;
  each(s.slices, (slice) => slice.onEmergencyStop?.(slice.state as never, on));
  touch(s);
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An event before it's stored */
export type EventInput = DistributiveOmit<DebugEvent, "seq" | "ts" | "monoMs">;

/**
 * The only way in. Every string is scrubbed here, before the ring, the console or a sink sees the event; its values
 * are snapshots already. The caller has checked `isEnabled`.
 */
export function emit(s: DebugsyStore, input: EventInput): void {
  if (s.stopped) return;
  const seq = s.nextSeq++;
  // Through JSON: what is stored is a copy with nothing of the app's in it, and undefined fields fall out.
  // The keys below hold debugsy's own ids and words. The app's `redactPatterns` must not touch those: filters and
  // the console go by them. The app's own keys never get here, because a snapshot lists them as values: but for those
  // of an event of its own kind, where only what every event has is debugsy's, whatever the others are called.
  const event = JSON.parse(
    JSON.stringify({ seq, ts: Date.now(), monoMs: now(), ...input }),
    function (this: Partial<DebugEvent>, key, value: unknown) {
      return typeof value !== "string"
        ? Object.freeze(value)
        : (/^ext:/.test(this.kind!)
              ? /^(point|kind|level|traceId|spanId)$/
              : /^(point|kind|level|status|reason|verdict|phase|source|shape|type|\$t)$|Id$/
            ).test(key)
          ? redactText(value, {}, true)
          : cleanText(value, s.config);
    },
  ) as DebugEvent;
  if (!s.stateless) {
    s.events.set(seq, event);
    s.estimatedBytes += sizeOfEvent(event);
    fit(s);
    const { kind } = event;
    const counts = (s.counts ??= {});
    counts[kind] = (counts[kind] ?? 0) + 1;
    if (kind === "mark") {
      const { error: errors = 0, render: renders = 0 } = counts;
      s.marks = [...(s.marks ?? []), { markId: event.markId, seq, total: seq, errors, renders }].slice(-MAX_MARKS);
    }
  }
  if (s.config.console) echo(s, event);
  each(s.sinks, (sink) => sink(event));
  // One that a v2 copy of debugsy has added: it has no sink, and counts on whoever logs to pass the event on
  each(s.collectors, (runtime) => runtime.remove || enqueue(runtime, event));
  touch(s);
}

function echo(s: DebugsyStore, event: DebugEvent): void {
  const { level, point, message, data } = event;
  const method = level === "critical" ? "error" : level === "success" ? "info" : level;
  s.echoing = true;
  void guard(() => console[method]("%s", `[${point}] ${message}`, ...(data === undefined ? [] : [data])));
  s.echoing = false;
}

// =============================================================================
// Telling others
// =============================================================================

/** Something changed: subscribers hear of it once, a microtask from now */
export function touch(s: DebugsyStore): void {
  s.snapshot = undefined;
  if (s.dirty) return;
  s.dirty = true;
  s.revision++;
  // A subscriber that writes gets its turn after the browser's, so it can't starve the page
  (s.flushing ? setTimeout : queueMicrotask)(() => {
    s.dirty = false;
    s.flushing = true;
    each([...s.subscribers], (listener) => listener());
    each(s.collectors, (runtime) => runtime.remove || runtime.timer || deliver(runtime));
    s.flushing = false;
  });
}

/** A slow collector's batch goes out early at this size */
const MAX_BATCH = 999;

/** Keeps an event for a collector, if it wants it, until the end of the burst or of its interval */
export function enqueue(runtime: CollectorRuntime, event: DebugEvent): void {
  const { minLevel, points, flushIntervalMs } = runtime.collector;
  if (
    runtime.busy ||
    LEVELS.indexOf(event.level) < LEVELS.indexOf(minLevel!) ||
    (points && !points.some((p) => matches(p, event.point)))
  ) {
    return;
  }
  if (runtime.queue.push(event) > MAX_BATCH) deliver(runtime);
  else if (flushIntervalMs) runtime.timer ??= setTimeout(deliver, flushIntervalMs, runtime);
}

export function deliver(runtime: CollectorRuntime): void {
  runtime.timer = void clearTimeout(runtime.timer);
  const batch = runtime.queue.splice(0);
  if (!batch.length) return;
  runtime.busy = true;
  void guard(() => runtime.collector.onBatch(batch));
  runtime.busy = false;
}

/** The fields a snapshot takes over as they are */
const HEAD =
  /*#__PURE__*/ "schemaVersion bootEpoch tabId nextSeq oldestSeq evictedCount clearedBeforeSeq revision stopped".split(
    " ",
  ) as (keyof RuntimeSnapshot & keyof DebugsyStore)[];

export function runtimeSnapshot(s: DebugsyStore, after = 0): RuntimeSnapshot {
  if (!after && s.snapshot) return s.snapshot;
  const { mode, patterns, excluded } = s.activation;
  const result = {
    ...(Object.fromEntries(HEAD.map((key) => [key, s[key]])) as unknown as RuntimeSnapshot),
    console: s.config.console,
    modules: Object.fromEntries(s.modules),
    activation: { mode, patterns: [...patterns], excluded: [...excluded] },
    droppedCount: Math.max(0, s.oldestSeq - 1 - after),
    events: [...s.events.values()].filter((event) => event.seq > after),
    // A new list with each mark, so this one stays as it is
    marks: s.marks,
  };
  if (!after) s.snapshot = result;
  return result;
}
