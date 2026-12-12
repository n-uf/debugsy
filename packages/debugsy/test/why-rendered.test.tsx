import { act, Activity, memo, StrictMode, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import superjson from "superjson";
import type { ChangeRecord } from "../src/debugsy-deps/logic/change-record";
import { ChangeRecorder } from "../src/debugsy-deps/logic/change-recorder";
import { initializationPhase } from "../src/debugsy-deps/logic/change-tracking";
import * as verdicts from "../src/debugsy-deps/logic/value-verdict";
import { useRenderTracker, useWhyDidYouUpdate, type DependencyChangeInfo } from "../src/debugsy-deps/use-deps";
import type { DebugLogEntry } from "../src/debugsy-space/debugsy-constants";
import { getDebugsy } from "../src/debugsy-space/debugsy-space";
import {
  depsSettingsControls,
  getGlobalDebugState,
  initializeDebugSettings,
} from "../src/debugsy-space/debugsy-space-settings";
import { highlightRenders } from "../src/debugsy-highlight/highlight-overlay";

/**
 * What `useWhyDidYouUpdate` logs and labels: every commit is compared with the one right before it, lines are
 * written at most once per `throttleMs`, each changed key says whether its value is equal by content, and a
 * commit that nothing passed in explains says so.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HIGHLIGHT_KEY = Symbol.for("@n-uf/debugsy/highlight");
const LAYER = "[data-debugsy-highlight]";
const THROTTLE = 100;
const nodeEnv = process.env.NODE_ENV;

// The log's notifications compare wall-clock times between tests: only ever move forward
let clock = Date.now();
// Counts are kept per component name: every test uses its own
let nameCounter = 0;
let name: string;
let container: HTMLDivElement;
let root: Root;
let frames: FrameRequestCallback[];

type Deps = Record<string, unknown>;

function Watched(props: { name: string; deps: Deps; onFrequent?: (info: DependencyChangeInfo) => void }) {
  useWhyDidYouUpdate(props.name, props.deps, props.onFrequent);
  return null;
}

/** Skips a render it is handed nothing new for, as a memoized component does */
const Inner = memo(Watched, (a, b) => a.name === b.name && a.deps === b.deps);

function Card(props: { name: string; deps: Deps }) {
  useWhyDidYouUpdate(props.name, props.deps);
  const { highlightRef } = useRenderTracker(props.name, { highlight: true, trackRenders: false, trackMounts: false });
  return <div ref={highlightRef} />;
}

const mount = (ui: ReactNode) => act(() => root.render(ui));
const render = (deps: Deps) => mount(<Watched name={name} deps={deps} />);
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

const logs = (): DebugLogEntry[] => getGlobalDebugState().logs.filter((l) => l.point === "dependencies");
const tagged = (tag: string) => logs().filter((l) => l.tags?.includes(tag));
const records = (tag = "dep-change") => tagged(tag).map((l) => l.data as ChangeRecord);
/** The messages, without the summary lines, the component's name and the frequent mark */
const lines = () =>
  logs()
    .filter((l) => !l.tags?.includes("dep-change"))
    .map((l) => l.message.replace(`[${name}] `, "").replace(" ⚠️ FREQUENT", ""));

const labels = () => {
  const pending = frames;
  frames = [];
  pending.forEach((cb) => cb(0));
  return Array.from(document.querySelectorAll(`${LAYER} span`)).map((s) => (s.textContent ?? "").replace(name, "Card"));
};

const AVOIDABLE =
  "♻️ Avoidable unless its own state or context changed: every changed value is equal by value";
const NO_CHANGE = "🔁 Rendered with no passed value changed: own state, context or its parent";

beforeAll(() => getDebugsy().setConsoleEnabled(false));
afterAll(() => getDebugsy().setConsoleEnabled(true));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime((clock += 60_000));
  name = `Why${++nameCounter}`;
  initializationPhase.isActive = false;
  delete (globalThis as Record<symbol, unknown>)[HIGHLIGHT_KEY];
  localStorage.removeItem("debugsy-highlight-renders");
  document.querySelector(LAYER)?.remove();
  getDebugsy().enable("dependencies");
  depsSettingsControls.setLevel("normal");
  depsSettingsControls.setFilter("all");
  getGlobalDebugState().deps.throttleMs = THROTTLE;
  getGlobalDebugState().logs = [];
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    left: 10, top: 40, width: 120, height: 24, right: 130, bottom: 64, x: 10, y: 40,
  } as DOMRect);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  depsSettingsControls.setLevel("normal");
  depsSettingsControls.setFilter("all");
  getGlobalDebugState().deps.excludedHooks = [];
  getGlobalDebugState().deps.throttleMs = THROTTLE;
  getDebugsy().disable("dependencies");
  act(() => vi.runOnlyPendingTimers());
  getGlobalDebugState().logs = [];
  initializationPhase.isActive = true;
  clock = Math.max(clock, Date.now());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (nodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = nodeEnv;
  vi.useRealTimers();
});

