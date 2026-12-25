/**
 * Diagnostics and trace replay: the effect tracker, fan-out grouping, hydration capture, a `.debugsy.json` file in the
 * panel, the batch sink, Esc on the dependency settings, and a popover over a scrolled rail.
 */
import { act, type ReactElement, StrictMode } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBatchSink, hydrationCollector, type HydrationMismatch } from "../collectors";
import { configureDebugsy, defineModule, dsy } from "../index";
import * as noopCollectors from "../noop-collectors";
import * as noopReact from "../noop-react";
import { DebugsyPanel, type DebugsyPanelProps } from "../panel-live";
import {
  configureDeps,
  type EffectTrackerOptions,
  fanoutsIn as publicFanoutsIn,
  resetDepsControl,
  useEffectTracker,
} from "../react";
import { fanoutsIn as agentFanoutsIn } from "../src/agent/analysis";
import { computeChangeVerdict } from "../src/core-ext/verdict";
import { fanoutsIn } from "../src/inspect/fanout";
import { groupEvents } from "../src/inspect/groups";
import { plainOf } from "../src/inspect/text";
import { currentStore } from "../src/kernel/page";
import { emit } from "../src/kernel/store";
import type { DebugEvent } from "../src/kernel/types";
import { BUILT_INS } from "../src/panel/built-ins";
import { MAX_TRACE_BYTES, MAX_TRACE_EVENTS, parseReplay } from "../src/panel/plugins/replay";
import { fetchPlugin } from "../src/panel/registry";
import { freshPage, settled, withNodeEnv } from "./helpers";

// The panel's parts are here already: how they come is R22's to test
beforeAll(async () => void (await Promise.all(BUILT_INS.map(fetchPlugin))));

// The real one, counted
vi.mock("../src/core-ext/verdict", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/core-ext/verdict")>();
  return { ...real, computeChangeVerdict: vi.fn(real.computeChangeVerdict) };
});

const shadow = (): ShadowRoot => document.querySelector<HTMLElement>("debugsy-host")!.shadowRoot!;
const dock = (): string | undefined => document.querySelector<HTMLElement>("debugsy-host")?.dataset.dock;
const find = (selector: string): HTMLElement | null => shadow().querySelector<HTMLElement>(selector);
const all = (selector: string): HTMLElement[] => [...shadow().querySelectorAll<HTMLElement>(selector)];
const text = (selector: string): string => find(selector)?.textContent ?? "";
const nameOf = (el: Element): string => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
const word = (name: string | RegExp, where = ".dbg-chassis"): HTMLButtonElement => {
  const found = [...find(where)!.querySelectorAll("button")].find((b) => (typeof name === "string" ? nameOf(b) === name : name.test(nameOf(b))));
  if (!found) throw new Error(`No word "${String(name)}" in ${where}`);
  return found;
};
const messages = (): string[] => all(".dbg-log-msg").map((el) => el.getAttribute("title") ?? "");

const wait = (ms: number): Promise<void> => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
/** A frame, and the zero-length exit animations of reduced motion */
const frame = (): Promise<void> => wait(40);
const click = async (target: Element): Promise<void> => {
  await act(async () => void target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: 1 })));
  await frame();
};
const press = async (key: string, target: EventTarget): Promise<void> => {
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true })));
  await frame();
};

let root: Root;
const render = async (node: ReactElement): Promise<void> => {
  await act(async () => root.render(node));
  await frame();
};
const show = (props: DebugsyPanelProps = {}): Promise<void> => render(<DebugsyPanel {...props} />);

