import fc from "fast-check";
import { act, type ReactNode, StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  captureHealthSnapshot,
  createDebugsyCli,
  type DebugsyCliOptions,
  installDebugsyCli,
} from "../collectors";
import { configureDebugsy, dsy, exposeConsole, snapshotValue } from "../index";
import {
  analyzeChangeDelta,
  configureDeps,
  diffDebugValues,
  explainRender,
  getDepsControl,
  highlightRenders,
  isHighlightOn,
  resetDepsControl,
  subscribeDepsControl,
  subscribeHighlight,
  useRenderTracker,
  useWhyRendered,
} from "../react";
import { rendersIn } from "../src/agent/analysis";
import { createOverrides } from "../src/agent/overrides";
import type { ChangeRecord, DebugsyStore, DebugValue, RenderEvent } from "../src/kernel/types";
import { reactStore } from "../src/react/state";
import { freshPage, hostileValue, STORE_KEY, withNodeEnv } from "./helpers";

const store = (): DebugsyStore => (globalThis as unknown as Record<symbol, DebugsyStore>)[STORE_KEY]!;
const renders = (): RenderEvent[] =>
  dsy.getSnapshot().events.filter((e): e is RenderEvent => e.kind === "render" && e.level === "debug");

beforeEach(() => freshPage());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The diff of two of the app's values, as the log would hold them. Without a time limit, which a busy machine would reach. */
const diff = (from: unknown, to: unknown, options?: Parameters<typeof diffDebugValues>[2]) =>
  diffDebugValues(snapshotValue(from), snapshotValue(to), { budgetMs: Infinity, ...options });

/** From here on, more than a diff's 4 ms pass between any two looks at the clock */
function stall(): void {
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (clock += 5));
}

