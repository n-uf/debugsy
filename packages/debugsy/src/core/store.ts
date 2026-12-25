import { guard, now, pointsFromEnv, randomHex, revealsValues } from "./env";
import { matches, normalizePattern } from "./glob";
import { redactText } from "./redact";
import { cleanText } from "./snapshot";
import type {
  CollectorRuntime,
  DebugEvent,
  DebugsyConfig,
  DebugsyStore,
  LogLevel,
  RuntimeSnapshot,
} from "./types";

const STORE_KEY = Symbol.for("@n-uf/debugsy.store.v2");
/** Where `@n-uf/debugsy/node` puts its AsyncLocalStorage, the first time it runs a scope */
const SCOPE_KEY = Symbol.for("@n-uf/debugsy.scope.v2");

type Globals = Record<symbol, unknown> & {
  [STORE_KEY]?: DebugsyStore;
  [SCOPE_KEY]?: { getStore(): DebugsyStore | undefined };
};
const globals = globalThis as unknown as Globals;

export const MAX_OPEN_SPANS = 256;
/** A slow collector's batch goes out early at this size */
const MAX_BATCH = 999;
const TAB_KEY = "debugsy:tab";
export const LEVELS: readonly LogLevel[] = ["debug", "info", "success", "warn", "error", "critical"];

// =============================================================================
// Making and finding the store
// =============================================================================

const BUILTINS = {
  system: "errors react stores marks network",
  perf: "renders profiler longtasks resources",
};

export function createStore(config: DebugsyConfig = {}, stateless = false): DebugsyStore {
  const s: DebugsyStore = {
    schemaVersion: 2,
    // Nothing random on a server's default path: frameworks take that as a dynamic render
    bootEpoch: stateless ? "" : randomHex(16),
    tabId: "",
    stateless,
    config: {},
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
      points: Object.fromEntries(points.split(" ").map((point) => [point, { label: point }])),
    });
  }
  configure(s, config);
  return s;
}

/** The page's one store, made on first use, never on import. Browsers only. */
export function getOrCreateStore(): DebugsyStore {
  let s = globals[STORE_KEY];
  if (!s) {
    s = globals[STORE_KEY] = createStore();
    // On a page only the built-in points start on; the rest waits for `enable` or `?debug=`
    s.activation.mode = "selective";
    s.activation.patterns.add("system:*");
    s.tabId = s.bootEpoch;
    loadPage(s);
  }
  return s;
}

/** The agent's side of things */
function readTab(s: DebugsyStore): void {
  s.agent ??= { permission: "off", killed: false };
  if (!revealsValues()) return;
  s.agent.killed = !!sessionStorage.getItem("debugsy:agent-killed");
  s.tabId = sessionStorage.getItem(TAB_KEY) ?? s.tabId;
  sessionStorage.setItem(TAB_KEY, s.tabId);
}

/**
 * What a server's code gets outside `runWithDebugsyScope`: settings, modules and collectors, and never an event,
 * so one request can't see another's. It stays in this module, off `globalThis`.
 */
let serverStore: DebugsyStore | undefined;

export function currentStore(): DebugsyStore {
  return (
    globals[SCOPE_KEY]?.getStore() ??
    (typeof window === "undefined" ? (serverStore ??= createStore({}, true)) : getOrCreateStore())
  );
}

// =============================================================================
// Activation
// =============================================================================

