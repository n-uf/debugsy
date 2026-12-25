/** The council's R16 (core extensibility). The file is r18 because r16 and r17 were taken. */
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addCollector,
  addRedactor,
  configureDebugsy,
  createDebugsy,
  defineModule,
  defineSlice,
  dsy,
  emitCustomEvent,
  exportTrace,
  getKernel,
  parseTrace,
  redactString,
  registerEventKind,
  snapshotValue,
} from "../index";
import { runWithDebugsyScope } from "../node";
import * as noop from "../noop";
import * as noopCore from "../noop-core";
import { createStore, emit, isEnabled, LEVELS } from "../src/kernel/store";
import type { CollectorRuntime, DebugCollector, DebugEvent, DebugsyPlugin, DebugsyStore } from "../src/kernel/types";
import { freshPage, getters, hostileValue, NODE_ENVS, SCOPE_KEY, settled, STORE_KEY, withNodeEnv } from "./helpers";

const DEFAULTS_KEY = Symbol.for("@n-uf/debugsy.defaults.v2");
const pageStore = (): DebugsyStore => (globalThis as unknown as Record<symbol, DebugsyStore>)[STORE_KEY]!;
/** An event of a custom kind, which the `DebugEvent` type doesn't list */
const events = (): Record<string, unknown>[] => dsy.getSnapshot().events as unknown as Record<string, unknown>[];
const body = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{19}$/);

beforeEach(() => freshPage());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  Reflect.deleteProperty(globalThis, SCOPE_KEY);
  Reflect.deleteProperty(globalThis, DEFAULTS_KEY);
  freshPage();
});

/**
 * What v2's `addCollector` does to a store, word for word: a runtime in the list by id, with no `remove` and no sink.
 * Whichever copy logs passes the events on.
 */
function addCollectorOfV2(s: DebugsyStore, collector: DebugCollector): () => void {
  const deliver = (runtime: CollectorRuntime): void => {
    runtime.timer = void clearTimeout(runtime.timer);
    const batch = runtime.queue;
    if (!batch.length) return;
    runtime.queue = [];
    void runtime.collector.onBatch(batch);
  };
  const runtime: CollectorRuntime = { collector, queue: [] };
  const known = s.collectors.get(collector.id);
  if (known) deliver(known);
  s.collectors.set(collector.id, runtime);
  return () => {
    deliver(runtime);
    if (s.collectors.get(collector.id) === runtime) s.collectors.delete(collector.id);
  };
}

describe("R2: v2 and v3 copies on one page", () => {
  const collect = (id: string, rest?: Partial<DebugCollector>) => {
    const got: string[] = [];
    const batches: number[] = [];
    return { got, batches, collector: { id, onBatch: (batch: readonly DebugEvent[]) => void (batches.push(batch.length), got.push(...batch.map(({ message }) => message))), ...rest } satisfies DebugCollector };
  };
  const say = (message: string, level: DebugEvent["level"] = "info", point: `${string}:${string}` = "a:b"): void => dsy.log(point, level, message);

  it("v3 passes its events on to v2's collectors, by their level, points, interval and size, each once", async () => {
    dsy.enable("*");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const plain = collect("plain");
    const picky = collect("picky", { minLevel: "warn", points: ["auth:*"] });
    const slow = collect("slow", { flushIntervalMs: 50 });
    const broken = collect("broken", { points: [null as unknown as string], onBatch: () => { throw new Error("collector"); } });
    const removes = [broken, plain, picky, slow].map(({ collector }) => addCollectorOfV2(pageStore(), collector));
    const v3 = collect("v3");
    const removeV3 = addCollector(v3.collector);
    say("one");
    say("two", "error", "auth:x");
    say("three", "info", "auth:x");
    expect(plain.got).toEqual([]);
    await settled();
    expect(plain.got).toEqual(["one", "two", "three"]);
    expect(plain.batches).toEqual([3]);
    expect(v3.got).toEqual(plain.got);
    expect(picky.got).toEqual(["two"]);
    expect(slow.got).toEqual([]);
    vi.advanceTimersByTime(60);
    expect(slow.batches).toEqual([3]);
    for (let i = 0; i < 1000; i++) say("x");
    expect(slow.batches).toEqual([3, 1000]);
    await settled();
    expect(plain.batches).toEqual([3, 1000]);
    expect(v3.got).toHaveLength(1003);
    for (const remove of [...removes, removeV3]) remove();
    say("gone");
    await settled();
    vi.advanceTimersByTime(60);
    expect([plain.got.length, slow.got.length, v3.got.length]).toEqual([1003, 1003, 1003]);
    vi.useRealTimers();
  });

  it("v3 in place of v2's: that one gets the last of its events, and none after", async () => {
    dsy.enable("*");
    const old = collect("same", { flushIntervalMs: 10_000 });
    addCollectorOfV2(pageStore(), old.collector);
    say("before");
    const next = collect("same");
    const remove = addCollector(next.collector);
    expect(old.got).toEqual(["before"]);
    say("after");
    await settled();
    expect([old.got, next.got]).toEqual([["before"], ["after"]]);
    remove();
    expect(pageStore().collectors.size).toBe(0);
  });

  it("v2's in place of v3's: that one stops, and nothing of it stays in the store", async () => {
    dsy.enable("*");
    for (const replaced of [true, false]) {
      const old = collect("same");
      const removeOld = addCollector(old.collector);
      say("before");
      const next = collect("same");
      const removeNext = addCollectorOfV2(pageStore(), next.collector);
      expect(old.got).toEqual(["before"]);
      // Found out by an event, or by the end of a burst that had none
      if (replaced) say("after");
      else dsy.enable("other");
      await settled();
      expect(old.got).toEqual(["before"]);
      expect(next.got).toEqual(replaced ? ["after"] : []);
      expect([pageStore().sinks!.size, pageStore().subscribers.size]).toEqual([0, 0]);
      // The old remover leaves the new one alone
      removeOld();
      expect(pageStore().collectors.size).toBe(1);
      removeNext();
    }
  });

  it("a server's log is on while there is a collector of either kind", () => {
    const s = createStore(undefined, true);
    expect(isEnabled(s, "a:b")).toBe(false);
    const { collector } = collect("v2");
    addCollectorOfV2(s, collector);
    expect(isEnabled(s, "a:b")).toBe(true);
  });
});

