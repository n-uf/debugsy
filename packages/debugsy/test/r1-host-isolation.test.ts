// @vitest-environment node
import fc from "fast-check";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { addCollector, attachStore, computeChangeVerdict, createDebugsy, defineModule, dsy, exportTrace, snapshotValue } from "../index";
import { DebugsyPanel } from "../panel";
import { getters, hostileValue, settled } from "./helpers";

describe("R1: the host stays as it was, whatever is logged", () => {
  it("runs without a window", () => {
    expect(typeof window).toBe("undefined");
  });

  it("snapshots any value into small plain JSON, and runs none of its code", () => {
    fc.assert(
      fc.property(hostileValue, (make) => {
        const value = make();
        getters.ran = 0;
        const copy = snapshotValue(value);
        const json = JSON.stringify(copy);
        expect(JSON.parse(json)).toEqual(copy);
        // 400 nodes of at most 2 KB would be the worst case
        expect(json.length).toBeLessThan(1_000_000);
        expect(getters.ran).toBe(0);
      }),
      { numRuns: 400 },
    );
  });

  it("compares any two values without running their code", () => {
    fc.assert(
      fc.property(hostileValue, hostileValue, (a, b) => {
        getters.ran = 0;
        computeChangeVerdict(a(), b());
        expect(getters.ran).toBe(0);
      }),
      { numRuns: 400 },
    );
  });

  it("logs any value without adding a thing to globalThis", async () => {
    const before = Reflect.ownKeys(globalThis);
    const received: unknown[] = [];
    const remove = addCollector({ id: "r1", onBatch: (events) => void received.push(...events) });
    await fc.assert(
      fc.asyncProperty(hostileValue, fc.string(), async (make, message) => {
        const value = make();
        getters.ran = 0;
        const { point } = defineModule("r1", { label: "R1", points: { point: { label: "Point" } } });
        point.info(message, value, { cause: value });
        dsy.log("r1:other", "warn", message, value);
        dsy.mark(message, value);
        point.trace(message, (span) => span.annotate({ value }), value);
        await settled();
        expect(getters.ran).toBe(0);
      }),
      { numRuns: 200 },
    );
    remove();
    expect(received.length).toBeGreaterThanOrEqual(800);
    expect(Reflect.ownKeys(globalThis)).toEqual(before);
  });

  it("keeps no event on a server, and drops them when nobody collects", () => {
    // The log is the module's own there: a collector left behind would show up here
    dsy.log("r1:point", "error", "nobody listens", { a: 1 });
    dsy.mark("nor here");
    expect(dsy.getSnapshot().events).toEqual([]);
    expect(defineModule("r1", { label: "R1", points: { p: { label: "P" } } }).p.isEnabled()).toBe(false);
    expect(JSON.parse(exportTrace())).toMatchObject({ events: [], bootEpoch: "" });
  });

  it("follows a store whose states are hostile", () => {
    fc.assert(
      fc.property(fc.array(hostileValue, { minLength: 2, maxLength: 5 }), (makes) => {
        const states = makes.map((make) => make());
        getters.ran = 0;
        const debugsy = createDebugsy();
        let state = states[0];
        let notify = (): void => {};
        debugsy.attachStore({
          name: "hostile",
          getSnapshot: () => state,
          subscribe: (listener) => {
            notify = listener;
            return () => {};
          },
        });
        for (state of states) notify();
        expect(getters.ran).toBe(0);
      }),
      { numRuns: 100 },
    );
  });

  it("survives a store, a collector and a listener that throw", async () => {
    const debugsy = createDebugsy();
    debugsy.addCollector({
      id: "sync",
      onBatch: () => {
        throw new Error("collector");
      },
    });
    debugsy.addCollector({ id: "async", onBatch: () => Promise.reject(new Error("collector")) });
    debugsy.subscribe(() => {
      throw new Error("listener");
    });
    let notify = (): void => {};
    debugsy.attachStore({
      name: "broken",
      getSnapshot: () => {
        throw new Error("store");
      },
      subscribe: (listener) => ((notify = listener), () => {}),
    });
    expect(notify).not.toThrow();
    debugsy.log("a:b", "info", "still here");
    await settled();
    expect(debugsy.getSnapshot().events).toHaveLength(1);
    expect(() => attachStore({ name: "x", getSnapshot: () => 1, subscribe: () => () => {} })).not.toThrow();
  });

  it("keeps what JSON would lose", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(snapshotValue([undefined, NaN, -0, -Infinity, 10n, new Date(0), /a/g, new Uint8Array([1, 2])])).toMatchObject({
      $t: "array",
      items: [
        { $t: "undefined" },
        { $t: "number", v: "NaN" },
        { $t: "number", v: "-0" },
        { $t: "number", v: "-Infinity" },
        { $t: "bigint", v: "10" },
        { $t: "date", v: "1970-01-01T00:00:00.000Z" },
        { $t: "regexp", v: "/a/g" },
        { $t: "bytes", type: "Uint8Array", byteLength: 2, preview: [1, 2] },
      ],
    });
    expect(snapshotValue(cyclic)).toEqual({ $t: "object", id: 1, size: 1, entries: [["self", { $t: "ref", id: 1 }]] });
    expect(snapshotValue({ get x() { return 1; } })).toMatchObject({ entries: [["x", { $t: "getter" }]] });
    expect(snapshotValue(new TypeError("bad", { cause: "why" }))).toMatchObject({ $t: "error", name: "TypeError", message: "bad", cause: "why", stack: expect.any(String) });
    expect(snapshotValue({ $$typeof: Symbol.for("react.transitional.element"), type: function Card() {}, props: {} })).toEqual({ $t: "element", name: "Card" });
    expect(snapshotValue({ nodeType: 1, nodeName: "DIV" })).toEqual({ $t: "dom", name: "div" });
    expect(snapshotValue({ tag: 0, stateNode: null, return: null, type: { type: function Inner() {} } })).toEqual({ $t: "fiber", name: "Inner" });
  });

  it("holds its limits", () => {
    const wide = Array.from({ length: 10_000 }, (_, i) => ({ i, more: Array.from({ length: 60 }, () => ({})) }));
    const json = JSON.stringify(snapshotValue(wide));
    expect(json.length).toBeLessThan(60_000);
    const text = snapshotValue("é".repeat(100_000)) as { v: string; length: number };
    expect(text.length).toBe(100_000);
    expect(new TextEncoder().encode(text.v.replace(/…$/, "")).length).toBeLessThanOrEqual(2048);
    let deep: unknown = 1;
    for (let i = 0; i < 100; i++) deep = [deep];
    expect(JSON.stringify(snapshotValue(deep))).toContain('"cut"');
  });

  it("never lets the clock cut the value itself, only what is deep inside", () => {
    // The machine is busy elsewhere just as the copy starts, so its time is up at once
    const clock = vi.spyOn(performance, "now").mockReturnValue(1e6).mockReturnValueOnce(0);
    expect(snapshotValue(new Error("boom", { cause: "why" }))).toMatchObject({ $t: "error", name: "Error", message: "boom", cause: "why" });
    clock.mockReturnValueOnce(0);
    const rows = snapshotValue(Array.from({ length: 40 }, () => ({})));
    expect(rows).toMatchObject({ $t: "array", size: 40 });
    expect(JSON.stringify(rows)).toContain('"cut"');
    clock.mockRestore();
  });

  it("renders the panel on a server to nothing", () => {
    expect(renderToString(createElement(DebugsyPanel))).toBe("");
  });

  it("keeps falsy data, and tells an explicit undefined from none", () => {
    const debugsy = createDebugsy();
    const { b } = debugsy.defineModule("a", { label: "A", points: { b: { label: "B" } } });
    for (const value of [0, false, "", null]) b.info("falsy", value);
    b.info("undefined", undefined);
    b.info("none");
    const { events } = debugsy.getSnapshot();
    expect(events.map((event) => event.data)).toEqual([0, false, "", null, { $t: "undefined" }, undefined]);
    expect("data" in events[5]!).toBe(false);
  });
});
