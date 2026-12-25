import { act, type ReactElement, type ReactNode, StrictMode, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureDebugsy, dsy, snapshotValue } from "../index";
import { pruneDebugValue } from "../src/inspect/depth-prune";
import type { DebugEvent, DebugValue, RuntimeSnapshot } from "../src/kernel/types";
import { DEPTH_SETTINGS, formatEventForCopy, getDepthDescription, getDepthSegments } from "../src/panel/depth";
import { type DiscoveredTags, useDiscoveredTags } from "../src/panel/use-discovered-tags";
import { matchesTags } from "../src/panel/use-log";
import {
  type ClearStep,
  type CopyProgression,
  type ReadoutControls,
  type ScrollFollowing,
  type SmartClear,
  type SmartClearOptions,
  useClickOutside,
  useCopyProgression,
  useLogsSelection,
  useLongPress,
  useReadout,
  useScrollFollowing,
  useSmartClear,
} from "../src/ui-react";
import { freshPage } from "./helpers";

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  freshPage();
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  expect(vi.getTimerCount(), "a timer outlived its hook").toBe(0);
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = (node: ReactNode): void => act(() => root.render(node));
const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));

/** Runs a hook in a component of its own, under StrictMode, which mounts every effect twice */
function hook<P, R>(use: (props: P) => R, props: P): { readonly now: R; rerender(props: P): void; unmount(): void } {
  const box: { value?: R } = {};
  function Probe({ given }: { readonly given: P }): null {
    const value = use(given);
    // What a committed render saw, read by the test only
    Object.assign(box, { value });
    return null;
  }
  const show = (given: P): void => render(<StrictMode><Probe given={given} /></StrictMode>);
  show(props);
  return {
    get now() {
      return box.value as R;
    },
    rerender: show,
    unmount: () => render(null),
  };
}

const event = (seq: number, more: Partial<DebugEvent> = {}): DebugEvent =>
  ({ kind: "log", seq, ts: Date.UTC(2026, 0, 1), monoMs: seq, point: "app:main", level: "info", message: `event ${seq}`, ...more }) as DebugEvent;
const events = (count: number, first = 1): DebugEvent[] => Array.from({ length: count }, (_, i) => event(first + i));
const seqs = (list: readonly DebugEvent[]): number[] => list.map(({ seq }) => seq);

const object = (id: number, entries: Record<string, DebugValue>): DebugValue => ({
  $t: "object",
  id,
  size: Object.keys(entries).length,
  entries: Object.entries(entries),
});

