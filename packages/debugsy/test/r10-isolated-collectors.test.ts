import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addCollector, attachStore, configureDebugsy, createDebugsy, defineModule, dsy, exportTrace, parseTrace } from "../index";
import {
  breadcrumbsCollector,
  longTasksCollector,
  resourceTimingCollector,
  tanStackQueryAdapter,
  wrapFetch,
  zustandAdapter,
} from "../collectors";
import { captureBoundaryError } from "../react";
import type { DebugsyInstance, ErrorEvent, StoreEvent } from "../src/kernel/types";
import { runWithDebugsyScope } from "../node";
import { freshPage, SCOPE_KEY, settled, STORE_KEY } from "./helpers";

beforeEach(() => freshPage());
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, SCOPE_KEY);
});

describe("R10: instances of their own", () => {
  it("share nothing, however their turns interleave", async () => {
    const step = fc.record({ who: fc.nat(3), what: fc.constantFrom("log", "log", "log", "clear", "disable", "define", "wait") });
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 40 }), async (steps) => {
        freshPage();
        const instances = Array.from({ length: 4 }, () => createDebugsy());
        const model = instances.map(() => ({ messages: [] as string[], on: true, modules: 2 }));
        for (const [i, { who, what }] of steps.entries()) {
          const debugsy = instances[who]!;
          const mine = model[who]!;
          if (what === "log") {
            debugsy.log("a:b", "info", `${who} ${i}`);
            if (mine.on) mine.messages.push(`${who} ${i}`);
          } else if (what === "clear") {
            debugsy.clear();
            mine.messages = [];
          } else if (what === "disable") {
            debugsy.disable("a:*");
            mine.on = false;
          } else if (what === "define") {
            debugsy.defineModule(`m${i}`, { label: "M", points: {} });
            mine.modules++;
          } else await settled();
        }
        instances.forEach((debugsy, who) => {
          const { events, modules } = debugsy.getSnapshot();
          expect(events.map((e) => e.message)).toEqual(model[who]!.messages);
          expect(Object.keys(modules)).toHaveLength(model[who]!.modules);
        });
        expect(Object.getOwnPropertySymbols(globalThis)).not.toContain(STORE_KEY);
      }),
      { numRuns: 60 },
    );
  });

  it("give each async scope its own log, and `dsy` works on it", async () => {
    dsy.enable("*");
    // Made outside any scope, as an app's modules are
    const { b } = defineModule("a", { label: "A", points: { b: { label: "B" } } });
    const run = (name: string, wait: number): Promise<string[]> =>
      runWithDebugsyScope(async (debugsy: DebugsyInstance) => {
        dsy.log("a:b", "info", `${name} 1`);
        await new Promise((resolve) => setTimeout(resolve, wait));
        b.info(`${name} 2`);
        captureBoundaryError(new Error(name), {});
        expect(dsy.getSnapshot()).toEqual(debugsy.getSnapshot());
        return debugsy.getSnapshot().events.map((e) => e.message);
      });
    const all = await Promise.all([run("x", 8), run("y", 2), run("z", 5)]);
    expect(all).toEqual(["x", "y", "z"].map((n) => [`${n} 1`, `${n} 2`, `Error: ${n}`]));
    expect(dsy.getSnapshot().events).toEqual([]);
  });

});