beforeEach(() => {
  freshPage();
  resetDepsControl();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query.includes("reduced-motion")
      ? ({ matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList)
      : matchMedia(query),
  );
  configureDebugsy({ persistKey: false });
  defineModule("auth", { label: "Auth", points: { session: { label: "Session" }, refresh: { label: "Refresh" } } });
  dsy.enable("auth:*");
  dsy.enable("perf:renders");
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  // First: what follows waits on real timers
  vi.useRealTimers();
  await render(<main />);
  await act(async () => root.unmount());
  document.body.replaceChildren();
  void document.activeElement;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// =============================================================================
// useEffectTracker
// =============================================================================

function Probe({ deps, options }: { readonly deps?: readonly unknown[]; readonly options?: EffectTrackerOptions }): null {
  useEffectTracker("Card", deps, options);
  return null;
}

const effects = (): DebugEvent[] => dsy.getSnapshot().events.filter((event) => event.tags?.includes("effect"));
const dataOf = (event: DebugEvent): { mounts: number; reruns: number; cleanups: number; deps: Record<string, unknown> } =>
  plainOf(event.data!) as ReturnType<typeof dataOf>;

describe("R17: useEffectTracker", () => {
  it("counts mounts, re-runs and cleanups, and names what changed and whether it was only made anew", async () => {
    const options = { depNames: ["filters", "onDone"] };
    const done = (): void => {};
    await render(<Probe deps={[{ a: 1 }, done]} options={options} />);
    expect(effects().map((event) => [event.kind, event.point, event.message])).toEqual([["log", "perf:renders", "Card: effect mounted"]]);
    const same = [{ a: 1 }, done] as const;
    await render(<Probe deps={[...same]} options={options} />);
    // `filters` is another object with the same content
    const recreated = effects().at(-1)!;
    expect([recreated.level, recreated.message, recreated.tags]).toEqual([
      "info", "Card: effect ran again, filters equal-recreated", ["effect", "recreated"],
    ]);
    await render(<Probe deps={[same[0], () => {}]} options={options} />);
    // `filters` is the very same object this time: only the callback is new
    expect(effects().at(-1)!.message).toBe("Card: effect ran again, onDone fn-recreated");
    await render(<Probe deps={[{ a: 2, b: 1 }, done]} options={options} />);
    const changed = effects().at(-1)!;
    expect([changed.level, changed.message]).toEqual(["debug", "Card: effect ran again, filters value-changed (+1 ~1), onDone fn-recreated"]);
    expect(dataOf(changed)).toMatchObject({ mounts: 1, reruns: 3, cleanups: 3 });
    await render(<main />);
    await settled();
    const gone = effects().at(-1)!;
    expect(gone.message).toBe("Card: effect cleaned up on unmount");
    expect(dataOf(gone)).toMatchObject({ mounts: 1, reruns: 3, cleanups: 4 });
    // Plain log lines: none of them is a commit
    expect(groupEvents(dsy.getSnapshot().events).renders).toEqual([]);
  });

  it("takes Strict Mode's second run for no run at all, and runs with every commit where there is no list", async () => {
    await render(<StrictMode><Probe /></StrictMode>);
    await settled();
    expect(effects().map(({ message }) => message)).toEqual(["Card: effect mounted"]);
    await render(<StrictMode><Probe /></StrictMode>);
    await settled();
    expect(effects().at(-1)!.message).toBe("Card: effect ran again, no dependency changed");
    expect(dataOf(effects().at(-1)!)).toMatchObject({ mounts: 1, reruns: 1, cleanups: 1 });
  });

  it("warns once per burst of a looping effect", async () => {
    const options = { burstLimit: 3, burstWindowMs: 10_000 };
    for (let n = 0; n < 7; n++) await render(<Probe deps={[n]} options={options} />);
    const warnings = effects().filter(({ level }) => level === "warn");
    expect(warnings).toHaveLength(2);
    expect(warnings[0]!.message).toBe("Card: effect loops, 3 runs within 10000 ms, dep[0] value-changed");
  });

  it("redacts a dependency under a secret's name, and says nothing where the point or the component is off", async () => {
    await render(<Probe deps={["first-value"]} options={{ depNames: ["token"] }} />);
    await render(<Probe deps={["second-value"]} options={{ depNames: ["token"] }} />);
    expect(JSON.stringify(effects())).not.toMatch(/first-value|second-value/);
    dsy.clear();
    configureDeps({ excludedComponents: ["Card"] });
    await render(<Probe deps={["third"]} />);
    configureDeps({ excludedComponents: [] });
    dsy.disable("perf:renders");
    await render(<Probe deps={["fourth"]} />);
    expect(effects()).toEqual([]);
  });

  it("compares nothing while the point is off, and still knows the last list when it is on again", async () => {
    const options = { depNames: ["filters"] };
    await render(<Probe deps={["a"]} options={options} />);
    dsy.disable("perf:renders");
    vi.mocked(computeChangeVerdict).mockClear();
    await render(<Probe deps={["b"]} options={options} />);
    await render(<Probe deps={["c"]} options={options} />);
    expect(computeChangeVerdict).not.toHaveBeenCalled();
    dsy.enable("perf:renders");
    await render(<Probe deps={["d"]} options={options} />);
    expect(computeChangeVerdict).toHaveBeenCalledTimes(1);
    expect(dataOf(effects().at(-1)!)).toMatchObject({ reruns: 3, deps: { filters: { verdict: "value-changed", from: "c", to: "d" } } });
  });

  it("has a stub with nothing behind it", () => {
    expect(noopReact.useEffectTracker("Card", [])).toBeUndefined();
  });
});

// =============================================================================
// Fan-out
// =============================================================================

const rendered = (component: string, monoMs: number, keys: string[] = [], more: object = {}): DebugEvent =>
  ({
    kind: "render", seq: Math.round(monoMs * 10), ts: 0, monoMs, point: "perf:renders", level: "debug", message: component, component,
    changes: keys.map((key) => ({ key, verdict: "value-changed" })), ...more,
  }) as DebugEvent;

describe("R17: fan-out", () => {
  it("groups three or more components within 2 ms, and names what two or more of them share", () => {
    const events = [
      rendered("Header", 100, ["theme", "title"]),
      rendered("Nav", 100.5, ["theme"]),
      rendered("Footer", 102, ["theme", "title"]),
      // Past the window of the first, and only two
      rendered("Header", 102.1),
      rendered("Nav", 103),
      // Three lines of two components are no fan-out
      rendered("Row", 200),
      rendered("Row", 200.1),
      rendered("List", 200.2),
    ];
    expect(fanoutsIn(events)).toEqual([
      { seq: 1000, lastSeq: 1020, components: ["Header", "Nav", "Footer"], sharedKeys: ["theme", "title"] },
    ]);
    expect(agentFanoutsIn(events)).toEqual(fanoutsIn(events));
  });

  it("closes a tick where the clock steps back, as between the runs in a replayed trace", () => {
    expect(fanoutsIn([rendered("A", 500), rendered("B", 500.5), rendered("C", 10), rendered("D", 10.5)])).toEqual([]);
    expect(fanoutsIn([rendered("A", 500), rendered("B", 10), rendered("C", 10.5), rendered("D", 11)])).toEqual([
      { seq: 100, lastSeq: 110, components: ["B", "C", "D"], sharedKeys: [] },
    ]);
  });

  it("is public in `/react`, with a stub that finds none", () => {
    expect(publicFanoutsIn).toBe(fanoutsIn);
    expect(noopReact.fanoutsIn([rendered("A", 1), rendered("B", 1), rendered("C", 1)])).toEqual([]);
  });

  it("counts no warning and no mount", () => {
    expect(
      fanoutsIn([rendered("A", 1), rendered("B", 1), rendered("C", 1, [], { level: "warn" }), rendered("D", 1, [], { phase: "mount" })]),
    ).toEqual([]);
  });

  it("is told in the Renders view", async () => {
    await show({ defaultMode: "full" });
    for (const [component, monoMs] of [["Header", 10], ["Nav", 10.4], ["Footer", 11]] as const) {
      const { seq: _seq, ts: _ts, ...event } = rendered(component, monoMs, ["theme"]);
      emit(currentStore(), event);
    }
    await frame();
    await click(word("Renders", ".dbg-views"));
    expect(text(".dbg-fanout")).toBe("Fan-out: 3 components in 1 tick · shared: theme · Header, Nav, Footer");
    await click(word("Errors", ".dbg-views"));
    expect(find(".dbg-fanout")).toBeNull();
  });
});

// =============================================================================
// Hydration
// =============================================================================

const hydrations = (): DebugEvent[] => dsy.getSnapshot().events.filter((event) => event.tags?.includes("hydration"));
const REACT_18_TEXT = 'Warning: Text content did not match. Server: "%s" Client: "%s"%s';
const REACT_19_ATTRIBUTE =
  "A tree hydrated but some attributes of the server rendered HTML didn't match the client properties. This won't be patched up.\n%s%s";
const REACT_19_DIFF = '\n\n  <App>\n    <input\n+     value="client-id"\n-     value="server-id"\n    >';

describe("R17: hydration capture", () => {
  const quiet = (): { error: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> } => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    return { error: error as never, warn: warn as never };
  };

  it("reads React 18's and 19's words, keeps the app's values out of the message, and prints as before", () => {
    const printed = quiet();
    const seen: HydrationMismatch[] = [];
    const stop = hydrationCollector({ onMismatch: (mismatch) => seen.push(mismatch) });
    console.error(REACT_18_TEXT, "from-server", "from-client", "\n    at span\n    at div");
    console.warn(REACT_19_ATTRIBUTE, "https://react.dev/link/hydration-mismatch", REACT_19_DIFF);
    console.error("Warning: Expected server HTML to contain a matching <%s> in <%s>.%s", "li", "ul", "");
    console.error("The password did not match");
    expect(printed.error.mock.calls[0]).toEqual([REACT_18_TEXT, "from-server", "from-client", "\n    at span\n    at div"]);
    expect(printed.error).toHaveBeenCalledTimes(3);
    expect(printed.warn).toHaveBeenCalledTimes(1);
    expect(hydrations().map((event) => [event.kind, event.point, event.level, event.message])).toEqual([
      ["error", "system:errors", "error", "Hydration mismatch (text) in <span>"],
      ["error", "system:errors", "error", "Hydration mismatch (attribute) in <input>"],
      ["error", "system:errors", "error", "Hydration mismatch (element) in <li>"],
    ]);
    expect(seen.map(({ server, client }) => [server, client])).toEqual([
      ["from-server", "from-client"], ['value="server-id"', 'value="client-id"'], [undefined, undefined],
    ]);
    expect(plainOf(hydrations()[0]!.data!)).toMatchObject({ element: "span", server: "from-server", client: "from-client" });
    stop();
  });

  it("shows no value outside development and test", () => {
    quiet();
    const stop = hydrationCollector();
    withNodeEnv("production", () => console.error(REACT_18_TEXT, "from-server", "from-client", ""));
    expect(hydrations()).toHaveLength(1);
    expect(JSON.stringify(hydrations())).not.toMatch(/from-server|from-client/);
    stop();
  });

  it("takes an error that was both thrown and printed once", () => {
    quiet();
    const stop = hydrationCollector();
    const error = new Error("Hydration failed because the server rendered HTML didn't match the client.");
    window.dispatchEvent(new ErrorEvent("error", { error, message: error.message }));
    console.error(error);
    expect(hydrations().map(({ message }) => message)).toEqual(["Hydration mismatch (element)"]);
    stop();
  });

  it("wraps once however often it is asked, and puts the console back with the last to stop", () => {
    const printed = quiet();
    const calls: string[] = [];
    const first = hydrationCollector({ onMismatch: () => calls.push("first") });
    const wrapped = console.error;
    const second = hydrationCollector({ onMismatch: () => calls.push("second") });
    expect(console.error).toBe(wrapped);
    console.error(REACT_18_TEXT, "a", "b", "");
    expect([hydrations().length, calls]).toEqual([1, ["first", "second"]]);
    first();
    first();
    expect(console.error).toBe(wrapped);
    second();
    expect(console.error).toBe(printed.error);
    expect(console.warn).toBe(printed.warn);
    console.error(REACT_18_TEXT, "c", "d", "");
    expect(hydrations()).toHaveLength(1);
  });

  it("stays, passing on, where someone has wrapped its wrapper since", () => {
    const printed = quiet();
    const stop = hydrationCollector();
    const ours = console.error;
    const theirs = (...args: unknown[]): void => ours(...args);
    console.error = theirs;
    stop();
    expect(console.error).toBe(theirs);
    console.error(REACT_18_TEXT, "a", "b", "");
    expect(printed.error).toHaveBeenCalledTimes(1);
    expect(hydrations()).toEqual([]);
  });

  it("hears a real mismatch of this React", async () => {
    quiet();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const stop = hydrationCollector();
    const container = document.body.appendChild(document.createElement("div"));
    container.innerHTML = "<p>server</p>";
    let hydrated: Root | undefined;
    await act(async () => void (hydrated = hydrateRoot(container, <p>client</p>)));
    await frame();
    expect(hydrations().map(({ message }) => message)).toEqual(["Hydration mismatch (text) in <p>"]);
    await act(async () => hydrated!.unmount());
    stop();
  });

  it("has a stub with nothing behind it", () => {
    const before = console.error;
    noopCollectors.hydrationCollector()();
    expect(console.error).toBe(before);
  });
});

// =============================================================================
// Trace replay
// =============================================================================

const traceOf = (events: readonly object[]): string => JSON.stringify({ schemaVersion: 2, events });
const logged = (seq: number, message: string, more: object = {}): object => ({
  kind: "log", seq, ts: 1_700_000_000_000 + seq, monoMs: seq, point: "auth:session", level: "info", message, ...more,
});
const TRACE = traceOf([
  logged(1, "from the file", { tags: ["sso"] }),
  { ...logged(2, "Card churns"), kind: "render", point: "perf:renders", component: "FileCard", commits: 3, changes: [] },
  { ...logged(3, "it broke in the file"), kind: "error", point: "system:errors", level: "error", source: "uncaught", count: 1 },
]);

const drop = async (file: File): Promise<boolean> => {
  const fire = (type: string): boolean => {
    const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [file], types: ["Files"] } });
    find(".dbg-control")!.dispatchEvent(event);
    return event.defaultPrevented;
  };
  let prevented = false;
  await act(async () => void (prevented = fire("dragover") && fire("drop")));
  await frame();
  await frame();
  return prevented;
};
const file = (content: string, name = "bug.debugsy.json"): File => new File([content], name, { type: "application/json" });

