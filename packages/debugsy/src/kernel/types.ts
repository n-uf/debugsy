/// <reference lib="esnext.disposable" />

export type LogLevel = "debug" | "info" | "success" | "warn" | "error" | "critical";

/** `module:point`, such as `auth:session` */
export type PointId = `${string}:${string}`;

// =============================================================================
// Values
// =============================================================================

/**
 * A snapshot of one value: plain JSON, free of cycles, bounded and already redacted. JSON's own scalars stand for
 * themselves; everything else is an object tagged with `$t`.
 */
export type DebugValue =
  | string
  | boolean
  | null
  /** Finite and not `-0`; the others are `{ $t: "number" }` */
  | number
  | { readonly $t: "undefined" }
  | { readonly $t: "number"; readonly v: "NaN" | "Infinity" | "-Infinity" | "-0" }
  /** A string cut at the byte limit; `length` is the original's */
  | { readonly $t: "string"; readonly v: string; readonly length: number }
  | { readonly $t: "bigint" | "symbol" | "date" | "regexp"; readonly v: string }
  | { readonly $t: "function"; readonly name: string; readonly arity: number }
  | {
      readonly $t: "error";
      readonly id: number;
      readonly name: string;
      readonly message: string;
      readonly stack?: string;
      readonly cause?: DebugValue;
    }
  | {
      readonly $t: "array" | "set";
      readonly id: number;
      readonly size: number;
      readonly items: readonly DebugValue[];
    }
  | {
      readonly $t: "map";
      readonly id: number;
      readonly size: number;
      readonly entries: readonly (readonly [DebugValue, DebugValue])[];
    }
  | {
      readonly $t: "object";
      readonly id: number;
      /** The class name, for anything but a plain object */
      readonly name?: string;
      readonly size: number;
      readonly entries: readonly (readonly [string, DebugValue])[];
    }
  | { readonly $t: "bytes"; readonly type: string; readonly byteLength: number; readonly preview: readonly number[] }
  /** A React element, DOM node or React Fiber: never opened */
  | { readonly $t: "element" | "dom" | "fiber"; readonly name: string }
  /** An accessor property: never run */
  | { readonly $t: "getter" }
  /** The object already shown under this `id` in the same snapshot */
  | { readonly $t: "ref"; readonly id: number }
  /** Past a depth, node or time limit */
  | { readonly $t: "cut"; readonly shape: string }
  /** Reading it threw (a revoked Proxy, for one) */
  | { readonly $t: "opaque" }
  /** Layer A: a secret, in every environment */
  | { readonly $t: "redacted"; readonly reason: string }
  /** Layer B: any value, outside development and test */
  | { readonly $t: "hidden"; readonly shape: string };

/** What happened to a value between two commits or store states, decided on the raw values */
export type ChangeVerdict =
  | "value-changed"
  | "fn-recreated"
  | "equal-recreated"
  | "type-changed"
  | "added"
  | "removed";

export interface ChangeRecord {
  /** The prop or field name; empty when the whole value changed */
  readonly key: string;
  readonly verdict: ChangeVerdict;
  readonly from?: DebugValue;
  readonly to?: DebugValue;
  /** Changes of this value in one instance so far, where `useWhyRendered` counted them */
  readonly count?: number;
  /** It keeps changing, by the thresholds of `configureDeps` */
  readonly frequent?: boolean;
  /** Whether the page was still starting up */
  readonly phase?: "init" | "runtime";
}

// =============================================================================
// Events
// =============================================================================

export interface DebugEventBase {
  /** Strictly increasing within a page load, across `clear()` too */
  readonly seq: number;
  /** Wall clock, ms since the epoch */
  readonly ts: number;
  /** Monotonic clock, ms */
  readonly monoMs: number;
  readonly point: string;
  readonly level: LogLevel;
  readonly message: string;
  readonly tags?: readonly string[];
  readonly traceId?: string;
  readonly spanId?: string;
  readonly data?: DebugValue;
}

export interface LogEvent extends DebugEventBase {
  readonly kind: "log";
  readonly cause?: DebugValue;
}

export interface SpanEvent extends DebugEventBase {
  readonly kind: "span";
  /** `expired`: never ended, dropped by age or by the cap on open spans */
  readonly status: "ok" | "error" | "expired";
  readonly durationMs: number;
  readonly parentSpanId?: string;
  readonly annotations?: readonly DebugValue[];
  readonly result?: DebugValue;
}

