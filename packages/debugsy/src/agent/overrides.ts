/**
 * What an agent with `control` may change, which is only what debugsy looks at: points, watches with an end, and
 * the render highlight. All of it is kept apart from the human's own settings, so that it can be taken back.
 */
import { diffRecords } from "../core/verdict";
import { cleanText } from "../core/snapshot";
import { emit, saveSettings, setEnabled } from "../core/store";
import type { ChangeRecord, DebugsyStore } from "../core/types";
import { installEarlyReactHook } from "../react/fiber";
import { flash, highlightRenders } from "../react/highlight";
import { reactStore } from "../react/state";
import { WATCH_TAG } from "./analysis";
import { elementOf, renderedIn } from "./fibers";

export const MAX_WATCHES = 20;
/** A watched component's commits are joined into one event this often, or a busy one would push the log out */
const JOIN_MS = 100;

type Activation = DebugsyStore["activation"];

const copy = ({ mode, patterns, excluded }: Activation): Activation => ({
  mode,
  patterns: new Set(patterns),
  excluded: new Set(excluded),
});

const same = (a: Activation, b: Activation): boolean =>
  JSON.stringify([a.mode, [...a.patterns], [...a.excluded]]) === JSON.stringify([b.mode, [...b.patterns], [...b.excluded]]);

export interface Changes {
  readonly enable: readonly string[];
  readonly disable: readonly string[];
  readonly watch: readonly string[];
  readonly unwatch: readonly string[];
  readonly highlight?: boolean;
  readonly ttlMs: number;
}

export interface Overrides {
  apply(changes: Changes): void;
  revert(): void;
  readonly active: boolean;
  readonly watched: { readonly name: string; readonly expiresAt: number }[];
}

export function createOverrides(s: DebugsyStore, onChange: () => void): Overrides {
  /** The human's points, and those points with the agent's changes on top */
  let theirs: Activation | undefined;
  let ours: Activation | undefined;
  /** The agent's changes, in order */
  const points = new Map<string, boolean>();
  const watches = new Map<string, { expiresAt: number; timer: ReturnType<typeof setTimeout> }>();
  let highlightBefore: boolean | undefined;

  /** Puts the human's points back, with what they have changed since */
  const restorePoints = (): void => {
    if (!theirs || !ours) return;
    const { activation: current } = s;
    const last = ours;
    s.activation = theirs;
    s.enabledCache.clear();
    theirs = ours = undefined;
    if (same(current, last)) return;
    if (current.mode !== last.mode) setEnabled(s, "*", current.mode === "all");
    for (const pattern of current.patterns) if (!last.patterns.has(pattern)) setEnabled(s, pattern, true);
    for (const pattern of current.excluded) if (!last.excluded.has(pattern)) setEnabled(s, pattern, false);
    // Their change was saved with the agent's in it
    saveSettings(s);
  };

  const setPoints = (changes: Changes): void => {
    if (changes.enable.length + changes.disable.length === 0) return;
    restorePoints();
    theirs = copy(s.activation);
    for (const [patterns, on] of [[changes.enable, true], [changes.disable, false]] as const) {
      for (const pattern of patterns) {
        points.delete(pattern);
        points.set(pattern, on);
      }
    }
    // Not saved: a reload forgets them
    for (const [pattern, on] of points) setEnabled(s, pattern, on);
    ours = copy(s.activation);
  };

  // Watches

  const pending = new Map<string, { component: string; mounted: boolean; commits: number; changes: Map<string, ChangeRecord> }>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const report = (): void => {
    clearTimeout(timer);
    timer = undefined;
    for (const { component, mounted, commits, changes } of pending.values()) {
      const list = [...changes.values()];
      const what = mounted ? "mounted" : list.map(({ key, verdict }) => `${key} ${verdict}`).join(", ");
      emit(s, {
        kind: "render",
        point: "perf:renders",
        level: "debug",
        message: `${component}: ${what || "no prop changed (own state, context or parent)"}`,
        tags: [WATCH_TAG],
        component,
        commits,
        phase: mounted ? "mount" : "update",
        changes: mounted ? undefined : list,
      });
    }
    pending.clear();
  };

  const onCommit = (root: object): void =>
    renderedIn(root, watches, ({ name, mounted, before, after, fiber }) => {
      const component = cleanText(name, s.config);
      const id = `${name}|${mounted}`;
      const joined = pending.get(id) ?? { component, mounted, commits: 0, changes: new Map<string, ChangeRecord>() };
      joined.commits++;
      // One instance's props speak for the rest: copying every one's would slow the commit down
      if (!mounted && joined.commits === 1) for (const change of diffRecords(before, after, s.config)) joined.changes.set(change.key, change);
      pending.set(id, joined);
      timer ??= setTimeout(report, JOIN_MS);
      const element = highlightBefore === undefined ? null : elementOf(fiber);
      if (element) flash(reactStore(), element, component);
    });

  const unwatch = (name: string): void => {
    const watch = watches.get(name);
    if (!watch) return;
    clearTimeout(watch.timer);
    watches.delete(name);
    if (watches.size > 0) return;
    reactStore().commitObservers.delete(onCommit);
    report();
  };

  const watch = (name: string, ttlMs: number): void => {
    clearTimeout(watches.get(name)?.timer);
    const end = (): void => {
      unwatch(name);
      onChange();
    };
    watches.set(name, { expiresAt: Date.now() + ttlMs, timer: setTimeout(end, ttlMs) });
    installEarlyReactHook();
    reactStore().commitObservers.add(onCommit);
  };

  const setHighlight = (on: boolean): void => {
    highlightBefore ??= reactStore().highlight;
    highlightRenders(on);
  };

  return {
    apply(changes) {
      setPoints(changes);
      for (const name of changes.unwatch) unwatch(name);
      for (const name of changes.watch) watch(name, changes.ttlMs);
      if (changes.highlight !== undefined) setHighlight(changes.highlight);
      onChange();
    },
    revert() {
      restorePoints();
      points.clear();
      for (const name of [...watches.keys()]) unwatch(name);
      if (highlightBefore !== undefined) highlightRenders(highlightBefore);
      highlightBefore = undefined;
      onChange();
    },
    get active() {
      return points.size > 0 || watches.size > 0 || highlightBefore !== undefined;
    },
    get watched() {
      return [...watches].map(([name, { expiresAt }]) => ({ name, expiresAt }));
    },
  };
}