describe("R13: diffDebugValues", () => {
  it("lists what was added, removed and changed, one level deep", () => {
    const result = diff({ a: 1, b: { x: 1 }, gone: true, same: [1, { y: 2 }] }, { a: 2, b: { x: 2 }, same: [1, { y: 2 }], n1: 0, n2: null });
    expect(result).toMatchObject({ summary: "+2 -1 ~2", truncated: 0, unknown: 0 });
    expect(result.entries).toMatchObject([
      { key: "a", kind: "changed", from: 1, to: 2 },
      { key: "b", kind: "changed", from: { $t: "object" }, to: { $t: "object" } },
      { key: "gone", kind: "removed", from: true },
      { key: "n1", kind: "added", to: 0 },
      { key: "n2", kind: "added", to: null },
    ]);
    expect(result.entries[2]).not.toHaveProperty("to");
    expect(result).not.toHaveProperty("hidden");
  });

  it("matches arrays by index, Maps by key and Sets by item", () => {
    expect(diff([1, 2, 3], [1, 5]).entries).toEqual([
      { key: "[1]", kind: "changed", from: 2, to: 5 },
      { key: "[2]", kind: "removed", from: 3 },
    ]);
    const map = diff(new Map<unknown, number>([["a", 1], [{ id: 7 }, 1], [3, 3]]), new Map<unknown, number>([[{ id: 7 }, 2], ["a", 1], ["b", 1]]));
    expect(map).toMatchObject({ summary: "+1 -1 ~1", entries: [{ key: "object(1)", kind: "changed" }, { key: "3", kind: "removed" }, { key: "b", kind: "added" }] });
    // A Set's order is no difference
    expect(diff(new Set([1, "x", { a: 1 }]), new Set([{ a: 1 }, "y", 1]))).toMatchObject({
      summary: "+1 -1",
      entries: [{ key: "x", kind: "removed" }, { key: "y", kind: "added" }],
    });
  });

  it("gives any other pair one entry without a key", () => {
    expect(diff(1, 2)).toMatchObject({ summary: "~1", entries: [{ key: "", kind: "changed", from: 1, to: 2 }] });
    expect(diff({ a: 1 }, [1]).entries).toMatchObject([{ key: "", kind: "changed" }]);
    expect(diff(new Date(1), new Date(2)).summary).toBe("~1");
    expect(diff(NaN, NaN)).toMatchObject({ summary: "no changes", unknown: 0 });
    expect(diffDebugValues(undefined, 1).entries).toEqual([{ key: "", kind: "added", to: 1 }]);
    expect(diffDebugValues(1, undefined).entries).toEqual([{ key: "", kind: "removed", from: 1 }]);
    expect(diffDebugValues(undefined, undefined)).toEqual({ entries: [], summary: "no changes", truncated: 0, unknown: 0 });
  });

  it("isn't misled by the numbers a snapshot gives its objects", () => {
    // `b` is the 2nd object before and the 3rd after
    expect(diff({ a: 1, b: { x: 1 } }, { a: {}, b: { x: 1 } }).entries.map(({ key }) => key)).toEqual(["a"]);
    const shared = { x: 1 };
    // Shown whole in one, and as a reference to its sibling in the other
    expect(diff({ a: shared, b: shared }, { a: 0, b: { x: 1 } }).entries.map(({ key }) => key)).toEqual(["a"]);
    const loop = (n: number): object => {
      const self: Record<string, unknown> = { n };
      self.self = { back: self };
      return self;
    };
    expect(diff(loop(1), loop(1)).summary).toBe("no changes");
    expect(diff(loop(1), loop(2)).entries.map(({ key }) => key)).toEqual(["n", "self"]);
  });

  it("says when a side is hidden or redacted, and nothing else", () => {
    const hidden: DebugValue = { $t: "hidden", shape: "object(2)" };
    const redacted: DebugValue = { $t: "redacted", reason: "key" };
    for (const other of [hidden, 1, undefined, snapshotValue({ a: 1 })]) {
      expect(diffDebugValues(hidden, other)).toEqual({ entries: [], summary: "hidden", truncated: 0, unknown: 0, hidden: "hidden" });
      expect(diffDebugValues(other, redacted)).toMatchObject({ entries: [], summary: "redacted", hidden: "redacted" });
    }
    const production = withNodeEnv("production", () => diff({ name: "Ann" }, { name: "Bob" }));
    expect(production).toMatchObject({ entries: [], hidden: "hidden" });
    // A secret inside: the rest is compared, and whether it changed isn't claimed
    const inside = diff({ password: "one", a: 1 }, { password: "two", a: 2 });
    expect(inside).toMatchObject({ summary: "~1", unknown: 1, entries: [{ key: "a" }] });
    expect(JSON.stringify(inside)).not.toMatch(/one|two/);
  });

  it("caps the entries, still counts them all, and stops when its time is up", () => {
    const fields = (n: number, value: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, value]));
    const capped = diff(fields(30, 1), fields(30, 2));
    expect(capped.entries).toHaveLength(20);
    expect(capped).toMatchObject({ summary: "~30", truncated: 10 });
    expect(diff(fields(30, 1), fields(30, 2), { maxEntries: 3 })).toMatchObject({ truncated: 27 });
    expect(diff(fields(30, 1), fields(30, 2), { budgetMs: 0 })).toEqual({ entries: [], summary: "no changes", truncated: 30, unknown: 0 });
    const [before, after] = [fields(30, 1), fields(30, 2)].map((value) => snapshotValue(value, { maxKeys: 30 }));
    stall();
    const late = diffDebugValues(before, after);
    expect(late.entries.length).toBeGreaterThan(0);
    // Its time ended it, not the cap on entries
    expect(late.entries.length).toBeLessThan(20);
    expect(late.entries.length + late.truncated).toBe(30);
  });

  it("compares a small value whole, however long the page stalls", () => {
    const values = (n: number, value: number) => Array.from({ length: n }, (_, i) => [`k${i}`, value] as const);
    const [before, after] = [1, 2].map((value) => snapshotValue(Object.fromEntries(values(16, value))));
    const [mapBefore, mapAfter] = [1, 2].map((value) => snapshotValue(new Map(values(5, value))));
    stall();
    expect(diffDebugValues(before, after)).toMatchObject({ summary: "~16", truncated: 0 });
    expect(diffDebugValues(mapBefore, mapAfter)).toMatchObject({ summary: "~5", truncated: 0 });
    expect(diffDebugValues(before, after, { budgetMs: 0 })).toEqual({ entries: [], summary: "no changes", truncated: 16, unknown: 0 });
  });

  it("stops looking for a Map's keys and a Set's items when its time is up", () => {
    let compared = 0;
    /** Counts how often the symbol is compared */
    const watched = (item: DebugValue): DebugValue => ({
      $t: "symbol",
      get v() {
        compared++;
        return (item as { v: string }).v;
      },
    });
    const symbols = (name: string) => Array.from({ length: 40 }, (_, i) => Symbol(`${name}${i}`));
    const set = (name: string) => snapshotValue(new Set(symbols(name)), { maxArrayItems: 40 }) as Extract<DebugValue, { items: unknown }>;
    const map = (name: string) => snapshotValue(new Map(symbols(name).map((key) => [key, 1])), { maxKeys: 40 }) as Extract<DebugValue, { $t: "map" }>;
    const [setTo, mapTo] = [set("b"), map("b")];
    const cases: [DebugValue, DebugValue][] = [
      [set("a"), { ...setTo, items: setTo.items.map(watched) }],
      [map("a"), { ...mapTo, entries: mapTo.entries.map(([key, value]) => [watched(key), value]) }],
    ];
    const [noItems, noKeys] = [snapshotValue(new Set()), snapshotValue(new Map())];

    for (const [from, to] of cases) {
      compared = 0;
      expect(diffDebugValues(from, to, { budgetMs: Infinity })).toMatchObject({ summary: "+40 -40", truncated: 60 });
      expect(compared).toBeGreaterThanOrEqual(40 * 40);
      compared = 0;
      expect(diffDebugValues(from, to, { budgetMs: 0 })).toEqual({ entries: [], summary: "no changes", truncated: 40, unknown: 0 });
      expect(compared).toBe(0);
    }
    stall();
    for (const [from, to] of cases) {
      compared = 0;
      const late = diffDebugValues(from, to);
      expect(late.truncated).toBeGreaterThan(0);
      expect(late.entries.length).toBeLessThan(20);
      expect(compared).toBeGreaterThan(0);
      expect(compared).toBeLessThanOrEqual(16);
    }
    // What is left over once every item had its search
    for (const [from, to] of [[noItems, setTo], [noKeys, mapTo]] as const) {
      const late = diffDebugValues(from, to);
      expect(late.entries.length).toBeGreaterThan(0);
      expect(late.entries.length + late.truncated).toBe(40);
    }
  });

  it("takes the order of keys for no difference, however deep", () => {
    const equal = { summary: "no changes", entries: [], unknown: 0 };
    expect(diff({ nested: { a: 1, b: 2 } }, { nested: { b: 2, a: 1 } })).toMatchObject(equal);
    expect(
      diff({ list: [{ a: { x: 1, y: { p: 1, q: [2] } }, b: 2 }] }, { list: [{ b: 2, a: { y: { q: [2], p: 1 }, x: 1 } }] }),
    ).toMatchObject(equal);
    expect(diff({ nested: { a: 1, b: 2 } }, { nested: { b: 1, a: 2 } }).summary).toBe("~1");
    expect(diff({ nested: { a: 1, b: 2 } }, { nested: { b: 2, c: 1 } }).summary).toBe("~1");
    // Two keys cut to the same text
    const long = "k".repeat(5000);
    const alike = (a: number, b: number) => ({ nested: { [`${long}a`]: a, [`${long}b`]: b } });
    expect(diff(alike(1, 2), alike(1, 2))).toMatchObject(equal);
    expect(diff(alike(1, 2), alike(3, 2)).summary).toBe("~1");
  });

  it("doesn't take what a copy left out for added or removed", () => {
    const wide = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`k${i}`, i]));
    const { k0: _k0, ...less } = wide;
    // Only the first 50 keys are stored: without `k0`, `k50` moves up into view
    expect(diff(wide, less)).toMatchObject({ entries: [], truncated: 10 });
  });

  it("calls nothing equal that it can't be sure of", () => {
    const f = () => 1;
    expect(diff({ f, a: 1 }, { f: () => 2, a: 1 })).toMatchObject({ entries: [], unknown: 1 });
    expect(diff({ s: "x".repeat(5000) }, { s: "x".repeat(5000) })).toMatchObject({ entries: [], unknown: 1 });
  });

  it("finds no difference between a value and itself, whatever it is, and never throws", () => {
    fc.assert(
      fc.property(hostileValue, hostileValue, (make, makeOther) => {
        const [a, b] = [snapshotValue(make()), snapshotValue(makeOther())];
        const again = JSON.parse(JSON.stringify(a)) as DebugValue;
        expect(diffDebugValues(a, again, { budgetMs: Infinity }).entries).toEqual([]);
        const [there, back] = [diffDebugValues(a, b, { budgetMs: Infinity, maxEntries: 1000 }), diffDebugValues(b, a, { budgetMs: Infinity, maxEntries: 1000 })];
        const count = (of: typeof there, kind: string) => of.entries.filter((entry) => entry.kind === kind).length;
        expect(count(there, "added")).toBe(count(back, "removed"));
        expect(JSON.parse(JSON.stringify(there))).toEqual(there);
      }),
      { numRuns: 200 },
    );
  });
});

