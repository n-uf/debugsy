import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshPage, settled, STORE_KEY, withNodeEnv } from "./helpers";

type Core = typeof import("../index");

/** Two copies of every module, as two bundles on one page would have */
async function twoCopies(): Promise<[Core, Core]> {
  vi.resetModules();
  const a = await import("../index");
  vi.resetModules();
  const b = await import("../index");
  expect(a.dsy).not.toBe(b.dsy);
  return [a, b];
}

beforeEach(() => freshPage());
afterEach(() => freshPage());

describe("R2: one store, however many copies of debugsy", () => {
  it("does nothing on import", async () => {
    await twoCopies();
    expect(Object.getOwnPropertySymbols(globalThis)).not.toContain(STORE_KEY);
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("shows both copies the same state after any sequence of calls", async () => {
    const copies = await twoCopies();
    const command = fc.record({
      copy: fc.constantFrom(0, 1),
      name: fc.constantFrom("a", "b", "c"),
      kind: fc.constantFrom("define", "enable", "enableAll", "disable", "disableOne", "log", "log", "log", "mark", "clear"),
    });
    fc.assert(
      fc.property(fc.array(command, { maxLength: 40 }), (commands) => {
        freshPage();
        let lastSeq = 0;
        for (const { copy, name, kind } of commands) {
          const { dsy, defineModule } = copies[copy]!;
          if (kind === "define") defineModule(name, { label: name, points: { x: { label: "x" } } });
          else if (kind === "enable") dsy.enable(`${name}:*`);
          else if (kind === "enableAll") dsy.enable("*");
          else if (kind === "disable") dsy.disable(name);
          else if (kind === "disableOne") dsy.disable(`${name}:x`);
          else if (kind === "log") dsy.log(`${name}:x`, "info", "hello");
          else if (kind === "mark") expect(dsy.mark("here").seq).toBeGreaterThan(lastSeq);
          else dsy.clear();

          const [a, b] = copies.map((c) => c.dsy.getSnapshot());
          expect(a).toEqual(b);
          expect(a!.nextSeq).toBeGreaterThan(lastSeq);
          for (const { seq } of a!.events) expect(seq).toBeLessThan(a!.nextSeq);
          expect(a!.events.map((e) => e.seq)).toEqual([...a!.events.map((e) => e.seq)].sort((x, y) => x - y));
          lastSeq = a!.nextSeq - 1;
        }
      }),
      { numRuns: 100 },
    );
  });

  it("counts on after clear", async () => {
    const [{ dsy }] = await twoCopies();
    dsy.enable("*");
    dsy.log("a:b", "info", "one");
    dsy.log("a:b", "info", "two");
    dsy.clear();
    expect(dsy.getSnapshot()).toMatchObject({ events: [], nextSeq: 3, oldestSeq: 3, clearedBeforeSeq: 3, evictedCount: 0 });
    dsy.log("a:b", "info", "three");
    expect(dsy.getSnapshot().events.map((e) => e.seq)).toEqual([3]);
    expect(dsy.getSnapshot(0).droppedCount).toBe(2);
  });

  it.each(["?debug=*", "?debug=all", "?debug=late", "?debug=late:*,other:x"])("%s turns on a module that registers later", async (search) => {
    freshPage(search);
    const [first, second] = await twoCopies();
    first.dsy.getSnapshot();
    const late = second.defineModule("late", { label: "Late", points: { point: { label: "Point" } } });
    expect(late.point.isEnabled()).toBe(true);
    late.point.info("heard");
    expect(first.dsy.getSnapshot().events).toHaveLength(1);
  });

  it("obeys the address in production only when told to", async () => {
    freshPage("?debug=a:*");
    const [{ dsy, configureDebugsy }] = await twoCopies();
    withNodeEnv("production", () => {
      expect(dsy.isEnabled("a:b")).toBe(false);
      configureDebugsy({ allowUrlActivationInProduction: true });
      expect(dsy.isEnabled("a:b")).toBe(true);
      dsy.enable("c:*");
      expect(localStorage.length).toBe(0);
    });
  });

  it("starts with the built-in points on and the rest off, and remembers a choice", async () => {
    const [{ dsy }] = await twoCopies();
    expect(dsy.isEnabled("system:errors")).toBe(true);
    expect(dsy.isEnabled("perf:renders")).toBe(false);
    expect(Object.keys(dsy.getSnapshot().modules)).toEqual(["system", "perf"]);
    dsy.enable("auth");
    dsy.disable("auth:noisy");
    const { tabId, bootEpoch } = dsy.getSnapshot();
    expect(bootEpoch).toMatch(/^[0-9a-f]{32}$/);

    // The next page load in the same tab
    Reflect.deleteProperty(globalThis, STORE_KEY);
    expect(dsy.isEnabled("auth:session")).toBe(true);
    expect(dsy.isEnabled("auth:noisy")).toBe(false);
    expect(dsy.getSnapshot().tabId).toBe(tabId);
    expect(dsy.getSnapshot().bootEpoch).not.toBe(bootEpoch);
  });

  it("lets a setting the app has just made stand over the saved one", async () => {
    const saved = '{"mode":"selective","patterns":["a:*"],"excluded":[],"console":false}';
    localStorage.setItem("mine", saved);
    const [{ dsy, configureDebugsy }] = await twoCopies();
    configureDebugsy({ persistKey: "mine", console: true });
    expect(dsy.isEnabled("a:b")).toBe(true);
    expect(dsy.getSnapshot().console).toBe(true);
    // And without one the saved one does
    configureDebugsy({ persistKey: "mine" });
    expect(dsy.getSnapshot().console).toBe(false);
  });

  it("works with storage blocked or full of something else", async () => {
    freshPage("?debug=a:*");
    localStorage.setItem("debugsy:v2", '{"patterns":3');
    const [{ dsy }] = await twoCopies();
    const blocked = vi.spyOn(sessionStorage, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(dsy.isEnabled("a:b")).toBe(true);
    expect(dsy.getSnapshot().tabId).not.toBe("");
    blocked.mockRestore();
  });

  it("lets the longest pattern decide", async () => {
    const [{ dsy }] = await twoCopies();
    dsy.disable("*");
    dsy.disable("a:*");
    dsy.enable("a:one");
    expect([dsy.isEnabled("a:one"), dsy.isEnabled("a:two")]).toEqual([true, false]);
    dsy.enable("*");
    expect([dsy.isEnabled("a:two"), dsy.isEnabled("z:z")]).toEqual([true, true]);
    dsy.disable("a:two");
    expect([dsy.isEnabled("a:one"), dsy.isEnabled("a:two")]).toEqual([true, false]);
    dsy.emergencyStop(true);
    dsy.mark("not recorded");
    expect([dsy.isEnabled("a:one"), dsy.getSnapshot().events.length]).toEqual([false, 0]);
  });

  it("tells subscribers once per burst, and gives them one snapshot object until something changes", async () => {
    const [{ dsy }, other] = await twoCopies();
    dsy.enable("*");
    await settled();
    const listener = vi.fn();
    const stop = dsy.subscribe(listener);
    const { revision } = dsy.getSnapshot();
    for (let i = 0; i < 50; i++) other.dsy.log("a:b", "info", String(i));
    expect(listener).not.toHaveBeenCalled();
    await settled();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(dsy.getSnapshot().revision).toBe(revision + 1);
    expect(dsy.getSnapshot()).toBe(other.dsy.getSnapshot());
    stop();
    dsy.log("a:b", "info", "unheard");
    await settled();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("times spans, links children and ends once", async () => {
    const [{ createDebugsy }] = await twoCopies();
    const debugsy = createDebugsy();
    const { b } = debugsy.defineModule("a", { label: "A", points: { b: { label: "B" } } });
    const parent = b.span("load", { page: 1 });
    const child = parent.child("parse");
    child.info("halfway");
    child.end({ status: "error", data: "bad" });
    child.end();
    parent.annotate({ rows: 2 });
    parent[Symbol.dispose]();
    expect(b.trace("sync", () => 7)).toBe(7);
    await expect(b.trace("async", async () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    const { events } = debugsy.getSnapshot();
    expect(events.map((e) => [e.kind, e.message, "status" in e ? e.status : undefined])).toEqual([
      ["log", "halfway", undefined],
      ["span", "parse", "error"],
      ["span", "load", "ok"],
      ["span", "sync", "ok"],
      ["span", "async", "error"],
    ]);
    expect(events[1]).toMatchObject({ traceId: parent.traceId, parentSpanId: parent.spanId, spanId: child.spanId, result: "bad" });
    expect(events[0]).toMatchObject({ spanId: child.spanId });
    for (const event of events) if (event.kind === "span") expect(event.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("builds a lazy message only while its point is on", async () => {
    const [{ dsy, defineModule }] = await twoCopies();
    const { b } = defineModule("a", { label: "A", points: { b: { label: "B" } } });
    const build = vi.fn(() => ({ message: "built", data: 0 }));
    b.lazy("info", build);
    expect(build).not.toHaveBeenCalled();
    dsy.enable("a:b");
    b.lazy("info", build);
    expect(dsy.getSnapshot().events).toMatchObject([{ message: "built", data: 0 }]);
  });
});