export interface RenderEvent extends DebugEventBase {
  readonly kind: "render";
  readonly component: string;
  /** Commits this event stands for: those inside one throttle window are joined */
  readonly commits?: number;
  /** Empty: committed with no passed value changed (own state, context or parent) */
  readonly changes?: readonly ChangeRecord[];
  readonly phase?: string;
  readonly actualMs?: number;
  readonly baseMs?: number;
}

export interface ErrorEvent extends DebugEventBase {
  readonly kind: "error";
  readonly source: string;
  /** Occurrences of the same error or warning so far, this one included */
  readonly count: number;
  readonly componentStack?: string;
  readonly ownerStack?: string;
  /** The last few user actions before it (`breadcrumbsCollector`) */
  readonly breadcrumbs?: readonly Breadcrumb[];
}

export interface StoreEvent extends DebugEventBase {
  readonly kind: "store";
  readonly store: string;
  readonly changes: readonly ChangeRecord[];
}

export interface MarkEvent extends DebugEventBase {
  readonly kind: "mark";
  readonly markId: string;
}

/**
 * Every kind of event, by name. An app or a plugin adds its own kinds by declaration merging, under `ext:…` names
 * only; while nobody does, a `switch (event.kind)` over the six below is exhaustive.
 */
export interface DebugsyEventKindMap {
  log: LogEvent;
  span: SpanEvent;
  render: RenderEvent;
  error: ErrorEvent;
  store: StoreEvent;
  mark: MarkEvent;
}

export type DebugEvent = DebugsyEventKindMap[keyof DebugsyEventKindMap];

/** The name of an event kind that isn't debugsy's own */
export type ExtEventKind = `ext:${string}`;

/** An event of a kind nobody has declared in `DebugsyEventKindMap`. Its own fields are snapshots. */
export interface ExtEvent extends DebugEventBase {
  readonly kind: ExtEventKind;
  readonly [field: string]: unknown;
}

type OwnFields<T> = Omit<T, "seq" | "ts" | "monoMs" | "kind" | "point" | "level" | "message">;

/** What `emitCustomEvent` takes: the event's own fields, raw. They are redacted and copied like any logged data. */
export type CustomEventPayload<K extends ExtEventKind> = {
  readonly point: PointId;
  /** Default `info` */
  readonly level?: LogLevel;
  /** Default the kind's name */
  readonly message?: string;
} & (K extends keyof DebugsyEventKindMap
  ? { readonly [F in keyof OwnFields<DebugsyEventKindMap[K]>]: unknown }
  : { readonly [field: string]: unknown });

/**
 * How a trace file's events of one custom kind are let back in. A file is anybody's: without a schema for its kind,
 * or when `validate` returns nothing or throws, an event is dropped.
 */
export interface CustomEventSchema<K extends ExtEventKind = ExtEventKind> {
  readonly kind: K;
  readonly description?: string;
  /** Checks the raw event and returns the fields to keep; any it leaves out is gone */
  validate(raw: Readonly<Record<string, unknown>>): object | null | undefined;
}

export interface Breadcrumb {
  readonly ts: number;
  readonly type: "click" | "navigation";
  readonly target: string;
}

// =============================================================================
// Modules and points
// =============================================================================

export interface PointDef<TTags extends readonly string[] = readonly string[]> {
  readonly label: string;
  readonly description?: string;
  readonly tags?: TTags;
}

export interface ModuleDef<TPoints extends Record<string, PointDef> = Record<string, PointDef>> {
  readonly label: string;
  readonly description?: string;
  readonly points: TPoints;
}

export interface LogOptions<TTag extends string = string> {
  readonly tags?: readonly TTag[];
  readonly spanId?: string;
  readonly traceId?: string;
  readonly cause?: unknown;
}

export interface DebugSpan {
  /** Empty when the point was off as the span opened: such a span records nothing */
  readonly traceId: string;
  readonly spanId: string;
  readonly point: PointId;
  readonly name: string;
  annotate(data: Record<string, unknown>): void;
  info(message: string, data?: unknown, opts?: LogOptions): void;
  warn(message: string, data?: unknown, opts?: LogOptions): void;
  error(message: string, data?: unknown, opts?: LogOptions): void;
  child(name: string, data?: unknown): DebugSpan;
  /** The first call counts; later ones do nothing */
  end(result?: { status?: "ok" | "error"; data?: unknown }): void;
  [Symbol.dispose](): void;
}

type LogMethod<TTag extends string> = (message: string, data?: unknown, opts?: LogOptions<TTag>) => void;