describe("no change is lost (A1)", () => {
  it("writes a change inside the window when the window ends, with no further render", () => {
    render({ a: {}, b: {} });
    const b = {};
    render({ a: { x: 1 }, b });
    advance(40);
    getGlobalDebugState().logs = [];
    render({ a: { x: 2 }, b: { y: 1 } });
    expect(logs()).toHaveLength(0);
    advance(59);
    expect(logs()).toHaveLength(0);
    advance(1);
    expect(records()).toHaveLength(1);
    expect(records()[0]!.changes).toMatchObject({
      a: { from: { x: 1 }, to: { x: 2 } },
      b: { from: {}, to: { y: 1 } },
    });
  });

  it("compares with the commit right before, so a change is blamed on its own commit", () => {
    const [b1, b2] = [{ b: 1 }, { b: 2 }];
    render({ a: 0, b: b1 });
    render({ a: 1, b: b1 }); // written
    advance(50);
    render({ a: 1, b: b2 }); // held, written at 100
    advance(500);
    getGlobalDebugState().logs = [];
    render({ a: 2, b: b2 });
    expect(Object.keys(records()[0]!.changes)).toEqual(["a"]);
  });

  it("joins one key's held changes: first from, last to, and how many renders", () => {
    render({ items: [0] });
    render({ items: [1] });
    for (const n of [2, 3, 4]) {
      advance(10);
      render({ items: [n] });
    }
    getGlobalDebugState().logs = [];
    advance(100);
    expect(lines()).toEqual(["📦 items: object changed (#4) in 3 renders"]);
    expect(records()[0]).toMatchObject({
      component: name,
      renders: 3,
      changes: { items: { from: [1], to: [4], tracking: { count: 4 } } },
    });
  });

  it("counts the renders of the record and of each key apart", () => {
    render({ a: [0], b: [0] });
    render({ a: [1], b: [0] });
    getGlobalDebugState().logs = [];
    const b = [9];
    render({ a: [2], b });
    const a = [3];
    render({ a, b });
    render({ a, b }); // changes nothing: not one of the record's renders
    advance(100);
    expect(records()[0]!.renders).toBe(2);
    expect(lines()).toEqual([
      "📦 a: object changed (#3) in 2 renders",
      "📦 b: object changed (#2)",
      NO_CHANGE,
    ]);
  });

  it("logs 1 → 2 → 1 inside the window as changed in 2 renders", () => {
    depsSettingsControls.setLevel("verbose");
    render({ n: 0 });
    render({ n: 1 });
    getGlobalDebugState().logs = [];
    render({ n: 2 });
    render({ n: 1 });
    advance(100);
    expect(records()[0]).toMatchObject({ renders: 2, changes: { n: { from: 1, to: 1, verdict: "different" } } });
    expect(lines()).toEqual(["🔧 n: number → number (#3) in 2 renders"]);

    // At Normal a primitive has no line of its own, but the summary says it
    depsSettingsControls.setLevel("normal");
    advance(500);
    getGlobalDebugState().logs = [];
    render({ n: 2 });
    render({ n: 1 });
    render({ n: 2 });
    advance(100);
    expect(lines()).toEqual([]);
    expect(records().map((r) => r.renders)).toEqual([1, 2]);
  });

  it("starts a new window at each write, its end included", () => {
    render({ a: [0] });
    render({ a: [1] }); // 0 ms: written
    advance(60);
    render({ a: [2] }); // held to 100
    advance(40); // written by the timer: the window now ends at 200
    expect(records()).toHaveLength(2);
    vi.setSystemTime(Date.now() + 100); // exactly the window's end
    render({ a: [3] });
    expect(records()).toHaveLength(2);
    advance(0);
    expect(records()).toHaveLength(3);
    advance(101);
    render({ a: [4] }); // past the window: at the commit
    expect(records()).toHaveLength(4);
  });

  it("takes held changes along when the timer is late", () => {
    render({ a: [0] });
    render({ a: [1] });
    render({ a: [2] });
    vi.setSystemTime(Date.now() + 150); // the main thread was busy: no timer ran
    render({ a: [3] });
    expect(records().map((r) => r.renders)).toEqual([1, 2]);
    advance(500);
    expect(records()).toHaveLength(2);
  });

  it("writes every commit on its own and starts no timer with throttleMs 0", () => {
    getGlobalDebugState().deps.throttleMs = 0;
    render({ a: [0] });
    // Other timers run too: the log's own notification and the start-up phase
    const timers = vi.spyOn(globalThis, "setTimeout");
    const writes = () => timers.mock.calls.filter(([run]) => /\bwrite\b/.test(String(run))).length;
    render({ a: [1] });
    render({ a: [2] });
    render({ a: [3] });
    expect(records().map((r) => r.renders)).toEqual([1, 1, 1]);
    expect(writes()).toBe(0);
    // With a window there is one, so the count above looks for the right thing
    getGlobalDebugState().deps.throttleMs = THROTTLE;
    render({ a: [4] });
    render({ a: [5] });
    expect(writes()).toBe(1);
  });

  it("writes what is held when an <Activity> hides it, and showing it again is no commit of its own", () => {
    depsSettingsControls.setLevel("verbose");
    const show = (visible: boolean, deps: Deps) =>
      mount(
        <Activity mode={visible ? "visible" : "hidden"}>
          <Inner name={name} deps={deps} />
        </Activity>
      );
    const held = { a: [2] };
    show(true, { a: [0] });
    show(true, { a: [1] });
    show(true, held);
    expect(records()).toHaveLength(1);
    show(false, held);
    expect(records()).toHaveLength(2);
    getGlobalDebugState().logs = [];
    show(true, held);
    advance(500);
    expect(logs()).toHaveLength(0);
  });

  it("writes what is held under the name it was held for", () => {
    const other = `${name}B`;
    render({ a: [0] });
    render({ a: [1] });
    render({ a: [2] });
    mount(<Watched name={other} deps={{ a: [3] }} />);
    advance(500);
    expect(records().map((r) => [r.component, r.changes.a!.to])).toEqual([
      [name, [1]],
      [name, [2]],
      [other, [3]],
    ]);
  });

  it("writes held changes at once on unmount, and only once", () => {
    render({ a: [0] });
    render({ a: [1] });
    render({ a: [2] });
    expect(records()).toHaveLength(1);
    mount(null);
    expect(records()).toHaveLength(2);
    advance(500);
    expect(records()).toHaveLength(2);
  });

  it("drops held changes when the point is switched off, even if it is on again before the window ends", () => {
    render({ a: [0] });
    render({ a: [1] });
    render({ a: [2] });
    getDebugsy().disable("dependencies");
    advance(50);
    getDebugsy().enable("dependencies");
    advance(500);
    expect(records()).toHaveLength(1);
    // The first commit after switching on is a baseline
    render({ a: [3] });
    advance(500);
    expect(records()).toHaveLength(1);
    render({ a: [4] });
    expect(records()[1]!.changes.a).toMatchObject({ from: [3], to: [4] });
  });

  it.each([
    ["disable and enable", () => (getDebugsy().disable("dependencies"), getDebugsy().enable("dependencies"))],
    ["toggle twice", () => (getDebugsy().toggle("dependencies"), getDebugsy().toggle("dependencies"))],
    ["disableAll and enable", () => (getDebugsy().disableAll(), getDebugsy().enable("dependencies"))],
    ["the deps switch", () => (depsSettingsControls.setEnabled(false), depsSettingsControls.setEnabled(true))],
    [
      "a saved configuration read again",
      () => {
        localStorage.setItem("surface-debug-config", superjson.stringify({ enabled: ["session"] }));
        initializeDebugSettings();
        localStorage.removeItem("surface-debug-config");
        getDebugsy().enable("dependencies");
      },
    ],
  ])("drops held changes switched off and on again in one tick: %s", (_, offAndOn) => {
    render({ a: [0] });
    render({ a: [1] });
    render({ a: [2] });
    offAndOn();
    advance(500);
    expect(records()).toHaveLength(1);
    // And the next commit is a baseline
    offAndOn();
    render({ a: [3] });
    advance(500);
    expect(records()).toHaveLength(1);
  });

  it("keeps held changes when another point is switched, or this one is switched on again", () => {
    render({ a: [0] });
    render({ a: [1] });
    render({ a: [2] });
    getDebugsy().disable("performance");
    getDebugsy().enable("dependencies");
    advance(500);
    expect(records()).toHaveLength(2);
  });

  it("sees the point switched in a second copy of debugsy, whose settings the page now uses", async () => {
    const page = globalThis as Record<symbol, unknown>;
    const space = Symbol.for("@n-uf/debugsy");
    const first = page[space];
    try {
      vi.resetModules();
      const copy = (await import("../src/debugsy-space/debugsy-space")).getDebugsy();
      expect(page[space]).not.toBe(first);
      copy.setConsoleEnabled(false);
      copy.enable("dependencies");
      const written = () =>
        (copy.getDebugState() as { logs: DebugLogEntry[] }).logs.filter((l) => l.tags?.includes("dep-change"));
      render({ a: [0] });
      render({ a: [1] });
      render({ a: [2] });
      expect(written()).toHaveLength(1);
      copy.disable("dependencies");
      advance(50); // the second copy has told its own subscribers by now
      copy.enable("dependencies");
      advance(500);
      expect(written()).toHaveLength(1);
      copy.disable("dependencies");
    } finally {
      page[space] = first;
    }
  });

  it("clears the timer when it drops, and keeps no props while the label and the point are off", () => {
    const recorder = new ChangeRecorder();
    const set = vi.spyOn(globalThis, "setTimeout");
    const clear = vi.spyOn(globalThis, "clearTimeout");
    const last = { a: [2] };
    recorder.commit(name, { a: [0] });
    recorder.commit(name, { a: [1] });
    recorder.commit(name, last);
    const at = set.mock.calls.findIndex(([run]) => /\bwrite\b/.test(String(run)));
    const timer: unknown = set.mock.results[at]!.value;
    expect(clear).not.toHaveBeenCalledWith(timer);
    expect(Object.values(recorder)).toContain(last);

    highlightRenders(false);
    getDebugsy().disable("dependencies");
    const off = { a: [3] };
    recorder.commit(name, off);
    expect(clear).toHaveBeenCalledWith(timer);
    expect(Object.values(recorder)).not.toContain(last);
    expect(Object.values(recorder)).not.toContain(off);
  });

  it("drops held changes on unmount when the point is off", () => {
    render({ a: [0] });
    render({ a: [1] });
    render({ a: [2] });
    getDebugsy().disable("dependencies");
    mount(null);
    getDebugsy().enable("dependencies");
    advance(500);
    expect(records()).toHaveLength(1);
  });

  it("calls onFrequentChanges at a commit, at most once per window, never from the timer", () => {
    const onFrequent = vi.fn<(info: DependencyChangeInfo) => void>();
    const renderWith = (deps: Deps) => mount(<Watched name={name} deps={deps} onFrequent={onFrequent} />);
    renderWith({ a: [0] });
    renderWith({ a: [1] });
    renderWith({ a: [2] }); // frequent
    renderWith({ a: [3] });
    expect(onFrequent).toHaveBeenCalledTimes(1);
    expect(onFrequent.mock.calls[0]![0]).toMatchObject({ hasFrequentChanges: true, frequentChangeTypes: ["object"] });
    advance(500);
    expect(onFrequent).toHaveBeenCalledTimes(1);
    renderWith({ a: [4] });
    expect(onFrequent).toHaveBeenCalledTimes(2);
  });
});