describe("a point's methods", () => {
  it("work apart from it, spread, and as callbacks", async () => {
    const point = defineModule("m", { label: "M", points: { p: { label: "P" } } }).p;
    dsy.enable("m");
    const { info, isEnabled: on, lazy, span, trace } = point;
    info("one", { a: 1 });
    expect(on()).toBe(true);
    lazy("warn", () => ({ message: "two" }));
    span("three").end();
    expect(trace("four", (inner) => inner.name)).toBe("four");
    const copy = { ...point };
    expect(Object.keys(copy).sort()).toEqual(["id", "isEnabled", "lazy", "span", "trace", ...LEVELS].sort());
    copy.success("five");
    await Promise.reject(new Error("no")).catch(point.error);
    expect(events().map(({ message, level, point: id }) => [message, level, id])).toEqual([
      ["one", "info", "m:p"],
      ["two", "warn", "m:p"],
      ["three", "info", "m:p"],
      ["four", "info", "m:p"],
      ["five", "success", "m:p"],
      ["error", "error", "m:p"],
    ]);
  });
});

describe("R16: slices", () => {
  it("are one per id, whichever copy of debugsy asks first", async () => {
    vi.resetModules();
    const a = await import("../core");
    vi.resetModules();
    const b = await import("../index");
    expect(a.dsy).not.toBe(b.dsy);
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.nat(1), fc.constantFrom("x", "y", "z"), fc.nat(9)), { maxLength: 30 }), (steps) => {
        freshPage();
        const made: string[] = [];
        const cleared: string[] = [];
        const stopped: [string, boolean][] = [];
        const define = (copy: typeof a.defineSlice, id: string) =>
          copy({
            id,
            init: () => (made.push(id), { sum: 0 }),
            onClear: (state) => {
              cleared.push(id);
              state.sum = 0;
            },
            onEmergencyStop: (_state, on) => void stopped.push([id, on]),
          });
        const slices = [a.defineSlice, b.defineSlice].map((copy) => ({ x: define(copy, "x"), y: define(copy, "y"), z: define(copy, "z") }));
        const model: Record<string, number> = {};
        for (const [copy, id, add] of steps) {
          slices[copy]![id].get().sum += add;
          model[id] = (model[id] ?? 0) + add;
          expect(slices[1 - copy]![id].get()).toBe(slices[copy]![id].get());
          expect(slices[1 - copy]![id].get().sum).toBe(model[id]);
        }
        const ids = Object.keys(model);
        expect([...made].sort()).toEqual([...ids].sort());
        // Either copy tells all of them, the ones the other made too
        b.dsy.clear();
        a.dsy.emergencyStop(true);
        b.dsy.emergencyStop(false);
        expect([...cleared].sort()).toEqual([...ids].sort());
        expect(stopped.filter(([, on]) => on).map(([id]) => id).sort()).toEqual([...ids].sort());
        expect(stopped).toHaveLength(ids.length * 2);
        for (const id of ids) expect(slices[0]![id as "x"].get().sum).toBe(0);
      }),
      { numRuns: 60 },
    );
  });

  it("keep the ring and what they may take within the limit together", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2000, max: 20_000 }),
        fc.array(fc.oneof(fc.integer({ min: 0, max: 4000 }), fc.constantFrom(NaN, -5000, -Infinity)), { maxLength: 5 }),
        fc.array(fc.nat(900), { minLength: 1, maxLength: 60 }),
        (maxBytes, sizes, logs) => {
          const debugsy = createDebugsy({ maxBytes });
          const half = logs.length >> 1;
          const log = (length: number): void => debugsy.log("a:b", "info", "m", "x".repeat(length));
          logs.slice(0, half).forEach(log);
          // A slice that arrives late takes its room from events that are there already
          sizes.forEach((size, i) => void defineSlice({ id: `s${i}`, maxBytes: size, init: () => 0 }).get(debugsy));
          const taken = sizes.reduce((sum, size) => sum + (size > 0 ? size : 0), 0);
          const check = (): void => {
            const used = debugsy.getSnapshot().events.reduce((sum, event) => sum + JSON.stringify(event).length, 0);
            expect(used).toBeLessThanOrEqual(Math.max(0, maxBytes - taken));
          };
          check();
          for (const length of logs.slice(half)) {
            log(length);
            check();
          }
          const { events: kept, evictedCount } = debugsy.getSnapshot();
          expect(kept.length + evictedCount).toBe(logs.length);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("take 64 KB of the default 8 MB unless they say otherwise", () => {
    defineSlice({ id: "plain", init: () => 0 }).get();
    dsy.enable("*");
    for (let i = 0; i < 4500; i++) dsy.log("a:b", "info", "z".repeat(2048), "z".repeat(2000));
    expect(pageStore().slices!.get("plain")!.maxBytes).toBe(65_536);
    expect(pageStore().estimatedBytes).toBeLessThanOrEqual(2 ** 23 - 65_536);
  });

  it("belong to one log each, start over on reset, and survive a callback that throws", () => {
    const slice = defineSlice({ id: "own", init: () => [] as number[] });
    const [a, b] = [createDebugsy(), createDebugsy()];
    slice.get(a).push(1);
    slice.get().push(2);
    expect([slice.get(a), slice.get(b), slice.get()]).toEqual([[1], [], [2]]);
    slice.reset(a);
    expect([slice.get(a), slice.get()]).toEqual([[], [2]]);

    const told = vi.fn();
    const broken = (): never => {
      throw new Error("slice");
    };
    defineSlice({ id: "broken", init: () => 0, onClear: broken, onEmergencyStop: broken }).get();
    defineSlice({ id: "after", init: () => 7, onClear: told, onEmergencyStop: told }).get();
    expect(() => (dsy.clear(), dsy.emergencyStop(true))).not.toThrow();
    expect(told.mock.calls).toEqual([[7], [7, true]]);
  });

  it.each([
    ["the real one", { defineSlice, createDebugsy }],
    ["/noop", noop],
    ["/noop/core", { ...noopCore, createDebugsy: noop.createDebugsy }],
  ])("make each state once, one per log: %s", (_name, copy) => {
    const init = vi.fn(() => ({ n: 0 }));
    const slice = copy.defineSlice({ id: "once", init });
    const [a, b] = [copy.createDebugsy(), copy.createDebugsy()];
    slice.reset(a);
    slice.get(a).n = 1;
    expect(init).toHaveBeenCalledTimes(1);
    expect([slice.get(a).n, slice.get(b).n, slice.get().n]).toEqual([1, 0, 0]);
    expect(init).toHaveBeenCalledTimes(3);
    slice.reset(a);
    slice.get().n = 2;
    expect([slice.get(a).n, slice.get(b).n, slice.get().n]).toEqual([0, 0, 2]);
    expect(init).toHaveBeenCalledTimes(4);
  });

  it("a limit that is no number is the default one, and lifts nothing", () => {
    for (const wrong of [NaN, Infinity, -Infinity, "9" as unknown as number]) {
      const debugsy = createDebugsy({ maxEvents: wrong, maxBytes: 5000 });
      for (let i = 0; i < 100; i++) debugsy.log("a:b", "info", "x".repeat(200));
      expect(debugsy.getSnapshot().events.length).toBeLessThan(20);
      const other = createDebugsy({ maxEvents: 10, maxBytes: wrong });
      defineSlice({ id: "wide", maxBytes: wrong, init: () => 0 }).get(other);
      for (let i = 0; i < 30; i++) other.log("a:b", "info", "x");
      expect(other.getSnapshot().events).toHaveLength(10);
    }
  });
});