describe("R10: collectors only listen", () => {
  it("leave fetch and XMLHttpRequest as they were", async () => {
    const native = vi.fn(async (..._args: Parameters<typeof fetch>) => new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", native);
    const { fetch: before } = globalThis;
    const { open, send } = XMLHttpRequest.prototype;
    const names = Reflect.ownKeys(XMLHttpRequest.prototype);
    const { pushState, replaceState } = window.history;
    const stops = [breadcrumbsCollector(), longTasksCollector(), resourceTimingCollector()];
    dsy.enable("*");
    const logged = wrapFetch(fetch);
    const response = await logged("https://x.dev/a?token=abc123def", { method: "post", headers: { authorization: "Bearer abcdefgh1" }, body: "hunter2" });
    expect(response.status).toBe(201);
    const check = (): void => {
      expect(Object.is(globalThis.fetch, before)).toBe(true);
      expect(Object.is(XMLHttpRequest.prototype.open, open) && Object.is(XMLHttpRequest.prototype.send, send)).toBe(true);
      expect(Reflect.ownKeys(XMLHttpRequest.prototype)).toEqual(names);
      expect(Object.is(window.history.pushState, pushState) && Object.is(window.history.replaceState, replaceState)).toBe(true);
    };
    check();
    stops.forEach((stop) => stop());
    check();
    const [event] = dsy.getSnapshot().events;
    expect(event).toMatchObject({ kind: "span", message: "fetch POST", status: "ok", point: "system:network" });
    expect(JSON.stringify(event)).toContain("https://x.dev/a?token=[REDACTED]");
    expect(JSON.stringify(event)).not.toMatch(/hunter2|abcdefgh1|abc123def/);
  });

  it("hands fetch's failures on", async () => {
    dsy.enable("*");
    const logged = wrapFetch(async (_input: RequestInfo | URL) => Promise.reject(new TypeError("offline")));
    await expect(logged(new URL("https://x.dev/"))).rejects.toThrow("offline");
    expect(dsy.getSnapshot().events).toMatchObject([{ status: "error", result: { $t: "error", message: "offline" } }]);
  });

  it("send the last five actions along with an error", () => {
    const stop = breadcrumbsCollector();
    document.body.innerHTML = '<button id="save" data-testid="save">Pay 100 to Ann<i>!</i></button>';
    for (let i = 0; i < 7; i++) document.querySelector("i")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    captureBoundaryError(new Error("after"), { componentStack: "\n at Card" });
    stop();
    document.querySelector("button")!.click();
    const [event] = dsy.getSnapshot().events as ErrorEvent[];
    expect(event!.breadcrumbs).toHaveLength(5);
    expect(event!.breadcrumbs![4]).toMatchObject({ type: "click", target: "button#save[data-testid=save]" });
    expect(JSON.stringify(event)).not.toContain("Ann");
    document.body.innerHTML = "";
  });

  it("log what the browser's observer reports", () => {
    const observers: { type: string; report: (entries: object[]) => void; stopped: boolean }[] = [];
    class FakeObserver {
      static supportedEntryTypes = ["longtask", "resource"];
      private readonly entry: (typeof observers)[number];
      constructor(callback: (list: { getEntries(): object[] }) => void) {
        this.entry = { type: "", report: (entries) => callback({ getEntries: () => entries }), stopped: false };
        observers.push(this.entry);
      }
      observe({ type }: { type: string }): void {
        this.entry.type = type;
      }
      disconnect(): void {
        this.entry.stopped = true;
      }
    }
    vi.stubGlobal("PerformanceObserver", FakeObserver);
    dsy.enable("perf:*");
    const stops = [longTasksCollector(), resourceTimingCollector()];
    observers[0]!.report([{ duration: 80, startTime: 5 }]);
    observers[1]!.report([{ duration: 12, startTime: 1, name: "https://x.dev/a.js?sig=abcdef", initiatorType: "script", responseStatus: 200, transferSize: 9 }]);
    expect(dsy.getSnapshot().events).toMatchObject([
      { point: "perf:longtasks", level: "warn", durationMs: 80 },
      { point: "perf:resources", message: "script", durationMs: 12 },
    ]);
    expect(exportTrace()).toContain("sig=[REDACTED]");
    stops.forEach((stop) => stop());
    expect(observers.map((o) => o.stopped)).toEqual([true, true]);
  });

  it("follow a Zustand store and a TanStack Query cache by their shape", () => {
    let state = { items: 1, user: { name: "Ann" } };
    const listeners = new Set<() => void>();
    const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));
    const stop = attachStore(zustandAdapter({ getState: () => state, subscribe }, { name: "cart" }));
    state = { ...state, items: 2 };
    listeners.forEach((l) => l());
    expect(dsy.getSnapshot().events).toMatchObject([{ kind: "store", store: "cart", changes: [{ key: "items", verdict: "value-changed", from: 1, to: 2 }] }]);
    stop();
    expect(listeners.size).toBe(0);

    const query = { queryHash: '["user","ann@x.dev"]', queryKey: ["user", "ann@x.dev"], state: { status: "pending", data: undefined as unknown } };
    attachStore(tanStackQueryAdapter({ getQueryCache: () => ({ getAll: () => [query], subscribe }) }));
    query.state = { status: "success", data: { id: 1 } };
    listeners.forEach((l) => l());
    const event = dsy.getSnapshot().events[1]!;
    expect(event).toMatchObject({ store: "queries", changes: [{ key: expect.stringMatching(/^user#\w+$/), verdict: "value-changed" }] });
    expect(JSON.stringify(event)).not.toContain("ann@x.dev");
  });

  it("says nothing of the queries that didn't change", () => {
    let notify = (): void => {};
    const queries = Array.from({ length: 5 }, (_, i) => ({
      queryHash: `["row",${i}]`,
      queryKey: ["row", i],
      state: { status: "success", fetchStatus: "idle", data: { i }, error: null, dataUpdatedAt: 0 },
    }));
    const adapter = tanStackQueryAdapter({ getQueryCache: () => ({ getAll: () => queries, subscribe: (l) => ((notify = l), () => {}) }) });
    const [before, again] = [adapter.getSnapshot(), adapter.getSnapshot()];
    for (const name of Object.keys(before)) expect(again[name]).toBe(before[name]);

    attachStore(adapter);
    notify();
    expect(dsy.getSnapshot().events).toEqual([]);
    queries[2]!.state = { ...queries[2]!.state, data: { i: 20 } };
    notify();
    const [event, ...more] = dsy.getSnapshot().events as StoreEvent[];
    expect(more).toEqual([]);
    expect(event!.changes.map((c) => c.verdict)).toEqual(["value-changed"]);
  });
});

describe("R10: collectors as sinks", () => {
  it("get what they asked for, frozen, in batches", async () => {
    vi.useFakeTimers();
    const all: string[][] = [];
    const some: string[][] = [];
    dsy.enable("*");
    addCollector({ id: "all", onBatch: (events) => void all.push(events.map((e) => e.message)) });
    const remove = addCollector({
      id: "some",
      minLevel: "warn",
      points: ["a:*"],
      flushIntervalMs: 50,
      onBatch: (events) => {
        some.push(events.map((e) => e.message));
        expect(() => ((events[0] as { message: string }).message = "changed")).toThrow();
        // Its own words don't come back to it
        dsy.log("a:b", "error", "from the collector");
      },
    });
    dsy.log("a:b", "info", "1");
    dsy.log("a:b", "warn", "2");
    dsy.log("c:d", "error", "3");
    await settled();
    expect(all).toEqual([["1", "2", "3"]]);
    expect(some).toEqual([]);
    dsy.log("a:x", "critical", "4");
    vi.advanceTimersByTime(50);
    expect(some).toEqual([["2", "4"]]);
    dsy.log("a:b", "error", "5");
    remove();
    dsy.log("a:b", "error", "6");
    vi.advanceTimersByTime(500);
    expect(some).toEqual([["2", "4"], ["5"]]);
    vi.useRealTimers();
  });

  it("don't starve the page when a listener logs", async () => {
    dsy.enable("*");
    const stop = dsy.subscribe(() => dsy.log("a:b", "info", "again"));
    dsy.log("a:b", "info", "first");
    // Would never come if each flush queued the next microtask
    await new Promise((resolve) => setTimeout(resolve, 5));
    stop();
    expect(dsy.getSnapshot().events.length).toBeGreaterThan(1);
  });
});

describe("R10: traces", () => {
  it("round-trip exactly, and are the same each time", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.string(), fc.anything({ withBigInt: true, withMap: true, withDate: true })), { maxLength: 10 }), (logs) => {
        freshPage();
        dsy.enable("*");
        for (const [message, data] of logs) dsy.log("a:b", "info", message, data);
        const text = exportTrace();
        expect(exportTrace()).toBe(text);
        const trace = parseTrace(text);
        expect(JSON.stringify(trace)).toBe(text);
        expect(trace.schemaVersion).toBe(2);
        expect(trace.events).toEqual(dsy.getSnapshot().events);
      }),
      { numRuns: 100 },
    );
  });

  it("hold no secret", () => {
    configureDebugsy({ persistKey: false });
    dsy.enable("*");
    dsy.log("a:b", "info", "Bearer abcdefghijkl", { password: "hunter2" });
    expect(exportTrace()).not.toMatch(/hunter2|abcdefghijkl/);
  });

  it("are told from other files", () => {
    for (const text of ["", "null", "[]", '{"schemaVersion":1,"events":[]}', '{"schemaVersion":2}']) expect(() => parseTrace(text)).toThrow();
  });
});
