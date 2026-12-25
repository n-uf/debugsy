/**
 * `/inspect` (L1): the analysis without React or a DOM, the diffs that admit what they can't know, the budgets that
 * can't break themselves, and what `/react` and `/collectors` weigh on a live site now that they build on it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { gzipSync } from "node:zlib";
import fc from "fast-check";
import { act, createElement, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as collectors from "../collectors";
import { dsy, exportTrace, parseTrace, snapshotValue } from "../index";
import * as inspect from "../inspect";
import * as noop from "../noop-inspect";
import * as noopReact from "../noop-react";
import * as react from "../react";
import { recordError, recordProblem } from "../src/react/errors";
import { clear, createStore, emit, type EventInput, runtimeSnapshot, stop } from "../src/kernel/store";
import type { DebugEvent, DebugsyStore, RuntimeSnapshot } from "../src/kernel/types";
import { freshPage, hostileValue } from "./helpers";

const { assertBudget, diffEventWindows, diffMarks, diffTraces, evaluateBudgets, parseQuery, queryEvents } = inspect;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
interface Built {
  readonly outputFiles: readonly [{ readonly text: string; readonly contents: Uint8Array }];
  readonly metafile: {
    readonly outputs: Record<string, { readonly inputs: Record<string, { readonly bytesInOutput: number }>; readonly imports: readonly { readonly path: string }[] }>;
  };
}
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("tsup"))("esbuild") as { build(options: object): Promise<Built> };

async function bundle(contents: string, options: object = {}) {
  const { outputFiles, metafile } = await build({
    stdin: { contents, resolveDir: root },
    absWorkingDir: root,
    bundle: true,
    minify: true,
    write: false,
    metafile: true,
    format: "esm",
    target: "es2022",
    packages: "external",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
    ...options,
  });
  const [{ text, contents: bytes }] = outputFiles;
  const outputs = Object.values(metafile.outputs);
  return {
    text,
    gzip: gzipSync(bytes, { level: 9 }).length,
    /** Files that left something in it */
    files: outputs.flatMap(({ inputs }) => Object.entries(inputs)).filter(([file, { bytesInOutput }]) => file !== "<stdin>" && bytesInOutput > 0).map(([file]) => file),
    imports: outputs.flatMap((output) => output.imports.map(({ path }) => path)),
  };
}

beforeEach(() => freshPage());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// =============================================================================
// A log to look at, and what really happened in it
// =============================================================================

const input = {
  log: (message = "log"): EventInput => ({ kind: "log", point: "app:log", level: "info", message }),
  error: (message = "error"): EventInput => ({ kind: "error", point: "system:errors", level: "error", message, source: "test", count: 1 }),
  render: (component = "Card", more: object = {}): EventInput =>
    ({ kind: "render", point: "perf:renders", level: "debug", message: component, component, ...more }) as EventInput,
  span: (message: string, durationMs: number, point = "app:span"): EventInput => ({ kind: "span", point, level: "info", message, status: "ok", durationMs }),
  store: (store = "cart"): EventInput => ({ kind: "store", point: "system:stores", level: "debug", message: store, store, changes: [{ key: "n", verdict: "value-changed" }] }),
};

const mark = (s: DebugsyStore): string => {
  const markId = `mark-${s.nextSeq}`;
  emit(s, { kind: "mark", point: "system:marks", level: "info", message: markId, markId });
  return markId;
};
const logOf = (...inputs: EventInput[]): RuntimeSnapshot => {
  const s = createStore();
  for (const one of inputs) emit(s, one);
  return runtimeSnapshot(s);
};

type Op = "log" | "error" | "render" | "mark" | "clear";
const ops = fc.array(fc.constantFrom<Op>("log", "log", "error", "render", "render", "mark", "mark", "clear"), { maxLength: 60 });

/** Plays the steps and keeps every event, whatever the ring loses */
function play(steps: readonly Op[], maxEvents = 4096): { s: DebugsyStore; all: DebugEvent[]; marks: string[] } {
  const s = createStore({ maxEvents });
  const all: DebugEvent[] = [];
  s.sinks = new Set([(event: DebugEvent) => void all.push(event)]);
  const marks: string[] = [];
  for (const step of steps) {
    if (step === "clear") clear(s);
    else if (step === "mark") marks.push(mark(s));
    else emit(s, input[step]());
  }
  return { s, all, marks };
}

// =============================================================================
// What it is made of
// =============================================================================

