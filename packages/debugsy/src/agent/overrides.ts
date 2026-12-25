/**
 * What an agent with `control` may change, which is only what debugsy looks at: points, watches with an end, and
 * the render highlight. All of it is kept apart from the human's own settings, so that it can be taken back.
 */
import { computeChangeVerdict, diffRecords } from "../core-ext/verdict";
import { saveSettings } from "../kernel/page";
import { descriptor } from "../kernel/read";
import { cleanText } from "../kernel/snapshot";
import { emit, setEnabled } from "../kernel/store";
import type { ChangeRecord, ChangeVerdict, DebugsyStore } from "../kernel/types";
import { installEarlyReactHook } from "../react/fiber";
import { flash, showHighlight } from "../react/highlight";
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

/** Which props changed, and how, without a copy of any value */
function verdictsOf(before: object, after: object): Map<string, ChangeVerdict> {
  const verdicts = new Map<string, ChangeVerdict>();
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const [from, to] = [descriptor(before, key), descriptor(after, key)];
    const verdict = !from ? "added" : !to ? "removed" : computeChangeVerdict(from.value, to.value);
    if (verdict) verdicts.set(key, verdict);
  }
  return verdicts;
}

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

  interface Joined {
    readonly component: string;
    readonly mounted: boolean;
    commits: number;
    /** The props whose values were copied, by their raw names */
    readonly keys: Set<string>;
    readonly changes: Map<string, ChangeRecord>;
  }
  const pending = new Map<string, Joined>();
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
      const verdicts = mounted ? new Map<string, ChangeVerdict>() : verdictsOf(before, after);
      // Instances with a new value and those without go apart, or one would hide that the other ran in vain
      const isNeeded = [...verdicts.values()].some((verdict) => verdict !== "equal-recreated" && verdict !== "fn-recreated");
      const id = `${name}|${mounted}|${isNeeded}`;
      const joined = pending.get(id) ?? { component, mounted, commits: 0, keys: new Set<string>(), changes: new Map<string, ChangeRecord>() };
      joined.commits++;
      // The values are copied once per prop: every instance's would slow the commit down
      if ([...verdicts.keys()].some((key) => !joined.keys.has(key))) {
        for (const change of diffRecords(before, after, s.config)) if (!joined.changes.has(change.key)) joined.changes.set(change.key, change);
        for (const key of verdicts.keys()) joined.keys.add(key);
      }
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
    showHighlight(on);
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
      if (highlightBefore !== undefined) showHighlight(highlightBefore);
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