describe("R16: events of custom kinds", () => {
  const cart = { kind: "ext:cart", validate: (raw: Readonly<Record<string, unknown>>) => (typeof raw.total === "number" ? { total: raw.total } : null) } as const;

  it("are recorded while their point is on, under ext: names only, and can't pass for another event", () => {
    emitCustomEvent("ext:cart", { point: "shop:cart", total: 1 });
    expect(events()).toEqual([]);
    dsy.enable("shop");
    emitCustomEvent("ext:cart", { point: "shop:cart", total: 1, seq: 99, ts: 5, monoMs: 5, kind: "error" });
    emitCustomEvent("log" as "ext:log", { point: "shop:cart", message: "no" });
    emitCustomEvent("ext:cart", { point: "shop:cart", level: "warn", message: "low", tags: ["a"], total: 2 });
    expect(events()).toMatchObject([
      { kind: "ext:cart", seq: 1, point: "shop:cart", level: "info", message: "ext:cart", total: 1 },
      { kind: "ext:cart", seq: 2, level: "warn", message: "low", tags: ["a"], total: 2 },
    ]);
    expect(events()[0]!.ts).toBeGreaterThan(5);
  });

  it("never break the app, whatever is in them", () => {
    dsy.enable("*");
    fc.assert(
      fc.property(hostileValue, (make) => {
        const value = make();
        getters.ran = 0;
        expect(() => emitCustomEvent("ext:any", { point: "a:b", value })).not.toThrow();
        expect(() => emitCustomEvent("ext:any", value as { point: "a:b" })).not.toThrow();
        const trap = Object.defineProperty({ point: "a:b" as const }, "x", { enumerable: true, get: () => getters.ran++ });
        emitCustomEvent("ext:any", trap);
        expect(getters.ran).toBe(0);
      }),
      { numRuns: 200 },
    );
  });

  it("let no raw value out through the fields every event has", () => {
    dsy.enable("*");
    const raw = { user: "MARK" };
    withNodeEnv("production", () => {
      emitCustomEvent("ext:x", { point: "a:b", level: raw as never, message: raw as never, tags: [raw], traceId: raw, spanId: [raw], data: raw });
      emitCustomEvent("ext:x", { point: "a:b", tags: raw });
      emitCustomEvent("ext:x", { point: raw as never });
    });
    expect(JSON.stringify(events())).not.toContain("MARK");
    expect(events()).toMatchObject([
      { level: "info", message: "object(1)", tags: ["object(1)"], traceId: "object(1)", spanId: "array(1)", data: { $t: "hidden", shape: "object(1)" } },
      { message: "ext:x" },
    ]);
  });

  it("take a name of their own after ext:, and leave out what isn't there or would reach a prototype", () => {
    dsy.enable("*");
    for (const kind of ["ext:", "ext", "log", "", undefined, null, 7, { toString: () => "ext:x" }] as unknown as "ext:x"[]) {
      expect(() => registerEventKind({ kind, validate: () => ({}) })()).not.toThrow();
      expect(pageStore().customEventSchemas?.size ?? 0).toBe(0);
      emitCustomEvent(kind, { point: "a:b" });
    }
    expect(events()).toEqual([]);

    const payload = JSON.parse('{"point":"a:b","__proto__":{"polluted":1},"constructor":1,"prototype":2,"fine":3}') as { point: "a:b" };
    emitCustomEvent("ext:x", { ...payload, message: undefined, level: undefined, tags: undefined, traceId: undefined, spanId: undefined });
    emitCustomEvent("ext:x", payload);
    for (const event of events()) {
      expect(event).toMatchObject({ kind: "ext:x", level: "info", message: "ext:x", fine: 3 });
      expect(Object.keys(event).sort()).toEqual(["fine", "kind", "level", "message", "monoMs", "point", "seq", "ts"]);
      expect(Object.getPrototypeOf(event)).toBe(Object.prototype);
    }
    expect(({} as { polluted?: number }).polluted).toBeUndefined();
  });

  it("have 64 tags at most, read without running any of the app's code", () => {
    dsy.enable("*");
    const ran = vi.fn(() => "x");
    const trap = Object.defineProperty(["a", "b"], "1", { get: ran });
    trap.map = ran as never;
    const proxy = new Proxy(["a"], { get: ran });
    emitCustomEvent("ext:x", { point: "a:b", tags: trap });
    emitCustomEvent("ext:x", { point: "a:b", tags: proxy });
    emitCustomEvent("ext:x", { point: "a:b", tags: Array.from({ length: 1e6 }, (_, i) => `t${i}`) });
    expect(ran).not.toHaveBeenCalled();
    const tags = events().map((event) => event.tags as string[]);
    expect(tags.map(({ length }) => length)).toEqual([2, 1, 64]);
    expect([tags[0]![0], tags[1]![0], tags[2]!.at(-1)]).toEqual(["a", "a", "t63"]);
  });

  it("come back from a trace as they went in, once their kind is known", () => {
    dsy.enable("*");
    fc.assert(
      fc.property(fc.array(fc.record({ total: fc.double({ noNaN: true, noDefaultInfinity: true }), note: fc.string() }), { maxLength: 8 }), (carts) => {
        dsy.clear();
        const forget = registerEventKind({ kind: "ext:cart", validate: ({ total, note }) => ({ total, note }) });
        for (const { total, note } of carts) {
          emitCustomEvent("ext:cart", { point: "shop:cart", total, note });
          dsy.log("a:b", "info", note, { total });
        }
        dsy.mark("end");
        const trace = parseTrace(exportTrace());
        expect(trace).toEqual(JSON.parse(exportTrace()));
        expect([trace.schemaVersion, trace.events.length]).toEqual([2, carts.length * 2 + 1]);
        forget();
        // Nobody knows the kind any more: dropped, counted, and the rest stays
        const less = parseTrace(exportTrace());
        expect(less.events).toEqual(trace.events.filter(({ kind }) => kind === "log" || kind === "mark"));
        expect(less.droppedCount).toBe(trace.droppedCount + carts.length);
      }),
      { numRuns: 60 },
    );
  });

  it("are dropped from a file unless their schema takes them, and keep only what it returns", () => {
    const base = { seq: 1, ts: 1, monoMs: 1, point: "shop:cart", level: "info", message: "m" };
    const read = (...raw: unknown[]): readonly unknown[] => parseTrace(JSON.stringify({ schemaVersion: 2, events: raw })).events;
    const event = { ...base, kind: "ext:cart", total: 3, extra: "<img onerror>" };
    expect(read(event)).toEqual([]);
    const forget = registerEventKind(cart);
    expect(read(event)).toEqual([{ ...base, kind: "ext:cart", total: 3 }]);
    fc.assert(
      fc.property(fc.jsonValue(), (total) => {
        expect(read({ ...event, total })).toHaveLength(typeof total === "number" ? 1 : 0);
      }),
    );
    // Not for a schema to vouch for: what every event has must be right first
    for (const wrong of [{ seq: "1" }, { ts: null }, { point: 7 }, { level: "loud" }, { tags: "a" }, { data: [1] }]) expect(read({ ...event, ...wrong })).toEqual([]);
    forget();

    registerEventKind({ kind: "ext:cart", validate: () => ({ kind: "log", seq: 7, point: "system:errors" }) });
    expect(read(event)).toEqual([{ ...base, kind: "ext:cart" }]);
    for (const validate of [() => undefined, () => null, () => true as unknown as object, () => [], (): never => { throw new Error("no"); }]) {
      registerEventKind({ kind: "ext:cart", validate });
      expect(read(event)).toEqual([]);
    }
    // A schema for one of debugsy's own kinds has no say
    registerEventKind({ kind: "mystery" as "ext:x", validate: () => ({}) });
    expect(read({ ...base, kind: "mystery" }, { ...base, kind: "constructor" }, { ...base, kind: "__proto__" })).toEqual([]);
  });

  it("sit among debugsy's own, which are checked by kind too", () => {
    const base = { ts: 1, monoMs: 1, point: "a:b", level: "info", message: "m" };
    const good = [
      { ...base, seq: 1, kind: "log", data: { $t: "undefined" } },
      { ...base, seq: 2, kind: "span", status: "ok", durationMs: 1, annotations: ["x"] },
      { ...base, seq: 3, kind: "render", component: "C", changes: [{ key: "a", verdict: "added", to: 1 }] },
      { ...base, seq: 4, kind: "error", source: "s", count: 1, breadcrumbs: [{ ts: 1, type: "click", target: "a" }] },
      { ...base, seq: 5, kind: "store", store: "s", changes: [] },
      { ...base, seq: 6, kind: "mark", markId: "mark-6" },
    ];
    const read = (list: unknown[]) => parseTrace(JSON.stringify({ schemaVersion: 2, events: list, droppedCount: 2 }));
    expect(read(good)).toMatchObject({ events: good, droppedCount: 2 });
    // A field no event of the kind has is left out
    expect(read([{ ...good[0]!, changes: "boom", breadcrumbs: 1 }]).events).toEqual([good[0]]);
    const bad = [
      null, 7, [], {},
      { ...good[1]!, durationMs: "1" },
      { ...good[1]!, annotations: [[1]] },
      { ...good[2]!, component: undefined },
      { ...good[2]!, changes: [{ key: "a" }] },
      { ...good[3]!, breadcrumbs: [1] },
      { ...good[4]!, changes: undefined },
      { ...good[5]!, markId: 6 },
      { ...good[0]!, seq: 0 },
    ];
    for (const event of bad) expect(read([event])).toMatchObject({ events: [], droppedCount: 3 });
    // Each has a number of its own, going up
    expect(read([good[1], good[0], good[1], good[2]]).events).toEqual([good[1], good[2]]);
  });
});

