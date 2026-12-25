import fc from "fast-check";
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { breadcrumbsCollector } from "../collectors";
import { createDebugsy, dsy } from "../index";
import { captureBoundaryError, useRenderTracker, useWhyRendered } from "../react";
import type { DebugsyStore } from "../src/kernel/types";
import { freshPage, STORE_KEY } from "./helpers";

const pageStore = (): DebugsyStore => (globalThis as unknown as Record<symbol, DebugsyStore>)[STORE_KEY]!;

beforeEach(() => {
  freshPage();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("R5: memory has a ceiling, and a reader knows what it missed", () => {
  it("keeps both limits, and hands out exact slices", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 60 }),
        fc.integer({ min: 0, max: 20_000 }),
        fc.array(fc.oneof(fc.nat(4000), fc.constant("read" as const), fc.constant("clear" as const)), { maxLength: 200 }),
        (maxEvents, maxBytes, steps) => {
          const debugsy = createDebugsy({ maxEvents, maxBytes });
          let cursor = 0;
          let logged = 0;
          let read = 0;
          let dropped = 0;
          for (const step of steps) {
            if (step === "clear") debugsy.clear();
            else if (step === "read") {
              const { events, droppedCount, nextSeq, oldestSeq } = debugsy.getSnapshot(cursor);
              // One run up to the head, straight after what is gone
              expect(events.map((e) => e.seq)).toEqual(Array.from({ length: events.length }, (_, i) => cursor + droppedCount + 1 + i));
              expect(nextSeq - 1).toBe(cursor + droppedCount + events.length);
              if (events.length > 0) expect(events[0]!.seq).toBeGreaterThanOrEqual(oldestSeq);
              read += events.length;
              dropped += droppedCount;
              cursor = nextSeq - 1;
            } else {
              debugsy.log("a:b", "info", "x".repeat(step % 700), "y".repeat(step));
              logged++;
            }
            const { events, evictedCount } = debugsy.getSnapshot();
            expect(events.length).toBeLessThanOrEqual(maxEvents);
            expect(events.reduce((sum, e) => sum + JSON.stringify(e).length, 0)).toBeLessThanOrEqual(maxBytes);
            expect(evictedCount).toBeLessThanOrEqual(logged);
          }
          const rest = debugsy.getSnapshot(cursor);
          expect(read + dropped + rest.events.length + rest.droppedCount).toBe(logged);
        },
      ),
      { numRuns: 150 },
    );
  });

  it("holds the default limits through 20,000 events of up to 64 KB", () => {
    dsy.enable("*");
    const payload = "z".repeat(65_536);
    for (let i = 0; i < 20_000; i++) dsy.log("a:b", "info", `event ${i}`, payload.slice(0, (i * 37) % 65_536));
    const store = pageStore();
    expect(store.events.size).toBeLessThanOrEqual(4096);
    expect(store.estimatedBytes).toBeLessThanOrEqual(8 * 1024 * 1024);
    expect(store.estimatedBytes).toBe([...store.events.values()].reduce((sum, e) => sum + JSON.stringify(e).length, 0));
    expect(store.nextSeq - store.oldestSeq).toBe(store.events.size);
    expect(store.evictedCount).toBe(20_000 - store.events.size);
    // Some 650 MB go through, which can take a CI machine longer than the usual 5 s
  }, 15_000);

  it("fits what it holds when the limits change", () => {
    const debugsy = createDebugsy();
    for (let i = 0; i < 100; i++) debugsy.log("a:b", "info", String(i));
    debugsy.configure({ maxEvents: 10 });
    expect(debugsy.getSnapshot().events.map((e) => e.message)).toEqual(Array.from({ length: 10 }, (_, i) => String(90 + i)));
    debugsy.configure({ maxEvents: 1000 });
    debugsy.log("a:b", "info", "more");
    expect(debugsy.getSnapshot()).toMatchObject({ evictedCount: 90, oldestSeq: 91 });
    expect(debugsy.getSnapshot().events).toHaveLength(11);
  });

  it("takes a limit below zero for zero", () => {
    for (const config of [{ maxEvents: -1 }, { maxBytes: -1 }]) {
      const debugsy = createDebugsy(config);
      debugsy.log("a:b", "info", "gone at once");
      expect(debugsy.getSnapshot()).toMatchObject({ events: [], evictedCount: 1 });
      debugsy.configure({ maxEvents: 5, maxBytes: 1000 });
      debugsy.log("a:b", "info", "kept");
      expect(debugsy.getSnapshot().events.map((e) => e.message)).toEqual(["kept"]);
    }
  });

  it("gives up on spans that never end, and says so", () => {
    vi.useFakeTimers({ toFake: ["performance", "Date"] });
    const debugsy = createDebugsy();
    const { b } = debugsy.defineModule("a", { label: "A", points: { b: { label: "B" } } });
    const spans = Array.from({ length: 300 }, (_, i) => b.span(`span ${i}`));
    let expired = debugsy.getSnapshot().events.filter((e) => e.kind === "span" && e.status === "expired");
    expect(expired).toHaveLength(300 - 256);
    spans[0]!.end();
    expect(debugsy.getSnapshot().events).toHaveLength(300 - 256);
    vi.advanceTimersByTime(10 * 60_000);
    b.span("late");
    expired = debugsy.getSnapshot().events.filter((e) => e.kind === "span" && e.status === "expired");
    expect(expired).toHaveLength(300);
  });

  it("keeps the lists beside the ring short", async () => {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const Card = ({ n }: { n: number }): null => {
      useWhyRendered(`Card${n}`, { n });
      useRenderTracker(`Card${n}`);
      useRef(null);
      return null;
    };
    const cards = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => createElement(Card, { key: from + i, n: from + i }));
    await act(async () => root.render(cards(0, 600)));
    const store = pageStore();
    expect(store.componentTrackers!.size).toBe(500);
    for (let from = 1000; from < 5000; from += 500) await act(async () => root.render(cards(from, 100)));
    expect(store.componentTrackers!.size).toBe(200);
    expect(store.mountTimes!.size).toBeLessThanOrEqual(500);
    await act(async () => root.unmount());
    expect(store.componentTrackers!.size).toBe(0);

    for (let i = 0; i < 500; i++) captureBoundaryError(new Error(`error ${i}`), {});
    expect(store.warningGroups!.size).toBe(200);

    const stop = breadcrumbsCollector();
    for (let i = 0; i < 200; i++) container.click();
    stop();
    expect(store.breadcrumbs).toHaveLength(50);
    for (let i = 0; i < 3000; i++) dsy.isEnabled(`made:up${i}`);
    expect(store.enabledCache.size).toBeLessThan(1000);
    container.remove();
  });
});