describe("R17: a trace file checked", () => {
  it("takes what this library exports", () => {
    dsy.log("auth:session", "warn", "all sorts", { list: [1], map: new Map([[1, new Set([2])]]), at: new Date(0), fn: () => {} });
    dsy.mark("here", { error: new Error("x", { cause: 1 }), bytes: new Uint8Array([1]), big: 1n, none: undefined });
    const span = defineModule("job", { label: "Job", points: { run: { label: "Run" } } }).run;
    dsy.enable("job:run");
    span.span("go").end({ data: { ok: true } });
    const exported = JSON.stringify(dsy.getSnapshot());
    expect(parseReplay(exported).events).toEqual(JSON.parse(exported).events);
  });

  it.each<[string, string, RegExp]>([
    ["text", "not json", /isn't JSON/],
    ["another schema", JSON.stringify({ schemaVersion: 1, events: [] }), /not a debugsy v2 trace/],
    ["no list", JSON.stringify({ schemaVersion: 2, events: {} }), /not a debugsy v2 trace/],
    ["null", "null", /not a debugsy v2 trace/],
    ["too many events", traceOf(Array.from({ length: MAX_TRACE_EVENTS + 1 }, (_, i) => logged(i + 1, "a"))), /more than/],
  ])("refuses %s", (_name, content, why) => {
    expect(() => parseReplay(content)).toThrow(why);
  });

  it.each<[string, object]>([
    ["of an unknown kind", { kind: "toString" }],
    ["of an unknown level", { level: "loud" }],
    ["at a time no Date can say", { ts: 1e20 }],
    [
      "with a user action at such a time",
      { kind: "error", source: "x", count: 1, breadcrumbs: [{ ts: 1, type: "click", target: "a" }, { ts: -8.64e15 - 1, type: "click", target: "b" }] },
    ],
    ["with a value that isn't one", { data: { $t: "object", id: 1, size: 1, entries: "x" } }],
    ["with a number out of order", { seq: 1 }],
    ["with no end of depth", { data: JSON.parse(`${'{"$t":"array","id":1,"size":1,"items":['.repeat(150)}1${"]}".repeat(150)}`) as unknown }],
  ])("leaves out an event %s, and says so; a file of nothing else is none", (_name, broken) => {
    const { events, droppedCount } = parseReplay(traceOf([logged(1, "a"), logged(2, "b", broken), logged(3, "c")]));
    expect([events.map(({ message }) => message), droppedCount]).toEqual([["a", "c"], 1]);
    if (!("seq" in broken)) expect(() => parseReplay(traceOf([logged(2, "b", broken)]))).toThrow(/none of its events can be read/);
  });

  it("takes over what the file says it has lost, and its marks, but no other word of it", () => {
    const head = { schemaVersion: 2, bootEpoch: "abc", nextSeq: 9, oldestSeq: 4, evictedCount: 3, clearedBeforeSeq: "x", modules: { evil: 1 }, activation: null };
    const mark = { markId: "mark-5", seq: 5, total: 5, errors: 0, renders: 1 };
    const trace = parseReplay(JSON.stringify({ ...head, marks: [{ ...mark, extra: 1 }, null, { markId: 1 }], events: [logged(5, "a")] }));
    expect(trace).toMatchObject({ bootEpoch: "abc", nextSeq: 9, oldestSeq: 4, evictedCount: 3, clearedBeforeSeq: 0, modules: {}, marks: [mark] });
    expect(trace.marks).toEqual([mark]);
  });

  it("lets no key reach a prototype", () => {
    const content = traceOf([logged(1, "a")]).replace('"kind":"log"', '"kind":"log","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}');
    const [event] = parseReplay(content).events;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(event!)).not.toContain("__proto__");
    expect(Object.getPrototypeOf(event)).toBe(Object.prototype);
    expect(Object.hasOwn(event!, "constructor")).toBe(false);
  });
});