describe("changed means Object.is (A2)", () => {
  it("doesn't call NaN changed, and does call 0 → -0", () => {
    render({ n: NaN, z: 0 });
    render({ n: NaN, z: -0 });
    expect(Object.keys(records()[0]!.changes)).toEqual(["z"]);
  });

  it("counts a missing key as undefined", () => {
    render({ a: undefined, b: 1 });
    render({ b: 1 });
    expect(records()).toHaveLength(0);
    advance(500);
    render({});
    expect(records()[0]!.changes).toMatchObject({ b: { from: 1, to: undefined } });
  });
});

describe("equal by value (A3)", () => {
  it("says so on the key's line, in the record, and in a line of its own when every key is", () => {
    render({ items: [{ id: 1 }], style: { gap: 1 } });
    render({ items: [{ id: 1 }], style: { gap: 1 } });
    expect(lines()).toEqual([
      "📦 items: object changed (#1), same value",
      "📦 style: object changed (#1), same value",
      AVOIDABLE,
    ]);
    expect(records()[0]!.changes).toMatchObject({ items: { verdict: "same" }, style: { verdict: "same" } });
    expect(tagged("avoidable")[0]!.level).toBe("info");
  });

  it("has no avoidable line when one key isn't the same", () => {
    render({ items: [1], onClick: () => {} });
    render({ items: [1], onClick: () => {} });
    expect(tagged("avoidable")).toHaveLength(0);
    advance(500);
    render({ items: new Array(100_000).fill(0), onClick: 1 });
    advance(500);
    getGlobalDebugState().logs = [];
    render({ items: new Array(100_000).fill(0), onClick: 1 });
    expect(records()[0]!.changes.items!.verdict).toBe("unknown");
    expect(lines()).toEqual(["📦 items: object changed (#3)"]);
  });

  it("calls joined changes the same only if each one was", () => {
    render({ a: [1], b: [1] });
    render({ a: [1], b: [1] });
    getGlobalDebugState().logs = [];
    render({ a: [1], b: [2] });
    render({ a: [1], b: [1] }); // b is back to an equal value, through a different one
    advance(100);
    expect(lines()).toEqual([
      "📦 a: object changed (#3) in 2 renders, same value",
      "📦 b: object changed (#3) in 2 renders",
    ]);
    expect(records()[0]!.changes).toMatchObject({ a: { verdict: "same" }, b: { verdict: "different" } });
  });

  it("has the avoidable line at Normal and up, with the filter at All, once per batch", () => {
    const run = () => {
      advance(500);
      getGlobalDebugState().logs = [];
      render({ a: [1] });
      render({ a: [1] });
      render({ a: [1] });
      advance(100);
      return tagged("avoidable").length;
    };
    render({ a: [1] });
    expect(run()).toBe(2); // the first commit's batch and the held one
    depsSettingsControls.setLevel("quiet");
    expect(run()).toBe(0);
    depsSettingsControls.setLevel("silent");
    expect(run()).toBe(0);
    depsSettingsControls.setLevel("normal");
    depsSettingsControls.setFilter("objects-only");
    expect(run()).toBe(0);
  });

  it("compares once per commit for the label and the log, and not at all when neither uses it", () => {
    const compare = vi.spyOn(verdicts, "valueVerdict");
    mount(<Card name={name} deps={{ a: [1] }} />);
    mount(<Card name={name} deps={{ a: [1] }} />);
    expect(compare).toHaveBeenCalledTimes(1);

    compare.mockClear();
    depsSettingsControls.setLevel("silent");
    render({ a: [2] });
    render({ a: [3] });
    expect(compare).not.toHaveBeenCalled();
  });

  it("marks same values in the label and keeps the key limit", () => {
    mount(<Card name={name} deps={{ items: [1], onClick: () => {} }} />);
    labels();
    mount(<Card name={name} deps={{ items: [1], onClick: () => {} }} />);
    expect(labels()).toEqual(["Card ×2 · items (same value), onClick"]);

    mount(<Card name={name} deps={{ a: [1], b: 1, c: 1, d: 1, e: 1, f: 1 }} />);
    labels();
    mount(<Card name={name} deps={{ a: [1], b: 2, c: 2, d: 2, e: 2, f: 2 }} />);
    expect(labels()).toEqual(["Card ×4 · a (same value), b, c, d +2"]);
  });

  it("labels with the log off too, and one name's key is the same only if it is in every instance", () => {
    getDebugsy().disable("dependencies");
    const Pair = (props: { a: unknown; b: unknown }) => (
      <>
        <Card name={name} deps={{ v: props.a }} />
        <Card name={name} deps={{ v: props.b }} />
      </>
    );
    mount(<Pair a={[1]} b={[1]} />);
    labels();
    mount(<Pair a={[1]} b={[1]} />);
    expect(labels()).toEqual(["Card ×2 · v (same value)", "Card ×2 · v (same value)"]);
    mount(<Pair a={[1]} b={[2]} />);
    expect(labels()).toEqual(["Card ×3 · v", "Card ×3 · v"]);
    // Whichever instance commits last: the first one's difference isn't forgotten
    mount(<Pair a={[3]} b={[2]} />);
    expect(labels()).toEqual(["Card ×4 · v", "Card ×4 · v"]);
    expect(logs()).toHaveLength(0);
  });

  it("doesn't mark a key one instance left past its label limit, whatever another says of it", () => {
    // In one instance `z` is the fifth changed key, so nothing compared it there; in the other it is equal
    const Many = (props: { n: number; z: unknown }) => (
      <Card name={name} deps={{ a: props.n, b: props.n, c: props.n, d: props.n, z: props.z }} />
    );
    const Both = (props: { manyFirst: boolean; n: number }) => {
      const many = <Many key="many" n={props.n} z={[props.n]} />;
      const one = <Card key="one" name={name} deps={{ z: [0] }} />;
      return props.manyFirst ? [many, one] : [one, many];
    };
    for (const manyFirst of [true, false]) {
      mount(<Both key={String(manyFirst)} manyFirst={manyFirst} n={1} />);
      labels();
      mount(<Both key={String(manyFirst)} manyFirst={manyFirst} n={2} />);
      for (const label of labels()) expect(label).not.toContain("same value");
    }
  });

  it("has no avoidable line with another filter, though every key it kept is the same", () => {
    depsSettingsControls.setFilter("objects-only");
    render({ items: [1], n: 1 });
    render({ items: [1], n: 2 }); // the filter drops n, the change that did matter
    expect(lines()).toEqual(["📦 items: object changed (#1), same value"]);
  });

  it("looks at a value with a huge object in it once, then leaves the prop alone until the next baseline", () => {
    const keys = Array.from({ length: 5000 }, (_, i) => `k${i}`);
    let enumerated = 0;
    const huge = () => new Proxy(Object.fromEntries(keys.map((k) => [k, 0])), {
      ownKeys: (t) => (enumerated++, Reflect.ownKeys(t)),
    });
    const verdictsOf = () => records().map((r) => Object.values(r.changes).map((c) => c.verdict));
    const step = () => {
      render({ map: huge(), items: [1] });
      advance(500);
    };
    step();
    for (let i = 0; i < 4; i++) step();
    expect(enumerated).toBe(2); // each side, once
    // The other props are still compared
    expect(verdictsOf()).toEqual(Array(4).fill(["unknown", "same"]));

    getDebugsy().disable("dependencies");
    getDebugsy().enable("dependencies");
    step(); // the baseline
    step();
    expect(enumerated).toBe(4);
  });
});