describe("depth settings", () => {
  it("light one more LED per step, from none to all five", () => {
    expect(DEPTH_SETTINGS).toEqual(["str", "1", "3", "5", "10", "all"]);
    expect(DEPTH_SETTINGS.map((depth) => getDepthSegments(depth).filter(Boolean).length)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(getDepthSegments("3")).toEqual([true, true, false, false, false]);
  });

  it("each describe themselves", () => {
    expect(DEPTH_SETTINGS.map(getDepthDescription)).toEqual([
      "String format (1000 chars)", "1 level only", "3 levels deep", "5 levels deep", "10 levels deep", "Full depth (no limits)",
    ]);
  });
});

describe("pruneDebugValue", () => {
  const nested = object(1, { a: 1, b: object(2, { c: object(3, { d: object(4, { e: "deep" }) }) }) });

  it("opens that many levels and names the shape of what it cuts", () => {
    expect(pruneDebugValue(nested, "1")).toEqual(object(1, { a: 1, b: { $t: "cut", shape: "object(1)" } }));
    expect(pruneDebugValue(nested, "3")).toEqual(
      object(1, { a: 1, b: object(2, { c: object(3, { d: { $t: "cut", shape: "object(1)" } }) }) }),
    );
    expect(pruneDebugValue(nested, "5")).toEqual(nested);
    expect(pruneDebugValue(nested, "all")).toBe(nested);
  });

  it("names a cut as the core does", () => {
    const value = snapshotValue({ list: [1, 2], map: new Map([["k", 1]]), set: new Set([1]), plain: { x: 1 } });
    const pruned = pruneDebugValue(value, "1");
    const byCore = snapshotValue({ list: [1, 2], map: new Map([["k", 1]]), set: new Set([1]), plain: { x: 1 } }, { maxDepth: 1 });
    expect(pruned).toEqual(byCore);
  });

  it("goes through arrays, sets and maps, keys too, and keeps their true sizes", () => {
    const inner = object(9, { x: 1 });
    const cut = { $t: "cut", shape: "object(1)" };
    expect(pruneDebugValue({ $t: "array", id: 1, size: 70, items: [1, inner] }, "1")).toEqual({ $t: "array", id: 1, size: 70, items: [1, cut] });
    expect(pruneDebugValue({ $t: "set", id: 1, size: 1, items: [inner] }, "1")).toEqual({ $t: "set", id: 1, size: 1, items: [cut] });
    expect(pruneDebugValue({ $t: "map", id: 1, size: 1, entries: [[inner, 2]] }, "1")).toEqual({ $t: "map", id: 1, size: 1, entries: [[cut, 2]] });
  });

  it("leaves hidden and redacted values as they are at every depth", () => {
    const hidden: DebugValue = { $t: "hidden", shape: "object(3)" };
    const redacted: DebugValue = { $t: "redacted", reason: "key" };
    for (const depth of DEPTH_SETTINGS) {
      expect(pruneDebugValue(hidden, depth)).toBe(hidden);
      expect(pruneDebugValue(redacted, depth)).toBe(redacted);
    }
    expect(pruneDebugValue(object(1, { hidden, redacted }), "1")).toEqual(object(1, { hidden, redacted }));
    expect(pruneDebugValue(object(1, { hidden, redacted }), "str")).toBe('{"hidden":"‹object(3)›","redacted":"‹redacted›"}');
  });

  it("keeps an error's words past the last level, and cuts its causes", () => {
    const cause: DebugValue = { $t: "error", id: 3, name: "TypeError", message: "inner", stack: "at c", cause: object(4, { x: 1 }) };
    const error: DebugValue = { $t: "error", id: 2, name: "Error", message: "outer", stack: "at b", cause };
    expect(pruneDebugValue(error, "1")).toEqual({
      ...error, cause: { $t: "error", id: 3, name: "TypeError", message: "inner", cause: { $t: "cut", shape: "object(1)" } },
    });
    expect(pruneDebugValue(object(1, { error }), "1")).toEqual(
      object(1, { error: { $t: "error", id: 2, name: "Error", message: "outer", cause: { $t: "cut", shape: "error" } } }),
    );
    const plain: DebugValue = { $t: "error", id: 2, name: "Error", message: "m", cause: "text" };
    expect(pruneDebugValue(object(1, { plain }), "1")).toEqual(object(1, { plain }));
  });

  it("leaves no reference to something it cut away", () => {
    const self = object(1, { me: { $t: "ref", id: 1 } });
    expect(pruneDebugValue(self, "1")).toEqual(self);
    const shared = object(1, { a: object(2, { b: object(3, { x: 1 }) }), again: { $t: "ref", id: 3 }, gone: { $t: "ref", id: 99 } });
    expect(pruneDebugValue(shared, "1")).toEqual(
      object(1, { a: { $t: "cut", shape: "object(1)" }, again: { $t: "cut", shape: "object(1)" }, gone: { $t: "ref", id: 99 } }),
    );
    expect(pruneDebugValue(shared, "3")).toEqual(shared);
  });

  it("changes nothing in the value it is given", () => {
    const before = structuredClone(nested);
    for (const depth of DEPTH_SETTINGS) pruneDebugValue(nested, depth);
    expect(nested).toEqual(before);
  });

  it("as a string is one line of at most 1000 characters that knows its full length", () => {
    expect(pruneDebugValue(nested, "str")).toBe('{"a":1,"b":{"c":{"d":{"e":"deep"}}}}');
    const long = pruneDebugValue(object(1, { text: "x".repeat(3000) }), "str") as { $t: string; v: string; length: number };
    expect(long).toMatchObject({ $t: "string", length: 3011 });
    expect(long.v).toHaveLength(1000);
    expect(long.v.endsWith("…")).toBe(true);
    expect(pruneDebugValue("y".repeat(1001), "str")).toMatchObject({ $t: "string", length: 1001 });
    expect(pruneDebugValue({ $t: "string", v: "z".repeat(1500), length: 9000 }, "str")).toMatchObject({ length: 9000 });
    for (const scalar of ["short", 5, null, true, { $t: "undefined" }] as DebugValue[]) expect(pruneDebugValue(scalar, "str")).toBe(scalar);
  });

  it("never cuts through a surrogate pair", () => {
    const { v } = pruneDebugValue(`${"x".repeat(998)}${"😀".repeat(5)}`, "str") as { v: string };
    expect(v).toBe(`${"x".repeat(998)}…`);
  });
});

describe("formatEventForCopy", () => {
  const data = object(1, { user: object(2, { name: "Ann" }) });

  it("puts one event into words, its data down to the depth", () => {
    const one = event(1, { level: "warn", message: "slow", tags: ["net", "db"], data });
    expect(formatEventForCopy(one, "str")).toMatch(
      /^\[\d\d:\d\d:\d\d\.\d{3}\] WARN app:main: slow #net #db \| \{"user":\{"name":"Ann"\}\}$/,
    );
    expect(formatEventForCopy(one, "1")).toContain('"user": "… object(1)"');
    expect(formatEventForCopy(one, "1")).not.toContain("Ann");
    expect(formatEventForCopy(one, "all")).toContain('"name": "Ann"');
    expect(formatEventForCopy(event(1), "all")).toMatch(/INFO app:main: event 1$/);
  });

  it("adds what each kind of event holds", () => {
    const span = event(1, { kind: "span", status: "ok", durationMs: 12, annotations: [data], result: 7 } as Partial<DebugEvent>);
    expect(formatEventForCopy(span, "str").split("\n").slice(1)).toEqual(['note: {"user":{"name":"Ann"}}', "result: 7"]);
    expect(formatEventForCopy(span, "str")).toContain("event 1 (ok, 12 ms)");
    expect(formatEventForCopy(event(1, { cause: "why" } as Partial<DebugEvent>), "1")).toContain('\ncause: "why"');
    expect(formatEventForCopy(event(1, { kind: "error", source: "window", count: 3 } as Partial<DebugEvent>), "1")).toContain("(3×)");
    expect(formatEventForCopy(event(1, { kind: "mark", markId: "m1" } as Partial<DebugEvent>), "1")).toContain("MARK");
    const changes = [
      { key: "n", verdict: "value-changed", from: 1, to: data },
      { key: "", verdict: "added", to: 2 },
      { key: "password", verdict: "value-changed", from: "old-one", to: "new-one" },
    ];
    expect(formatEventForCopy(event(1, { kind: "store", store: "s", changes } as Partial<DebugEvent>), "str").split("\n").slice(1)).toEqual([
      'n (value-changed): 1 → {"user":{"name":"Ann"}}',
      "value (added): – → 2",
      "password (value-changed): ‹redacted› → ‹redacted›",
    ]);
  });

  it("quotes a string cut as it was logged, on one line, and leaves debugsy's own words bare", () => {
    const cut: DebugValue = { $t: "string", v: "line1\nline2…", length: 5000 };
    for (const depth of DEPTH_SETTINGS) {
      const text = formatEventForCopy(event(1, { data: cut }), depth);
      expect(text.endsWith(' | "line1\\nline2…"'), depth).toBe(true);
      expect(text, depth).not.toContain("\n");
      expect(formatEventForCopy(event(1, { data: { $t: "hidden", shape: "object(2)" } }), depth)).toMatch(/ \| ‹object\(2\)›$/);
      expect(formatEventForCopy(event(1, { data: { $t: "redacted", reason: "key" } }), depth)).toMatch(/ \| ‹redacted›$/);
    }
  });

  it("shows nothing that was hidden, and redacts by the settings of now", () => {
    const hidden = event(1, { data: { $t: "hidden", shape: "object(2)" } });
    for (const depth of DEPTH_SETTINGS) expect(formatEventForCopy(hidden, depth)).toMatch(/ \| ‹object\(2\)›$/);
    configureDebugsy({ redactKeys: ["name"], redactPatterns: [/ORD-\d+/] });
    for (const depth of DEPTH_SETTINGS) {
      const text = formatEventForCopy(event(1, { message: "got ORD-123", tags: ["ORD-9"], data }), depth);
      expect(text).not.toMatch(/ORD-\d|Ann/);
    }
  });
});

describe("useCopyProgression", () => {
  const start = (options?: Parameters<typeof useCopyProgression>[0]) => hook<typeof options, CopyProgression<DebugEvent>>((given) => useCopyProgression<DebugEvent>(given), options);
  const all = events(120);

  it("goes from the 50 newest to all and back to the start", () => {
    const copy = start();
    expect(copy.now).toMatchObject({ state: 0, progress: 0, nextLabel: "Copy 50" });
    expect(seqs(copy.now.selectItems(all))).toEqual(seqs(all.slice(-50)));
    act(() => copy.now.advance());
    expect(copy.now).toMatchObject({ state: 1, progress: 50, nextLabel: "Copy all" });
    expect(copy.now.selectItems(all)).toBe(all);
    act(() => copy.now.advance());
    expect(copy.now).toMatchObject({ state: 2, progress: 100, nextLabel: "Copied" });
    expect(copy.now.selectItems(all)).toEqual([]);
    act(() => copy.now.advance());
    expect(copy.now.state).toBe(0);
  });

  it("takes the newest from a list that runs the other way, and copes with short ones", () => {
    const copy = start({ partialCount: 2, newestFirst: true });
    expect(seqs(copy.now.selectItems([...all].reverse()))).toEqual([120, 119]);
    copy.rerender({ partialCount: 2 });
    expect(seqs(copy.now.selectItems(all))).toEqual([119, 120]);
    expect(seqs(copy.now.selectItems(events(1)))).toEqual([1]);
    expect(copy.now.selectItems([])).toEqual([]);
  });

  it("says what the next press does", () => {
    const copy = start();
    expect(copy.now.hoverText(120, "depth: 3")).toBe("Copy the 50 newest of 120 (depth: 3)");
    expect(copy.now.hoverText(7, "depth: str")).toBe("Copy the 7 newest of 7 (depth: str)");
    expect(copy.now.hoverText(0, "depth: 3")).toBe("Nothing to copy");
    act(() => copy.now.advance());
    expect(copy.now.hoverText(120, "depth: all")).toBe("Click again to copy all 120 (depth: all)");
    act(() => copy.now.advance());
    expect(copy.now.hoverText(120, "depth: all")).toBe("Copied everything. Click to start over");
  });

  it("starts over 3 seconds after the last press", () => {
    const copy = start();
    act(() => copy.now.advance());
    pass(2999);
    act(() => copy.now.advance());
    pass(2999);
    expect(copy.now.state).toBe(2);
    pass(1);
    expect(copy.now.state).toBe(0);
  });

  it("resets by hand, takes another time, and with 0 stays", () => {
    const copy = start({ resetMs: 100 });
    act(() => copy.now.advance());
    act(() => copy.now.reset());
    expect(copy.now.state).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    act(() => copy.now.advance());
    pass(100);
    expect(copy.now.state).toBe(0);
    copy.rerender({ resetMs: 0 });
    act(() => copy.now.advance());
    pass(60_000);
    expect(copy.now.state).toBe(1);
  });

  it("leaves no timer behind, not even for a copy that ends after it is gone", () => {
    const copy = start();
    act(() => copy.now.advance());
    expect(vi.getTimerCount()).toBe(1);
    const { advance } = copy.now;
    copy.unmount();
    act(() => advance());
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("useLongPress", () => {
  const onTrigger = vi.fn();
  const onClick = vi.fn();
  beforeEach(() => {
    onTrigger.mockReset();
    onClick.mockReset();
  });
  function Row({ holdMs, trigger = onTrigger }: { readonly holdMs?: number; readonly trigger?: () => void }): ReactElement {
    const press = useLongPress(trigger, holdMs === undefined ? undefined : { holdMs });
    return (
      <div id="row" tabIndex={0} {...press}>
        <button id="inner" onClick={onClick}>x</button>
      </div>
    );
  }
  const row = (): HTMLElement => document.getElementById("row")!;
  const inner = (): HTMLElement => document.getElementById("inner")!;
  const point = (type: string, init: PointerEventInit = {}): void =>
    act(() => void row().dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, isPrimary: true, clientX: 10, clientY: 10, ...init })));
  const click = (detail: number): void => act(() => void inner().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail })));
  const press = (target: HTMLElement, init: KeyboardEventInit): void =>
    act(() => void target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));

  it("fires once after the hold, and swallows only the click that ends it", () => {
    render(<Row />);
    point("pointerdown");
    pass(499);
    expect(onTrigger).not.toHaveBeenCalled();
    pass(1);
    expect(onTrigger).toHaveBeenCalledOnce();
    point("pointerup");
    click(1);
    expect(onClick).not.toHaveBeenCalled();
    click(1);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("lets a keyboard's click through after a hold, and a short press click", () => {
    render(<Row holdMs={50} />);
    point("pointerdown");
    pass(50);
    click(0);
    expect(onClick).toHaveBeenCalledOnce();
    point("pointerdown");
    point("pointerup");
    click(1);
    expect(onClick).toHaveBeenCalledTimes(2);
    pass(1000);
    expect(onTrigger).toHaveBeenCalledOnce();
  });

  it.each(["pointerup", "pointercancel"])("is off at %s", (type) => {
    render(<Row />);
    point("pointerdown");
    point(type);
    expect(vi.getTimerCount()).toBe(0);
    pass(1000);
    expect(onTrigger).not.toHaveBeenCalled();
  });

  it("is off when the pointer leaves the row", () => {
    render(<Row />);
    point("pointerdown");
    // React makes its leave events out of this one
    act(() => void row().dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body })));
    pass(1000);
    expect(onTrigger).not.toHaveBeenCalled();
  });

  it("bears 6 px of movement and no more", () => {
    render(<Row />);
    point("pointerdown");
    point("pointermove", { clientX: 16 });
    pass(500);
    expect(onTrigger).toHaveBeenCalledOnce();
    point("pointerdown");
    point("pointermove", { clientX: 15, clientY: 15 });
    pass(500);
    expect(onTrigger).toHaveBeenCalledOnce();
  });

  it("is only for the main button and one finger", () => {
    render(<Row />);
    point("pointerdown", { button: 2 });
    pass(1000);
    point("pointerdown");
    point("pointerdown", { isPrimary: false });
    pass(1000);
    expect(onTrigger).not.toHaveBeenCalled();
  });

  it("calls the handler of the latest render, and none after unmount", () => {
    const later = vi.fn();
    render(<Row />);
    point("pointerdown");
    render(<Row trigger={later} />);
    pass(500);
    expect(onTrigger).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalledOnce();
    point("pointerdown");
    render(null);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is c on the keyboard, on the row itself and without modifiers", () => {
    const list = vi.fn();
    render(<div onKeyDown={list}><Row /></div>);
    press(row(), { key: "c" });
    expect(onTrigger).toHaveBeenCalledOnce();
    press(row(), { key: "c", repeat: true });
    expect(list, "the list would copy a second time").not.toHaveBeenCalled();
    press(row(), { key: "c", metaKey: true });
    press(row(), { key: "x" });
    press(inner(), { key: "c" });
    expect(onTrigger).toHaveBeenCalledOnce();
    expect(list).toHaveBeenCalledTimes(3);
  });
});

