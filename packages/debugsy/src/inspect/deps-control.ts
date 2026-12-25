/**
 * What `useWhyRendered` logs: how much, which kinds of change, and of which components. It also tells values that
 * keep changing from those that changed a few times while the page was starting up.
 *
 * The state sits in the store, so every copy of debugsy on the page works by the same settings. They last until the
 * page reloads. No timer runs: the phase is worked out from the clock when someone asks.
 */
import { guard, now } from "../kernel/env";
import { currentStore } from "../kernel/page";
import type { ChangeRecord, ChangeVerdict, DebugsyStore } from "../kernel/types";
import { putBounded } from "./shared";

/** By name in the store, as a v2 copy of debugsy on the same page has it: both work by the same settings */
export type DepsStore = DebugsyStore & { deps?: DepsRuntime };

/**
 * - `silent`: nothing
 * - `quiet`: warnings, and values that keep changing once the page has started up
 * - `normal`: every commit, those within one throttle window joined
 * - `verbose`: every commit on a line of its own
 */
export type DepsLevel = "silent" | "quiet" | "normal" | "verbose";

/**
 * - `unstable-only`: values that keep changing
 * - `loop-risks`: those, and what was only made anew: a function, or an object equal by value. In an effect's
 *   dependencies these are what makes it run every time
 */
export type DepsFilter = "all" | "functions-only" | "objects-only" | "unstable-only" | "loop-risks";

export type DepsPhase = "init" | "runtime";
export type DepsValueType = "function" | "object" | "primitive";

/** A value keeps changing when its last few changes each came sooner than this after the one before, in ms */
export type DepsThresholds = Readonly<Record<DepsPhase, Readonly<Record<DepsValueType, number>>>>;

export interface DepsControlState {
  readonly level: DepsLevel;
  readonly filter: DepsFilter;
  /** The only components logged, by the name given to `useWhyRendered`; null for all */
  readonly allowedComponents: readonly string[] | null;
  readonly excludedComponents: readonly string[];
  /** Start-up is over once no tracked component has mounted or changed for this long */
  readonly initPhaseMs: number;
  readonly thresholds: DepsThresholds;
  /** As of now. Subscribers aren't told when it changes: that takes nothing but time */
  readonly phase: DepsPhase;
}

export interface DepsConfig extends Partial<Omit<DepsControlState, "phase" | "thresholds">> {
  /** The ones given; the others stay */
  readonly thresholds?: Readonly<Partial<Record<DepsPhase, Readonly<Partial<Record<DepsValueType, number>>>>>>;
  /** A clock in ms, for tests. Default `performance.now()` */
  readonly clock?: () => number;
}

type Settings = Omit<DepsControlState, "phase">;

/** The changes of one value of one component, over all its instances */
interface Frequency {
  count: number;
  /** When the last few came, oldest first */
  readonly times: number[];
  /** The instances that took part in the last one */
  wave: WeakSet<object>;
}

export interface DepsRuntime {
  settings: Settings;
  clock: () => number;
  /** When a tracked component last mounted or changed */
  lastActivity?: number;
  /** Start-up ends once */
  started?: boolean;
  /** By component and value; the 1000 that changed last */
  readonly frequencies: Map<string, Frequency>;
  readonly listeners: Set<() => void>;
  /** What `getDepsControl` last returned: the same object until something changes */
  view?: DepsControlState;
}

const MAX_FREQUENCIES = 1000;
/** Changes it takes, all in quick succession, to say that a value keeps changing */
const MIN_CHANGES = 3;

const DEFAULTS: Settings = {
  level: "normal",
  filter: "all",
  allowedComponents: null,
  excludedComponents: [],
  initPhaseMs: 5000,
  thresholds: {
    init: { function: 2000, object: 5000, primitive: 5000 },
    runtime: { function: 1000, object: 2000, primitive: 3000 },
  },
};

const depsOf = (s: DepsStore): DepsRuntime =>
  (s.deps ??= { settings: DEFAULTS, clock: now, frequencies: new Map(), listeners: new Set() });

function phaseOf({ settings: { initPhaseMs }, started, lastActivity, clock }: DepsRuntime): DepsPhase {
  return started || initPhaseMs <= 0 || (lastActivity !== undefined && clock() - lastActivity >= initPhaseMs)
    ? "runtime"
    : "init";
}

function changed(deps: DepsRuntime): void {
  deps.view = undefined;
  for (const listener of [...deps.listeners]) void guard(listener);
}