describe("R17: replay in the panel", () => {
  const liveMessages = (): string[] => dsy.getSnapshot().events.map(({ message }) => message);

  it("shows a dropped file on every view, leaves the app's log alone, and goes back", async () => {
    await show({ defaultMode: "full" });
    dsy.log("auth:session", "info", "from the app");
    await frame();
    expect(await drop(file(TRACE))).toBe(true);
    expect(text(".dbg-replay")).toContain("Viewing trace (bug.debugsy.json, 3 events)");
    expect(messages()).toEqual(["it broke in the file", "Card churns", "from the file"]);
    // What the app logs meanwhile is logged, and not shown
    dsy.log("auth:session", "info", "meanwhile");
    await frame();
    expect(messages()).toHaveLength(3);
    for (const name of ["Pause", "Mark", "Health"]) expect(word(name, ".dbg-rail").disabled).toBe(true);
    await click(word("Clear", ".dbg-tray"));
    expect(liveMessages()).toEqual(["from the app", "meanwhile"]);
    await click(word("Timeline", ".dbg-views"));
    expect(messages()).toHaveLength(3);
    await click(word("Renders", ".dbg-views"));
    expect(all(".dbg-group-name").map((el) => el.textContent)).toEqual(["FileCard"]);
    await click(word("Errors", ".dbg-views"));
    expect(all(".dbg-group-name").map((el) => el.textContent)).toEqual(["it broke in the file"]);
    await click(word("Stream", ".dbg-views"));
    await click(word("Exit replay"));
    expect(find(".dbg-replay")).toBeNull();
    expect(messages()).toEqual(["meanwhile", "from the app"]);
    expect(liveMessages()).toEqual(["from the app", "meanwhile"]);
    expect(word("Pause", ".dbg-rail").disabled).toBe(false);
  });

  it("opens and copies a line whose file gave it another kind's fields, malformed", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => void copied.push(value) } });
    const failed = vi.spyOn(console, "error");
    const foreign = { changes: "x", breadcrumbs: null, annotations: "x", result: { $t: "object" }, extra: 1 };
    const trace = traceOf([logged(1, "crafted", foreign)]);
    expect(Object.keys(parseReplay(trace).events[0]!)).toEqual(["kind", "seq", "ts", "monoMs", "point", "level", "message"]);
    await show({ defaultMode: "full" });
    await drop(file(trace));
    await click(find("[data-row-head]")!);
    expect(find(".dbg-log-expand")).not.toBeNull();
    await click(word("Copy", ".dbg-rail"));
    await click(word("Copy for Agent", ".dbg-rail"));
    expect(copied).toHaveLength(2);
    for (const packet of copied) expect(packet).toContain("crafted");
    expect(messages()).toEqual(["crafted"]);
    expect(failed).not.toHaveBeenCalled();
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("opens from the tray, and by the Import trace word in Settings", async () => {
    await show({ defaultMode: "tray" });
    await drop(file(TRACE));
    expect(dock()).toBe("bottom");
    await click(word("Exit replay"));
    await click(word("Settings"));
    const input = find('input[type="file"]') as HTMLInputElement;
    const opened = vi.spyOn(input, "click");
    await click(word("Import trace", ".dbg-drawer"));
    expect(opened).toHaveBeenCalled();
    Object.defineProperty(input, "files", { configurable: true, value: [file(TRACE, "picked.debugsy.json")] });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
    await frame();
    expect(text(".dbg-replay")).toContain("picked.debugsy.json");
  });

  it.each<[string, () => File, string]>([
    ["that is no trace", () => file("{}", "other.json"), "Trace not imported: not a debugsy v2 trace"],
    ["over 10 MB", () => file(" ".repeat(MAX_TRACE_BYTES + 1)), "Trace not imported: it is over 10 MB"],
  ])("says in the tray why it takes no file %s, and stays on the app's log", async (_name, make, warning) => {
    await show({ defaultMode: "full" });
    dsy.log("auth:session", "info", "from the app");
    await frame();
    await drop(make());
    expect(text(".dbg-readout-screen")).toContain(warning);
    expect(find('.dbg-readout-single[data-tone="warn"]')).not.toBeNull();
    expect(find(".dbg-replay")).toBeNull();
    expect(messages()).toEqual(["from the app"]);
  });
});