describe("useSmartClear", () => {
  const onClearStorage = vi.fn();
  const onResume = vi.fn();
  beforeEach(() => {
    onClearStorage.mockReset();
    onResume.mockReset();
  });
  const at = (isPaused: boolean, isFollowing: boolean): SmartClearOptions => ({ isPaused, isFollowing, onClearStorage, onResume });
  const press = (clear: { readonly now: SmartClear }): ClearStep => {
    let step: ClearStep | undefined;
    act(() => void (step = clear.now.handleClear()));
    return step!;
  };

  it("clears a live log in one press", () => {
    const clear = hook(useSmartClear, at(false, true));
    expect(press(clear)).toBe("cleared");
    expect(press(clear)).toBe("cleared");
    expect(onClearStorage).toHaveBeenCalledTimes(2);
    expect(onResume).not.toHaveBeenCalled();
    expect(clear.now.confirming).toBe(false);
  });

  it.each([["paused", true, true], ["scrolled away", false, false], ["both", true, false]])("takes two when %s", (_, paused, following) => {
    const clear = hook(useSmartClear, at(paused, following));
    expect(press(clear)).toBe("kept-snapshot");
    expect(clear.now.confirming).toBe(true);
    expect(onClearStorage).toHaveBeenCalledOnce();
    expect(onResume).not.toHaveBeenCalled();
    expect(press(clear)).toBe("resumed");
    expect(clear.now.confirming).toBe(false);
    expect(onClearStorage).toHaveBeenCalledOnce();
    expect(onResume).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("forgets the first press after 3 seconds", () => {
    const clear = hook(useSmartClear, at(true, true));
    press(clear);
    pass(2999);
    expect(clear.now.confirming).toBe(true);
    pass(1);
    expect(clear.now.confirming).toBe(false);
    expect(press(clear)).toBe("kept-snapshot");
    expect(onResume).not.toHaveBeenCalled();
  });

  it("forgets it too when the log runs again some other way", () => {
    const clear = hook(useSmartClear, at(true, true));
    press(clear);
    clear.rerender(at(false, true));
    expect(clear.now.confirming).toBe(false);
    clear.rerender(at(true, true));
    expect(clear.now.confirming).toBe(false);
  });

  it("leaves no timer behind", () => {
    const clear = hook(useSmartClear, at(true, true));
    press(clear);
    expect(vi.getTimerCount()).toBe(1);
    clear.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("useScrollFollowing", () => {
  const VIEW = 200;
  interface Props {
    readonly live: RuntimeSnapshot;
    readonly newestFirst: boolean;
    readonly isPaused?: boolean;
    readonly thresholdPx?: number;
  }
  let following: ScrollFollowing<RuntimeSnapshot>;
  let height: number;
  const list = (): HTMLElement => document.getElementById("list")!;
  const seen: { value?: ScrollFollowing<RuntimeSnapshot>; smart?: SmartClear } = {};
  function List(props: Props): ReactElement {
    const containerRef = useRef<HTMLDivElement>(null);
    const value = useScrollFollowing({ ...props, containerRef, itemHeight: 20 });
    const smart = useSmartClear({
      isPaused: props.isPaused ?? false,
      isFollowing: value.isFollowing,
      onClearStorage: dsy.clear,
      onResume: value.returnToFollowing,
    });
    Object.assign(seen, { value, smart });
    return <div id="list" ref={containerRef} onScroll={value.onScroll} />;
  }
  const show = (props: Props): void => {
    render(<List {...props} />);
    following = seen.value!;
  };
  const scroll = (top: number): void => {
    list().scrollTop = top;
    act(() => void list().dispatchEvent(new Event("scroll")));
    following = seen.value!;
  };
  const log = (count: number): RuntimeSnapshot => {
    for (let i = 0; i < count; i++) dsy.mark(`m${i}`);
    return dsy.getSnapshot();
  };

  beforeEach(() => {
    height = 1000;
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => VIEW);
    // A browser stops at the end of the content
    vi.spyOn(HTMLElement.prototype, "scrollTo").mockImplementation(function (this: HTMLElement, to?: unknown) {
      this.scrollTop = Math.min((to as ScrollToOptions).top!, height - VIEW);
    } as HTMLElement["scrollTo"]);
  });

  /** Scroll position at a distance from the newest event */
  const orders = [
    { name: "newest first", newestFirst: true, at: (px: number) => px },
    { name: "oldest first", newestFirst: false, at: (px: number) => height - VIEW - px },
  ];

  describe.each(orders)("$name", ({ newestFirst, at }) => {
    it("starts at the newest event and follows it as the log grows", () => {
      show({ live: log(1), newestFirst });
      expect(following).toMatchObject({ isFollowing: true, snapshot: null });
      expect(list().scrollTop).toBe(at(0));
      height = 1400;
      show({ live: log(1), newestFirst });
      expect(list().scrollTop).toBe(at(0));
    });

    it("freezes the log three rows away, and only there", () => {
      const live = log(3);
      show({ live, newestFirst });
      scroll(at(60));
      expect(following.isFollowing).toBe(true);
      scroll(at(61));
      expect(following.isFollowing).toBe(false);
      expect(following.snapshot).toBe(live);
    });

    it("keeps the first snapshot, and the position, while the log goes on", () => {
      const live = log(3);
      show({ live, newestFirst });
      scroll(at(300));
      const top = list().scrollTop;
      show({ live: log(2), newestFirst });
      expect(list().scrollTop).toBe(top);
      scroll(at(200));
      expect(following.snapshot).toBe(live);
      expect(following.snapshot!.events).toHaveLength(3);
    });

    it("runs again once scrolled back, from the newest event", () => {
      show({ live: log(1), newestFirst });
      scroll(at(300));
      scroll(at(40));
      expect(following).toMatchObject({ isFollowing: true, snapshot: null });
      expect(list().scrollTop).toBe(at(0));
    });

    it("runs again when asked", () => {
      show({ live: log(1), newestFirst });
      scroll(at(300));
      act(() => following.returnToFollowing());
      expect(seen.value).toMatchObject({ isFollowing: true, snapshot: null });
      expect(list().scrollTop).toBe(at(0));
    });

    it("leaves everything alone while paused by hand", () => {
      const live = log(1);
      show({ live, newestFirst, isPaused: true });
      scroll(at(300));
      expect(following).toMatchObject({ isFollowing: true, snapshot: null });
      const top = list().scrollTop;
      show({ live: log(1), newestFirst, isPaused: true });
      expect(list().scrollTop).toBe(top);
      show({ live: log(1), newestFirst });
      expect(list().scrollTop, "resumed").toBe(at(0));
    });

    it("doesn't pull a small scroll back, so a busy log can be left slowly", () => {
      show({ live: log(1), newestFirst });
      scroll(at(20));
      const top = list().scrollTop;
      show({ live: log(1), newestFirst });
      expect(list().scrollTop).toBe(top);
      expect(following.isFollowing).toBe(true);
    });

    it("takes another threshold", () => {
      show({ live: log(1), newestFirst, thresholdPx: 10 });
      scroll(at(11));
      expect(following.isFollowing).toBe(false);
    });
  });

  it("freezes when the log itself has grown past the threshold below a small scroll", () => {
    show({ live: log(1), newestFirst: false });
    scroll(780);
    height = 1100;
    const live = log(1);
    show({ live, newestFirst: false });
    expect(following.snapshot).toBe(live);
  });

  it("with a smart clear keeps the snapshot for one press and drops it at the second", () => {
    show({ live: log(4), newestFirst: true });
    scroll(300);
    act(() => void seen.smart!.handleClear());
    show({ live: dsy.getSnapshot(), newestFirst: true });
    expect(dsy.getSnapshot().events).toHaveLength(0);
    expect(following.snapshot!.events).toHaveLength(4);
    act(() => void seen.smart!.handleClear());
    expect(seen.value).toMatchObject({ isFollowing: true, snapshot: null });
  });
});

describe("useDiscoveredTags", () => {
  const tagged = (seq: number, ...tags: string[]): DebugEvent => event(seq, { tags });
  const start = (list: readonly DebugEvent[]) => hook<readonly DebugEvent[], DiscoveredTags>(useDiscoveredTags, list);

  it("lists tags in the order they turn up and keeps them when their events are gone", () => {
    const tags = start([tagged(1, "net", "db"), event(2), tagged(3, "db", "ui")]);
    expect(tags.now.tags).toEqual(["net", "db", "ui"]);
    tags.rerender([tagged(4, "auth", "net")]);
    expect(tags.now.tags).toEqual(["net", "db", "ui", "auth"]);
    const before = tags.now.tags;
    tags.rerender([tagged(5, "net")]);
    expect(tags.now.tags, "nothing new, the same list").toBe(before);
    tags.rerender([]);
    expect(tags.now.tags).toBe(before);
  });

  it("starts over from the events of now", () => {
    const tags = start([tagged(1, "old")]);
    tags.rerender([tagged(2, "b", "a")]);
    act(() => tags.now.refresh());
    expect(tags.now.tags).toEqual(["b", "a"]);
  });

  it("keeps the first 200 tags, and finds those of now after a refresh", () => {
    const names = (prefix: string, count: number): string[] => Array.from({ length: count }, (_, i) => `${prefix}${i}`);
    const each = (list: readonly string[]): DebugEvent[] => list.map((tag, i) => tagged(i + 1, tag));
    const tags = start(each(names("old", 150)));
    act(() => tags.now.toggleTag("old3"));
    tags.rerender([tagged(1, ...names("more", 100))]);
    expect(tags.now.tags).toEqual([...names("old", 150), ...names("more", 50)]);
    const full = tags.now.tags;
    tags.rerender(each(names("new", 250)));
    expect(tags.now.tags, "full, the same list").toBe(full);
    act(() => tags.now.refresh());
    expect(tags.now.tags).toEqual(names("new", 200));
    expect([...tags.now.activeTags]).toEqual(["old3"]);
    tags.rerender([]);
    act(() => tags.now.refresh());
    expect(tags.now.tags).toEqual([]);
    tags.rerender(each(names("late", 2)));
    expect(tags.now.tags).toEqual(["late0", "late1"]);
  });

  it("matches everything, then all the chosen tags, or any", () => {
    const tags = start([tagged(1, "a", "b")]);
    const matching = (): number[] => {
      const { activeTags: active, mode } = tags.now;
      return seqs([event(0), tagged(1, "a"), tagged(2, "b"), tagged(3, "a", "b", "c")].filter((each) => matchesTags(each, { active, mode })));
    };
    expect(matching()).toEqual([0, 1, 2, 3]);
    act(() => tags.now.toggleTag("a"));
    expect(matching()).toEqual([1, 3]);
    act(() => tags.now.toggleTag("b"));
    expect(tags.now.mode).toBe("and");
    expect(matching()).toEqual([3]);
    act(() => tags.now.setMode("or"));
    expect(matching()).toEqual([1, 2, 3]);
    act(() => tags.now.toggleTag("a"));
    expect([...tags.now.activeTags]).toEqual(["b"]);
    act(() => tags.now.clearTags());
    expect(tags.now.activeTags.size).toBe(0);
    expect(matching()).toEqual([0, 1, 2, 3]);
  });

  it("offers the tags that hold the search text, and always the chosen ones", () => {
    const tags = start([tagged(1, "network", "db", "NetStat", "ui")]);
    expect(tags.now.visibleTags()).toEqual(["network", "db", "NetStat", "ui"]);
    expect(tags.now.visibleTags(" net ")).toEqual(["network", "NetStat"]);
    act(() => tags.now.toggleTag("db"));
    expect(tags.now.visibleTags("NET")).toEqual(["network", "db", "NetStat"]);
    expect(tags.now.visibleTags("nothing")).toEqual(["db"]);
  });

  it("still offers a chosen tag that a refresh dropped", () => {
    const tags = start([tagged(1, "gone")]);
    act(() => tags.now.toggleTag("gone"));
    tags.rerender([tagged(2, "here")]);
    act(() => tags.now.refresh());
    expect(tags.now.tags).toEqual(["here"]);
    expect(tags.now.visibleTags()).toEqual(["here", "gone"]);
  });
});

/** A panel as the page has it: a host element, an open shadow root, a log and a search field in it */
function shadowPanel(): { readonly host: HTMLElement; readonly shadow: ShadowRoot; readonly log: HTMLElement; readonly field: HTMLInputElement } {
  const host = document.body.appendChild(document.createElement("debugsy-host"));
  const shadow = host.attachShadow({ mode: "open" });
  const log = shadow.appendChild(document.createElement("div"));
  log.append(...["one", "two"].map((text) => Object.assign(document.createElement("p"), { textContent: text })));
  const field = shadow.appendChild(document.createElement("input"));
  return { host, shadow, log, field };
}

describe("useLogsSelection", () => {
  function Select({ log, enabled }: { readonly log: HTMLElement | null; readonly enabled?: boolean }): null {
    useLogsSelection({ current: log }, enabled);
    return null;
  }
  const selectAll = (target: EventTarget, init: KeyboardEventInit = {}): KeyboardEvent => {
    const pressed = new KeyboardEvent("keydown", { key: "a", code: "KeyA", metaKey: true, bubbles: true, cancelable: true, composed: true, ...init });
    act(() => void target.dispatchEvent(pressed));
    return pressed;
  };
  const select = vi.fn();
  /** As Chromium has it; elsewhere the window's is used */
  const withOwnSelection = (shadow: ShadowRoot): void => void Object.assign(shadow, { getSelection: () => ({ setBaseAndExtent: select }) });
  beforeEach(() => void select.mockReset());

  it("selects the log alone, from anywhere in the shadow root, and keeps the key from the page", () => {
    const { shadow, log } = shadowPanel();
    withOwnSelection(shadow);
    const button = shadow.appendChild(document.createElement("button"));
    const page = vi.fn();
    document.body.addEventListener("keydown", page);
    render(<Select log={log} />);
    expect(selectAll(button).defaultPrevented).toBe(true);
    expect(select).toHaveBeenCalledExactlyOnceWith(log, 0, log, 2);
    expect(selectAll(log, { metaKey: false, ctrlKey: true }).defaultPrevented).toBe(true);
    expect(page).not.toHaveBeenCalled();
    document.body.removeEventListener("keydown", page);
  });

  it("uses the window's selection where a shadow root has none", () => {
    const { shadow, log } = shadowPanel();
    Object.assign(shadow, { getSelection: undefined });
    vi.spyOn(window, "getSelection").mockReturnValue({ setBaseAndExtent: select } as unknown as Selection);
    render(<Select log={log} />);
    selectAll(log);
    expect(select).toHaveBeenCalledExactlyOnceWith(log, 0, log, 2);
  });

  it("leaves the page, text fields and other keys alone", () => {
    const { shadow, log, field } = shadowPanel();
    withOwnSelection(shadow);
    render(<Select log={log} />);
    const left = [
      selectAll(document.body),
      selectAll(field),
      selectAll(log, { metaKey: false }),
      selectAll(log, { shiftKey: true }),
      selectAll(log, { altKey: true }),
      selectAll(log, { key: "q" }),
    ];
    expect(left.map((pressed) => pressed.defaultPrevented)).toEqual(left.map(() => false));
    expect(select).not.toHaveBeenCalled();
    expect(selectAll(log, { key: "ф" }).defaultPrevented, "a layout without an a").toBe(true);
  });

  it("goes by the last press while nothing has the focus, as after a click on a button in Safari", () => {
    const { shadow, log } = shadowPanel();
    withOwnSelection(shadow);
    const button = shadow.appendChild(document.createElement("button"));
    const field = document.body.appendChild(document.createElement("textarea"));
    const press = (target: EventTarget): void =>
      act(() => void target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true })));
    render(<Select log={log} />);
    press(button);
    expect(selectAll(document.body).defaultPrevented).toBe(true);
    expect(select).toHaveBeenCalledExactlyOnceWith(log, 0, log, 2);
    expect(selectAll(field).defaultPrevented, "the app's own field has the focus").toBe(false);
    press(document.body);
    expect(selectAll(document.body).defaultPrevented).toBe(false);
  });

  it("forgets that press once the focus goes to the page or the window loses it", () => {
    const { shadow, log, field } = shadowPanel();
    withOwnSelection(shadow);
    const pageField = document.body.appendChild(document.createElement("input"));
    const press = (): void => act(() => void log.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true })));
    const focusIn = (target: EventTarget): void =>
      act(() => void target.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true })));
    render(<Select log={log} />);
    press();
    focusIn(field);
    expect(selectAll(document.body).defaultPrevented, "the focus stayed in the panel").toBe(true);
    focusIn(pageField);
    expect(selectAll(document.body).defaultPrevented, "the page took the focus").toBe(false);
    press();
    expect(selectAll(document.body).defaultPrevented).toBe(true);
    act(() => void window.dispatchEvent(new FocusEvent("blur")));
    expect(selectAll(document.body).defaultPrevented, "the window lost the focus").toBe(false);
    expect(select).toHaveBeenCalledTimes(2);
  });

  it("outside a shadow root counts keys inside the container only, and really selects it", () => {
    const log = document.body.appendChild(Object.assign(document.createElement("div"), { innerHTML: "<p>one</p><p>two</p>" }));
    const beside = document.body.appendChild(document.createElement("p"));
    render(<Select log={log} />);
    expect(selectAll(beside).defaultPrevented).toBe(false);
    expect(selectAll(log.firstElementChild!).defaultPrevented).toBe(true);
    const range = window.getSelection()!.getRangeAt(0);
    expect([range.startContainer, range.startOffset, range.endContainer, range.endOffset]).toEqual([log, 0, log, 2]);
  });

  it("does nothing when disabled, without a list, or unmounted", () => {
    const { shadow, log } = shadowPanel();
    withOwnSelection(shadow);
    render(<Select log={log} enabled={false} />);
    expect(selectAll(log).defaultPrevented).toBe(false);
    render(<Select log={null} />);
    expect(selectAll(log).defaultPrevented).toBe(false);
    render(<Select log={log} />);
    render(null);
    expect(selectAll(log).defaultPrevented).toBe(false);
  });
});

