import fc from "fast-check";
import { act, type ReactNode, StrictMode, Suspense, startTransition, use, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dsy } from "../index";
import { type ChurnReport, highlightRenders, type RenderAlertReport, useDebugsy, useRenderTracker, useWhyRendered } from "../react";
import type { DebugsyStore, RenderEvent } from "../src/kernel/types";
import { freshPage, STORE_KEY } from "./helpers";

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  freshPage();
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  dsy.enable("perf:*");
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = (node: ReactNode): Promise<void> => act(async () => root.render(node));
const trackers = () => [...((globalThis as unknown as Record<symbol, DebugsyStore>)[STORE_KEY]!.componentTrackers?.values() ?? [])];
const renders = (): RenderEvent[] => dsy.getSnapshot().events.filter((e): e is RenderEvent => e.kind === "render");

interface WhyProps {
  name?: string;
  values: Record<string, unknown>;
  onChurn?: (report: ChurnReport) => void;
}
function Why({ name = "Card", values, onChurn }: WhyProps): null {
  expect(useWhyRendered(name, values, { onChurn })).toBeUndefined();
  return null;
}

describe("R6: useWhyRendered", () => {
  it("logs what changed in each commit, and not on the first", async () => {
    const f = (): void => {};
    await render(<Why values={{ a: 1, list: [1], f, gone: 1 }} />);
    expect(renders()).toEqual([]);
    await render(<Why values={{ a: 2, list: [1], f: () => {}, more: null }} />);
    const [event] = renders();
    expect(event).toMatchObject({ component: "Card", commits: 1, level: "debug", point: "perf:renders" });
    expect(event!.changes).toMatchObject([
      { key: "a", verdict: "value-changed", from: 1, to: 2 },
      { key: "list", verdict: "equal-recreated" },
      { key: "f", verdict: "fn-recreated" },
      { key: "gone", verdict: "removed", from: 1 },
      { key: "more", verdict: "added", to: null },
    ]);
  });

  it("joins what changes within a throttle window, and loses nothing", async () => {
    await render(<Why values={{ a: 0, b: 0 }} />);
    await render(<Why values={{ a: 1, b: 0 }} />);
    await render(<Why values={{ a: 2, b: 0 }} />);
    await render(<Why values={{ a: 2, b: 5 }} />);
    expect(renders()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(renders()).toHaveLength(2);
    expect(renders()[1]).toMatchObject({ commits: 2, changes: [{ key: "a", from: 1, to: 2 }, { key: "b", from: 0, to: 5 }] });
  });

  it("says when nothing passed changed", async () => {
    const values = { a: 1 };
    const Own = (): ReactNode => {
      const [, set] = useState(0);
      useWhyRendered("Own", { ...values });
      return <button onClick={() => set((n) => n + 1)}>again</button>;
    };
    await render(<Own />);
    await act(async () => container.querySelector("button")!.click());
    expect(renders()).toMatchObject([{ component: "Own", changes: [], message: expect.stringContaining("no passed value changed") }]);
  });

  it("finds a burst in one component, whatever another does in the background", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 8, max: 15 }),
        fc.integer({ min: 0, max: 280 }),
        async (ticks, burst, gap) => {
          const clock = vi.fn();
          const churn = vi.fn();
          let tick = 0;
          const frame = (n: number): ReactNode => (
            <>
              <Why name="Clock" values={{ now: tick }} onChurn={clock} />
              <Why name="Busy" values={{ n }} onChurn={churn} />
            </>
          );
          await render(null);
          await render(frame(0));
          for (; tick < ticks; tick++) {
            await vi.advanceTimersByTimeAsync(1000);
            await render(frame(0));
          }
          expect(churn).not.toHaveBeenCalled();
          // All of the burst fits the window, however evenly it spreads
          const step = Math.min(gap, Math.floor(1999 / burst));
          for (let n = 1; n <= burst; n++) {
            await vi.advanceTimersByTimeAsync(step);
            await render(frame(n));
          }
          expect(churn).toHaveBeenCalledTimes(1);
          expect(clock).not.toHaveBeenCalled();
          const report = churn.mock.calls[0]![0] as ChurnReport;
          expect(report).toMatchObject({ component: "Busy", windowMs: 2000, changesInWindow: 8 });
          expect(report.ratePerSecond).toBe(4);
        },
      ),
      { numRuns: 25 },
    );
  });

  it("doesn't call slow changes churn", async () => {
    const churn = vi.fn();
    for (let n = 0; n < 40; n++) {
      await render(<Why values={{ n }} onChurn={churn} />);
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(churn).not.toHaveBeenCalled();
  });

  it("counts a Strict Mode mount as one commit", async () => {
    await render(
      <StrictMode>
        <Why values={{ a: 1 }} />
      </StrictMode>,
    );
    expect(trackers()).toMatchObject([{ component: "Card", hook: "useWhyRendered", commits: 1 }]);
    expect(renders()).toEqual([]);
    await render(
      <StrictMode>
        <Why values={{ a: 2 }} />
      </StrictMode>,
    );
    expect(trackers()).toMatchObject([{ commits: 2 }]);
    expect(renders()).toHaveLength(1);
  });

  it("never sees a render that React throws away", async () => {
    let calls = 0;
    const never = new Promise<void>(() => {});
    const Slow = ({ wait, n }: { wait: boolean; n: number }): ReactNode => {
      calls++;
      useWhyRendered("Slow", { n });
      useRenderTracker("Slow");
      if (wait) use(never);
      return n;
    };
    const tree = (wait: boolean, n: number): ReactNode => (
      <Suspense fallback="…">
        <Slow wait={wait} n={n} />
      </Suspense>
    );
    await render(tree(false, 0));
    const before = calls;
    for (let n = 1; n <= 5; n++) await act(async () => startTransition(() => root.render(tree(true, n))));
    expect(calls).toBeGreaterThan(before);
    expect(trackers().map((t) => t.commits)).toEqual([1, 1]);
    expect(renders()).toEqual([]);
    await render(tree(false, 9));
    expect(renders()).toMatchObject([{ changes: [{ key: "n", from: 0, to: 9 }] }]);
  });

  it("writes what it still held and leaves nothing behind on unmount", async () => {
    await render(<Why values={{ a: 0 }} />);
    await render(<Why values={{ a: 1 }} />);
    await render(<Why values={{ a: 2 }} />);
    await render(null);
    expect(renders()).toHaveLength(2);
    expect(trackers()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("logs nothing while its point is off", async () => {
    dsy.disable("perf:renders");
    const churn = vi.fn();
    for (let n = 0; n < 9; n++) await render(<Why values={{ n }} onChurn={churn} />);
    expect(renders()).toEqual([]);
    expect(churn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    // Nor does what changed meanwhile come up later
    dsy.enable("perf:renders");
    await render(<Why values={{ n: 9 }} />);
    expect(renders()).toMatchObject([{ commits: 1, changes: [{ key: "n", from: 8, to: 9 }] }]);
  });

  it("doesn't break the component when its values can't be read", async () => {
    const broken = (): Record<string, unknown> =>
      new Proxy({}, {
        ownKeys: () => {
          throw new Error("a trap ran");
        },
      });
    await render(<Why values={{ a: 1 }} />);
    await render(<Why values={broken()} />);
    await render(<Why values={broken()} />);
    expect(trackers()).toMatchObject([{ commits: 3 }]);
  });
});

describe("R6: useRenderTracker", () => {
  function Tracked({ name = "Row", onExcessive, highlight }: { name?: string; n?: number; highlight?: boolean; onExcessive?: (r: RenderAlertReport) => void }): ReactNode {
    const { highlightRef } = useRenderTracker(name, { onExcessive, highlight });
    return <p ref={highlightRef}>row</p>;
  }

  it("reports too many commits, and too many mounts under one name, at finite rates", async () => {
    const reports: RenderAlertReport[] = [];
    const push = (r: RenderAlertReport): void => void reports.push(r);
    for (let n = 0; n < 21; n++) await render(<Tracked n={n} onExcessive={push} />);
    expect(reports).toEqual([{ component: "Row", kind: "renders", count: 21, windowMs: 1000, ratePerSecond: 21 }]);
    for (let n = 0; n < 5; n++) await render(<Tracked key={n} name="Remount" onExcessive={push} />);
    expect(reports[1]).toEqual({ component: "Remount", kind: "mounts", count: 5, windowMs: 1000, ratePerSecond: 5 });
    expect(reports).toHaveLength(2);
  });

  it("takes Strict Mode's double mounts, all at one moment, for one each", async () => {
    const report = vi.fn();
    await render(
      <StrictMode>
        {[1, 2, 3, 4].map((n) => (
          <Tracked key={n} onExcessive={report} />
        ))}
      </StrictMode>,
    );
    expect(report).not.toHaveBeenCalled();
    expect(trackers().map((t) => t.commits)).toEqual([1, 1, 1, 1]);
  });

  it("hands back the same ref, flashes the element, and stops when told to", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 40, 100, 20));
    const layer = (): Element | null => document.querySelector("[data-debugsy-highlight]");
    await render(<Tracked highlight />);
    await render(<Tracked highlight n={1} />);
    await vi.advanceTimersByTimeAsync(20);
    expect(layer()?.textContent).toBe("Row ×2");
    await vi.advanceTimersByTimeAsync(1000);
    expect(layer()?.childElementCount).toBe(0);
    highlightRenders(false);
    expect(layer()).toBeNull();
    await render(<Tracked highlight n={2} />);
    await vi.advanceTimersByTimeAsync(20);
    expect(layer()).toBeNull();
    vi.restoreAllMocks();
  });

  it("gives a component dsy", async () => {
    const Reader = (): ReactNode => String(useDebugsy() === dsy);
    await render(<Reader />);
    expect(container.textContent).toBe("true");
  });
});

describe("R6: in production", () => {
  it("does nothing, and asks nothing of React", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    const react = await import("../src/react/hooks");
    // Outside a component a real hook would throw
    expect(react.useWhyRendered("X", {})).toBeUndefined();
    const first = react.useRenderTracker("X");
    expect(first).toBe(react.useRenderTracker("X"));
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});