// =============================================================================
// createBatchSink
// =============================================================================

describe("R17: the batch sink", () => {
  const advance = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
  const log = (...lines: string[]): void => {
    for (const line of lines) dsy.log("auth:session", "info", line);
  };
  const messagesOf = (batch: readonly DebugEvent[]): string[] => batch.map(({ message }) => message);
  const sink = (failing = false): { sent: string[][]; send: (batch: readonly DebugEvent[]) => Promise<void> } => {
    const sent: string[][] = [];
    return {
      sent,
      send: async (batch) => {
        sent.push(messagesOf(batch));
        if (failing) throw new Error("down");
      },
    };
  };

  beforeEach(() => vi.useFakeTimers());

  it("does nothing without a send or a url", async () => {
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    const added = currentStore().collectors.size;
    const inert = createBatchSink({});
    expect(currentStore().collectors.size).toBe(added);
    log("a");
    await inert.flush();
    inert.dispose();
    expect(fetched).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sends a full batch at once and the rest after the interval, redacted", async () => {
    const { sent, send } = sink();
    const batches = createBatchSink({ send, maxBatchSize: 2, flushIntervalMs: 1000 });
    log("a", "b", "password=hunter2");
    await advance(0);
    expect(sent).toEqual([["a", "b"]]);
    await advance(999);
    expect(sent).toHaveLength(1);
    await advance(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]![0]).not.toContain("hunter2");
    batches.dispose();
  });

  it("keeps the newest where more wait than the queue holds", async () => {
    let release = (): void => {};
    const sent: string[][] = [];
    const batches = createBatchSink({
      maxBatchSize: 2,
      maxQueueSize: 3,
      send: (batch) => {
        sent.push(messagesOf(batch));
        return sent.length === 1 ? new Promise<void>((done) => (release = done)) : undefined;
      },
    });
    log("a", "b");
    await advance(0);
    log("c", "d", "e", "f", "g");
    await advance(0);
    release();
    await advance(5000);
    expect(sent).toEqual([["a", "b"], ["e", "f"], ["g"]]);
    batches.dispose();
  });

  it("waits twice as long after each failure, never past the longest wait, and gives a batch up", async () => {
    const { sent, send } = sink(true);
    const batches = createBatchSink({ send, maxBatchSize: 1, maxRetries: 3, retryDelayMs: 100, maxRetryDelayMs: 250 });
    log("a");
    await advance(0);
    for (const [wait, tries] of [[100, 2], [200, 3], [250, 4]] as const) {
      await advance(wait - 1);
      expect(sent).toHaveLength(tries - 1);
      await advance(1);
      expect(sent).toHaveLength(tries);
    }
    await advance(60_000);
    expect(sent).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(0);
    batches.dispose();
  });

  it("flushes on request", async () => {
    const { sent, send } = sink();
    const batches = createBatchSink({ send, maxBatchSize: 2 });
    log("a", "b", "c");
    await batches.flush();
    expect(sent).toEqual([["a", "b"], ["c"]]);
    batches.dispose();
  });

  it.each(["pagehide", "visibilitychange"])("sends what waits on %s, and keeps what didn't get out", async (type) => {
    if (type === "visibilitychange") vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    let down = true;
    const sent: string[][] = [];
    const batches = createBatchSink({
      send: async (batch) => {
        sent.push(messagesOf(batch));
        if (down) throw new Error("down");
      },
    });
    log("a");
    await advance(0);
    const target = type === "pagehide" ? window : document;
    target.dispatchEvent(new Event(type));
    expect(sent).toEqual([["a"]]);
    await advance(0);
    down = false;
    target.dispatchEvent(new Event(type));
    expect(sent).toEqual([["a"], ["a"]]);
    await advance(0);
    batches.dispose();
  });

  it("posts to a url with keepalive, retries a bad status, and leaves by a beacon", async () => {
    const answers = [false, true];
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: answers.shift() ?? true, status: 500 }));
    const beacon = vi.fn((_url: string, _body: Blob) => true);
    vi.stubGlobal("fetch", fetched);
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: beacon });
    const batches = createBatchSink({ url: "/logs", flushIntervalMs: 100, retryDelayMs: 100 });
    log("a");
    await advance(100);
    await advance(100);
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(fetched.mock.calls[0]).toEqual(["/logs", expect.objectContaining({ method: "POST", keepalive: true })]);
    expect(messagesOf(JSON.parse(fetched.mock.calls[1]![1].body as string) as DebugEvent[])).toEqual(["a"]);
    log("b");
    await advance(0);
    window.dispatchEvent(new Event("pagehide"));
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(fetched).toHaveBeenCalledTimes(2);
    batches.dispose();
    Reflect.deleteProperty(navigator, "sendBeacon");
  });

  it("splits a url's batches to what a leaving page can send", async () => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true }));
    vi.stubGlobal("fetch", fetched);
    const batches = createBatchSink({ url: "/logs" });
    for (let i = 0; i < 40; i++) dsy.log("auth:session", "info", `line ${i}`, "x".repeat(2000));
    await batches.flush();
    expect(fetched.mock.calls.length).toBeGreaterThan(1);
    for (const [, init] of fetched.mock.calls) {
      expect((init.body as string).length).toBeLessThanOrEqual(60_000);
      expect(init.keepalive).toBe(true);
    }
    expect(fetched.mock.calls.flatMap(([, init]) => JSON.parse(init.body as string) as DebugEvent[])).toHaveLength(40);
    batches.dispose();
  });

  it("measures a url's batches in bytes, so that non-ASCII ones can still leave with the page", async () => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true }));
    vi.stubGlobal("fetch", fetched);
    const batches = createBatchSink({ url: "/logs" });
    for (let i = 0; i < 40; i++) dsy.log("auth:session", "info", `line ${i}`, "€".repeat(1000));
    await batches.flush();
    expect(fetched.mock.calls.length).toBeGreaterThan(1);
    for (const [, init] of fetched.mock.calls) {
      expect(new TextEncoder().encode(init.body as string).byteLength).toBeLessThanOrEqual(60_000);
      expect(init.keepalive).toBe(true);
    }
    expect(fetched.mock.calls.flatMap(([, init]) => JSON.parse(init.body as string) as DebugEvent[])).toHaveLength(40);
    batches.dispose();
  });

  it("leaves no listener, timer or collector behind", async () => {
    const { sent, send } = sink(true);
    const before = currentStore().collectors.size;
    const removed = [vi.spyOn(window, "removeEventListener"), vi.spyOn(document, "removeEventListener")];
    const batches = createBatchSink({ send });
    log("a");
    await advance(0);
    batches.dispose();
    expect(currentStore().collectors.size).toBe(before);
    expect(removed[0]).toHaveBeenCalledWith("pagehide", expect.any(Function));
    expect(removed[1]).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    window.dispatchEvent(new Event("pagehide"));
    log("b");
    await advance(60_000);
    await batches.flush();
    expect(sent).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("has a stub with nothing behind it", async () => {
    const stub = noopCollectors.createBatchSink({ url: "/logs" });
    await expect(stub.flush()).resolves.toBeUndefined();
    stub.dispose();
  });
});