describe("R13: analyzeChangeDelta", () => {
  const delta = (verdict: ChangeRecord["verdict"], from: unknown, to: unknown, more: Partial<ChangeRecord> = {}) =>
    analyzeChangeDelta({ key: "k", verdict, from: snapshotValue(from), to: snapshotValue(to), ...more });

  it("says how a value changed in a few characters", () => {
    expect(delta("value-changed", { a: 1 }, { a: 1, b: 2, c: 3, d: 4 })).toEqual({ kind: "size", delta: "+3 keys", sizeDelta: 3, complexityDelta: 3, impact: "low" });
    expect(delta("value-changed", [1, 2, 3], [1])).toMatchObject({ kind: "size", delta: "-2 items", sizeDelta: -2 });
    expect(delta("value-changed", new Map(), new Map([[1, 2]]))).toMatchObject({ kind: "size", delta: "+1 entry" });
    expect(delta("value-changed", "abc", "abcd")).toMatchObject({ kind: "size", delta: "+1 char" });
    expect(delta("value-changed", { a: 1, b: 1 }, { a: 2, b: 1 })).toMatchObject({ kind: "content", delta: "~1", sizeDelta: 0 });
    expect(delta("value-changed", 0.1, 0.3)).toMatchObject({ kind: "content", delta: "+0.2" });
    expect(delta("value-changed", true, false)).toEqual({ kind: "content", delta: "changed", complexityDelta: 0, impact: "low" });
    expect(delta("equal-recreated", [1], [1])).toMatchObject({ kind: "reference", delta: "ref change (equal)", sizeDelta: 0, impact: "low" });
    expect(delta("type-changed", "a", 1)).toEqual({ kind: "type", delta: "type changed", complexityDelta: 0, impact: "medium" });
    expect(analyzeChangeDelta({ key: "k", verdict: "added", to: snapshotValue([1, 2]) })).toMatchObject({ kind: "content", delta: "added", sizeDelta: 2 });
    expect(analyzeChangeDelta({ key: "k", verdict: "removed", from: 1 })).toMatchObject({ kind: "content", delta: "removed" });
  });

  it("never compares what a function says", () => {
    const text = vi.spyOn(Function.prototype, "toString");
    const same = delta("fn-recreated", () => 1, () => 1);
    const other = delta("fn-recreated", () => 1, (a: number) => a + 1);
    expect(text).not.toHaveBeenCalled();
    expect(same).toMatchObject({ kind: "reference", delta: "fn recreated" });
    expect(other).toMatchObject({ kind: "reference", delta: "fn recreated" });
  });

  it("tells a hidden value's size by its label, and no more", () => {
    const hidden = (verdict: ChangeRecord["verdict"], from: unknown, to: unknown) => withNodeEnv("production", () => delta(verdict, from, to));
    expect(hidden("value-changed", ["Ann"], ["Ann", "Bob", "Cid"])).toEqual({ kind: "hidden", delta: "+2 items", sizeDelta: 2, impact: "low" });
    expect(hidden("value-changed", 1, 2)).toEqual({ kind: "hidden", delta: "hidden", impact: "low" });
    expect(hidden("fn-recreated", () => 1, () => 1)).toMatchObject({ kind: "reference", delta: "fn recreated" });
    const redacted: DebugValue = { $t: "redacted", reason: "key" };
    expect(analyzeChangeDelta({ key: "token", verdict: "value-changed", from: redacted, to: redacted })).toEqual({ kind: "hidden", delta: "redacted", impact: "low" });
  });

  it("rates what keeps changing, repeats or is big above the rest", () => {
    expect(delta("fn-recreated", () => 1, () => 1, { count: 2 }).impact).toBe("low");
    expect(delta("fn-recreated", () => 1, () => 1, { count: 3 }).impact).toBe("medium");
    expect(delta("equal-recreated", [], [], { count: 3, frequent: true }).impact).toBe("high");
    expect(delta("value-changed", [], Array(30).fill(0)).impact).toBe("medium");
    expect(delta("value-changed", [], Array(300).fill(0)).impact).toBe("high");
    expect(delta("value-changed", "", "x".repeat(1000)).impact).toBe("low");
  });
});