export function isEnabled(s: DebugsyStore, point: string): boolean {
  if (s.stopped || (s.stateless && !s.collectors.size)) return false;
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

const storageKey = (s: DebugsyStore): string => s.config.persistKey || "debugsy:v2";

/** The page's store only (an instance of your own never touches storage), and never on a live site */
export function saveSettings(s: DebugsyStore): void {
  // Put so that a production bundle drops all of it. First whether values show: that also asks if `process` is there
  if (/*#__PURE__*/ usesStorage(s) && process.env.NODE_ENV !== "production" && s === globals[STORE_KEY]) {
    void guard(() => {
      const { activation } = runtimeSnapshot(s);
      localStorage.setItem(storageKey(s), JSON.stringify({ ...activation, console: s.config.console }));
    });
  }
}

const usesStorage = (s: DebugsyStore): boolean => revealsValues() && s.config.persistKey !== false;

function readSettings(s: DebugsyStore, config?: DebugsyConfig): void {
  const saved = JSON.parse(localStorage.getItem(storageKey(s)) ?? "null") as
    | (RuntimeSnapshot["activation"] & { console: boolean })
    | null;
  if (!usesStorage(s) || !saved) return;
  s.activation = { mode: saved.mode, patterns: new Set(saved.patterns), excluded: new Set(saved.excluded) };
  s.config = { ...s.config, console: saved.console, ...config };
  s.enabledCache.clear();
}

/**
 * Where the page's store starts from: storage, the build's environment, then the address. Each may be blocked. What
 * the app has just set in `config` stands over what was saved.
 */
function loadPage(s: DebugsyStore, config?: DebugsyConfig): void {
  void guard(() => {
    try {
      if (process.env.NODE_ENV !== "production") {
        void guard(() => readSettings(s, config));
        void guard(() => readTab(s));
        enableAll(s, pointsFromEnv());
      }
    } catch {
      // no `process`: the address still counts
    }
    // Anyone can type an address: a live site listens to it only when told to
    if (revealsValues() || s.config.allowUrlActivationInProduction) {
      enableAll(s, new URLSearchParams(location.search).get("debug") ?? "");
    }
  });
}

function enableAll(s: DebugsyStore, patterns: string): void {
  patterns.match(/[^,\s]+/g)?.forEach((pattern) => setEnabled(s, pattern, true));
}

/** Changes the given settings. The ring is fitted to its new limits. */
export function configure(s: DebugsyStore, config: DebugsyConfig): void {
  s.config = { ...s.config, ...config };
  fit(s);
  // Both name a place to read from
  if (s === globals[STORE_KEY] && (config.allowUrlActivationInProduction || config.persistKey)) loadPage(s, config);
  touch(s);
}

// =============================================================================
// The ring
// =============================================================================

const sizeOfEvent = (event: DebugEvent): number => JSON.stringify(event).length;

/** Evicts from the head, one step each, until both limits hold */
function fit(s: DebugsyStore): void {
  const { maxEvents = 4096, maxBytes = 2 ** 23 } = s.config;
  // A limit below zero is zero: an empty ring has nothing left to evict
  while (s.events.size > Math.max(0, maxEvents) || s.estimatedBytes > Math.max(0, maxBytes)) {
    s.estimatedBytes -= sizeOfEvent(s.events.get(s.oldestSeq)!);
    s.events.delete(s.oldestSeq++);
    s.evictedCount++;
  }
}

export function clear(s: DebugsyStore): void {
  s.events.clear();
  s.estimatedBytes = 0;
  s.oldestSeq = s.clearedBeforeSeq = s.nextSeq;
  touch(s);
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An event before it's stored */
export type EventInput = DistributiveOmit<DebugEvent, "seq" | "ts" | "monoMs">;

/**
 * The only way in. Every string is scrubbed here, before the ring, the console or a collector sees the event; its
 * values are snapshots already. The caller has checked `isEnabled`.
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
  }
  if (s.config.console) echo(s, event);
  for (const runtime of s.collectors.values()) enqueue(runtime, event);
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

/** Something changed: subscribers and collectors hear of it once, a microtask from now */
export function touch(s: DebugsyStore): void {
  s.snapshot = undefined;
  if (s.dirty) return;
  s.dirty = true;
  s.revision++;
  // A subscriber that writes gets its turn after the browser's, so it can't starve the page
  (s.flushing ? setTimeout : queueMicrotask)(() => flush(s));
}

function flush(s: DebugsyStore): void {
  s.dirty = false;
  s.flushing = true;
  for (const listener of [...s.subscribers]) void guard(listener);
  for (const runtime of s.collectors.values()) if (!runtime.timer) deliver(runtime);
  s.flushing = false;
}

function enqueue(runtime: CollectorRuntime, event: DebugEvent): void {
  const { minLevel, points, flushIntervalMs } = runtime.collector;
  if (
    runtime.busy ||
    LEVELS.indexOf(event.level) < LEVELS.indexOf(minLevel!) ||
    (points && !points.some((p) => matches(p, event.point)))
  ) {
    return;
  }
  if (runtime.queue.push(event) > MAX_BATCH) deliver(runtime);
  else if (flushIntervalMs) runtime.timer ??= setTimeout(() => deliver(runtime), flushIntervalMs);
}

export function deliver(runtime: CollectorRuntime): void {
  runtime.timer = void clearTimeout(runtime.timer);
  const batch = runtime.queue;
  if (!batch.length) return;
  runtime.queue = [];
  runtime.busy = true;
  void guard(() => runtime.collector.onBatch(batch));
  runtime.busy = false;
}

/** The fields a snapshot takes over as they are */
const HEAD = "schemaVersion bootEpoch tabId nextSeq oldestSeq evictedCount clearedBeforeSeq revision stopped".split(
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
  };
  if (!after) s.snapshot = result;
  return result;
}