export interface PointHandle<TTags extends readonly string[] = readonly string[]> {
  readonly id: PointId;
  isEnabled(): boolean;
  readonly debug: LogMethod<TTags[number]>;
  readonly info: LogMethod<TTags[number]>;
  readonly success: LogMethod<TTags[number]>;
  readonly warn: LogMethod<TTags[number]>;
  readonly error: LogMethod<TTags[number]>;
  readonly critical: LogMethod<TTags[number]>;
  /** For hot loops: `build` runs only when the point is on */
  lazy(
    level: LogLevel,
    build: () => { message: string; data?: unknown; opts?: LogOptions<TTags[number]> },
  ): void;
  span(name: string, data?: unknown): DebugSpan;
  /** Runs `fn` in a span that ends when it returns, throws or its promise settles */
  trace<T>(name: string, fn: (span: DebugSpan) => T, data?: unknown): T;
}

type Handles<TPoints extends Record<string, PointDef>> = {
  readonly [K in keyof TPoints]: PointHandle<NonNullable<TPoints[K]["tags"]>>;
};

export type ModuleHandle<TPoints extends Record<string, PointDef>> = {
  readonly id: string;
  readonly points: Handles<TPoints>;
} & Handles<TPoints>;

// =============================================================================
// Configuration, collectors, stores
// =============================================================================

export interface DebugsyConfig {
  /** Default 4096 */
  readonly maxEvents?: number;
  /** Estimated bytes; default 8 MB */
  readonly maxBytes?: number;
  /**
   * `auto` (default) shows values in development and test only; `types-only` hides them there too. Nothing shows
   * values anywhere else.
   */
  readonly valueMode?: "auto" | "types-only";
  /** Echo events to the console. Default false */
  readonly console?: boolean;
  /** The localStorage key that keeps which points are on. Default `debugsy:v2` */
  readonly persistKey?: string | false;
  /** More key names to redact, whole names in any case or separator style */
  readonly redactKeys?: readonly string[];
  /** More patterns to redact in every string */
  readonly redactPatterns?: readonly RegExp[];
  /** Key names the built-in list may not redact. Value patterns still apply */
  readonly redactAllowKeys?: readonly string[];
  /** Obey `?debug=` and the saved points in production too. Default false */
  readonly allowUrlActivationInProduction?: boolean;
}

/** More secrets for layer A to redact, in every environment. Nothing in `DebugsyConfig` takes one of these back. */
export interface CustomRedactor {
  readonly id: string;
  /** Key names, whole ones in any case or separator style */
  readonly keys?: readonly string[];
  /** Redacted in every string, messages too */
  readonly patterns?: readonly RegExp[];
  /**
   * Asked about each value a snapshot opens, so in development and test only: elsewhere no value shows at all. When
   * it throws, the value is redacted.
   */
  transform?(key: string | undefined, value: unknown): { readonly redacted: true; readonly reason: string } | undefined;
}

/** An egress sink. It gets redacted, frozen events, and its errors never reach the app */
export interface DebugCollector {
  readonly id: string;
  readonly minLevel?: LogLevel;
  /** `auth:session` or globs such as `auth:*`; default all */
  readonly points?: readonly string[];
  /** Gather events this long; by default a batch is one microtask's events */
  readonly flushIntervalMs?: number;
  onBatch(events: readonly DebugEvent[]): void | Promise<void>;
}

export interface ExternalStoreAdapter<TState = unknown> {
  readonly name: string;
  /** Default `system:stores` */
  readonly point?: PointId;
  subscribe(listener: () => void): () => void;
  getSnapshot(): TState;
  select?: (state: TState) => unknown;
}

export interface SnapshotOptions {
  readonly valueMode?: DebugsyConfig["valueMode"];
  readonly maxDepth?: number;
  readonly maxKeys?: number;
  readonly maxArrayItems?: number;
  readonly maxNodes?: number;
  readonly maxStringBytes?: number;
}

// =============================================================================
// Runtime
// =============================================================================

/**
 * What had been recorded when a mark was made, the mark included. Counted over the whole page load, so the difference
 * of two marks is right even when the ring has lost events between them.
 */
export interface MarkStamp {
  readonly markId: string;
  readonly seq: number;
  /** Events of every kind */
  readonly total: number;
  /** Events of kind `error` */
  readonly errors: number;
  /** Events of kind `render` */
  readonly renders: number;
}