describe("nothing passed in changed (A4)", () => {
  function Stateful(props: { name: string; deps: Deps }) {
    const [count, bump] = useState(0);
    useWhyDidYouUpdate(props.name, props.deps);
    const { highlightRef } = useRenderTracker(props.name, { highlight: true, trackRenders: false, trackMounts: false });
    return (
      <button ref={highlightRef} onClick={() => bump(count + 1)}>
        {count}
      </button>
    );
  }
  const poke = () => act(() => container.querySelector("button")!.click());

  it("names the three possible causes in the label and the log", () => {
    mount(<Stateful name={name} deps={{ a: 1 }} />);
    expect(labels()).toEqual(["Card ×1"]);
    poke();
    expect(labels()).toEqual(["Card ×2 · own state, context or parent"]);
    expect(lines()).toEqual([NO_CHANGE]);
    expect(tagged("no-prop-change")[0]!.level).toBe("info");
    expect(records("no-prop-change")).toEqual([{ component: name, renders: 1, changes: {} }]);
  });

  it("logs the first of a run at Normal; a changed key ends the run", () => {
    const deps = { a: 1 };
    render(deps);
    for (let i = 0; i < 4; i++) {
      render({ ...deps });
      advance(500);
    }
    expect(tagged("no-prop-change")).toHaveLength(1);
    render({ a: 2 });
    advance(500);
    render({ a: 2 });
    render({ a: 2 });
    advance(500);
    expect(records("no-prop-change").map((r) => r.renders)).toEqual([1, 1]);
  });

  it("logs every one at Verbose, at most one line per window, saying how many it stands for", () => {
    depsSettingsControls.setLevel("verbose");
    render({ a: 1 });
    render({ a: 1 });
    render({ a: 1 });
    render({ a: 1 });
    render({ a: 1 });
    expect(lines()).toEqual([NO_CHANGE]);
    advance(100);
    expect(lines()).toEqual([NO_CHANGE, `${NO_CHANGE} in 3 renders`]);
    expect(records("no-prop-change")[1]!.renders).toBe(3);
  });

  it("shares one window with the changes: a batch with both writes both", () => {
    depsSettingsControls.setLevel("verbose");
    render({ a: [1] });
    render({ a: [2] });
    getGlobalDebugState().logs = [];
    const a = [3];
    render({ a });
    render({ a });
    expect(logs()).toHaveLength(0);
    advance(100);
    expect(lines()).toEqual(["📦 a: object changed (#2)", NO_CHANGE]);
  });

  it("says nothing at Quiet and Silent, nor with another filter; the label doesn't follow the filter", () => {
    const run = () => {
      advance(500);
      getGlobalDebugState().logs = [];
      mount(<Card name={name} deps={{ a: {} }} />);
      advance(500);
      const deps = { a: 1 };
      mount(<Card name={name} deps={deps} />);
      advance(500);
      labels();
      mount(<Card name={name} deps={{ ...deps }} />);
      advance(500);
      expect(labels()[0]).toContain("· own state, context or parent");
      return tagged("no-prop-change").length;
    };
    expect(run()).toBe(1);
    depsSettingsControls.setLevel("quiet");
    expect(run()).toBe(0);
    depsSettingsControls.setLevel("silent");
    expect(run()).toBe(0);
    depsSettingsControls.setLevel("verbose");
    depsSettingsControls.setFilter("stable-only");
    expect(run()).toBe(0);
    depsSettingsControls.setFilter("all");
    getGlobalDebugState().deps.excludedHooks = [name];
    expect(run()).toBe(0);
  });

  it("says nothing for Strict Mode's second effect run, nor for an object with no keys", () => {
    depsSettingsControls.setLevel("verbose");
    mount(
      <StrictMode>
        <Card name={name} deps={{ a: 1 }} />
      </StrictMode>
    );
    advance(500);
    expect(logs()).toHaveLength(0);
    expect(labels()).toEqual(["Card ×1"]);

    mount(<Card name={name} deps={{}} />);
    labels();
    mount(<Card name={name} deps={{}} />);
    advance(500);
    expect(logs()).toHaveLength(0);
    expect(labels()).toEqual(["Card ×2"]);
  });

  it("doesn't explain a first mount with another instance's render", () => {
    const List = (props: { second: boolean }) => (
      <>
        <Card name={name} deps={{ v: 7 }} />
        {props.second && <Card name={name} deps={{ v: 8 }} />}
      </>
    );
    mount(<List second={false} />);
    labels();
    mount(<List second />);
    expect(labels()).toEqual(["Card ×2 · own state, context or parent", "Card ×1"]);
  });

  it("lets another instance's changed keys win the label", () => {
    const Pair = (props: { a: number }) => (
      <>
        <Card name={name} deps={{ v: 7 }} />
        <Card name={name} deps={{ v: props.a }} />
      </>
    );
    mount(<Pair a={1} />);
    labels();
    mount(<Pair a={2} />);
    expect(labels()).toEqual(["Card ×2 · v", "Card ×2 · v"]);
    // The frame after starts clean
    mount(<Pair a={2} />);
    expect(labels()).toEqual(["Card ×3 · own state, context or parent", "Card ×3 · own state, context or parent"]);
  });
});