describe("useClickOutside", () => {
  const onClose = vi.fn();
  beforeEach(() => void onClose.mockReset());
  function Outside({ of, enabled }: { readonly of: Element | null; readonly enabled?: boolean }): null {
    useClickOutside({ current: of }, onClose, enabled);
    return null;
  }
  const press = (target: EventTarget): void =>
    act(() => void target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true })));

  it("stays open for a press in the shadow root, whatever the page sees as its target", () => {
    const { host, log } = shadowPanel();
    render(<Outside of={host} />);
    press(log.firstElementChild!);
    press(host);
    expect(onClose).not.toHaveBeenCalled();
    press(document.body);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("tells apart parts of one shadow root", () => {
    const { log, field } = shadowPanel();
    render(<Outside of={log} />);
    press(log.firstElementChild!);
    expect(onClose).not.toHaveBeenCalled();
    press(field);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("hears a press the app keeps to itself", () => {
    const { host } = shadowPanel();
    const app = document.body.appendChild(document.createElement("button"));
    app.addEventListener("pointerdown", (pressed) => pressed.stopPropagation());
    render(<Outside of={host} />);
    press(app);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("does nothing when disabled, without a host, or unmounted", () => {
    const { host } = shadowPanel();
    render(<Outside of={host} enabled={false} />);
    press(document.body);
    render(<Outside of={null} />);
    press(document.body);
    render(<Outside of={host} />);
    render(null);
    press(document.body);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("useReadout", () => {
  /** Whether the list it is given runs newest first */
  let newestFirst = false;
  beforeEach(() => void (newestFirst = false));
  const start = (list: readonly DebugEvent[] = events(5)) =>
    hook<readonly DebugEvent[], ReadoutControls<DebugEvent>>((shown) => useReadout(shown, { newestFirst }), list);

  it("shows the two newest events, the newest first, whichever way the list runs", () => {
    const tray = start();
    const shown = (): number[] => (tray.now.readout.kind === "live" ? seqs(tray.now.readout.items) : []);
    expect(shown()).toEqual([5, 4]);
    newestFirst = true;
    tray.rerender(events(7).reverse());
    expect(shown()).toEqual([7, 6]);
    tray.rerender(events(1));
    expect(shown()).toEqual([1]);
    tray.rerender([]);
    expect(tray.now.readout).toEqual({ kind: "live", items: [] });
  });

  it("puts a hover before a notice and a notice before the log", () => {
    const tray = start();
    act(() => tray.now.notify("Copied 50", { tone: "ok", progress: 50 }));
    expect(tray.now.readout).toEqual({ kind: "notice", text: "Copied 50", tone: "ok", progress: 50 });
    act(() => tray.now.hover("Copy all"));
    expect(tray.now.readout).toEqual({ kind: "hover", text: "Copy all" });
    act(() => tray.now.notify("Cleared"));
    expect(tray.now.readout.kind).toBe("hover");
    act(() => tray.now.hover(null));
    expect(tray.now.readout).toEqual({ kind: "notice", text: "Cleared", tone: "info" });
    pass(3000);
    expect(tray.now.readout.kind).toBe("live");
  });

  it("lets a notice run out under a hover", () => {
    const tray = start();
    act(() => tray.now.notify("Copied"));
    act(() => tray.now.hover("Pause"));
    pass(3000);
    act(() => tray.now.hover(null));
    expect(tray.now.readout.kind).toBe("live");
  });

  it("times each notice anew, the same text again included", () => {
    const tray = start();
    act(() => tray.now.notify("Copied"));
    pass(2000);
    act(() => tray.now.notify("Copied"));
    pass(2999);
    expect(tray.now.readout.kind).toBe("notice");
    pass(1);
    expect(tray.now.readout.kind).toBe("live");
    act(() => tray.now.notify("Quick", { durationMs: 10 }));
    pass(10);
    expect(tray.now.readout.kind).toBe("live");
  });

  it("keeps a notice without an end until it is replaced or dismissed, its progress within 0 to 100", () => {
    const tray = start();
    act(() => tray.now.notify("Copying", { progress: -5, durationMs: Infinity }));
    pass(60_000);
    expect(tray.now.readout).toMatchObject({ text: "Copying", progress: 0 });
    act(() => tray.now.notify("Copying", { progress: 140, durationMs: Infinity }));
    expect(tray.now.readout).toMatchObject({ progress: 100 });
    act(() => tray.now.dismiss());
    expect(tray.now.readout.kind).toBe("live");
  });

  it("gives a control its handlers, for the pointer and the keyboard", () => {
    const tray = start();
    const props = tray.now.hoverProps("Pause the log") as unknown as Record<string, () => void>;
    for (const [on, off] of [["onPointerEnter", "onPointerLeave"], ["onFocus", "onBlur"]] as const) {
      act(() => props[on]!());
      expect(tray.now.readout).toEqual({ kind: "hover", text: "Pause the log" });
      act(() => props[off]!());
      expect(tray.now.readout.kind).toBe("live");
    }
  });

  it.each(["onPointerLeave", "onBlur"])("keeps the text of the control it is on when another one's %s comes late", (off) => {
    const tray = start();
    const propsOf = (text: string) => tray.now.hoverProps(text) as unknown as Record<string, () => void>;
    const [pause, copy] = [propsOf("Pause the log"), propsOf("Copy all")];
    act(() => pause.onFocus!());
    act(() => copy.onPointerEnter!());
    act(() => pause[off]!());
    expect(tray.now.readout).toEqual({ kind: "hover", text: "Copy all" });
    act(() => copy[off]!());
    expect(tray.now.readout.kind).toBe("live");
    act(() => tray.now.notify("Copied"));
    act(() => copy.onPointerEnter!());
    act(() => pause[off]!());
    expect(tray.now.readout.kind).toBe("hover");
    act(() => copy[off]!());
    expect(tray.now.readout).toMatchObject({ kind: "notice", text: "Copied" });
  });

  it("leaves no timer behind", () => {
    const tray = start();
    act(() => tray.now.notify("Copied"));
    expect(vi.getTimerCount()).toBe(1);
    tray.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