describe("R20: /inspect is pure", () => {
  const sources = ["inspect.ts", ...readdirSync(join(root, "src/inspect")).map((file) => `src/inspect/${file}`)];

  it("imports the kernel and itself, and nothing else", () => {
    expect(sources.length).toBeGreaterThan(8);
    for (const file of sources) {
      const code = readFileSync(join(root, file), "utf8");
      const allowed = file === "inspect.ts" ? /^\.\/src\/inspect\/[\w-]+$/ : /^(\.\/|\.\.\/kernel\/)[\w-]+$/;
      for (const [, path = ""] of code.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)) expect(path, file).toMatch(allowed);
      expect(code, file).not.toMatch(/^\s*["']use client/m);
    }
  });

  it.each(["production", "development"])("bundles without React and runs where there is no page (%s)", async (env) => {
    const { text, files, imports } = await bundle('export * from "./inspect.ts";', {
      format: "iife",
      globalName: "it",
      define: { "process.env.NODE_ENV": JSON.stringify(env) },
    });
    expect(imports).toEqual([]);
    for (const file of files) expect(file).toMatch(/^(inspect\.ts|src\/(inspect|kernel)\/[\w-]+\.ts)$/);
    const bare = createContext({ performance, crypto, queueMicrotask, setTimeout, clearTimeout, console });
    const answer = runInContext(
      `${text};
      const heard = [];
      const stop = it.subscribeDepsControl(() => heard.push(it.getDepsControl().level));
      it.configureDeps({ level: "quiet", initPhaseMs: 0 });
      it.resetDepsControl();
      stop();
      it.configureDeps({ level: "silent" });
      JSON.stringify({ heard, level: it.getDepsControl().level, health: it.readHealthMetrics().debugsy.eventCount,
        diff: it.diffDebugValues(1, 2).summary, page: typeof window + typeof document })`,
      bare,
    ) as string;
    expect(JSON.parse(answer)).toEqual({ heard: ["quiet", "normal"], level: "silent", health: 0, diff: "~1", page: "undefinedundefined" });
  });

  it("has a stand-in with the same names, which leaves nothing behind", async () => {
    expect(Object.keys(noop satisfies typeof inspect).sort()).toEqual(Object.keys(inspect).sort());
    expect((await bundle('import * as unused from "./noop-inspect.ts";')).gzip).toBeLessThanOrEqual(100);
    expect((await bundle('export * from "./noop-inspect.ts";')).files).toEqual(["noop-inspect.ts"]);
    // Nothing it says can pass for a clean result
    expect(noop.diffMarks(logOf(), "a", "b").incompleteWindow).toBe(true);
    expect(noop.evaluateBudgets(logOf(), { maxErrors: 0 })).toMatchObject({ pass: false, incompleteWindow: true });
    expect(() => noop.assertBudget(logOf(), { maxErrors: 0 })).not.toThrow();
    expect(noop.diffDebugValues(1, 2)).toEqual({ entries: [], summary: "hidden", truncated: 0, unknown: 0, hidden: "hidden" });
    expect(noopReact.diffDebugValues(1, 2)).toEqual(noop.diffDebugValues(1, 2));
  });
});

describe("R20: /react and /collectors on top of it", () => {
  const FACADE = [
    "analyzeChangeDelta", "configureDeps", "diffDebugValues", "explainRender", "FANOUT_MIN_COMPONENTS", "FANOUT_WINDOW_MS",
    "fanoutsIn", "getDepsControl", "resetDepsControl", "subscribeDepsControl",
  ] as const;

  it("gives the very same functions in development", () => {
    for (const name of FACADE) expect(react[name], name).toBe(inspect[name]);
    react.configureDeps({ level: "verbose" });
    expect(inspect.getDepsControl().level).toBe("verbose");
  });

  it("has stubs in /react on a live site, where /inspect and error capture still work", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    const [live, liveInspect] = [await import("../react"), await import("../inspect")];
    const [from, to] = [snapshotValue({ a: 1 }), snapshotValue({ a: 2 })];
    expect(live.diffDebugValues(from, to)).toMatchObject({ entries: [], hidden: "hidden" });
    live.configureDeps({ level: "verbose" });
    live.subscribeDepsControl(() => {})();
    expect(live.getDepsControl()).toBe(live.getDepsControl());
    expect(live.getDepsControl().level).toBe("silent");
    expect([live.fanoutsIn([]), live.discoverReactRoots()]).toEqual([[], []]);
    liveInspect.configureDeps({ level: "verbose" });
    expect(liveInspect.getDepsControl().level).toBe("verbose");
    const { useDebugsy: getDsy } = live;
    live.captureBoundaryError(new TypeError("hunter2"), { componentStack: "\n at Card" });
    const { events } = getDsy().getSnapshot();
    expect(events).toMatchObject([{ kind: "error", source: "boundary", message: "TypeError", level: "error", count: 1 }]);
    expect(JSON.stringify(events)).not.toContain("hunter2");
    vi.resetModules();
  });

  it("logs what a root reports on a live site, by its name only, and hands it on", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    const { createReactErrorHandlers, useDebugsy: getDsy } = await import("../react");
    const onUncaughtError = vi.fn();
    const print = vi.spyOn(console, "error").mockImplementation(() => {});
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const handlers = createReactErrorHandlers({ onUncaughtError });
    const [a, b, c] = [new TypeError("hunter2"), new RangeError("hunter2"), new Error("hunter2")];
    const info = { componentStack: "\n at Card" };
    handlers.onUncaughtError(a, info);
    handlers.onCaughtError(b, info);
    handlers.onRecoverableError(c, undefined as never);
    // The same error by another route is the same error
    handlers.onCaughtError(a, info);
    const { events } = getDsy().getSnapshot();
    expect(events).toMatchObject([
      { kind: "error", point: "system:errors", source: "uncaught", level: "critical", message: "TypeError", componentStack: "\n at Card", count: 1 },
      { source: "caught", level: "error", message: "RangeError" },
      { source: "recoverable", level: "warn", message: "Error" },
    ]);
    expect(events).toHaveLength(3);
    expect(JSON.stringify(events)).not.toContain("hunter2");
    expect(onUncaughtError).toHaveBeenCalledExactlyOnceWith(a, info);
    expect([print.mock.calls, report.mock.calls]).toEqual([[[b], [a]], [[c]]]);
    vi.resetModules();
  });

  it("takes a detail that is there and undefined for none", () => {
    const none = { level: undefined, point: undefined, componentStack: undefined };
    recordError("test", new Error("one"), none);
    recordProblem("test", "two", none);
    recordProblem("test", "three");
    recordError("test", new Error("four"), { level: "critical", point: "system:react" });
    dsy.disable("system:react");
    recordError("test", new Error("five"), { point: "system:react" });
    expect(dsy.getSnapshot().events.map(({ level, point }) => [level, point])).toEqual([
      ["error", "system:errors"], ["warn", "system:react"], ["warn", "system:react"], ["critical", "system:react"],
    ]);
  });

  it("keeps the counts of errors made before anything else of /react was used", () => {
    const error = new Error("once");
    react.captureBoundaryError(error, {});
    // Makes the other fields of the store
    react.discoverReactRoots();
    react.captureBoundaryError(error, {});
    react.captureBoundaryError(new Error("once"), {});
    expect(dsy.getSnapshot().events).toMatchObject([{ count: 1 }, { count: 2 }]);
  });

  it("weighs little in production", async () => {
    // The council's ceiling is 4200: `dsy` alone is 3430 of it, and the 24 names, which have to be there, 280
    expect((await bundle('export * from "./react.ts";')).gzip).toBeLessThanOrEqual(4700);
    expect((await bundle('export { useWhyRendered, useRenderTracker, DebugsyProfiler } from "./react.ts";')).gzip).toBeLessThanOrEqual(300);
  });

  /** Without `dsy` behind them, with it, and the one that puts all of `dsy` on the page beside its commands */
  const LIMITS: Record<string, number> = {
    breadcrumbsCollector: 2200, createBatchSink: 2200, zustandAdapter: 2200, tanStackQueryAdapter: 2200, installDebugsyCli: 5150,
  };
  it.each(Object.keys(collectors))("%s brings only what it needs", async (name) => {
    const { gzip, files } = await bundle(`export { ${name} } from "./collectors.ts";`);
    expect(gzip).toBeLessThanOrEqual(LIMITS[name] ?? 4600);
    const extra = files.filter((file) => !/^src\/(kernel|collectors)\//.test(file));
    const allowed = name === "createBatchSink" ? /^src\/core-ext\/collectors\.ts$/ : /^src\/inspect\/(health-model|shared)\.ts$/;
    for (const file of extra) expect(file).toMatch(allowed);
  });

  it("weighs little for whoever only reads health", async () => {
    expect((await bundle('export { readHealthMetrics } from "./inspect.ts";')).gzip).toBeLessThanOrEqual(2200);
  });
});

