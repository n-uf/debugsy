import { act, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useRenderTracker,
  useWhyDidYouUpdate,
} from "../src/debugsy-deps/use-deps";
import {
  highlightLabel,
  highlightRenders,
  isHighlightOn,
} from "../src/debugsy-highlight/highlight-overlay";
import { getDebugsy } from "../src/debugsy-space/debugsy-space";

/**
 * The render highlight: `useRenderTracker(name, { highlight: true })` hands back a ref, and every commit of that
 * instance flashes an outline on its node in one overlay layer, drawn in one animation frame (all rects read,
 * then all boxes written). `highlightRenders(on)` switches every highlight; production builds create nothing.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HIGHLIGHT_KEY = Symbol.for("@n-uf/debugsy/highlight");
const LAYER = "[data-debugsy-highlight]";
const nodeEnv = process.env.NODE_ENV;

let container: HTMLDivElement;
let root: Root;
let frames: FrameRequestCallback[];
let reads: number[];

function render(ui: ReactNode) {
  act(() => root.render(ui));
}

/** Runs the frames requested so far */
function flushFrame() {
  const pending = frames;
  frames = [];
  pending.forEach((cb) => cb(performance.now()));
}

function layer(): HTMLElement | null {
  return document.querySelector<HTMLElement>(LAYER);
}

function labels(): string[] {
  return Array.from(layer()?.querySelectorAll("span") ?? []).map((s) => s.textContent ?? "");
}

function Card(props: { name: string; tick?: number }) {
  const { highlightRef } = useRenderTracker(props.name, { highlight: true });
  return <div ref={highlightRef}>card {props.tick}</div>;
}

function WhyCard(props: { onClick: () => void; items: string[]; title: string }) {
  useWhyDidYouUpdate("WhyCard", props);
  const { highlightRef } = useRenderTracker("WhyCard", { highlight: true });
  return <div ref={highlightRef}>{props.title}</div>;
}

