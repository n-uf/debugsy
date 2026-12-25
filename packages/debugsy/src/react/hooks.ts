import { useCallback, useEffect, useMemo, useRef } from "react";
import { computeChangeVerdict } from "../core-ext/verdict";
import {
  type ChangeCount,
  countChange,
  isLogged,
  levelFor,
  logsUnchanged,
  noteActivity,
  typeOfChange,
} from "../inspect/deps-control";
import { dsy } from "../kernel/api";
import { guard, now } from "../kernel/env";
import { descriptor } from "../kernel/read";
import { snapshot } from "../kernel/snapshot";
import { emit, isEnabled } from "../kernel/store";
import type { ChangeRecord, ChangeVerdict, DebugsyGlobal } from "../kernel/types";
import { flash, noteReasons, trackLabel } from "./highlight";
import { FILTERED_TAG, MAX_TRACKERS, noteInWindow, putBounded, ratePerSecond, reactStore, type ReactStore } from "./state";

const RENDERS = "perf:renders";

export interface ChurnReport {
  readonly component: string;
  /** Commits with a changed value inside the window */
  readonly changesInWindow: number;
  readonly windowMs: number;
  readonly ratePerSecond: number;
  /** What changed in the commit that crossed the threshold */
  readonly changes: readonly { readonly key: string; readonly verdict: ChangeVerdict }[];
}

export interface WhyRenderedOptions {
  /** The sliding window; default 2000 */
  readonly windowMs?: number;
  /** Commits with a changed value in one window that count as churn, from the second commit on; default 8 */
  readonly churnThreshold?: number;
  /** At most one log line this often. What changes in between is joined, not lost. Default 100 */
  readonly throttleMs?: number;
  readonly onChurn?: (report: ChurnReport) => void;
}

/** One per render: Strict Mode runs an effect twice with the same one, and that is no second commit */
interface Commit {
  readonly values: Record<string, unknown>;
}

interface Change {
  verdict: ChangeVerdict;
  /** Raw, for as long as the line waits for its turn */
  from: PropertyDescriptor | undefined;
  to: PropertyDescriptor | undefined;
  /** Counted only for a change that may be logged */
  seen?: ChangeCount;
}

interface WhyInstance {
  id?: string;
  commits: number;
  last?: Commit;
  readonly churn: number[];
  /** Changes and commits not logged yet */
  readonly pending: Map<string, Change>;
  /** Whether the level or the filter left out other changes of those commits */
  filtered?: boolean;
  waiting: number;
  loggedAt: number;
  timer?: ReturnType<typeof setTimeout>;
}

const valueOf = (found: PropertyDescriptor | undefined): unknown => found?.get ?? found?.value;

function changesBetween(prev: Commit, next: Commit): Map<string, Change> {
  const changes = new Map<string, Change>();
  try {
    for (const key of new Set([...Object.keys(prev.values), ...Object.keys(next.values)])) {
      const from = descriptor(prev.values, key);
      const to = descriptor(next.values, key);
      const verdict = !from ? "added" : !to ? "removed" : computeChangeVerdict(valueOf(from), valueOf(to));
      if (verdict) changes.set(key, { verdict, from, to });
    }
  } catch {
    // a Proxy that threw, inside the app's own effect: what was read so far counts
  }
  return changes;
}

/** When joined changes disagree, the one that says most stands */
const WEIGHT: readonly ChangeVerdict[] = [
  "equal-recreated",
  "fn-recreated",
  "value-changed",
  "type-changed",
  "removed",
  "added",
];

function track(s: ReactStore, it: { id?: string; commits: number }, component: string, hook: "useWhyRendered" | "useRenderTracker"): void {
  it.id ??= `${component}#${s.nextInstance++}`;
  putBounded(s.componentTrackers, it.id, { component, hook, commits: it.commits, lastCommitMs: now() }, MAX_TRACKERS);
}