// =============================================================================
// Marks
// =============================================================================

describe("R20: diffMarks", () => {
  it("never calls a window whole that has lost an event, and is exact where it is whole", () => {
    let [whole, broken] = [0, 0];
    fc.assert(
      fc.property(ops, fc.integer({ min: 1, max: 30 }), fc.nat(), fc.nat(), (steps, maxEvents, a, b) => {
        const { s, all, marks } = play(["mark", ...steps, "mark"], maxEvents);
        const [i, j] = [a % marks.length, b % marks.length].sort((x, y) => x - y) as [number, number];
        fc.pre(i < j);
        const log = runtimeSnapshot(s);
        const found = diffMarks(log, marks[i]!, marks[j]!);
        const seqOf = (id: string): number => Number(id.slice(5));
        const between = all.filter(({ seq }) => seq > seqOf(marks[i]!) && seq < seqOf(marks[j]!));
        const kept = new Set(log.events.map(({ seq }) => seq));
        const isLost = between.some(({ seq }) => !kept.has(seq));
        if (isLost || !kept.has(seqOf(marks[i]!))) expect(found.incompleteWindow).toBe(true);
        const count = (kind: string): number => between.filter((event) => event.kind === kind).length;
        // The counters on the marks outlive the events
        if (found.recorded) expect(found.recorded).toEqual({ total: between.length, errors: count("error"), renders: count("render") });
        if (found.incompleteWindow) {
          broken++;
          expect(found.reasons.length).toBeGreaterThan(0);
          return;
        }
        whole++;
        expect(found.changes.totals).toMatchObject({ events: { delta: between.length }, errors: { delta: count("error") }, commits: { delta: count("render") } });
      }),
      { numRuns: 400 },
    );
    // Both kinds came up, or the above proves nothing
    expect(Math.min(whole, broken)).toBeGreaterThan(20);
  });

  it("says why", () => {
    const { s, marks } = play(["mark", "error", "mark"]);
    const [from, to] = marks as [string, string];
    const why = (log: RuntimeSnapshot, a = from, b = to, opts?: { bootEpoch?: string }) => diffMarks(log, a, b, opts).reasons;
    const log = runtimeSnapshot(s);
    expect(why(log)).toEqual([]);
    expect(why(log, from, to, { bootEpoch: log.bootEpoch })).toEqual([]);
    // The same ids after a reload are other marks
    expect(diffMarks(log, from, to, { bootEpoch: "another" })).toMatchObject({ incompleteWindow: true, reasons: ["boot-changed"], recorded: null });
    expect(why(log, "mark-99")).toEqual(["mark-missing"]);
    expect(why(log, to, from)).toEqual(["mark-order"]);
    expect(why(log, from, from)).toEqual(["mark-order"]);
    expect(why({ ...log, marks: undefined })).toEqual(["mark-missing"]);
    expect(why({ ...log, events: log.events.filter(({ kind }) => kind !== "error") })).toEqual(["gap"]);
    // A trace file may hold anything
    expect(why({ ...log, events: [] })).toEqual(["gap"]);
    // A log that doesn't say what it has lost, all of the window's events though it has
    for (const unknown of [NaN, undefined, null, Infinity]) {
      for (const field of ["clearedBeforeSeq", "oldestSeq"]) expect(why({ ...log, [field]: unknown }), `${field} ${unknown}`).toContain("gap");
    }
    expect(why({ ...log, clearedBeforeSeq: NaN, oldestSeq: 3 })).toEqual(["evicted", "gap"]);
    clear(s);
    expect(diffMarks(runtimeSnapshot(s), from, to)).toMatchObject({ reasons: ["cleared"], recorded: { total: 1, errors: 1, renders: 0 } });
    const full = play(["mark", "error", "log", "log", "mark"], 3);
    expect(diffMarks(runtimeSnapshot(full.s), full.marks[0]!, full.marks[1]!)).toMatchObject({ reasons: ["evicted"], recorded: { total: 3, errors: 1 } });
  });

  it("knows the last 32 marks only, and says so of the others", () => {
    const { s, marks } = play(Array.from({ length: 40 }, () => "mark" as const));
    const log = runtimeSnapshot(s);
    expect(diffMarks(log, marks[0]!, marks[39]!)).toMatchObject({ incompleteWindow: true, from: null });
    expect(diffMarks(log, marks[8]!, marks[39]!).incompleteWindow).toBe(false);
  });

  it("works with what dsy.mark returns", () => {
    dsy.enable("*");
    const from = dsy.mark("before");
    dsy.log("a:b", "error", "broken");
    const to = dsy.mark("after");
    const { incompleteWindow, recorded, changes } = diffMarks(dsy.getSnapshot(), from.markId, to.markId);
    expect([incompleteWindow, recorded!.total]).toEqual([false, 1]);
    expect(changes.errors).toEqual([{ source: "a:b", message: "broken", change: "new", before: 0, after: 1, delta: 1 }]);
    expect(changes.points).toEqual([{ point: "a:b", kind: "log", before: 0, after: 1, delta: 1 }]);
  });
});