describe("R16: a trace file is anybody's", () => {
  const base = { seq: 1, ts: 1, monoMs: 1, point: "a:b", level: "info", message: "m" };
  const parse = (events: string, rest = ""): ReturnType<typeof parseTrace> => parseTrace(`{"schemaVersion":2,"events":[${events}]${rest}}`);
  const read = (event: object): unknown => parse(JSON.stringify({ ...base, ...event })).events[0];

  it("no key of it reaches a prototype, however deep", () => {
    const trace = parse(
      '{"seq":1,"ts":1,"monoMs":1,"point":"a:b","level":"info","message":"m","kind":"log","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}',
      ',"__proto__":{"polluted":1},"modules":{"__proto__":{"polluted":1},"m":{"label":"M","constructor":1,"points":{}}}',
    );
    const seen = JSON.stringify(trace);
    expect(seen).not.toMatch(/polluted|__proto__|constructor|prototype/);
    expect(trace.modules).toEqual({ m: { label: "M", points: {} } });
    for (const object of [trace, trace.events[0]!, trace.modules]) {
      expect(Object.getPrototypeOf(object)).toBe(Object.prototype);
      expect((object as { polluted?: number }).polluted).toBeUndefined();
    }
    let handed: object = {};
    registerEventKind({ kind: "ext:x", validate: (raw) => (handed = raw) });
    parse('{"seq":1,"ts":1,"monoMs":1,"point":"a:b","level":"info","message":"m","kind":"ext:x","own":{"__proto__":{"polluted":1}}}');
    expect(JSON.stringify(handed)).toContain('"own":{}');
  });

  it("what can't be turned into text or a number is dropped, and never throws", () => {
    const nasty = '{"toString":null,"valueOf":null}';
    for (const field of ["kind", "seq", "ts", "level", "message", "data"]) {
      const text = JSON.stringify({ ...base, kind: "log", data: 1 }).replace(new RegExp(`"${field}":("[^"]*"|\\d+)`), `"${field}":${nasty}`);
      expect(text).toContain(nasty);
      expect(parse(text)).toMatchObject({ events: [], droppedCount: 1 });
    }
    fc.assert(
      fc.property(fc.array(fc.oneof(fc.jsonValue(), fc.record({ kind: fc.constantFrom("log", "span", "ext:x", "c", "v", "toString"), seq: fc.jsonValue(), data: fc.jsonValue() }))), (list) => {
        expect(parseTrace(JSON.stringify({ schemaVersion: 2, events: list })).droppedCount).toBe(list.length);
      }),
    );
    expect(() => parseTrace("null")).toThrow("Not a debugsy v2 trace");
    expect(() => parseTrace('{"schemaVersion":2,"events":{"length":1}}')).toThrow("Not a debugsy v2 trace");
  });

  it("counts what it drops on top of a number, never of a text", () => {
    expect(parse("7", ',"droppedCount":"9"').droppedCount).toBe(1);
    expect(parse("7", ',"droppedCount":1e999').droppedCount).toBe(1);
    expect(parse("7", ',"droppedCount":{"valueOf":null}').droppedCount).toBe(1);
    expect(parse("7", ',"droppedCount":4').droppedCount).toBe(5);
    expect(parse("").droppedCount).toBe(0);
  });

  it("a schema can't fill in what every event has, not even where the file has nothing", () => {
    const forget = registerEventKind({
      kind: "ext:x",
      validate: () => ({ kind: "log", seq: 9, ts: 9, monoMs: 9, point: "x:y", level: "error", message: "x", tags: "boom", traceId: 1, spanId: {}, data: [1], mine: 1 }),
    });
    expect(read({ kind: "ext:x" })).toEqual({ ...base, kind: "ext:x", mine: 1 });
    expect(read({ kind: "ext:x", tags: ["a"], data: { $t: "undefined" } })).toEqual({ ...base, kind: "ext:x", tags: ["a"], data: { $t: "undefined" }, mine: 1 });
    forget();
  });

  it("keeps the listed fields of what is in an event too, and only words it knows", () => {
    const change = { key: "a", verdict: "added", to: { $t: "undefined" }, count: 1, frequent: true, phase: "init" };
    const crumb = { ts: 1, type: "navigation", target: "/" };
    const more = { html: "<img onerror>" };
    expect(read({ kind: "store", store: "s", changes: [{ ...change, ...more, to: { ...change.to, ...more } }] })).toEqual({ ...base, kind: "store", store: "s", changes: [change] });
    expect(read({ kind: "error", source: "s", count: 1, breadcrumbs: [{ ...crumb, ...more }] })).toEqual({ ...base, kind: "error", source: "s", count: 1, breadcrumbs: [crumb] });
    for (const type of ["click", "navigation", "nav", "input", "visibility", "focus"]) expect(read({ kind: "error", source: "s", count: 1, breadcrumbs: [{ ...crumb, type }] })).toBeDefined();
    for (const type of ["boom", ["click"], null, 1]) expect(read({ kind: "error", source: "s", count: 1, breadcrumbs: [{ ...crumb, type }] })).toBeUndefined();
    for (const status of ["ok", "error", "cancelled", "expired"]) expect(read({ kind: "span", status, durationMs: 1 })).toBeDefined();
    for (const status of ["boom", ["ok"], "", null, "toString"]) expect(read({ kind: "span", status, durationMs: 1 })).toBeUndefined();
  });

  it("takes every value a snapshot can be, and none that only looks like one", () => {
    const wide = { maxMs: 0, s: "x", n: [NaN, -0, 1n, Symbol("s"), new Date(0), /x/g, () => {}, undefined, null, true], m: new Map([[{ a: 1 }, new Set([1])]]), e: new Error("no", { cause: 1 }), b: new Uint8Array(3), el: { $$typeof: Symbol.for("react.element"), type: "a" }, get g() { return 1; }, password: "x" };
    const self = Object.assign(wide, { long: "é".repeat(3000), deep: [[[[[[[[1]]]]]]]] });
    const value = snapshotValue({ self, again: self });
    expect(read({ kind: "log", data: value })).toEqual({ ...base, kind: "log", data: value });
    fc.assert(
      fc.property(hostileValue, (make) => {
        const data = snapshotValue(make());
        expect(read({ kind: "log", data })).toEqual(JSON.parse(JSON.stringify({ ...base, kind: "log", data })));
      }),
      { numRuns: 100 },
    );
    const bad = [
      {}, [], [1], { $t: "boom" }, { $t: 1 }, { $t: ["undefined"] }, { $t: "toString" }, { $t: "number" }, { $t: "number", v: 1 }, { $t: "string", v: "x" }, { $t: "function", name: "f" },
      { $t: "error", name: "E" }, { $t: "array", size: 1 }, { $t: "array", size: 1, items: {} }, { $t: "array", size: 1, items: [[1]] }, { $t: "map", size: 1, entries: [[1]] },
      { $t: "map", size: 1, entries: [[1, 2, 3]] }, { $t: "object", size: 1, entries: [[1, 1]] }, { $t: "object", size: 1, entries: [["a", { $t: "boom" }]] }, { $t: "bytes", type: "x", byteLength: 1, preview: ["1"] },
      { $t: "dom" }, { $t: "ref" }, { $t: "redacted" }, { $t: "hidden", shape: 1 },
    ];
    for (const data of bad) expect(read({ kind: "log", data }), JSON.stringify(data)).toBeUndefined();
    let deep: unknown = 1;
    for (let i = 0; i < 200; i++) deep = { $t: "array", id: 1, size: 1, items: [deep] };
    expect(read({ kind: "log", data: deep })).toBeUndefined();
  });
});