// =============================================================================
// The panel's two follow-ups
// =============================================================================

describe("R17: Esc and the dependency settings", () => {
  it.each(["right", "left", "bottom"] as const)("closes them first on the %s edge, keeps the keys, then closes the panel", async (edge) => {
    await show({ defaultMode: "tray", defaultEdge: edge });
    await click(word("Adv: dependency settings"));
    const inside = find(".dbg-advanced button")!;
    inside.focus();
    await press("Escape", inside);
    expect([find(".dbg-advanced"), dock()]).toEqual([null, "tray"]);
    expect(nameOf(shadow().activeElement!)).toBe("Adv: dependency settings");
    await press("Escape", shadow().activeElement!);
    expect(dock()).toBe("hidden");
  });
});

describe("R17: a popover beside a scrolling rail", () => {
  it("follows its word as the rail scrolls", async () => {
    await show({ defaultMode: "tray", defaultEdge: "right" });
    const chip = word(/^Auth, /, ".dbg-nav");
    let top = 300;
    vi.spyOn(chip, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 100, 20));
    vi.spyOn(find(".dbg-control")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 112, 700));
    await press("ArrowUp", chip);
    expect(find(".dbg-popover")!.style.top).toBe("300px");
    top = 180;
    await act(async () => void find(".dbg-tray")!.dispatchEvent(new Event("scroll")));
    expect(find(".dbg-popover")!.style.top).toBe("180px");
  });

  it("closes once its word has left the rail's view, without pulling it back, and listens once until then", async () => {
    await show({ defaultMode: "tray", defaultEdge: "right" });
    const chip = word(/^Auth, /, ".dbg-nav");
    const row = find(".dbg-tray")!;
    let top = 300;
    vi.spyOn(chip, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 100, 20));
    vi.spyOn(row, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 112, 400));
    vi.spyOn(find(".dbg-control")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 112, 700));
    const added = vi.spyOn(row, "addEventListener");
    const removed = vi.spyOn(row, "removeEventListener");
    const scrolls = (spy: typeof added | typeof removed): number => spy.mock.calls.filter(([type]) => type === "scroll").length;
    const scrollTo = async (next: number): Promise<void> => {
      top = next;
      await act(async () => void row.dispatchEvent(new Event("scroll")));
      await frame();
    };
    await press("ArrowUp", chip);
    // Renders of its own: a point switched, a line logged
    await click(word("Refresh", ".dbg-popover"));
    await act(async () => dsy.log("auth:session", "info", "meanwhile"));
    await frame();
    // Partly in view is in view
    await scrollTo(90);
    expect(find(".dbg-popover")).not.toBeNull();
    expect([scrolls(added), scrolls(removed)]).toEqual([1, 0]);
    find(".dbg-popover button")!.focus();
    const focused = vi.spyOn(chip, "focus");
    await scrollTo(40);
    expect(find(".dbg-popover")).toBeNull();
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    expect(focused.mock.calls).toEqual([[{ preventScroll: true }]]);
    expect([scrolls(added), scrolls(removed)]).toEqual([1, 1]);
    // Below the view as much as above it
    top = 300;
    await press("ArrowUp", chip);
    await scrollTo(500);
    expect(find(".dbg-popover")).toBeNull();
  });
});