describe("R13: explainRender", () => {
  const event = (more: Partial<RenderEvent>): RenderEvent => ({
    seq: 1, ts: 0, monoMs: 0, kind: "render", point: "perf:renders", level: "debug", message: "", component: "Card", commits: 1, ...more,
  });

  it("names each changed value and how it changed", () => {
    const text = explainRender(
      event({
        changes: [
          { key: "items", verdict: "equal-recreated", from: snapshotValue([1]), to: snapshotValue([1]) },
          { key: "style", verdict: "equal-recreated", from: snapshotValue({}), to: snapshotValue({}) },
          { key: "onClick", verdict: "fn-recreated", frequent: true },
          { key: "n", verdict: "value-changed", from: 1, to: 2 },
          { key: "user", verdict: "value-changed", from: snapshotValue({}), to: snapshotValue({ a: 1 }) },
          { key: "more", verdict: "added", to: 1 },
          { key: "less", verdict: "removed", from: 1 },
          { key: "id", verdict: "type-changed", from: 1, to: "1" },
          { key: "ninth", verdict: "added", to: 1 },
        ],
      }),
    );
    expect(text).toBe(
      "Card rendered with 9 passed values changed: items (new array, equal by value), style (new object, equal by value), " +
        "onClick (new function, keeps changing), n (value changed: 1 → 2), user (value changed, +1 key), more (added), less (removed), id (type changed) and 1 more.",
    );
  });

  it("says avoidable only when every changed value was equal and none was left out", () => {
    const equal: ChangeRecord = { key: "a", verdict: "equal-recreated", from: snapshotValue({}), to: snapshotValue({}) };
    const avoidable = "Avoidable unless own state or context changed";
    expect(explainRender(event({ changes: [equal, { ...equal, key: "b" }] }))).toContain(avoidable);
    expect(explainRender(event({ changes: [equal, { key: "f", verdict: "fn-recreated" }] }))).not.toContain(avoidable);
    const filtered = explainRender(event({ changes: [equal], tags: ["filtered"] }));
    expect(filtered).not.toContain(avoidable);
    expect(filtered).toContain("left other changes out");
  });

  it("knows a render without a change, a mount, a measure and a warning", () => {
    expect(explainRender(event({ changes: [] }))).toBe(
      "Card rendered with no passed value changed: its own state, a context or its parent. debugsy can't tell which.",
    );
    expect(explainRender(event({ changes: [], commits: 4 }))).toMatch(/^Card rendered 4 times with no passed value changed/);
    expect(explainRender(event({ phase: "mount" }))).toBe("Card mounted.");
    expect(explainRender(event({ phase: "update", actualMs: 3.21 }))).toBe("Card rendered (update) in 3.2 ms.");
    expect(explainRender(event({ level: "warn", message: "Card churns: 8 commits" }))).toBe("Card churns: 8 commits.");
  });

  it("never says a value came back because two labels read the same", () => {
    const label: DebugValue = { $t: "hidden", shape: "number" };
    const joined = explainRender(event({ commits: 3, changes: [{ key: "n", verdict: "value-changed", from: label, to: label }] }));
    expect(joined).toBe("Card rendered 3 times with passed values changed: n (value changed).");
    const visible = explainRender(event({ commits: 2, changes: [{ key: "n", verdict: "value-changed", from: 1, to: 1 }] }));
    expect(visible).not.toMatch(/came back|→/);
  });
});

let root: Root;
let container: HTMLElement;
const render = (node: ReactNode): Promise<void> => act(async () => root.render(node));

/** React on a page with fake timers, for the hooks */
function onPage(): void {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    dsy.enable("perf:*");
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
}

function Why({ name = "Card", values }: { name?: string; values: Record<string, unknown> }): null {
  useWhyRendered(name, values);
  return null;
}

/** Renders `values(n)` for n = 0, 1, … with `gap` ms between, each on a line of its own */
async function play(times: number, gap: number, values: (n: number) => Record<string, unknown>, name?: string): Promise<void> {
  for (let n = 0; n < times; n++) {
    await render(<Why name={name} values={values(n)} />);
    await vi.advanceTimersByTimeAsync(gap);
  }
}
const lastChange = (): ChangeRecord => renders().at(-1)!.changes![0]!;