describe("R16: redaction on every way in", () => {
  it.each(NODE_ENVS)("scrubs custom events, and hides their values outside development and test (NODE_ENV %s)", async (env) => {
    vi.stubEnv("NODE_ENV", env);
    dsy.enable("*");
    const collected: DebugEvent[] = [];
    const remove = addCollector({ id: "r16", onBatch: (batch) => void collected.push(...batch) });
    await fc.assert(
      fc.asyncProperty(body, async (secret) => {
        dsy.clear();
        emitCustomEvent("ext:pay", {
          point: "shop:pay",
          message: `Bearer ${secret}`,
          tags: [`sk-1${secret}`],
          password: secret,
          note: `password=${secret}`,
          statusId: `token=${secret}`,
          deep: { apiKey: secret, list: [`ghp_${secret}`] },
          [`sk-1${secret}`]: 1,
          plain: `MARK${secret}`,
        });
        await settled();
        const out = JSON.stringify([dsy.getSnapshot(), collected.splice(0), exportTrace()]);
        const shows = env === "development" || env === "test";
        expect(out.replaceAll(`MARK${secret}`, "")).not.toContain(secret);
        expect(out.includes(`MARK${secret}`)).toBe(shows);
        expect(events()[0]).toMatchObject({
          password: { $t: "redacted", reason: "key" },
          ...(!shows && { plain: { $t: "hidden", shape: "string(24)" }, deep: { $t: "hidden", shape: "object(2)" } }),
        });
      }),
      { numRuns: 25 },
    );
    remove();
  });

  it.each(NODE_ENVS)("takes an extension's keys and patterns until they are removed (NODE_ENV %s)", (env) => {
    vi.stubEnv("NODE_ENV", env);
    dsy.enable("*");
    const send = (): Record<string, unknown> => {
      dsy.log("a:b", "info", "order 1234-5678", { "iban-code": "MARK", at: "9999-0000" });
      emitCustomEvent("ext:x", { point: "a:b", ibanCode: "MARK" });
      return { text: JSON.stringify(events().slice(-2)), last: events().at(-1) };
    };
    const remove = addRedactor({ id: "bank", keys: ["IBAN_code"], patterns: [/\d{4}-\d{4}/y] });
    const check = (): void => {
      const { text, last } = send();
      expect(text).not.toMatch(/\d{4}-\d{4}|MARK/);
      expect(last).toMatchObject({ ibanCode: { $t: "redacted", reason: "key" } });
      expect(redactString("see 1111-2222")).toBe("see [REDACTED]");
    };
    check();
    // No setting takes it back
    configureDebugsy({ redactAllowKeys: ["ibanCode"], redactKeys: [], redactPatterns: [], persistKey: false });
    check();
    // Another of the same id replaces it, and the old remover leaves that one alone
    const removeNext = addRedactor({ id: "bank", keys: ["ibanCode"], patterns: [/\d{4}-\d{4}/] });
    remove();
    check();
    removeNext();
    expect(send().text).toContain("1234-5678");
  });

  it.each([
    ["the app's redactPatterns", () => configureDebugsy({ redactPatterns: [/ORD-\d+/], persistKey: false })],
    ["an addRedactor", () => void addRedactor({ id: "orders", patterns: [/ORD-\d+/] })],
  ])("scrubs every field of a custom event by %s, whatever it is called, on every way out", async (_by, set) => {
    dsy.enable("*");
    set();
    const collected: DebugEvent[] = [];
    const remove = addCollector({ id: "r16", onBatch: (batch) => void collected.push(...batch) });
    // Names that are debugsy's own words on its own events, and ids of the app's
    const names = ["orderId", "markId", "parentSpanId", "source", "type", "status", "reason", "verdict", "phase", "shape", "$t", "store", "plain"];
    const own = Object.fromEntries(names.map((name) => [name, `see ORD-1234`]));
    emitCustomEvent("ext:order", { point: "shop:ORD-1", traceId: "ORD-2", spanId: "ORD-3", ...own });
    // Past the snapshots `emitCustomEvent` makes, which are scrubbed already: `emit` lets nothing through by itself
    emit(pageStore(), { kind: "ext:order", point: "shop:ORD-1", level: "info", message: "ORD-1234", traceId: "ORD-2", spanId: "ORD-3", ...own } as never);
    await settled();
    remove();

    const scrubbed = Object.fromEntries(names.map((name) => [name, "see [REDACTED]"]));
    // What every event has stays: filters and traces go by it
    const kept = { kind: "ext:order", point: "shop:ORD-1", level: "info", traceId: "ORD-2", spanId: "ORD-3" };
    const { events: exported } = JSON.parse(exportTrace()) as { events: unknown[] };
    for (const [way, found] of Object.entries({ ring: events(), collected, exported })) {
      expect(found, way).toHaveLength(2);
      for (const event of found) expect(event, way).toMatchObject({ ...kept, ...scrubbed });
      expect(JSON.stringify(found), way).not.toContain("ORD-1234");
    }
  });

  it("leaves debugsy's own ids and words on its own events to filter by", () => {
    dsy.enable("*");
    configureDebugsy({ redactPatterns: [/mark|manual/], persistKey: false });
    const { markId } = dsy.mark("here");
    emit(pageStore(), { kind: "error", point: "system:errors", level: "error", message: "manual", source: "manual", count: 1 });
    expect(events()).toMatchObject([{ kind: "mark", point: "system:marks", markId }, { source: "manual", message: "[REDACTED]" }]);
  });

  it("asks a transform about every value it opens, and redacts when it throws", () => {
    const remove = addRedactor({
      id: "t",
      transform: (key, value) => {
        if (value === "boom") throw new Error("transform");
        return key === "email" || value === 42 ? { redacted: true, reason: "pii" } : undefined;
      },
    });
    const pii = { $t: "redacted", reason: "pii" };
    expect(snapshotValue({ email: "a@b.c", list: [42, 1], m: new Map([["email", "x"]]), bad: "boom" })).toMatchObject({
      entries: [["email", pii], ["list", { items: [pii, 1] }], ["m", { entries: [["email", pii]] }], ["bad", { $t: "redacted", reason: "error" }]],
    });
    dsy.enable("*");
    emitCustomEvent("ext:x", { point: "a:b", email: "a@b.c" });
    expect(events()[0]).toMatchObject({ email: pii });
    remove();
    expect(snapshotValue(42)).toBe(42);
  });

  it("goes by what a transform says, not by whether it says something", () => {
    const answers: unknown[] = [{ redacted: true, reason: "pii" }, { redacted: true }, { redacted: true, reason: { raw: "MARK" } }, { redacted: false, reason: "no" }, {}, true, "yes", null];
    const seen = answers.map((answer) => {
      const remove = addRedactor({ id: "t", transform: () => answer as undefined });
      const value = snapshotValue(1);
      remove();
      return value;
    });
    const redacted = (reason: string) => ({ $t: "redacted", reason });
    expect(seen).toEqual([redacted("pii"), redacted("custom"), redacted("custom"), 1, 1, 1, 1, 1]);
  });
});