// =============================================================================
// Traces and windows
// =============================================================================

const anyInput: fc.Arbitrary<EventInput> = fc.oneof(
  fc.constantFrom("a", "b", '["a"', "__proto__").map(input.error),
  fc.record({ name: fc.constantFrom("A", "B", "constructor"), commits: fc.integer({ min: 1, max: 4 }), verdict: fc.constantFrom("equal-recreated", "value-changed") }).map(
    ({ name, commits, verdict }) => input.render(name, { commits, changes: [{ key: "k", verdict }] }),
  ),
  fc.record({ name: fc.constantFrom("load", "save"), ms: fc.integer({ min: 0, max: 50 }) }).map(({ name, ms }) => input.span(name, ms)),
  fc.constantFrom("cart", "user").map(input.store),
  fc.constant(input.log()),
);
const anyLog = fc.array(anyInput, { maxLength: 40 }).map((inputs) => logOf(...inputs));

type Count = { before: number; after: number; delta: number };
/** The same difference, seen from the other side */
const mirrored = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(mirrored);
  if (typeof value !== "object" || value === null) return value;
  const entries = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mirrored(item)]));
  const swapped = "before" in entries && "after" in entries ? { ...entries, before: entries.after, after: entries.before } : entries;
  const negate = (n: unknown): unknown => (typeof n === "number" ? 0 - n : n);
  return {
    ...swapped,
    ...("delta" in entries && { delta: negate((entries as Count).delta) }),
    ...("p95Delta" in entries && { p95Delta: negate(entries.p95Delta) }),
    ...("change" in entries && { change: { new: "resolved", resolved: "new", changed: "changed" }[entries.change as "new"] }),
  };
};