beforeEach(() => {
  delete (globalThis as Record<symbol, unknown>)[HIGHLIGHT_KEY];
  localStorage.removeItem("debugsy-highlight-renders");
  layer()?.remove();
  getDebugsy().setConsoleEnabled(false);
  frames = [];
  reads = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  // happy-dom lays nothing out: give every element a box, and note how many boxes the layer had written then
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
    reads.push(layer()?.querySelectorAll("div").length ?? 0);
    return { left: 10, top: 40, width: 120, height: 24, right: 130, bottom: 64, x: 10, y: 40 } as DOMRect;
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  layer()?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  if (nodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = nodeEnv;
});

describe("render highlight", () => {
  it("is on by default in development and flashes each commit with the instance's render count", () => {
    expect(isHighlightOn()).toBe(true);
    render(<Card name="Card" tick={1} />);
    expect(frames).toHaveLength(1);
    flushFrame();
    expect(labels()).toEqual(["Card ×1"]);

    render(<Card name="Card" tick={2} />);
    flushFrame();
    expect(labels()).toEqual(["Card ×2"]);
    // One pooled box per node, placed on the node's rect
    const boxes = layer()!.querySelectorAll("div");
    expect(boxes).toHaveLength(1);
    expect(boxes[0]!.style.transform).toBe("translate(10px, 40px)");
    expect(boxes[0]!.style.width).toBe("120px");
  });

  it("is one fixed, click-through layer on the body, above the app", () => {
    render(<Card name="Card" />);
    flushFrame();
    const el = layer()!;
    expect(el.parentElement).toBe(document.body);
    expect(el.style.position).toBe("fixed");
    expect(el.style.pointerEvents).toBe("none");
    expect(Number(el.style.zIndex)).toBeGreaterThanOrEqual(60000);
  });

  it("counts a Strict Mode mount as one render", () => {
    render(
      <StrictMode>
        <Card name="Strict" />
      </StrictMode>
    );
    flushFrame();
    expect(labels()).toEqual(["Strict ×1"]);
  });

  it("highlightRenders(false) draws nothing and removes the layer; true draws again", () => {
    render(<Card name="Card" tick={1} />);
    flushFrame();
    expect(layer()).not.toBeNull();

    act(() => highlightRenders(false));
    expect(layer()).toBeNull();
    expect(localStorage.getItem("debugsy-highlight-renders")).toBe("0");
    render(<Card name="Card" tick={2} />);
    expect(frames).toHaveLength(0);
    expect(layer()).toBeNull();

    act(() => highlightRenders(true));
    render(<Card name="Card" tick={3} />);
    flushFrame();
    expect(labels()).toEqual(["Card ×3"]);
  });

  it("keeps the switch for every copy of debugsy on the page and the next visit", async () => {
    act(() => highlightRenders(false));
    vi.resetModules();
    const copy = await import("../src/debugsy-highlight/highlight-overlay");
    expect(copy.isHighlightOn()).toBe(false);

    delete (globalThis as Record<symbol, unknown>)[HIGHLIGHT_KEY];
    expect(copy.isHighlightOn()).toBe(false); // read back from storage
  });

  it("does nothing without highlight: true", () => {
    function Plain() {
      const { highlightRef } = useRenderTracker("Plain", {});
      return <div ref={highlightRef} />;
    }
    render(<Plain />);
    expect(frames).toHaveLength(0);
    expect(layer()).toBeNull();
  });

  it("names the props useWhyDidYouUpdate found changed in that commit", () => {
    const items = ["a"];
    const first = () => {};
    render(<WhyCard onClick={first} items={items} title="x" />);
    flushFrame();
    expect(labels()).toEqual(["WhyCard ×1"]);

    render(<WhyCard onClick={() => {}} items={["a"]} title="x" />);
    flushFrame();
    expect(labels()).toEqual(["WhyCard ×2 · onClick, items (same value)"]);

    // A commit with nothing changed says so
    const stable = () => {};
    render(<WhyCard onClick={stable} items={items} title="x" />);
    flushFrame();
    render(<WhyCard onClick={stable} items={items} title="x" />);
    flushFrame();
    expect(labels()).toEqual(["WhyCard ×4 · own state, context or parent"]);
  });

  it("names the changes whichever hook comes first", () => {
    function TrackerFirst(props: { value: number; label: string }) {
      const { highlightRef } = useRenderTracker("TrackerFirst", { highlight: true });
      useWhyDidYouUpdate("TrackerFirst", props);
      return <div ref={highlightRef}>{props.value}</div>;
    }
    render(<TrackerFirst value={1} label="a" />);
    flushFrame();
    render(<TrackerFirst value={2} label="a" />);
    flushFrame();
    expect(labels()).toEqual(["TrackerFirst ×2 · value"]);
  });

  it("matches changes by name: same-named instances flashing together share them (documented)", () => {
    function Row(props: { value: number }) {
      useWhyDidYouUpdate("Row", props);
      const { highlightRef } = useRenderTracker("Row", { highlight: true });
      return <div ref={highlightRef}>{props.value}</div>;
    }
    function Rows(props: { first: number; tick: number }) {
      return (
        <div data-tick={props.tick}>
          <Row value={props.first} />
          <Row value={7} />
        </div>
      );
    }
    render(<Rows first={1} tick={1} />);
    flushFrame();
    render(<Rows first={2} tick={2} />);
    flushFrame();
    expect(labels()).toEqual(["Row ×2 · value", "Row ×2 · value"]);
  });

  it("batches a commit's flashes into one frame: every rect read before any box is written", () => {
    function Three(props: { tick: number }) {
      return (
        <>
          <Card name="A" tick={props.tick} />
          <Card name="B" tick={props.tick} />
          <Card name="C" tick={props.tick} />
        </>
      );
    }
    render(<Three tick={1} />);
    expect(frames).toHaveLength(1); // one frame for three flashes
    flushFrame();
    expect(reads).toEqual([0, 0, 0]); // the layer had no box written while the rects were read
    expect(labels().sort()).toEqual(["A ×1", "B ×1", "C ×1"]);

    // No commit, no frame
    flushFrame();
    expect(frames).toHaveLength(0);
  });

  it("drops a node's box when it unmounts", () => {
    render(<Card name="Gone" />);
    flushFrame();
    expect(layer()!.querySelectorAll("div")).toHaveLength(1);
    render(null);
    expect(layer()!.querySelectorAll("div")).toHaveLength(0);
  });

  it("does nothing in a production build: a no-op ref, no frame, no layer", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const deps = await import("../src/debugsy-deps/use-deps");
    const overlay = await import("../src/debugsy-highlight/highlight-overlay");
    const refs: unknown[] = [];
    function ProdCard(props: { name: string }) {
      const { highlightRef } = deps.useRenderTracker(props.name, { highlight: true });
      refs.push(highlightRef);
      return <div ref={highlightRef} />;
    }
    render(
      <>
        <ProdCard name="P1" />
        <ProdCard name="P2" />
      </>
    );
    overlay.highlightRenders(true);
    render(
      <>
        <ProdCard name="P1" />
        <ProdCard name="P2" />
      </>
    );
    expect(overlay.isHighlightOn()).toBe(false);
    expect(frames).toHaveLength(0);
    expect(layer()).toBeNull();
    expect(new Set(refs).size).toBe(1); // one shared no-op
    expect(localStorage.getItem("debugsy-highlight-renders")).toBeNull();
  });
});

describe("highlightLabel", () => {
  it("names up to four changed keys and counts the rest", () => {
    expect(highlightLabel("Card", 7)).toBe("Card ×7");
    expect(highlightLabel("Card", 7, ["onClick", "items"])).toBe("Card ×7 · onClick, items");
    expect(highlightLabel("Card", 2, ["a", "b", "c", "d", "e", "f"])).toBe("Card ×2 · a, b, c, d +2");
  });

  it("marks equal values only, and falls back to the other causes when no key changed", () => {
    const verdicts = new Map([["items", "same"], ["style", "unknown"], ["onClick", "different"]] as const);
    expect(highlightLabel("Card", 7, ["items", "style", "onClick"], verdicts, true)).toBe(
      "Card ×7 · items (same value), style, onClick"
    );
    expect(highlightLabel("Card", 7, undefined, undefined, true)).toBe("Card ×7 · own state, context or parent");
  });
});