describe("R16: plugins", () => {
  it("are undone whole, in both copies' eyes, and only their own part", () => {
    const kernel = getKernel();
    expect(kernel).toMatchObject({ schemaVersion: 2, dsy });
    const stayed = kernel.addRedactor({ id: "stays", patterns: [/stays/] });
    const cleanup = vi.fn();
    const remove = kernel.use({
      id: "p",
      setup: (inner) => {
        inner.addRedactor({ id: "p", patterns: [/plugged/] });
        inner.registerEventKind({ kind: "ext:p", validate: () => ({}) });
        inner.use({ id: "nested", setup: ({ addRedactor: add }) => void add({ id: "nested", patterns: [/nested/] }) });
        return cleanup;
      },
    });
    const text = "plugged nested stays";
    expect(redactString(text)).toBe("[REDACTED] [REDACTED] [REDACTED]");
    expect(pageStore().customEventSchemas!.has("ext:p")).toBe(true);
    remove();
    remove();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(redactString(text)).toBe("plugged nested [REDACTED]");
    expect(pageStore().customEventSchemas!.size).toBe(0);
    stayed();
    expect(redactString(text)).toBe(text);
  });

  it("are undone the last thing first: a cleanup still logs under the plugin's own redactors, and no subscriber stays", async () => {
    dsy.enable("*");
    const order: string[] = [];
    const heard = vi.fn();
    const plugin: DebugsyPlugin = {
      id: "p",
      setup: (kernel) => {
        kernel.addRedactor({ id: "p", patterns: [/plugged/] });
        kernel.dsy.subscribe(heard);
        kernel.use({ id: "inner", setup: () => () => void order.push("inner") });
        return () => {
          order.push("outer");
          kernel.dsy.log("a:b", "info", "plugged");
        };
      },
    };
    const remove = getKernel().use(plugin);
    dsy.log("a:b", "info", "plugged");
    await settled();
    expect(heard).toHaveBeenCalledTimes(1);
    remove();
    expect(order).toEqual(["outer", "inner"]);
    expect(events().map(({ message }) => message)).toEqual(["[REDACTED]", "[REDACTED]"]);
    expect(pageStore().subscribers.size).toBe(0);
    dsy.log("a:b", "info", "plugged");
    await settled();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(events().at(-1)!.message).toBe("plugged");
  });

  it("that throw leave the app alone, and what they had added can still be undone", () => {
    const remove = getKernel().use({
      id: "bad",
      setup: ({ addRedactor: add }) => {
        add({ id: "bad", patterns: [/half/] });
        throw new Error("setup");
      },
    });
    expect(redactString("half")).toBe("[REDACTED]");
    expect(remove).not.toThrow();
    expect(redactString("half")).toBe("half");
  });
});