/** Drops the fields that are there but undefined, which would otherwise hide a default */
const given = <T extends object>(fields: T): Partial<T> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;

/** Changes the given settings and leaves the others */
export function configureDeps({ clock, thresholds, ...rest }: DepsConfig): void {
  const deps = depsOf(currentStore());
  const { init, runtime } = deps.settings.thresholds;
  if (clock) deps.clock = clock;
  deps.settings = {
    ...deps.settings,
    ...given(rest),
    thresholds: {
      init: { ...init, ...given(thresholds?.init ?? {}) },
      runtime: { ...runtime, ...given(thresholds?.runtime ?? {}) },
    },
  };
  changed(deps);
}

/** The settings and the phase now. The same object comes back until one of them changes. */
export function getDepsControl(): DepsControlState {
  const deps = depsOf(currentStore());
  const phase = phaseOf(deps);
  if (deps.view?.phase !== phase) deps.view = { ...deps.settings, phase };
  return deps.view;
}

/** Everything as on a page just opened: settings, clock, phase and what was counted. Subscribers stay. */
export function resetDepsControl(): void {
  const deps = depsOf(currentStore());
  Object.assign(deps, { settings: DEFAULTS, clock: now, lastActivity: undefined, started: false });
  deps.frequencies.clear();
  changed(deps);
}

/** Calls `listener` when a setting changes. Returns the call that ends it. */
export function subscribeDepsControl(listener: () => void): () => void {
  const { listeners } = depsOf(currentStore());
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// =============================================================================
// For the hooks
// =============================================================================

/** A tracked component mounted or a value of one changed: start-up goes on, unless it had ended before */
export function noteActivity(s: DepsStore): void {
  const deps = depsOf(s);
  if (phaseOf(deps) === "runtime") deps.started = true;
  else deps.lastActivity = deps.clock();
}

/** The level that holds for a component */
export function levelFor(s: DepsStore, component: string): DepsLevel {
  const { level, allowedComponents, excludedComponents } = depsOf(s).settings;
  const isLogged = (allowedComponents?.includes(component) ?? true) && !excludedComponents.includes(component);
  return isLogged ? level : "silent";
}

/** Whether commits where no passed value changed are logged: they are neither a warning nor of any type */
export function logsUnchanged(s: DepsStore, level: DepsLevel): boolean {
  return (level === "normal" || level === "verbose") && depsOf(s).settings.filter === "all";
}

const isObject = (value: unknown): boolean => typeof value === "object" && value !== null;

export const typeOfChange = (from: unknown, to: unknown): DepsValueType =>
  typeof from === "function" || typeof to === "function" ? "function" : isObject(from) || isObject(to) ? "object" : "primitive";

export type ChangeCount = Required<Pick<ChangeRecord, "count" | "frequent" | "phase">>;

/**
 * Counts a change of one value. Fifty rows that change together are one change and not fifty in a row: another only
 * counts once an `instance` that took part changes again.
 */
export function countChange(s: DepsStore, instance: object, component: string, key: string, type: DepsValueType): ChangeCount {
  const deps = depsOf(s);
  const id = JSON.stringify([component, key]);
  const it = deps.frequencies.get(id) ?? { count: 0, times: [], wave: new WeakSet() };
  putBounded(deps.frequencies, id, it, MAX_FREQUENCIES);
  if (it.count === 0 || it.wave.has(instance)) {
    it.count++;
    it.times.push(deps.clock());
    if (it.times.length > MIN_CHANGES) it.times.shift();
    it.wave = new WeakSet();
  }
  it.wave.add(instance);

  const phase = phaseOf(deps);
  const limit = deps.settings.thresholds[phase][type];
  const { times } = it;
  const frequent = times.length === MIN_CHANGES && times.every((at, i) => i === 0 || at - times[i - 1]! < limit);
  return { count: it.count, frequent, phase };
}

/** Whether the level and the filter let a change through */
export function isLogged(
  s: DepsStore,
  level: DepsLevel,
  type: DepsValueType,
  verdict: ChangeVerdict,
  { frequent, phase }: ChangeCount,
): boolean {
  if (level === "silent" || (level === "quiet" && !(frequent && phase === "runtime"))) return false;
  switch (depsOf(s).settings.filter) {
    case "functions-only":
      return type === "function";
    case "objects-only":
      return type === "object";
    case "unstable-only":
      return frequent;
    case "loop-risks":
      return frequent || verdict === "fn-recreated" || verdict === "equal-recreated";
    default:
      return true;
  }
}
