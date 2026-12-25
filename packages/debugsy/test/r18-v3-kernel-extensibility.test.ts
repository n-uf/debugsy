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
import { emit } from "../src/kernel/store";
import type { DebugEvent, DebugsyStore } from "../src/kernel/types";
import { freshPage, getters, hostileValue, NODE_ENVS, SCOPE_KEY, settled, STORE_KEY, withNodeEnv } from "./helpers";

const pageStore = (): DebugsyStore => (globalThis as unknown as Record<symbol, DebugsyStore>)[STORE_KEY]!;
/** An event of a custom kind, which the `DebugEvent` type doesn't list */
const events = (): Record<string, unknown>[] => dsy.getSnapshot().events as unknown as Record<string, unknown>[];
const body = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{19}$/);

beforeEach(() => freshPage());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  Reflect.deleteProperty(globalThis, SCOPE_KEY);
  freshPage();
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

  it("nothing of it lands on globalThis, and no event is kept", async () => {
    vi.resetModules();
    const { addCollector: collect, ...core } = await import("../index");
    const before = Reflect.ownKeys(globalThis);
    const received: DebugEvent[] = [];
    const remove = collect({ id: "ssr", onBatch: (batch) => void received.push(...batch) });
    const slice = core.defineSlice({ id: "ssr", init: () => ({ n: 0 }) });
    slice.get().n++;
    const removeRedactor = core.addRedactor({ id: "ssr", patterns: [/inner/] });
    core.registerEventKind({ kind: "ext:ssr", validate: () => ({}) });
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
    expect(Reflect.ownKeys(globalThis)).toEqual(before);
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