export interface RuntimeSnapshot {
  readonly schemaVersion: 2;
  readonly bootEpoch: string;
  readonly tabId: string;
  readonly revision: number;
  readonly nextSeq: number;
  readonly oldestSeq: number;
  readonly evictedCount: number;
  /** Every event below this `seq` was cleared */
  readonly clearedBeforeSeq: number;
  /** Events after the cursor that are gone, evicted or cleared */
  readonly droppedCount: number;
  readonly events: readonly DebugEvent[];
  readonly modules: Readonly<Record<string, ModuleDef>>;
  readonly activation: {
    readonly mode: "all" | "selective";
    readonly patterns: readonly string[];
    readonly excluded: readonly string[];
  };
  readonly console?: boolean;
  readonly stopped?: boolean;
  /** The last 32 marks, once there is one */
  readonly marks?: readonly MarkStamp[];
}

/** What a `.debugsy.json` file holds */
export type DebugsyTrace = RuntimeSnapshot;

export interface DebugsyGlobal {
  log(point: PointId, level: LogLevel, message: string, data?: unknown, opts?: LogOptions): void;
  /** Always recorded, unless the emergency stop is on */
  mark(label: string, data?: unknown): { markId: string; seq: number };
  /** `auth:session`, `auth:*`, `auth` (the whole module) or `*` */
  enable(pattern: string): void;
  disable(pattern: string): void;
  isEnabled(point: PointId): boolean;
  clear(): void;
  setConsole(on: boolean): void;
  /** Nothing at all is recorded while it's on */
  emergencyStop(on: boolean): void;
  /** With `sinceSeq`, only the events after that one */
  getSnapshot(sinceSeq?: number): RuntimeSnapshot;
  subscribe(listener: () => void): () => void;
}

export interface DebugsyInstance extends DebugsyGlobal {
  configure(config: DebugsyConfig): void;
  defineModule<const TPoints extends Record<string, PointDef>>(
    id: string,
    def: ModuleDef<TPoints>,
  ): ModuleHandle<TPoints>;
  addCollector(collector: DebugCollector): () => void;
  attachStore<TState>(adapter: ExternalStoreAdapter<TState>): () => void;
  /** The text of a `.debugsy.json` file */
  exportTrace(): string;
}

/**
 * A piece of state of an extension's own, kept in the store under a name. Every copy of the extension on the page gets
 * the same state; the first copy to ask makes it.
 */
export interface SliceDef<T> {
  readonly id: string;
  /** What the state may take at most, taken off the ring's `maxBytes` from the start. Default 65,536 */
  readonly maxBytes?: number;
  init(): T;
  /** After `clear()` */
  onClear?(state: T): void;
  onEmergencyStop?(state: T, stopped: boolean): void;
}

export interface SliceHandle<T> {
  /** The state in the given log, or in the one `dsy` works on */
  get(debugsy?: DebugsyInstance): T;
  /** Starts over with a new `init()` */
  reset(debugsy?: DebugsyInstance): void;
}

/** What a plugin is given to register with. All of it is undone when the plugin is removed. */
export interface DebugsyKernel {
  readonly schemaVersion: 2;
  readonly dsy: DebugsyGlobal;
  readonly defineModule: DebugsyInstance["defineModule"];
  defineSlice<T>(def: SliceDef<T>): SliceHandle<T>;
  /** Returns the call that removes it */
  addRedactor(redactor: CustomRedactor): () => void;
  /** Returns the call that removes it */
  registerEventKind(schema: CustomEventSchema): () => void;
  /** Records an event of a kind of your own while its point is on */
  emitCustomEvent<K extends ExtEventKind>(kind: K, payload: CustomEventPayload<K>): void;
  /** Installs a plugin. Returns the call that removes it, with every redactor and event kind it has added */
  use(plugin: DebugsyPlugin): () => void;
}

export interface DebugsyPlugin {
  readonly id: string;
  /** May return a cleanup of its own */
  setup(kernel: DebugsyKernel): void | (() => void);
}

/** A slice as the store holds it: with its callbacks, so a copy that doesn't know the slice can still clear it */
export interface StoredSlice {
  state: unknown;
  readonly maxBytes: number;
  readonly onClear?: (state: never) => void;
  readonly onEmergencyStop?: (state: never, stopped: boolean) => void;
}

export interface CollectorRuntime {
  readonly collector: DebugCollector;
  queue: DebugEvent[];
  timer?: ReturnType<typeof setTimeout>;
  /** Set while `onBatch` runs: what it logs itself isn't sent back to it */
  busy?: boolean;
  /** Takes it out, after a last batch. A runtime without it is a v2 copy's, which has no sink of its own. */
  remove?: () => void;
}