describe("R20: diffTraces and diffEventWindows", () => {
  it("are the same each time, and each other's mirror image the other way round", () => {
    fc.assert(
      fc.property(anyLog, anyLog, (a, b) => {
        const found = diffTraces(a, b);
        expect(found.incompleteWindow).toBe(false);
        expect(diffTraces(a, b)).toEqual(found);
        expect(diffTraces(parseTrace(JSON.stringify(a)), parseTrace(JSON.stringify(b)))).toEqual(found);
        expect(diffTraces(b, a)).toEqual(mirrored(found));
        expect(diffEventWindows(a.events, b.events)).toEqual(found);
        // Every count is accounted for
        expect(found.points.reduce((sum, { delta }) => sum + delta, 0)).toBe(b.events.length - a.events.length);
        const same = diffTraces(a, a);
        expect([same.points, same.errors, same.renders, same.churn, same.spans]).toEqual([[], [], [], [], []]);
      }),
      { numRuns: 200 },
    );
  });

  it("name what is new, what is gone and what got slower", () => {
    const before = logOf(input.error("old"), input.error("both"), input.span("load", 10), input.span("load", 20), input.render("Card"));
    const after = logOf(
      input.error("both"), input.error("both"), input.error("fresh"), input.span("load", 90), input.span("save", 5),
      input.render("Card", { commits: 3, changes: [{ key: "f", verdict: "fn-recreated" }] }),
    );
    const found = diffTraces(before, after);
    expect(found.errors.map(({ message, change, delta }) => [message, change, delta])).toEqual([["both", "changed", 1], ["fresh", "new", 1], ["old", "resolved", -1]]);
    expect(found.renders).toEqual([{ component: "Card", commits: { before: 1, after: 3, delta: 2 }, avoidable: { before: 0, after: 3, delta: 3 } }]);
    expect(found.churn).toEqual([{ in: "render", name: "Card", verdict: "fn-recreated", before: 0, after: 1, delta: 1 }]);
    expect(found.spans).toEqual([
      { point: "app:span", name: "save", before: null, after: { count: 1, p50: 5, p95: 5, max: 5 }, p95Delta: null },
      { point: "app:span", name: "load", before: { count: 2, p50: 10, p95: 20, max: 20 }, after: { count: 1, p50: 90, p95: 90, max: 90 }, p95Delta: 70 },
    ]);
  });

  it("admit it when a trace has lost its start, whichever side it is on", () => {
    fc.assert(
      fc.property(ops, fc.integer({ min: 0, max: 20 }), (steps, maxEvents) => {
        const { s, all } = play(steps, maxEvents);
        const log = runtimeSnapshot(s);
        const isLost = log.events.length < all.length;
        expect(diffTraces(log, logOf()).incompleteWindow).toBe(isLost);
        expect(diffTraces(logOf(), log).incompleteWindow).toBe(isLost);
      }),
      { numRuns: 200 },
    );
    const { events } = logOf(input.log(), input.error(), input.log(), input.log());
    const without = events.filter(({ kind }) => kind !== "error");
    expect(diffEventWindows(without, events).incomplete).toEqual({ before: ["gap"], after: [] });
    // At its edges a loss shows only against what is known of the window
    expect(diffEventWindows([], events.slice(2)).incompleteWindow).toBe(false);
    expect(diffEventWindows([], events.slice(2), { after: { afterSeq: 0 } }).incompleteWindow).toBe(true);
    expect(diffEventWindows([], events.slice(0, 2), { after: { untilSeq: 4 } }).incompleteWindow).toBe(true);
    // A line that parseTrace turned down
    const broken = parseTrace(JSON.stringify({ ...logOf(input.log(), input.log()), events: [{ kind: "log", seq: 1 }] }));
    expect(diffTraces(broken, broken).incompleteWindow).toBe(true);
  });

  it("compare the same part of two runs", () => {
    const run = (...inputs: EventInput[]): { log: RuntimeSnapshot; part: { fromMarkId: string; toMarkId: string } } => {
      const s = createStore();
      emit(s, input.error("before the part"));
      clear(s);
      const fromMarkId = mark(s);
      for (const one of inputs) emit(s, one);
      const toMarkId = mark(s);
      return { log: runtimeSnapshot(s), part: { fromMarkId, toMarkId } };
    };
    const [a, b] = [run(input.log()), run(input.log(), input.error("in it"))];
    expect(diffTraces(a.log, b.log).incomplete.after).toEqual(["cleared"]);
    const found = diffTraces(a.log, b.log, { before: a.part, after: b.part });
    expect([found.incompleteWindow, found.errors.map(({ message }) => message)]).toEqual([false, ["in it"]]);
  });
});

// =============================================================================
// Budgets
// =============================================================================