describe("R13: the state of deps control", () => {
  it("starts at normal and all, takes single settings, and goes back", () => {
    const defaults = getDepsControl();
    expect(defaults).toMatchObject({ level: "normal", filter: "all", allowedComponents: null, excludedComponents: [], initPhaseMs: 5000, phase: "init" });
    configureDeps({ level: "quiet", thresholds: { runtime: { function: 50 } }, filter: undefined });
    expect(getDepsControl()).toMatchObject({
      level: "quiet",
      filter: "all",
      thresholds: { init: defaults.thresholds.init, runtime: { ...defaults.thresholds.runtime, function: 50 } },
    });
    resetDepsControl();
    expect(getDepsControl()).toEqual(defaults);
  });

  it("tells subscribers, survives one that throws, and hands out one object until something changes", () => {
    const heard = vi.fn();
    subscribeDepsControl(() => {
      throw new Error("a subscriber");
    });
    const stop = subscribeDepsControl(heard);
    const before = getDepsControl();
    expect(getDepsControl()).toBe(before);
    configureDeps({ level: "verbose" });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(getDepsControl()).not.toBe(before);
    stop();
    resetDepsControl();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("R13: start-up, and values that keep changing", () => {
  onPage();

  it("ends start-up 5 s after the last mount or change, once, without a timer", async () => {
    let clock = 0;
    configureDeps({ clock: () => clock });
    clock = 60_000;
    // Nothing tracked has been seen yet
    expect(getDepsControl().phase).toBe("init");
    await render(<Why values={{ a: 0 }} />);
    clock += 4999;
    expect(getDepsControl().phase).toBe("init");
    await render(<Why values={{ a: 1 }} />);
    expect(lastChange()).toMatchObject({ count: 1, frequent: false, phase: "init" });
    clock += 4999;
    expect(getDepsControl().phase).toBe("init");
    clock += 1;
    expect(getDepsControl().phase).toBe("runtime");
    await vi.advanceTimersByTimeAsync(200);
    await render(<Why values={{ a: 2 }} />);
    expect(lastChange()).toMatchObject({ count: 2, phase: "runtime" });
    expect(getDepsControl().phase).toBe("runtime");
    expect(vi.getTimerCount()).toBe(0);
    resetDepsControl();
    expect(getDepsControl().phase).toBe("init");
  });

  it("has a limit for each type and phase", async () => {
    const values = {
      function: () => () => {},
      object: (n: number) => ({ n }),
      primitive: (n: number) => n,
    };
    const thresholds = { init: { function: 200, object: 400, primitive: 600 }, runtime: { function: 300, object: 500, primitive: 700 } };
    for (const [type, value] of Object.entries(values)) {
      for (const phase of ["init", "runtime"] as const) {
        const limit = thresholds[phase][type as keyof typeof values];
        for (const [gap, frequent] of [[limit - 50, true], [limit + 50, false]] as const) {
          resetDepsControl();
          configureDeps({ thresholds, initPhaseMs: phase === "init" ? 1e6 : 0 });
          await render(null);
          await play(5, gap, (n) => ({ v: value(n) }));
          expect(lastChange(), `${type}, ${phase}, every ${gap} ms`).toMatchObject({ count: 4, frequent, phase });
        }
      }
    }
  });

  it("takes three changes in a row, and forgets a burst that is over", async () => {
    await play(3, 150, (n) => ({ n }));
    expect(renders().map(({ changes }) => changes![0]!.frequent)).toEqual([false, false]);
    await render(<Why values={{ n: 3 }} />);
    expect(lastChange()).toMatchObject({ count: 3, frequent: true });
    await vi.advanceTimersByTimeAsync(60_000);
    await render(<Why values={{ n: 4 }} />);
    expect(lastChange()).toMatchObject({ count: 4, frequent: false });
  });

  it("takes rows that change together for one change, and counts on across a remount", async () => {
    const rows = (n: number): ReactNode => Array.from({ length: 20 }, (_, i) => <Why key={i} name="Row" values={{ n }} />);
    await render(rows(0));
    await render(rows(1));
    expect(renders()).toHaveLength(20);
    for (const { changes } of renders()) expect(changes).toMatchObject([{ count: 1, frequent: false }]);
    await vi.advanceTimersByTimeAsync(200);
    await render(rows(2));
    expect(lastChange()).toMatchObject({ count: 2 });
  });

  it("keeps a bounded count, and none twice in Strict Mode", async () => {
    const strict = (n: number): ReactNode => (
      <StrictMode>
        <Why values={{ n }} />
      </StrictMode>
    );
    await render(strict(0));
    await render(strict(1));
    expect(lastChange()).toMatchObject({ count: 1 });
    const many = (value: number) => Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`k${i}`, value]));
    await render(<Why name="Wide" values={many(0)} />);
    await render(<Why name="Wide" values={many(1)} />);
    expect(reactStore().deps!.frequencies.size).toBe(1000);
  });
});

describe("R13: what useWhyRendered logs", () => {
  onPage();
  const mixed = (n: number) => ({ f: () => {}, equal: [1], other: { n }, n });
  const keys = (): string[][] => renders().map(({ changes }) => changes!.map(({ key }) => key));

  it("filters by type", async () => {
    await play(2, 200, mixed);
    configureDeps({ filter: "functions-only" });
    await play(1, 200, () => mixed(2));
    configureDeps({ filter: "objects-only" });
    await play(1, 200, () => mixed(3));
    configureDeps({ filter: "loop-risks" });
    await play(1, 200, () => ({ ...mixed(4), late: 1 }));
    expect(keys().slice(0, 3)).toEqual([["f", "equal", "other", "n"], ["f"], ["equal", "other"]]);
    // `other` and `n` have kept changing by now
    expect(keys()[3]).toEqual(["f", "equal", "other", "n"]);
    expect(renders().map(({ tags }) => tags)).toEqual([undefined, ["filtered"], ["filtered"], ["filtered"]]);
  });

  it("logs only what keeps changing for unstable-only, and only at runtime when quiet", async () => {
    configureDeps({ filter: "unstable-only" });
    await play(4, 200, (n) => ({ n }));
    expect(keys()).toEqual([["n"]]);
    resetDepsControl();
    configureDeps({ level: "quiet" });
    await render(null);
    await play(6, 200, (n) => ({ n }));
    expect(keys()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5000);
    // The third in a row
    await play(3, 200, (n) => ({ n: n + 10 }));
    expect(keys()).toHaveLength(2);
    expect(lastChange()).toMatchObject({ key: "n", frequent: true, phase: "runtime" });
  });

  it("logs a render without a change only at normal and all", async () => {
    const values = { a: 1 };
    for (const [config, lines] of [[{ level: "quiet" }, 0], [{ filter: "objects-only" }, 0], [{ level: "verbose" }, 1], [{}, 1]] as const) {
      dsy.clear();
      resetDepsControl();
      configureDeps(config);
      await play(2, 200, () => ({ ...values }));
      await render(null);
      expect(renders()).toHaveLength(lines);
    }
  });

  it("writes each commit on its own line when verbose, and nothing when silent", async () => {
    configureDeps({ level: "verbose" });
    await play(5, 0, (n) => ({ n }));
    expect(renders().map(({ commits }) => commits)).toEqual([1, 1, 1, 1]);
    dsy.clear();
    configureDeps({ level: "silent" });
    await play(12, 0, (n) => ({ n: -n }));
    expect(dsy.getSnapshot().events).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops the line that waits when it is silenced meanwhile", async () => {
    await play(3, 0, (n) => ({ n }));
    expect(renders()).toHaveLength(1);
    configureDeps({ level: "silent" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(renders()).toHaveLength(1);
  });

  it("follows the lists of components", async () => {
    const both = async (n: number): Promise<string[]> => {
      dsy.clear();
      await render([<Why key="a" name="A" values={{ n }} />, <Why key="b" name="B" values={{ n }} />]);
      await vi.advanceTimersByTimeAsync(200);
      return renders().map(({ component }) => component);
    };
    await both(0);
    expect(await both(1)).toEqual(["A", "B"]);
    configureDeps({ excludedComponents: ["A"] });
    expect(await both(2)).toEqual(["B"]);
    configureDeps({ allowedComponents: ["A", "B"] });
    expect(await both(3)).toEqual(["B"]);
    configureDeps({ allowedComponents: ["A"], excludedComponents: [] });
    expect(await both(4)).toEqual(["A"]);
    configureDeps({ allowedComponents: null });
    expect(await both(5)).toEqual(["A", "B"]);
  });

  it("explains its own events, and an agent's count of avoidable commits heeds the filter", async () => {
    await play(2, 200, () => ({ items: [1] }));
    expect(explainRender(renders()[0]!)).toMatch(/^Card rendered with 1 passed value changed: items \(new array, equal by value\)\. Avoidable unless/);
    expect(rendersIn(store(), renders())).toMatchObject([{ component: "Card", avoidable: 1 }]);
    dsy.clear();
    configureDeps({ filter: "functions-only" });
    await render(null);
    await play(2, 200, (n) => ({ f: () => {}, n }), "Filtered");
    expect(rendersIn(store(), renders())).toMatchObject([{ component: "Filtered", commits: 1, avoidable: 0 }]);
  });
});

describe("R13: highlight labels", () => {
  onPage();
  const layer = (): Element | null => document.querySelector("[data-debugsy-highlight]");
  const frame = () => vi.advanceTimersByTimeAsync(20);
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 40, 100, 20));
  });
  afterEach(() => layer()?.remove());

  function Card({ values, first = true }: { values: Record<string, unknown>; first?: boolean }): ReactNode {
    const [, again] = useState(0);
    // Either order of the hooks will do
    if (first) useWhyRendered("Card", values); // eslint-disable-line react-hooks/rules-of-hooks -- never changes in a test
    const { highlightRef } = useRenderTracker("Card", { highlight: true });
    if (!first) useWhyRendered("Card", values); // eslint-disable-line react-hooks/rules-of-hooks -- never changes in a test
    return <button ref={highlightRef} onClick={() => again((n) => n + 1)} />;
  }

  it.each([true, false])("name what changed, whichever hook comes first (%s)", async (first) => {
    await render(<Card first={first} values={{ items: [1], onClick: () => {}, n: 1 }} />);
    await frame();
    expect(layer()!.textContent).toBe("Card ×1");
    await vi.advanceTimersByTimeAsync(1000);
    await render(<Card first={first} values={{ items: [1], onClick: () => {}, n: 1 }} />);
    await frame();
    expect(layer()!.textContent).toBe("Card ×2 · items (same value), onClick");
  });

  it("join a frame's commits, count past four, and say when nothing passed changed", async () => {
    const values = { a: [1], b: 0, c: 0, d: 0, e: 0, f: 0 };
    await render(<Card values={values} />);
    await frame();
    await vi.advanceTimersByTimeAsync(1000);
    await render(<Card values={{ ...values, a: [1] }} />);
    await render(<Card values={{ a: [2], b: 1, c: 1, d: 1, e: 1, f: 1 }} />);
    await frame();
    expect(layer()!.textContent).toBe("Card ×3 · a, b, c, d +2");
    await vi.advanceTimersByTimeAsync(1000);
    await act(async () => container.querySelector("button")!.click());
    await frame();
    expect(layer()!.textContent).toBe("Card ×4 · own state, context or parent");
  });

  it("don't mix in another component, or an earlier frame", async () => {
    const Other = ({ n }: { n: number }): null => {
      useWhyRendered("Other", { n });
      return null;
    };
    await render([<Card key="c" values={{ a: 1 }} />, <Other key="o" n={1} />]);
    await frame();
    await vi.advanceTimersByTimeAsync(1000);
    await render([<Card key="c" values={{ a: 2 }} />, <Other key="o" n={2} />]);
    await frame();
    expect(layer()!.textContent).toBe("Card ×2 · a");
    await render(null);
    await vi.advanceTimersByTimeAsync(1000);
    expect(reactStore().labels!.names.size).toBe(0);
    expect(reactStore().labels!.reasons.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stay off over a reload, and tell subscribers", () => {
    const heard = vi.fn();
    const stop = subscribeHighlight(heard);
    expect(isHighlightOn()).toBe(true);
    highlightRenders(false);
    expect([isHighlightOn(), localStorage.getItem("debugsy:highlight")]).toEqual([false, "0"]);
    const reload = (): void => void Reflect.deleteProperty(globalThis, STORE_KEY);
    reload();
    expect(isHighlightOn()).toBe(false);
    highlightRenders(true);
    reload();
    expect(isHighlightOn()).toBe(true);
    expect(heard.mock.calls).toEqual([[false]]);
    stop();
  });

  it("work where storage is blocked or not wanted, and keep nothing of an agent's", () => {
    const blocked = vi.fn(() => {
      throw new Error("blocked");
    });
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    highlightRenders(false);
    expect(isHighlightOn()).toBe(false);
    expect(blocked).toHaveBeenCalled();
    vi.unstubAllGlobals();

    freshPage();
    const overrides = createOverrides(reactStore(), () => {});
    overrides.apply({ enable: [], disable: [], watch: [], unwatch: [], highlight: false, ttlMs: 1000 });
    expect([isHighlightOn(), localStorage.getItem("debugsy:highlight")]).toEqual([false, null]);
    overrides.revert();
    expect(isHighlightOn()).toBe(true);
    configureDebugsy({ persistKey: false });
    highlightRenders(false);
    expect(localStorage.getItem("debugsy:highlight")).toBeNull();
  });

  it("do nothing in production", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    const highlight = await import("../src/react/highlight");
    vi.unstubAllEnvs();
    vi.resetModules();
    const heard = vi.fn();
    highlight.subscribeHighlight(heard)();
    highlight.highlightRenders(true);
    expect(highlight.isHighlightOn()).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    expect(localStorage.getItem("debugsy:highlight")).toBeNull();
  });
});