describe("off and production", () => {
  it("keeps no props when neither the label nor the point is on", () => {
    getDebugsy().disable("dependencies");
    localStorage.setItem("debugsy-highlight-renders", "0");
    const touched = vi.fn();
    const deps = new Proxy({ a: 1 } as Deps, { ownKeys: (t) => (touched(), Reflect.ownKeys(t)) });
    render(deps);
    render(deps);
    expect(touched).not.toHaveBeenCalled();
  });

  /** The hooks as a production build has them, with their own debug space */
  async function production() {
    vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const hooks = await import("../src/debugsy-deps/use-deps");
    const tracking = await import("../src/debugsy-deps/logic/change-tracking");
    const { getDebugsy: getSpace } = await import("../src/debugsy-space/debugsy-space");
    tracking.initializationPhase.isActive = false;
    function Prod(props: { deps: Deps }) {
      hooks.useWhyDidYouUpdate(name, props.deps);
      const { highlightRef } = hooks.useRenderTracker(name, { highlight: true, trackRenders: false, trackMounts: false });
      return <div ref={highlightRef} />;
    }
    const messages = () =>
      (getSpace().getDebugState() as { logs: DebugLogEntry[] }).logs
        .map((l) => l.message)
        .filter((m) => m.includes(`[${name}] `))
        .map((m) => m.replace(`[${name}] `, "").replace(" ⚠️ FREQUENT", ""));
    return { Prod, space: getSpace(), messages };
  }

  it("logs in a production build while the point is on, held changes included, with no label", async () => {
    const { Prod, space, messages } = await production();
    space.enable("dependencies");
    mount(<Prod deps={{ a: [1] }} />);
    mount(<Prod deps={{ a: [1] }} />);
    const a = [2];
    mount(<Prod deps={{ a }} />);
    mount(<Prod deps={{ a }} />);
    advance(500);
    expect(messages()).toEqual([
      "🔄 Dependencies changed:",
      "📦 a: object changed (#1), same value",
      AVOIDABLE,
      "🔄 Dependencies changed:",
      "📦 a: object changed (#2)",
      NO_CHANGE,
    ]);
    expect(frames).toHaveLength(0);
    expect(document.querySelector(LAYER)).toBeNull();
    space.disable("dependencies");
  });

  it("keeps and compares nothing in a production build while the point is off", async () => {
    const { Prod, space, messages } = await production();
    space.disable("dependencies");
    const touched = vi.fn();
    const deps = () => new Proxy({ a: [1] } as Deps, { ownKeys: (t) => (touched(), Reflect.ownKeys(t)) });
    mount(<Prod deps={deps()} />);
    mount(<Prod deps={deps()} />);
    expect(touched).not.toHaveBeenCalled();
    // So the first commit after switching on has nothing to compare with
    space.enable("dependencies");
    mount(<Prod deps={{ a: [3] }} />);
    advance(500);
    expect(messages()).toEqual([]);
    space.disable("dependencies");
  });
});