describe("R16: marks count what came before them", () => {
  it("over the whole page load, for the last 32 marks", () => {
    const step = fc.constantFrom("log", "error", "render", "mark", "clear");
    fc.assert(
      fc.property(fc.array(step, { maxLength: 120 }), fc.integer({ min: 1, max: 10 }), (steps, maxEvents) => {
        freshPage();
        configureDebugsy({ maxEvents });
        dsy.enable("*");
        const model = { total: 0, errors: 0, renders: 0 };
        const marks: object[] = [];
        for (const what of steps) {
          if (what === "clear") dsy.clear();
          else {
            model.total++;
            if (what === "log") dsy.log("a:b", "error", "a log of an error is a log");
            else if (what === "mark") marks.push({ ...dsy.mark("m"), ...model });
            else {
              model[`${what}s`]++;
              ownEvent(what);
            }
          }
        }
        expect(dsy.getSnapshot().marks ?? []).toEqual(marks.slice(-32));
        expect(parseTrace(exportTrace()).marks ?? []).toEqual(marks.slice(-32));
      }),
      { numRuns: 60 },
    );
  });
});

/** One of the kinds that the layers above record */
function ownEvent(kind: "error" | "render"): void {
  const base = { point: "a:b", level: "info", message: "m" } as const;
  emit(pageStore(), kind === "error" ? { ...base, kind, source: "s", count: 1 } : { ...base, kind, component: "C" });
}

describe("R16: the built-in points", () => {
  it("say what they are for in development, and carry no prose in production", () => {
    const points = (): Record<string, { label: string; description?: string }> => {
      const { system, perf } = createDebugsy().getSnapshot().modules;
      return { ...system!.points, ...perf!.points };
    };
    const ids = ["errors", "react", "stores", "marks", "network", "renders", "profiler", "longtasks", "resources"];
    for (const point of ids) expect(points()[point]!.description!.length).toBeGreaterThan(20);
    withNodeEnv("production", () => expect(points()).toEqual(Object.fromEntries(ids.map((id) => [id, { label: id }]))));
  });
});

