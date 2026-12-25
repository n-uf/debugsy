/** The store as data, and everything that works on one: which points are on, the ring, and telling others */
import { guard, now, randomHex, revealsValues } from "./env";
import { matches, normalizePattern } from "./glob";
import { redactText } from "./redact";
import { cleanText } from "./snapshot";
import type { DebugEvent, DebugsyConfig, DebugsyStore, LogLevel, RuntimeSnapshot, StoredSlice } from "./types";

export const MAX_OPEN_SPANS = 256;
const MAX_MARKS = 32;
export const LEVELS: readonly LogLevel[] = ["debug", "info", "success", "warn", "error", "critical"];

const BUILTINS = {
  system: "errors react stores marks network",
  perf: "renders profiler longtasks resources",
};

/** What the panel says of the built-in points. A production build holds none of it. */
const describe = (id: string): string | undefined =>
  ({
    errors: "Errors React caught or didn't, rejected promises, and errors you hand over yourself",
    react: "React's own warnings, one event per warning with a count",
    stores: "What changed in the stores you attached with attachStore",
    marks: "The marks you made with dsy.mark, always recorded",
    network: "Requests sent through wrapFetch",
    renders: "Commits of the components you track, with the props that changed",
    profiler: "Render times from <DebugsyProfiler>",
    longtasks: "Work that kept the main thread busy for more than 50 ms",
    resources: "Files the page loaded, with their timing",
  })[id];

export function createStore(config: DebugsyConfig = {}, stateless = false): DebugsyStore {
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
  for (const [label, points] of Object.entries(BUILTINS)) {
    s.modules.set(label, {
      label,
      points: Object.fromEntries(
        points.split(" ").map((point) => [
          point,
          /*#__PURE__*/ revealsValues() && process.env.NODE_ENV !== "production"
            ? { label: point, description: describe(point) }
            : { label: point },
        ]),
      ),
    });
  }
  return s;
}

// =============================================================================
// Activation
// =============================================================================

export function isEnabled(s: DebugsyStore, point: string): boolean {
  if (s.stopped || (s.stateless && !s.sinks?.size)) return false;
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

/** Turns a pattern on or off. It overrides every earlier pattern it covers. */
export function setEnabled(s: DebugsyStore, pattern: string, on: boolean): void {
  const p = normalizePattern(pattern);
  const { activation } = s;
  for (const set of [activation.patterns, activation.excluded]) {
    for (const known of set) if (matches(p, known)) set.delete(known);
  }
  if (p === "*") activation.mode = on ? "all" : "selective";
  else (on ? activation.patterns : activation.excluded).add(p);
  s.enabledCache.clear();
  touch(s);
}

// =============================================================================
// The ring
// =============================================================================

const sizeOfEvent = (event: DebugEvent): number => JSON.stringify(event).length;

/** Evicts from the head, one step each, until both limits hold. What the slices may take is not the ring's to use. */
export function fit(s: DebugsyStore): void {
  const { maxEvents = 4096, maxBytes = 2 ** 23 } = s.config;
  let room = maxBytes;
  s.slices?.forEach((slice) => (room -= slice.maxBytes));
  // A limit below zero is zero: an empty ring has nothing left to evict
  while (s.events.size > Math.max(0, maxEvents) || s.estimatedBytes > Math.max(0, room)) {
    s.estimatedBytes -= sizeOfEvent(s.events.get(s.oldestSeq)!);
    s.events.delete(s.oldestSeq++);
    s.evictedCount++;
  }
}

/** Runs one of the slices' callbacks. One that throws doesn't keep the others from theirs. */
const tellSlices = (s: DebugsyStore, tell: (slice: StoredSlice, state: never) => void): void =>
  s.slices?.forEach((slice) => void guard(() => tell(slice, slice.state as never)));

export function clear(s: DebugsyStore): void {
  s.events.clear();
  s.estimatedBytes = 0;
  s.oldestSeq = s.clearedBeforeSeq = s.nextSeq;
  tellSlices(s, (slice, state) => slice.onClear?.(state));
  touch(s);
}

export function stop(s: DebugsyStore, on: boolean): void {
  s.stopped = on;
  tellSlices(s, (slice, state) => slice.onEmergencyStop?.(state, on));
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
  // the console go by them. The app's own keys never get here, because a snapshot lists them as values.
  const event = JSON.parse(
    JSON.stringify({ seq, ts: Date.now(), monoMs: now(), ...input }),
    (key, value: unknown) =>
      typeof value !== "string"
        ? Object.freeze(value)
        : /^(point|type|\$t|kind|level|status|reason|verdict|phase|source|shape)$|Id$/.test(key)
          ? redactText(value, {}, true)
          : cleanText(value, s.config),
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
      const marks = (s.marks ??= []);
      if (marks.push({ markId: event.markId, seq, total: seq, errors, renders }) > MAX_MARKS) marks.shift();
    }
  }
  if (s.config.console) echo(s, event);
  s.sinks?.forEach((sink) => void guard(() => sink(event)));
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
    for (const listener of [...s.subscribers]) void guard(listener);
    s.flushing = false;
  });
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
    ...(s.marks && { marks: [...s.marks] }),
  };
  if (!after) s.snapshot = result;
  return result;
}