describe("R13: captureHealthSnapshot", () => {
  it("reports on the page and the log, and logs it in system:health", () => {
    vi.stubGlobal("performance", Object.assign(Object.create(performance) as Performance, {
      now: () => 1234.4,
      memory: { usedJSHeapSize: 1, totalJSHeapSize: 2, jsHeapSizeLimit: 3 },
    }));
    dsy.log("system:errors", "error", "one");
    dsy.log("system:react", "info", "two");
    const health = captureHealthSnapshot();
    expect(health).toMatchObject({
      uptimeMs: 1234,
      memory: { usedBytes: 1, totalBytes: 2, limitBytes: 3 },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      visibilityState: document.visibilityState,
      debugsy: { eventCount: 2, evictedCount: 0, errorCount: 1, renderCount: 0, stopped: false },
    });
    // The five built-in ones of `system`, and the new one
    expect(health.debugsy.activePoints).toBe(6);
    expect(new Date(health.timestamp).toISOString()).toBe(health.timestamp);
    expect(health.domElements).toBeGreaterThan(0);
    expect(JSON.parse(JSON.stringify(health))).toEqual(health);
    const { events, modules } = dsy.getSnapshot();
    expect(events.at(-1)).toMatchObject({ point: "system:health", level: "info", tags: ["health"], data: { $t: "object" } });
    expect(modules.system!.points).toHaveProperty("health");
    expect(modules.system!.points).toHaveProperty("errors");
  });

  it("only returns it when asked to, or when the point is off", () => {
    captureHealthSnapshot({ log: false });
    expect(dsy.getSnapshot().events).toEqual([]);
    expect(dsy.getSnapshot().modules.system!.points).not.toHaveProperty("health");
    dsy.disable("system:health");
    captureHealthSnapshot();
    dsy.emergencyStop(true);
    expect(captureHealthSnapshot().debugsy).toMatchObject({ stopped: true, activePoints: 0 });
    expect(dsy.getSnapshot().events).toEqual([]);
  });

  it("holds nothing of one app, and counts commits once", () => {
    const base = { point: "perf:renders", component: "A", message: "", seq: 1, ts: 0, monoMs: 0, kind: "render" } as const;
    captureHealthSnapshot({ log: false });
    store().events.set(1, { ...base, level: "debug", commits: 3 });
    store().events.set(2, { ...base, level: "warn", commits: 8 });
    const health = captureHealthSnapshot({ log: false });
    expect(health.debugsy.renderCount).toBe(3);
    expect(Object.keys(health).filter((key) => /surface|breaker|canvas|coverage/i.test(key))).toEqual([]);
  });

  it("works without a window", () => {
    vi.stubGlobal("window", undefined);
    const health = captureHealthSnapshot();
    expect(health).not.toHaveProperty("viewport");
    expect(health.debugsy).toMatchObject({ eventCount: 0, stopped: false });
  });
});