function logRender(it: WhyInstance, component: string): void {
  clearTimeout(it.timer);
  it.timer = undefined;
  const s = reactStore();
  const commits = it.waiting;
  const pending = [...it.pending];
  const { filtered } = it;
  it.waiting = 0;
  it.filtered = false;
  it.pending.clear();
  // Asked again: it may have been turned off while the line waited
  if (commits === 0 || !isEnabled(s, RENDERS) || levelFor(s, component) === "silent") return;
  it.loggedAt = now();
  const changes = pending.map(
    ([key, { verdict, from, to, seen }]): ChangeRecord => ({
      key,
      verdict,
      ...(from && { from: snapshot(valueOf(from), s.config, key) }),
      ...(to && { to: snapshot(valueOf(to), s.config, key) }),
      ...seen,
    }),
  );
  const what = changes.map(({ key, verdict }) => `${key} ${verdict}`).join(", ");
  emit(s, {
    kind: "render",
    point: RENDERS,
    level: "debug",
    message: `${component}: ${what || "no passed value changed (own state, context or parent)"}`,
    ...(filtered && { tags: [FILTERED_TAG] }),
    component,
    commits,
    changes,
  });
}

function onWhyCommit(it: WhyInstance, component: string, commit: Commit, options: WhyRenderedOptions): void {
  const { windowMs = 2000, churnThreshold = 8, throttleMs = 100, onChurn } = options;
  const s = reactStore();
  const prev = it.last;
  if (prev !== commit) it.commits++;
  it.last = commit;
  track(s, it, component, "useWhyRendered");
  if (prev === commit) return;
  // The first commit is the baseline
  if (!prev) {
    noteActivity(s);
    return;
  }

  const changes = changesBetween(prev, commit);
  if (changes.size > 0) noteActivity(s);
  noteReasons(s, component, changes);
  const level = levelFor(s, component);
  const logs = level !== "silent" && isEnabled(s, RENDERS);
  const at = now();
  const churned = changes.size > 0 ? noteInWindow(it.churn, at, windowMs, churnThreshold) : 0;
  if (churned > 0) {
    if (logs) {
      emit(s, {
        kind: "render",
        point: RENDERS,
        level: "warn",
        message: `${component} churns: ${churned} commits with changes within ${windowMs} ms`,
        component,
        commits: churned,
      });
    }
    void guard(() =>
      onChurn?.({
        component,
        changesInWindow: churned,
        windowMs,
        ratePerSecond: ratePerSecond(churned, windowMs),
        changes: [...changes].map(([key, { verdict }]) => ({ key, verdict })),
      }),
    );
  }

  // Nothing to log: no raw values are held and no timer is set
  if (!logs) return;
  const logged = [...changes].filter(([key, change]) => {
    const type = typeOfChange(valueOf(change.from), valueOf(change.to));
    change.seen = countChange(s, it, component, key, type);
    return isLogged(s, level, type, change.verdict, change.seen);
  });
  if (changes.size > 0 ? logged.length === 0 : !logsUnchanged(s, level)) return;
  it.waiting++;
  it.filtered ||= logged.length < changes.size;
  for (const [key, change] of logged) {
    const earlier = it.pending.get(key);
    if (earlier) {
      earlier.to = change.to;
      earlier.seen = { ...change.seen!, frequent: change.seen!.frequent || !!earlier.seen?.frequent };
      if (WEIGHT.indexOf(change.verdict) > WEIGHT.indexOf(earlier.verdict)) earlier.verdict = change.verdict;
    } else it.pending.set(key, change);
  }
  const wait = level === "verbose" ? 0 : it.loggedAt + throttleMs - at;
  if (wait <= 0) logRender(it, component);
  else it.timer ??= setTimeout(() => logRender(it, component), wait);
}

function useWhyRenderedInDev(name: string, values: Record<string, unknown>, options: WhyRenderedOptions = {}): void {
  const instance = useRef<WhyInstance>(null);
  const commit: Commit = { values };
  // Every commit, and only commits: a render React throws away never gets here
  useEffect(() => {
    instance.current ??= { commits: 0, churn: [], pending: new Map(), waiting: 0, loggedAt: -Infinity };
    onWhyCommit(instance.current, name, commit, options);
  });
  useEffect(
    () => () => {
      const it = instance.current;
      if (!it) return;
      logRender(it, name);
      if (it.id) reactStore().componentTrackers.delete(it.id);
    },
    [name],
  );
}