export interface OpenSpan {
  readonly spanId: string;
  readonly point: PointId;
  readonly message: string;
  readonly traceId: string;
  readonly parentSpanId?: string;
  readonly startMs: number;
}

export interface ComponentTracker {
  readonly component: string;
  readonly hook: "useWhyRendered" | "useRenderTracker";
  commits: number;
  lastCommitMs: number;
}

export interface AgentStateSlice {
  permission: "off" | "read" | "control";
  /** The per-tab kill latch */
  killed: boolean;
  /** A broker on this machine has accepted the tab */
  connected?: boolean;
  /** The agent has changed points, watches or highlighting; `kill` and `disableAgent` undo it */
  overridesActive?: boolean;
  watchedComponents?: readonly { readonly name: string; readonly expiresAt: number }[];
  /** `null`: the broker needs its 6-character code, by `submitPairingCode`. Otherwise the one last submitted, if any */
  pairingCode?: string | null;
  /** Set while an agent is let in */
  kill?: () => void;
  /** Lifts the kill latch and lets the agent in again. For a human's click only */
  reconnect?: () => void;
  submitPairingCode?: (code: string) => void;
  /** What the human picked on the page for the agent to look at */
  pickedElement?: Element | null;
}

/** What `/react` adds to the store when it first needs it */
export interface ReactFields {
  /** By instance; at most 500, and gone on unmount */
  componentTrackers: Map<string, ComponentTracker>;
  /** Occurrences per error or warning; the 200 last seen */
  warningGroups: Map<string, number>;
  /** FiberRoots of debugsy's own UI, which inspection skips */
  internalRoots: WeakSet<object>;
  /** Mount times per component name, which outlive the instances */
  mountTimes: Map<string, number[]>;
  nextInstance: number;
  highlight: boolean;
  flashes: Map<Element, string>;
  seenErrors: WeakSet<object>;
  /** Called with the FiberRoot of each commit; nothing runs while it's empty */
  commitObservers: Set<(root: object) => void>;
  /** Undoes `captureReactWarnings(true)` */
  restoreConsole?: () => void;
}

/** All state, as data: every copy of debugsy on the page works on the same object */
export interface DebugsyStore extends Partial<ReactFields> {
  readonly schemaVersion: 2;
  readonly bootEpoch: string;
  tabId: string;
  /** The server default: keeps settings, never events */
  readonly stateless: boolean;
  config: StoreConfig;
  nextSeq: number;
  oldestSeq: number;
  evictedCount: number;
  clearedBeforeSeq: number;
  revision: number;
  /** The ring, by `seq`, oldest first */
  readonly events: Map<number, DebugEvent>;
  estimatedBytes: number;
  readonly modules: Map<string, ModuleDef>;
  activation: { mode: "all" | "selective"; patterns: Set<string>; excluded: Set<string> };
  /** Answers of `isEnabled` until the activation changes */
  readonly enabledCache: Map<string, boolean>;
  /** Set while debugsy itself writes to the console */
  echoing?: boolean;
  stopped?: boolean;
  dirty?: boolean;
  flushing?: boolean;
  snapshot?: RuntimeSnapshot;
  readonly subscribers: Set<() => void>;
  readonly collectors: Map<string, CollectorRuntime>;
  readonly openSpans: Map<string, OpenSpan>;
  /** The user's last actions, once `/collectors` records them; at most 50 */
  breadcrumbs?: Breadcrumb[];
  /** Pages in development only: agents have no way into a live site */
  agent?: AgentStateSlice;
  // Made when first needed: a page's store may come from a copy of debugsy that didn't have these yet
  /** Extensions' state by id */
  slices?: Map<string, StoredSlice>;
  /** Called with each event as it is recorded, before subscribers hear of it. A sink must not log. */
  sinks?: Set<(event: DebugEvent) => void>;
  /** By id. `config` holds the same map, so that whoever redacts by the store's settings redacts by these too */
  customRedactors?: Map<string, CustomRedactor>;
  /** By kind */
  customEventSchemas?: Map<string, CustomEventSchema>;
  /** Events so far by kind, across `clear()` and eviction */
  counts?: Record<string, number>;
  /** The last 32 */
  marks?: MarkStamp[];
}

export interface StoreConfig extends DebugsyConfig {
  readonly customRedactors?: ReadonlyMap<string, CustomRedactor>;
}