describe("R16: on a server", () => {
  beforeEach(() => vi.stubGlobal("window", undefined));

  it("only what is there to redact by lands on globalThis, for as long as it is there, and no event is kept", async () => {
    vi.resetModules();
    const { addCollector: collect, ...core } = await import("../index");
    const before = Reflect.ownKeys(globalThis);
    const received: DebugEvent[] = [];
    const remove = collect({ id: "ssr", onBatch: (batch) => void received.push(...batch) });
    const slice = core.defineSlice({ id: "ssr", init: () => ({ n: 0 }) });
    slice.get().n++;
    core.dsy.log("a:b", "info", "an ordinary line");
    await settled();
    expect(received.splice(0)).toHaveLength(1);
    expect(Reflect.ownKeys(globalThis)).toEqual(before);
    const removeRedactor = core.addRedactor({ id: "ssr", patterns: [/inner/] });
    const removeKind = core.registerEventKind({ kind: "ext:ssr", validate: () => ({}) });
    expect(Reflect.ownKeys(globalThis)).toEqual([...before, DEFAULTS_KEY]);
    core.getKernel().use({ id: "ssr", setup: () => undefined });
    core.defineModule("m", { label: "M", points: { p: { label: "P" } } }).p.info("inner");
    core.emitCustomEvent("ext:ssr", { point: "m:p", password: "hunter2" });
    core.dsy.mark("here");
    await settled();
    expect(received).toMatchObject([{ message: "[REDACTED]" }, { kind: "ext:ssr" }, { kind: "mark" }]);
    expect(JSON.stringify(received)).not.toContain("hunter2");
    expect(core.dsy.getSnapshot().events).toEqual([]);
    // Marks and counts are a log too, and one request's aren't another's
    expect(core.dsy.getSnapshot().marks).toBeUndefined();
    remove();
    removeRedactor();
    expect(Reflect.ownKeys(globalThis)).toEqual([...before, DEFAULTS_KEY]);
    removeKind();
    removeKind();
    expect(Reflect.ownKeys(globalThis)).toEqual(before);
  });

  it("what is added as the server starts holds in every scope after it, whichever copy added it", async () => {
    const early = runWithDebugsyScope((debugsy) => debugsy);
    vi.resetModules();
    const other = await import("../core");
    const forget = [
      other.addRedactor({ id: "start", keys: ["iban"], patterns: [/start-\w+/] }),
      other.registerEventKind({ kind: "ext:start", validate: ({ total }) => ({ total }) }),
    ];
    const own = [
      addRedactor({ id: "own", patterns: [/own-\w+/] }),
    ];
    const read = (): unknown =>
      parseTrace(JSON.stringify({ schemaVersion: 2, events: [{ kind: "ext:start", seq: 1, ts: 1, monoMs: 1, point: "a:b", level: "info", message: "m", total: 1 }] })).events.length;
    const { p } = defineModule("m", { label: "M", points: { p: { label: "P" } } });
    const run = (name: string, wait: number) =>
      runWithDebugsyScope(async (debugsy) => {
        addRedactor({ id: name, patterns: [new RegExp(`only-${name}`)] });
        registerEventKind({ kind: `ext:${name}`, validate: () => ({}) });
        // Replaces the default for this request alone
        if (name === "b") addRedactor({ id: "own", patterns: [/nothing/] });
        await new Promise((resolve) => setTimeout(resolve, wait));
        p.info("start-1 own-1 only-a only-b", { iban: "MARK" });
        return [debugsy.getSnapshot().events[0]!, read()] as const;
      });
    const [a, b] = await Promise.all([run("a", 6), run("b", 1)]);
    expect([a[0].message, b[0].message]).toEqual([
      "[REDACTED] [REDACTED] [REDACTED] only-b",
      "[REDACTED] own-1 only-a [REDACTED]",
    ]);
    for (const [event, known] of [a, b]) {
      expect(JSON.stringify(event)).not.toContain("MARK");
      expect(known).toBe(1);
    }
    // Nothing of a request's got into the defaults, nor the defaults into a scope that was there before them
    const defaults = (globalThis as unknown as Record<symbol, Pick<DebugsyStore, "customRedactors" | "customEventSchemas">>)[DEFAULTS_KEY]!;
    expect([...defaults.customRedactors!.keys()]).toEqual(["start", "own"]);
    expect([...defaults.customEventSchemas!.keys()]).toEqual(["ext:start"]);
    early.log("a:b", "info", "start-1");
    expect(early.getSnapshot().events[0]!.message).toBe("start-1");
    for (const remove of [...forget, ...own]) remove();
    expect(DEFAULTS_KEY in globalThis).toBe(false);
    expect(await run("c", 0)).toMatchObject([{ message: "start-1 own-1 only-a only-b" }, 0]);
  });

  it("each scope has its own slices, redactors and custom events", async () => {
    const slice = defineSlice({ id: "request", init: () => [] as string[] });
    const { p } = defineModule("m", { label: "M", points: { p: { label: "P" } } });
    const run = (name: string, wait: number) =>
      runWithDebugsyScope(async (debugsy) => {
        slice.get().push(name);
        addRedactor({ id: "r", patterns: [new RegExp(`only-${name}`)] });
        await new Promise((resolve) => setTimeout(resolve, wait));
        p.info("only-a only-b");
        debugsy.log("m:p", "info", "only-a only-b");
        emitCustomEvent("ext:r", { point: "m:p", name });
        expect(slice.get(debugsy)).toBe(slice.get());
        return [slice.get().join(), ...debugsy.getSnapshot().events.map(({ message }) => message)];
      });
    expect(await Promise.all([run("a", 6), run("b", 1)])).toEqual([
      ["a", "[REDACTED] only-b", "[REDACTED] only-b", "ext:r"],
      ["b", "only-a [REDACTED]", "only-a [REDACTED]", "ext:r"],
    ]);
    expect(slice.get()).toEqual([]);
    expect(dsy.getSnapshot().events).toEqual([]);
  });
});