/**
 * Logs which of `values` changed in each commit, and whether they changed at all or were only made anew, in the
 * `perf:renders` point. Pass props, and state and context beside them to have those named too. Development only.
 */
export const useWhyRendered: typeof useWhyRenderedInDev =
  process.env.NODE_ENV === "production" ? () => {} : useWhyRenderedInDev;

// =============================================================================
// useRenderTracker
// =============================================================================

export interface RenderAlertReport {
  readonly component: string;
  readonly kind: "renders" | "mounts";
  readonly count: number;
  readonly windowMs: number;
  readonly ratePerSecond: number;
}

export interface RenderTrackerOptions {
  /** Commits of one instance in a window before it's too many; default 20 */
  readonly maxRendersInWindow?: number;
  /** Mounts under one name in a window before it's too many; default 4 */
  readonly maxMountsInWindow?: number;
  /** Default 1000 */
  readonly windowMs?: number;
  /** Flash an outline on the element that has `highlightRef` at every commit */
  readonly highlight?: boolean;
  readonly onExcessive?: (report: RenderAlertReport) => void;
}

export interface RenderTracker {
  readonly highlightRef: (node: Element | null) => void;
}

interface TrackerInstance {
  id?: string;
  commits: number;
  last?: object;
  readonly renders: number[];
}

function onTrackedCommit(
  it: TrackerInstance,
  component: string,
  commit: object,
  node: Element | null,
  options: RenderTrackerOptions,
): void {
  const { maxRendersInWindow = 20, maxMountsInWindow = 4, windowMs = 1000, highlight, onExcessive } = options;
  const s = reactStore();
  const mounted = !it.last;
  const again = it.last === commit;
  if (!again) it.commits++;
  it.last = commit;
  track(s, it, component, "useRenderTracker");
  if (again) return;
  if (mounted) noteActivity(s);
  // What changed in a frame can't be about an instance that has just mounted
  if (highlight && node) flash(s, node, `${component} ×${it.commits}`, mounted ? undefined : component);

  const at = now();
  const report = (kind: RenderAlertReport["kind"], count: number): void => {
    if (count === 0) return;
    if (isEnabled(s, RENDERS)) {
      const message = `${component}: ${count} ${kind} within ${windowMs} ms`;
      emit(s, { kind: "render", point: RENDERS, level: "warn", message, component, commits: it.commits });
    }
    void guard(() => onExcessive?.({ component, kind, count, windowMs, ratePerSecond: ratePerSecond(count, windowMs) }));
  };
  report("renders", noteInWindow(it.renders, at, windowMs, maxRendersInWindow + 1));
  if (mounted) {
    const mounts = s.mountTimes.get(component) ?? [];
    putBounded(s.mountTimes, component, mounts, MAX_TRACKERS);
    report("mounts", noteInWindow(mounts, at, windowMs, maxMountsInWindow + 1));
  }
}

function useRenderTrackerInDev(name: string, options: RenderTrackerOptions = {}): RenderTracker {
  const instance = useRef<TrackerInstance>(null);
  const node = useRef<Element>(null);
  const { highlight } = options;
  const commit = {};
  useEffect(() => {
    instance.current ??= { commits: 0, renders: [] };
    onTrackedCommit(instance.current, name, commit, node.current, options);
  });
  useEffect(() => (highlight ? trackLabel(reactStore(), name) : undefined), [name, highlight]);
  useEffect(
    () => () => {
      const id = instance.current?.id;
      if (id) reactStore().componentTrackers.delete(id);
    },
    [name],
  );
  const highlightRef = useCallback((element: Element | null) => {
    node.current = element;
  }, []);
  return useMemo(() => ({ highlightRef }), [highlightRef]);
}

const UNTRACKED: RenderTracker = { highlightRef: () => {} };

/** Counts the commits and mounts of a component, and reports when there are too many. Development only. */
export const useRenderTracker: typeof useRenderTrackerInDev =
  process.env.NODE_ENV === "production" ? () => UNTRACKED : useRenderTrackerInDev;

/** `dsy`, for a component that would rather take it from a hook */
export const useDebugsy = (): DebugsyGlobal => dsy;
