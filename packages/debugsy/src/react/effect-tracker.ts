/**
 * `useEffectTracker(name, deps)`: how often an effect with these dependencies mounts, runs again and cleans up, and
 * which dependency made it run. It runs an effect of its own on the same list, so it sees what the app's effect sees.
 * Its lines go to `perf:renders` with the tag `effect`, as plain log lines: they are no commits, and aren't counted
 * as renders.
 */
import { useEffect, useRef } from "react";
import { computeChangeVerdict } from "../core-ext/verdict";
import { levelFor } from "../inspect/deps-control";
import { diffDebugValues } from "../inspect/diff";
import { now } from "../kernel/env";
import { snapshot } from "../kernel/snapshot";
import { emit, isEnabled } from "../kernel/store";
import type { ChangeVerdict, LogLevel } from "../kernel/types";
import { noteInWindow, reactStore } from "./state";

const RENDERS = "perf:renders";

export interface EffectTrackerOptions {
  /** What to call each dependency, in the order of the list; else `dep[0]`, `dep[1]`, … */
  readonly depNames?: readonly string[];
  /** Runs after the mount within one window that count as a loop; default 10 */
  readonly burstLimit?: number;
  /** The sliding window; default 1000 */
  readonly burstWindowMs?: number;
}

interface Counts {
  mounts: number;
  reruns: number;
  cleanups: number;
}

interface EffectInstance extends Counts {
  readonly times: number[];
  /** Between a run of the effect and its cleanup */
  alive?: boolean;
  /** Cleaned up and not run again since: the next run is a mount */
  gone?: boolean;
  /** The render whose effect ran last. Strict Mode runs that one twice, and that is no second run. */
  last?: object;
  deps?: readonly unknown[];
}

interface DepChange {
  readonly name: string;
  readonly verdict: ChangeVerdict;
  readonly from: unknown;
  readonly to: unknown;
}

const isRecreated = ({ verdict }: DepChange): boolean => verdict === "equal-recreated" || verdict === "fn-recreated";

function changedDeps(before: readonly unknown[], after: readonly unknown[], names: readonly string[] = []): DepChange[] {
  const changes: DepChange[] = [];
  for (let i = 0; i < Math.max(before.length, after.length); i++) {
    const verdict = computeChangeVerdict(before[i], after[i]);
    if (verdict) changes.push({ name: names[i] ?? `dep[${i}]`, verdict, from: before[i], to: after[i] });
  }
  return changes;
}

/** ` (+1 ~2)` for a changed collection whose values may be shown */
function inEntries({ name, verdict, from, to }: DepChange): string {
  if (verdict !== "value-changed" || typeof to !== "object" || to === null) return "";
  const { config } = reactStore();
  const { entries, summary } = diffDebugValues(snapshot(from, config, name), snapshot(to, config, name));
  return entries[0]?.key ? ` (${summary})` : "";
}

const describeChanges = (changes: readonly DepChange[]): string =>
  changes.map((change) => `${change.name} ${change.verdict}${inEntries(change)}`).join(", ") || "no dependency changed";

function log(name: string, level: LogLevel, what: string, { mounts, reruns, cleanups }: Counts, changes: readonly DepChange[] = []): void {
  const s = reactStore();
  if (!isEnabled(s, RENDERS)) return;
  const depsLevel = levelFor(s, name);
  // `quiet` asks for warnings only
  if (depsLevel === "silent" || (depsLevel === "quiet" && level !== "warn")) return;
  emit(s, {
    kind: "log",
    point: RENDERS,
    level,
    message: `${name}: ${what}`,
    tags: changes.some(isRecreated) ? ["effect", "recreated"] : ["effect"],
    data: snapshot(
      {
        mounts,
        reruns,
        cleanups,
        // By name, so that a dependency under a secret's name is redacted whole
        deps: Object.fromEntries(changes.map(({ name: dep, verdict, from, to }) => [dep, { verdict, from, to }])),
      },
      s.config,
    ),
  });
}

function onRun(it: EffectInstance, name: string, deps: readonly unknown[] | undefined, options: EffectTrackerOptions): void {
  const { depNames, burstLimit = 10, burstWindowMs = 1000 } = options;
  const mounted = it.gone || it.mounts === 0;
  // Kept with the point off too, so that the next line compares with the last run and no older one
  const prev = it.deps;
  it.deps = deps;
  it.gone = false;
  if (mounted) {
    it.mounts++;
    log(name, "debug", "effect mounted", it);
    return;
  }
  it.reruns++;
  const burst = noteInWindow(it.times, now(), burstWindowMs, burstLimit);
  // Counted either way; nothing is compared for a line that isn't logged
  if (!isEnabled(reactStore(), RENDERS)) return;
  const changes = changedDeps(prev ?? [], deps ?? [], depNames);
  const what = describeChanges(changes);
  // Only remade references: the effect needn't have run
  const level = changes.length > 0 && changes.every(isRecreated) ? "info" : "debug";
  log(name, level, `effect ran again, ${what}`, it, changes);
  if (burst > 0) log(name, "warn", `effect loops, ${burst} runs within ${burstWindowMs} ms, ${what}`, it, changes);
}

function useEffectTrackerInDev(name: string, deps: readonly unknown[] | undefined, options: EffectTrackerOptions = {}): void {
  const instance = useRef<EffectInstance>(null);
  const render = {};
  useEffect(() => {
    const it = (instance.current ??= { mounts: 0, reruns: 0, cleanups: 0, times: [] });
    const replayed = it.last === render && !it.gone;
    it.last = render;
    it.alive = true;
    // Strict Mode's cleanup between its two runs was none of the app's
    if (replayed) it.cleanups--;
    else onRun(it, name, deps, options);
    return () => {
      it.cleanups++;
      it.alive = false;
      // Run again at once, it was a change of the list or Strict Mode; else the component is gone or hidden
      queueMicrotask(() => {
        if (it.alive || it.gone) return;
        it.gone = true;
        log(name, "debug", "effect cleaned up on unmount", it);
      });
    };
    // The app's own list, whatever is in it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/**
 * Counts the mounts, re-runs and cleanups of an effect with these dependencies, names the dependencies that changed,
 * flags those only made anew, and warns where the effect loops. Development only.
 */
export const useEffectTracker: typeof useEffectTrackerInDev =
  process.env.NODE_ENV === "production" ? () => {} : useEffectTrackerInDev;