describe("R13: the console commands", () => {
  const deps: DebugsyCliOptions["deps"] = { configureDeps, getDepsControl };
  const page = window as { debugsy?: Record<string, unknown> };
  afterEach(() => Reflect.deleteProperty(page, "debugsy"));

  it("print and return the state of the log", () => {
    const print = vi.fn();
    const cli = createDebugsyCli({ print });
    dsy.log("system:errors", "error", "first");
    dsy.log("system:errors", "error", "second", { token: "hunter2", a: 1 });
    expect(cli.status.summary()).toMatchObject({ stopped: false, console: false, events: 2, evicted: 0 });
    expect(cli.status.points()).toContain("system:errors");
    expect(cli.status.points()).not.toContain("perf:renders");
    expect(cli.status.logs(1)).toMatchObject([{ message: "second" }]);
    expect(cli.status.logs(0)).toEqual([]);
    expect(cli.status.logs()).toHaveLength(2);
    expect(JSON.stringify(print.mock.calls)).toContain("[system:errors] second");
    expect(JSON.stringify(print.mock.calls)).not.toContain("hunter2");
    expect(cli.health().debugsy.errorCount).toBe(2);
    expect(dsy.getSnapshot().events.at(-1)!.point).toBe("system:health");
  });

  it("set the level and the filter through what they are given", () => {
    const print = vi.fn();
    const cli = createDebugsyCli({ deps, print });
    const now = () => [getDepsControl().level, getDepsControl().filter, dsy.isEnabled("perf:renders")];
    configureDeps({ excludedComponents: ["Clock"] });
    for (const [command, state] of [
      ["quiet", ["quiet", "all", true]],
      ["functionsOnly", ["quiet", "functions-only", true]],
      ["off", ["quiet", "functions-only", false]],
      ["verbose", ["verbose", "functions-only", true]],
      ["objectsOnly", ["verbose", "objects-only", true]],
      ["unstableOnly", ["verbose", "unstable-only", true]],
      ["all", ["verbose", "all", true]],
      ["normal", ["normal", "all", true]],
      ["off", ["normal", "all", false]],
      ["on", ["normal", "all", true]],
      ["unstableOnly", ["normal", "unstable-only", true]],
      ["reset", ["normal", "all", true]],
    ] as const) {
      cli.deps[command]();
      expect(now(), command).toEqual(state);
    }
    expect(print).toHaveBeenLastCalledWith("[debugsy] Render tracking on · level normal · filter all");
    // The app's own settings aren't the console's to reset
    expect(getDepsControl().excludedComponents).toEqual(["Clock"]);
  });

  it("say what is missing without /react, and still turn tracking on and off", () => {
    const print = vi.fn();
    const cli = createDebugsyCli({ print });
    cli.deps.quiet();
    expect(print).toHaveBeenCalledWith(expect.stringContaining("@n-uf/debugsy/react"));
    expect(dsy.isEnabled("perf:renders")).toBe(false);
    cli.deps.on();
    expect(dsy.isEnabled("perf:renders")).toBe(true);
    cli.deps.off();
    expect(dsy.isEnabled("perf:renders")).toBe(false);
  });

  it("stop everything and start it again", () => {
    const cli = createDebugsyCli({ print: vi.fn() });
    cli.stop();
    dsy.log("system:errors", "error", "unheard");
    expect(cli.status.summary()).toMatchObject({ stopped: true, events: 0, points: ["system:*"] });
    cli.resume();
    dsy.log("system:errors", "error", "heard");
    expect(dsy.getSnapshot().events).toMatchObject([{ message: "heard" }]);
  });

  it("list only commands there are", () => {
    const print = vi.spyOn(console, "log").mockImplementation(() => {});
    const installed = installDebugsyCli(undefined, { deps });
    installed.help();
    const named = [...(print.mock.calls[0]![0] as string).matchAll(/debugsy((?:\.\w+)+)\(/g)].map(([, path]) => path!.slice(1).split("."));
    expect(named.length).toBeGreaterThan(15);
    for (const path of named) {
      const command = path.reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], installed);
      expect(command, path.join(".")).toBeTypeOf("function");
    }
  });

  it("go next to what is on the console already", () => {
    exposeConsole(true);
    page.debugsy = { ...page.debugsy, mine: 1 };
    const installed = installDebugsyCli();
    expect(page.debugsy).toBe(installed);
    expect(installed).toMatchObject({ mine: 1, enable: dsy.enable, getSnapshot: dsy.getSnapshot });
    expect(dsy).not.toHaveProperty("help");
    installed.enable("auth:*");
    expect(dsy.isEnabled("auth:session")).toBe(true);
    exposeConsole(false);
    expect(page.debugsy).toBeUndefined();
  });

  it("stay off a live site unless they are put there", () => {
    withNodeEnv("production", () => {
      expect(installDebugsyCli().help).toBeTypeOf("function");
      expect(page.debugsy).toBeUndefined();
      const target: { debugsy?: object } = {};
      expect(installDebugsyCli(target)).toBe(target.debugsy);
    });
  });
});