describe("R20: budgets", () => {
  const breach: EventInput = { kind: "error", point: "system:budgets", level: "critical", message: "over budget", source: "budgets", count: 1 };

  it("don't count what is logged about them, in whatever kind and number", () => {
    const own = fc.constantFrom<EventInput>(
      breach,
      { ...input.log("over"), point: "system:budgets", level: "error" } as EventInput,
      input.render("Card", { point: "system:budgets", actualMs: 999, commits: 9 }),
      input.span("s", 9999, "system:budgets"),
      { ...input.store(), point: "system:budgets" } as EventInput,
    );
    const spec: inspect.BudgetSpec = {
      maxErrors: 0, maxRenders: 3, maxRendersByComponent: { A: 1, constructor: 1 }, maxAvoidableRenderRatio: 0.5, maxProfilerActualMs: 16,
      maxSpanDurationMs: 20, maxLongTaskMs: 50, maxFanouts: 0, maxStoreChanges: 2,
    };
    fc.assert(
      fc.property(fc.array(anyInput, { maxLength: 30 }), fc.array(own, { minLength: 1, maxLength: 10 }), (inputs, about) => {
        const before = evaluateBudgets(logOf(...inputs), spec);
        // Renders land in ticks by the clock, which the added events shift
        const counted = ({ verdicts }: inspect.BudgetReport) => verdicts.filter(({ budget }) => budget !== "maxFanouts");
        expect(counted(evaluateBudgets(logOf(...inputs, ...about), spec))).toEqual(counted(before));
        expect(before.verdicts).toHaveLength(10);
        expect(before.verdicts.every(({ pass, measured, limit }) => pass === measured <= limit)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it("settle when each breach is logged and checked again", () => {
    const s = createStore();
    emit(s, input.error());
    for (let i = 0; i < 50; i++) {
      const { pass, verdicts } = evaluateBudgets(runtimeSnapshot(s), { maxErrors: 0 });
      expect([pass, verdicts[0]!.measured]).toEqual([false, 1]);
      emit(s, breach);
    }
  });

  it("measure each thing by itself", () => {
    const log = logOf(
      input.error(), { ...input.log(), level: "critical" } as EventInput, { ...input.log(), level: "warn" } as EventInput,
      input.render("Card", { commits: 3, changes: [{ key: "a", verdict: "equal-recreated" }] }),
      input.render("Card", { changes: [{ key: "a", verdict: "value-changed" }] }),
      // The same commits once more, as a profiler, a watch and a warning see them
      input.render("Card", { actualMs: 21.5, baseMs: 30, phase: "update" }),
      input.render("Card", { commits: 2, tags: ["agent-watch"] }),
      input.render("Card", { level: "warn", commits: 40 }),
      input.render("Row", { commits: 2, changes: [] }),
      input.span("load", 120), input.span("long task", 300, "perf:longtasks"), input.span("script", 900, "perf:resources"),
      input.store(), input.store(),
    );
    const measured = (spec: inspect.BudgetSpec): number => evaluateBudgets(log, spec).verdicts[0]!.measured;
    expect(measured({ maxErrors: 0 })).toBe(2);
    expect(measured({ maxRenders: 0 })).toBe(6);
    expect(measured({ maxRendersByComponent: { Card: 0 } })).toBe(4);
    expect(measured({ maxRendersByComponent: { toString: 0 } })).toBe(0);
    expect(measured({ maxAvoidableRenderRatio: 0 })).toBe(0.5);
    expect(measured({ maxProfilerActualMs: 0 })).toBe(21.5);
    expect(measured({ maxSpanDurationMs: 0 })).toBe(120);
    expect(measured({ maxLongTaskMs: 0 })).toBe(300);
    expect(measured({ maxStoreChanges: 0 })).toBe(2);
    const near = (["A", "B", "C"] as const).map((component, i) => ({ ...log.events[3]!, component, seq: i + 1, monoMs: 1 }) as DebugEvent);
    expect(evaluateBudgets({ ...log, nextSeq: 4, events: near }, { maxFanouts: 0 }).verdicts[0]).toMatchObject({ measured: 1, pass: false, unit: "count" });
  });

  it("count the commits of Strict Mode as those of a live site", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const commits: number[] = [];
    for (const strict of [false, true]) {
      freshPage();
      dsy.enable("perf:renders");
      let set = (_n: number): void => {};
      const Card = (): null => {
        const [n, setN] = useState(0);
        set = setN;
        react.useWhyRendered("Card", { n }, { throttleMs: 0 });
        return null;
      };
      const at = createRoot(document.createElement("div"));
      await act(async () => at.render(strict ? createElement(StrictMode, null, createElement(Card)) : createElement(Card)));
      for (const n of [1, 2, 3]) await act(async () => set(n));
      commits.push(evaluateBudgets(dsy.getSnapshot(), { maxRenders: 3 }).verdicts[0]!.measured);
      await act(async () => at.unmount());
    }
    expect(commits).toEqual([3, 3]);
  });

  it("pass nobody who has lost events, and nobody with a typo", () => {
    const { s, marks } = play(["error", "clear", "mark", "log", "mark"]);
    const log = runtimeSnapshot(s);
    const report = evaluateBudgets(log, { maxErrors: 0 });
    expect(report).toMatchObject({ pass: false, incompleteWindow: true, reasons: ["cleared"], verdicts: [{ pass: true, incompleteWindow: true }] });
    expect(() => assertBudget(log, { maxErrors: 0 })).toThrow("Budget failed: events are missing (cleared)");
    expect(() => assertBudget(log, { maxErrors: 0 }, { allowIncomplete: true })).not.toThrow();
    expect(() => assertBudget(log, { maxErrors: 0 }, { fromMarkId: marks[0] })).not.toThrow();
    expect(() => assertBudget(log, { maxErrors: 0 }, { fromMarkId: "mark-77" })).toThrow("mark-missing");
    stop(s, true);
    expect(evaluateBudgets(runtimeSnapshot(s), {}, { fromMarkId: marks[0] }).reasons).toEqual(["stopped"]);
    expect(evaluateBudgets(runtimeSnapshot(s), {}, { fromMarkId: marks[0], toMarkId: marks[1] }).reasons).toEqual([]);
    for (const wrong of [
      { maxError: 0 }, { toString: 0 }, { maxErrors: "0" }, { maxErrors: null }, { maxErrors: NaN }, { maxErrors: Infinity }, { maxErrors: [0] }, { maxRenders: -1 },
      { maxRendersByComponent: 3 }, { maxRendersByComponent: [3] }, { maxRendersByComponent: { Card: Infinity } },
    ]) {
      expect(() => evaluateBudgets(log, wrong as unknown as inspect.BudgetSpec), JSON.stringify(wrong)).toThrow(TypeError);
    }
    expect(evaluateBudgets(logOf(), { maxErrors: undefined })).toMatchObject({ pass: true, verdicts: [] });
  });

  it("throw at a breach even where lost events are accepted", () => {
    const { s } = play(["log", "clear", "error"]);
    const log = runtimeSnapshot(s);
    expect(() => assertBudget(log, { maxErrors: 0 }, { allowIncomplete: true })).toThrow(/^Budget failed: maxErrors is 1, at most 0$/);
    expect(() => assertBudget(log, { maxErrors: 0 })).toThrow("maxErrors is 1, at most 0; events are missing (cleared)");
    expect(() => assertBudget(log, { maxErrors: 1 }, { allowIncomplete: true })).not.toThrow();
  });

  it("don't count a fan-out of their own point", () => {
    // By the clock of these events, not of the machine
    const tick = (point: string, from: number, monoMs: number): DebugEvent[] =>
      ["A", "B", "C"].map((component, i) => ({ kind: "render", seq: from + i, ts: 1, monoMs, point, level: "debug", message: component, component }) as DebugEvent);
    const measured = (...events: DebugEvent[]): number =>
      evaluateBudgets({ ...logOf(), events, nextSeq: events.length + 1 }, { maxFanouts: 0 }).verdicts[0]!.measured;
    expect(measured(...tick("perf:renders", 1, 10))).toBe(1);
    expect(measured(...tick("system:budgets", 1, 10))).toBe(0);
    expect(measured(...tick("perf:renders", 1, 10), ...tick("system:budgets", 4, 50))).toBe(1);
    // Nor do its events help two others over the line
    expect(measured(...tick("perf:renders", 1, 10).slice(0, 2), ...tick("system:budgets", 3, 10).slice(2))).toBe(0);
  });

  it("see nothing in a point that is off", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    dsy.disable("perf:renders");
    let set = (_n: number): void => {};
    const Card = (): null => {
      const [n, setN] = useState(0);
      set = setN;
      react.useWhyRendered("Card", { n }, { throttleMs: 0 });
      return null;
    };
    const at = createRoot(document.createElement("div"));
    await act(async () => at.render(createElement(Card)));
    for (const n of [1, 2]) await act(async () => set(n));
    const log = dsy.getSnapshot();
    expect(log.events.filter(({ kind }) => kind === "render")).toEqual([]);
    expect(evaluateBudgets(log, { maxRenders: 0, maxRendersByComponent: { Card: 0 } }).verdicts.map(({ measured, pass }) => [measured, pass])).toEqual([[0, true], [0, true]]);
    await act(async () => at.unmount());
  });

  it("fail in one line, with the report on the error", () => {
    const log = logOf(input.error(), input.span("load", 120.456), input.render("Card"));
    let thrown: inspect.BudgetError | undefined;
    try {
      assertBudget(log, { maxErrors: 0, maxSpanDurationMs: 100, maxRenders: 1, maxRendersByComponent: { Card: 0 } });
    } catch (error) {
      thrown = error as inspect.BudgetError;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown!.name).toBe("BudgetError");
    expect(thrown!.message).toBe(
      "Budget failed: maxErrors is 1, at most 0; maxSpanDurationMs is 120.46 ms, at most 100 ms; maxRendersByComponent[Card] is 1, at most 0",
    );
    expect(thrown!.report.verdicts.map(({ pass }) => pass)).toEqual([false, false, true, false]);
  });
});

// =============================================================================
// What moved here
// =============================================================================

describe("R20: queries, groups, pruning and health", () => {
  const piece = fc.oneof(
    fc.string(),
    fc.constantFrom("point:a:*", "-tag:x", "level:warn,error", "kind:render", '"', '"a b"', "/(a+)+$/", "/[/", "/a/zz", "/x", "-", "__proto__:x", "constructor:", ":", "\\", "/(?<=a)/"),
  );
  const query = fc.array(piece, { maxLength: 6 }).map((pieces) => pieces.join(" "));

  it("answer any query, with lines of the log in their order", () => {
    fc.assert(
      fc.property(anyLog, query, fc.boolean(), ({ events }, text, regex) => {
        const found = queryEvents(events, text, regex);
        const { test, error } = parseQuery(text, regex);
        // Marks stay, unless a kind is asked for
        const keepsMarks = !/(?:^|\s)-?kind:/.test(text);
        const wanted = text.trim() ? events.filter((event) => (keepsMarks && event.kind === "mark") || test(event)) : events;
        expect(found.events.map(({ seq }) => seq)).toEqual(wanted.map(({ seq }) => seq));
        expect(found.error).toBe(text.trim() ? error : null);
        expect(typeof parseQuery(text, regex).test({ ...events[0], point: "a:b", message: "", kind: "log" } as DebugEvent)).toBe("boolean");
      }),
      { numRuns: 300 },
    );
  });

  it("start no pattern that could hang the page", () => {
    const { events } = logOf(input.log("a".repeat(2000)));
    const slow = [
      "(a+)+$", "(a|a)*b", "a*a*a*a*b",
      // Repeats with an end, options and choices in a row, and what is too long to look through
      "a{1,100}a{1,100}a{1,100}a{1,100}a{1,100}b", `${"a?".repeat(35)}${"a".repeat(35)}`, "a?".repeat(9), "(a|a)".repeat(9), "(?:a|a|a|a)".repeat(5), "a".repeat(257),
    ];
    const started = performance.now();
    for (const source of slow) expect(queryEvents(events, `/${source}/`, false), source).toMatchObject({ error: expect.stringContaining("too slow") });
    expect(performance.now() - started).toBeLessThan(500);
    for (const source of ["a?".repeat(8), "(?:error|warn|fatal|info|debug|trace|log|mark|span)", "a|b|c|d|e|f|g|h|i|j", "\\d{4}-\\d{2}-\\d{2}", "a{1,3}b{1,3}c*", "https?://", "a".repeat(256)]) {
      expect(parseQuery(`/${source}/`).error, source).toBeNull();
    }
  });

  it("group each component and each problem once, and sum up the log", () => {
    fc.assert(
      fc.property(anyLog, ({ events }) => {
        const { renders, errors } = inspect.groupEvents(events);
        const components = events.flatMap((event) => (event.kind === "render" ? [event.component] : []));
        expect(renders.map(({ component }) => component).sort()).toEqual([...new Set(components)].sort());
        expect(new Set(errors.map(({ key }) => key)).size).toBe(errors.length);
        expect(inspect.dedupErrors(events)).toEqual(errors);
        const overview = inspect.summarizeOverview(events, { shown: events.slice(1), maxGroups: 1, maxEvents: 5 });
        expect(overview).toEqual({
          eventCount: events.length, errorKinds: errors.length, componentCount: renders.length,
          renders: renders.slice(0, 1), errors: errors.slice(0, 1), last: events.slice(1).slice(-5),
        });
        expect(inspect.summarizeOverview(events, { maxEvents: 0 }).last).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  it("prune any value to one that is JSON still, and no deeper the second time", () => {
    fc.assert(
      fc.property(hostileValue, fc.constantFrom<inspect.DepthSetting>("str", "1", "3", "5", "10", "all"), (make, depth) => {
        const pruned = inspect.pruneDebugValue(snapshotValue(make()), depth);
        expect(JSON.parse(JSON.stringify(pruned))).toEqual(pruned);
        if (depth !== "str") expect(inspect.pruneDebugValue(pruned, depth)).toEqual(pruned);
      }),
      { numRuns: 200 },
    );
  });

  it("measure a log the same live and from its trace, and a page only when it is handed one", () => {
    dsy.enable("auth:*");
    dsy.enable("perf:renders");
    dsy.disable("system:network");
    dsy.log("system:errors", "error", "one");
    const live = inspect.readHealthMetrics();
    expect(live.debugsy).toMatchObject({ eventCount: 1, errorCount: 1, stopped: false });
    expect(live.debugsy.activePoints).toBeGreaterThan(0);
    expect(inspect.readHealthMetrics({ log: parseTrace(exportTrace()) }).debugsy).toEqual(live.debugsy);
    // An older file doesn't count what it has lost, and a page has a clock of its own
    expect(inspect.readHealthMetrics({ log: { ...dsy.getSnapshot(), evictedCount: undefined as never } }).debugsy.evictedCount).toBe(0);
    expect(inspect.readHealthMetrics({ page: { performance: { now: () => 1234.5 } } }).uptimeMs).toBe(1235);
    expect(live).not.toHaveProperty("viewport");
    expect(inspect.readHealthMetrics({ page: window })).toMatchObject({ viewport: { width: window.innerWidth }, visibilityState: "visible" });
    const { timestamp: _at, uptimeMs: _up, ...page } = inspect.readHealthMetrics({ page: window });
    expect(collectors.captureHealthSnapshot({ log: false })).toMatchObject(page);
  });
});
