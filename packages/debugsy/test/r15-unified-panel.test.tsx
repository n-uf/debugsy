/** The one panel: its three modes, the log held still for reading, the filters, the copies and the dependency words. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureDebugsy, defineModule, dsy, snapshotValue } from "../index";
import * as noop from "../noop-panel";
import * as entry from "../panel";
import { DebugsyPanel, type DebugsyPanelMode, type DebugsyPanelProps } from "../panel-live";
import { configureDeps, getDepsControl, isHighlightOn } from "../react";
import type { ChangeRecord, DebugEvent, DebugsyStore } from "../src/core/types";
import { currentStore, emit } from "../src/core/store";
import { renderGroups } from "../src/panel/groups";
import { pointGroups } from "../src/panel/module-nav";
import { freeTextOf, levelTermOf, withLevelTerm } from "../src/panel/query-terms";
import { anchoredScroll, indexOfSeq, layoutRows, nearestIndex } from "../src/panel/row-layout";
import { PANEL_CSS } from "../src/panel/styles";
import { contrastRatio, THEMES } from "../src/panel/themes";
import { FILTERED_TAG } from "../src/react/state";
import { freshPage, STORE_KEY } from "./helpers";

const store = (): DebugsyStore => (globalThis as unknown as Record<symbol, DebugsyStore>)[STORE_KEY]!;
const host = (): HTMLElement => document.querySelector<HTMLElement>("debugsy-host")!;
const shadow = (): ShadowRoot => host().shadowRoot!;
const dock = (): string | undefined => document.querySelector<HTMLElement>("debugsy-host")?.dataset.dock;
const find = (selector: string): HTMLElement | null => shadow().querySelector<HTMLElement>(selector);
const all = (selector: string): HTMLElement[] => [...shadow().querySelectorAll<HTMLElement>(selector)];
const text = (selector: string): string => find(selector)?.textContent ?? "";
const texts = (selector: string): string[] => all(selector).map((el) => el.textContent ?? "");
const panelHeight = (): string => document.documentElement.style.getPropertyValue("--debugsy-panel-h");
const nameOf = (el: Element): string => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
/** A word by its name, the first one within `where` */
const word = (name: string | RegExp, where = ".dbg-chassis"): HTMLButtonElement => {
  const found = [...find(where)!.querySelectorAll("button")].find((b) => (typeof name === "string" ? nameOf(b) === name : name.test(nameOf(b))));
  if (!found) throw new Error(`No word "${String(name)}" in ${where}`);
  return found;
};
const messages = (): string[] => all(".dbg-log-msg").map((el) => el.getAttribute("title") ?? "");
const banners = (): string => text(".dbg-log-banners");
const stat = (label: string): { value: string; tone?: string } => {
  const value = all(".dbg-stat-label").find((el) => el.textContent === label)!.nextElementSibling as HTMLElement;
  return { value: value.textContent!, tone: value.dataset.tone };
};

const wait = (ms: number): Promise<void> => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
/** A frame, and the zero-length exit animations of reduced motion */
const frame = (): Promise<void> => wait(40);
const click = async (target: Element, init: MouseEventInit = {}): Promise<void> => {
  await act(async () => void target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: 1, ...init })));
  await frame();
};
const press = async (init: KeyboardEventInit, target: EventTarget = document.body): Promise<void> => {
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, composed: true, ...init })));
  await frame();
};
const cycle = (): Promise<void> => press({ key: "Î", code: "KeyD", altKey: true, shiftKey: true });
const type = async (value: string): Promise<void> => {
  const input = find("[data-dbg-query]") as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  await act(async () => void input.dispatchEvent(new Event("input", { bubbles: true })));
  await frame();
};
const scroller = (): HTMLElement => find(".dbg-scroller")!;
const scroll = async (top: number): Promise<void> => {
  await act(async () => {
    scroller().scrollTop = top;
    scroller().dispatchEvent(new Event("scroll"));
  });
  await frame();
};
const log = async (message: string, tags?: string[], level: "info" | "warn" | "error" = "info", data?: unknown): Promise<void> => {
  dsy.log("auth:session", level, message, data, tags && { tags });
  await frame();
};
const logMany = async (count: number, prefix = "line"): Promise<void> => {
  for (let i = 1; i <= count; i++) dsy.log("auth:session", "info", `${prefix} ${i}`);
  await frame();
};

const copied: string[] = [];
let root: Root;
const render = async (node: ReactNode): Promise<void> => {
  await act(async () => root.render(node));
  await frame();
};
const show = (props: DebugsyPanelProps = {}): Promise<void> => render(<DebugsyPanel {...props} />);

beforeEach(() => {
  freshPage();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query.includes("reduced-motion")
      ? ({ matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList)
      : matchMedia(query),
  );
  copied.length = 0;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => void copied.push(value) } });
  configureDebugsy({ persistKey: false });
  defineModule("auth", { label: "Auth", points: { session: { label: "Session" }, refresh: { label: "Refresh" } } });
  dsy.enable("auth:*");
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  // Out of the app's tree first: an emptied root would be a crash, which the panel outlives
  await render(<main />);
  expect(document.querySelectorAll("debugsy-host")).toHaveLength(0);
  expect(panelHeight()).toBe("");
  await act(async () => root.unmount());
  document.body.replaceChildren();
  void document.activeElement;
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("R15: three modes", () => {
  it("steps none, tray, full, tray by its key, and gives the page its room back", async () => {
    await show();
    expect([dock(), panelHeight(), find(".dbg-chassis")]).toEqual(["hidden", "", null]);
    const seen: unknown[] = [];
    for (let i = 0; i < 4; i++) {
      await cycle();
      seen.push(dock());
      expect(Number.parseFloat(panelHeight())).toBeGreaterThan(0);
      expect(find(".dbg-tray")).not.toBeNull();
      expect(find(".dbg-extended") !== null).toBe(dock() === "bottom");
    }
    expect(seen).toEqual(["tray", "bottom", "tray", "bottom"]);
    for (const part of [".dbg-edge", ".dbg-rail", ".dbg-views"]) expect(find(part), part).not.toBeNull();
    // There is no sidebar: the settings are in the drawer
    expect(find(".dbg-sidebar")).toBeNull();
    await click(word("Close", ".dbg-tray"));
    expect([dock(), panelHeight()]).toEqual(["hidden", ""]);
  });

  it("leaves the mode to an app that holds it, and takes it over when that app is gone", async () => {
    const asked: DebugsyPanelMode[] = [];
    await show({ mode: "tray", onModeChange: (mode) => asked.push(mode) });
    await click(word("Expand"));
    await cycle();
    expect(asked).toEqual(["full", "full"]);
    expect(dock()).toBe("tray");
    await show({ mode: "full" });
    expect(dock()).toBe("bottom");
    await show({ mode: "none" });
    expect(dock()).toBe("hidden");

    await show({ mode: "tray", onModeChange: (mode) => asked.push(mode) });
    await render(null);
    await click(word("Expand"));
    expect(asked).toHaveLength(2);
    expect(dock()).toBe("bottom");
    await show();
  });

  it.each<[DebugsyPanelProps, string]>([
    [{}, "hidden"],
    [{ defaultVisible: true }, "bottom"],
    [{ defaultVisible: true, defaultDock: "bottom" }, "bottom"],
    [{ defaultVisible: true, defaultDock: "right" }, "right"],
    [{ defaultVisible: true, defaultDock: "pill" }, "tray"],
    // On screen alone, as in 26.12.1
    [{ defaultDock: "pill" }, "tray"],
    [{ defaultDock: "pill", defaultVisible: false }, "hidden"],
    [{ defaultDock: "bottom" }, "hidden"],
    [{ defaultMode: "none", defaultDock: "pill" }, "hidden"],
    [{ defaultMode: "none", defaultVisible: true }, "hidden"],
    [{ defaultMode: "tray", defaultVisible: true }, "tray"],
    [{ mode: "full", defaultMode: "none" }, "bottom"],
  ])("starts %o in %s", async (props, expected) => {
    await show(props);
    expect(dock()).toBe(expected);
  });

  it("changes its height by the edge's keys and the presets, and tells of its theme", async () => {
    const themes: string[] = [];
    await show({ defaultMode: "full", defaultHeight: 300, onThemeChange: (theme) => themes.push(theme) });
    const height = (): string => find(".dbg-body")!.style.height;
    expect(height()).toBe("300px");
    await press({ key: "ArrowUp" }, find(".dbg-edge")!);
    await press({ key: "ArrowDown", shiftKey: true }, find(".dbg-edge")!);
    expect(height()).toBe("220px");
    await click(word("Settings"));
    await click(word("400"));
    expect([height(), stat("Height").value]).toEqual(["400px", "400px"]);
    await click(word("paper"));
    expect([find(".dbg-chassis")!.dataset.theme, ...themes]).toEqual(["paper", "paper"]);
  });

  it("closes by a press on the page only where that is asked for", async () => {
    const pressPage = (): Promise<void> => act(async () => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true })));
    await show({ defaultMode: "full" });
    await pressPage();
    expect(dock()).toBe("bottom");
    await click(word("Settings"));
    await click(word("Click outside closes"));
    await act(async () => void scroller().dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true })));
    expect(dock()).toBe("bottom");
    await pressPage();
    await frame();
    expect(dock()).toBe("hidden");
    await render(<main />);
    await show({ defaultMode: "full", closeOnClickOutside: true });
    await pressPage();
    await frame();
    expect(dock()).toBe("hidden");
  });

  it("is one panel under every entry", () => {
    for (const module of [entry, noop]) expect(Object.keys(module).sort()).toEqual(["DebugsyPanel", "mountDebugsyPanel"]);
  });
});

describe("R15: above a dialog opened since", () => {
  /** The top layer, which happy-dom has none of: the last one is on top */
  let layer: string[];
  const openDialog = (): void => {
    layer = [...layer.filter((name) => name !== "dialog"), "dialog"];
  };
  beforeEach(() => {
    layer = [];
    Object.defineProperty(HTMLElement.prototype, "showPopover", {
      configurable: true,
      value(this: HTMLElement) {
        layer = [...layer.filter((name) => name !== "panel"), "panel"];
        // Hidden for a moment, it may lose the focus
        (this.shadowRoot?.activeElement as HTMLElement | null)?.blur();
      },
    });
  });
  afterEach(() => void Reflect.deleteProperty(HTMLElement.prototype, "showPopover"));

  it("comes with every mode, and keeps the focus where it was", async () => {
    const field = document.body.appendChild(document.createElement("input"));
    await show({ defaultMode: "tray" });
    field.focus();
    const swap = word("Expand");
    await act(async () => swap.focus());
    for (const mode of ["bottom", "tray"]) {
      openDialog();
      await click(swap);
      expect([dock(), layer.at(-1)]).toEqual([mode, "panel"]);
      expect(shadow().activeElement, mode).toBe(swap);
    }
    // Nothing the panel shows on its own puts it above the dialog again
    openDialog();
    await log("x");
    expect(layer.at(-1)).toBe("dialog");
    await click(word("Close", ".dbg-tray"));
    expect([dock(), document.activeElement]).toEqual(["hidden", field]);
  });

  it("remembers where the reader came from, though the browser hands the focus to another element in between", async () => {
    const [field, other] = [0, 1].map(() => document.body.appendChild(document.createElement("input"))) as [HTMLInputElement, HTMLInputElement];
    await show({ defaultMode: "tray" });
    // As `hidePopover()` does, to what had the focus when the panel was last shown
    Object.defineProperty(HTMLElement.prototype, "showPopover", { configurable: true, value: () => other.focus() });
    field.focus();
    await act(async () => word("Expand").focus());
    await click(word("Expand"));
    await click(word("Compact"));
    expect(shadow().activeElement).toBe(word("Expand"));
    await click(word("Close", ".dbg-tray"));
    expect(document.activeElement).toBe(field);
  });

  it("comes with an agent's light and KILL while the panel is closed, and takes no focus", async () => {
    const field = document.body.appendChild(document.createElement("input"));
    await show();
    field.focus();
    openDialog();
    await log("nobody yet");
    expect(layer.at(-1)).toBe("dialog");
    store().agent = { permission: "read", killed: false };
    await log("an agent");
    expect([dock(), layer.at(-1)]).toEqual(["hidden", "panel"]);
    expect(word("Kill").disabled).toBe(false);
    expect(document.activeElement).toBe(field);
    // Once, as it connects
    openDialog();
    await log("still there");
    expect(layer.at(-1)).toBe("dialog");
  });
});

describe("R15: the newest line is at the top", () => {
  it("in the full log and in the tray's two lines", async () => {
    await logMany(3);
    await show({ defaultMode: "tray" });
    expect(texts(".dbg-readout-row .dbg-readout-msg")).toEqual(["line 3", "line 2"]);
    await log("line 4");
    expect(texts(".dbg-readout-row .dbg-readout-msg")).toEqual(["line 4", "line 3"]);
    await click(word("Expand"));
    expect(messages()).toEqual(["line 4", "line 3", "line 2", "line 1"]);
    await log("line 5");
    expect(messages()[0]).toBe("line 5");
    expect(scroller().scrollTop).toBe(0);
    expect(shadow().innerHTML).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("finds rows the same way in either order", () => {
    const seqs = [2, 3, 5, 8, 9];
    const up = layoutRows(seqs.map((seq) => ({ seq })), new Map());
    const down = layoutRows([...seqs].reverse().map((seq) => ({ seq })), new Map());
    for (let seq = 0; seq < 12; seq++) {
      expect(down.seqs[nearestIndex(down, seq)], `nearest to ${seq}`).toBe(up.seqs[nearestIndex(up, seq)]);
      expect(down.seqs[indexOfSeq(down, seq)]).toBe(up.seqs[indexOfSeq(up, seq)]);
    }
  });

  it("keeps a row in place as newer ones come above it and older ones are evicted", () => {
    const rows = (from: number, to: number): { seq: number }[] => Array.from({ length: from - to + 1 }, (_, i) => ({ seq: from - i }));
    const before = layoutRows(rows(100, 1), new Map());
    // Seven more on top
    expect(anchoredScroll(before, layoutRows(rows(107, 8), new Map()), 240)).toBe(240 + 7 * 24);
    // All that was in sight and below is gone: the row above keeps its distance
    const top = 90 * 24;
    const after = layoutRows(rows(120, 21), new Map());
    expect(anchoredScroll(before, after, top) - after.tops[indexOfSeq(after, 21)]!).toBe(top - before.tops[indexOfSeq(before, 21)]!);
  });
});

describe("R15: the log held still", () => {
  it("freezes three rows away, filters what it holds, and goes on when scrolled back", async () => {
    await logMany(20);
    await show({ defaultMode: "full" });
    // The counts are in the settings' drawer
    await click(word("Settings"));
    // Less is no wish to stop, though the rows stay where they are
    await scroll(40);
    await log("live 1");
    expect([banners(), scroller().scrollTop]).toEqual(["", 64]);
    await scroll(200);
    await log("late 1");
    await log("late 2", undefined, "error");
    expect(banners()).toContain("Viewing snapshot at 21 logs (+2 new) · Click to return to live stream");
    expect(messages()).not.toContain("late 1");
    expect(word("Latest").disabled, "the banner is the way back").toBe(true);

    // A filter works on the snapshot, and doesn't let go of it
    await type("live");
    expect(messages()).toEqual(["live 1"]);
    expect(banners()).toContain("Viewing snapshot at 1 of 21 logs (+2 new)");
    await type("late");
    expect(messages()).toEqual([]);
    expect(stat("Filtered").value).toBe("2");
    await type("");
    expect(banners()).toContain("Viewing snapshot");

    await scroll(200);
    await scroll(72);
    expect(banners()).toBe("");
    expect(messages()[0]).toBe("late 2");
    expect(scroller().scrollTop).toBe(0);
  });

  it("goes on by a click on the banner", async () => {
    await logMany(20);
    await show({ defaultMode: "full" });
    await scroll(300);
    await log("newest");
    await click(word(/^Viewing snapshot/));
    expect([banners(), scroller().scrollTop, messages()[0]]).toEqual(["", 0, "newest"]);
  });

  it("doesn't take the browser's own scroll for the reader's when a filter shortens the list", async () => {
    await logMany(40);
    await show({ defaultMode: "full" });
    await scroll(500);
    // The rows in sight are filtered out: the list puts itself somewhere else and hears of it a frame later
    await type("/line 4\\d?\\b/");
    await act(async () => void scroller().dispatchEvent(new Event("scroll")));
    await frame();
    expect(banners()).toContain("Viewing snapshot at 2 of 40 logs");
  });

  it("takes no notice's coming or going for a scroll of the reader's", async () => {
    const NOTICE_PX = 26;
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.className === "dbg-log-banners" ? this.childElementCount * NOTICE_PX : 0;
    });
    /** The browser tells of the list's own scroll a frame later */
    const told = (): Promise<void> => scroll(scroller().scrollTop);
    await log("old", ["x"]);
    await logMany(501);
    await show({ defaultMode: "full" });

    // Three rows are 72px: from 60 the notice pushes the list beyond them
    await scroll(60);
    await type("-tag:x");
    await told();
    expect(scroller().scrollTop).toBe(60 + NOTICE_PX);
    expect(banners()).toBe("Showing 501 of 502 logs (filters on)Copy all");

    // And from 90 its going pulls the list back within them
    await scroll(200);
    await scroll(90);
    expect(banners()).toContain("Viewing snapshot");
    await type("");
    await told();
    expect(scroller().scrollTop).toBe(90 - NOTICE_PX);
    expect(banners()).toContain("Viewing snapshot");

    // The reader's own scroll still counts
    await scroll(50);
    expect([banners(), scroller().scrollTop]).toEqual(["", 0]);
  });

  it("offers Latest only once there is somewhere to go back to", async () => {
    // An opened row grows, which happy-dom doesn't work out
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { height: this.dataset.seq ? (this.getAttribute("aria-expanded") === "true" ? 200 : 24) : 0, width: 0, top: 0, left: 0 } as DOMRect;
    });
    await logMany(5);
    await show({ defaultMode: "full" });
    const latest = (): unknown[] => [word("Latest").disabled, word("Latest").classList.contains("dbg-shown")];
    await click(find(".dbg-row-head")!);
    expect([scroller().scrollTop, latest()]).toEqual([0, [true, false]]);
    await log("newer");
    expect([scroller().scrollTop, latest(), banners()]).toEqual([24, [false, true], ""]);
    await click(word("Latest"));
    expect([scroller().scrollTop, latest()]).toEqual([0, [true, false]]);
  });

  it("stops following for whoever opens a row, once the log has grown past them", async () => {
    await logMany(5);
    await show({ defaultMode: "full" });
    await click(find(".dbg-row-head")!);
    expect(find(".dbg-log-expand")).not.toBeNull();
    for (let i = 0; i < 4; i++) await log(`more ${i}`);
    expect(banners()).toContain("Viewing snapshot");
  });

  it("puts a pause by hand above it", async () => {
    await logMany(20);
    await show({ defaultMode: "full" });
    await click(word("Pause", ".dbg-rail"));
    await log("unseen");
    expect(banners()).toBe("Log rendering paused - 20 logs frozen · Click to resume");
    expect(find(".dbg-log-banners .dbg-notice")!.dataset.tone).toBe("warn");
    await scroll(200);
    await scroll(0);
    expect(banners(), "scrolling back doesn't resume").toContain("Log rendering paused");
    expect(messages()).not.toContain("unseen");
    await click(word(/^Log rendering paused/));
    expect([banners(), messages()[0]]).toEqual(["", "unseen"]);

    // Paused while scrolled away it holds that same snapshot, and one Resume lets go of both
    await scroll(200);
    await log("later");
    await click(word("Pause", ".dbg-rail"));
    expect(banners()).toContain("21 logs frozen");
    expect(banners()).not.toContain("Viewing snapshot");
    await click(word("Resume", ".dbg-rail"));
    expect([banners(), messages()[0]]).toEqual(["", "later"]);
  });

  it("drops the snapshot of a log that is out of sight", async () => {
    await logMany(20);
    await show({ defaultMode: "full" });
    await scroll(300);
    await click(word("Renders", ".dbg-views"));
    await click(word("Stream", ".dbg-views"));
    expect(banners()).toBe("");
  });
});

describe("R15: clearing", () => {
  it("takes one press on a live log", async () => {
    await logMany(3);
    await show({ defaultMode: "full" });
    await click(word("Clear", ".dbg-tray"));
    expect(dsy.getSnapshot().events).toHaveLength(0);
    expect(messages()).toEqual([]);
    expect(word("Clear", ".dbg-tray")).toBeTruthy();
    // The tray has the only one
    expect(texts(".dbg-rail button")).toContain("Health");
    expect(texts(".dbg-rail button").filter((name) => /clear/i.test(name))).toEqual([]);
    expect(text(".dbg-log-empty")).toContain("Enable debug points and interact with the page");
  });

  it.each(["paused", "scrolled away"])("takes two while %s: the storage, then the snapshot", async (how) => {
    await logMany(20);
    await show({ defaultMode: "full" });
    if (how === "paused") await click(word("Pause", ".dbg-rail"));
    else await scroll(300);
    await click(word("Clear", ".dbg-tray"));
    expect(dsy.getSnapshot().events).toHaveLength(0);
    expect(messages()).toContain("line 14");
    expect(banners()).toContain("Storage cleared. Press Clear again to clear the snapshot and resume following.");
    expect(word("Clear 2", ".dbg-tray").dataset.tone).toBe("warn");
    expect(texts(".dbg-rail button").filter((name) => /clear/i.test(name))).toEqual([]);
    if (how === "paused") await click(word("Clear 2", ".dbg-tray"));
    else await click(word(/^Storage cleared/));
    expect([messages(), banners()]).toEqual([[], ""]);
    await log("afresh");
    expect(messages()).toEqual(["afresh"]);
  });

  it("counts as new only what came after the storage was cleared", async () => {
    await logMany(20);
    await show({ defaultMode: "full" });
    await scroll(300);
    await log("cleared unseen");
    expect(banners()).toContain("(+1 new)");
    await click(word("Clear", ".dbg-tray"));
    expect(banners()).toContain("Viewing snapshot at 20 logs (+0 new)");
    // The second press is no longer waited for, and the snapshot still shows
    await wait(3100);
    expect(banners()).not.toContain("Storage cleared");
    expect(banners()).toContain("Viewing snapshot at 20 logs (+0 new)");
    expect(text(".dbg-readout-msg")).toContain("snapshot, +0 queued");
    await log("seen later");
    expect(banners()).toContain("(+1 new)");
  }, 10_000);
});

describe("R15: lines the log has no room for", () => {
  it("are told of only once there are any, with a way to copy and to clear", async () => {
    await logMany(4);
    await show({ defaultMode: "full" });
    expect(find(".dbg-trunc")).toBeNull();
    configureDebugsy({ maxEvents: 5, persistKey: false });
    await logMany(3, "more");
    expect(text(".dbg-trunc .dbg-notice-body")).toBe("Showing latest 5 logs (2 older evicted)");
    await type("nothing like it");
    expect(text(".dbg-trunc .dbg-notice-body")).toContain("Showing latest 0 logs");
    for (const copy of [word("Copy all", ".dbg-trunc"), word("Copy", ".dbg-rail")]) expect(copy.disabled).toBe(true);
    expect(word("Clear all", ".dbg-trunc").disabled).toBe(false);
    await type("");
    await click(word("Copy all", ".dbg-trunc"));
    expect(copied[0]!.split("\n")).toHaveLength(5);
    await click(word("Clear all", ".dbg-trunc"));
    expect(dsy.getSnapshot().events).toHaveLength(0);
    // The core still counts what was evicted before, which is no news after a clear
    expect(dsy.getSnapshot().evictedCount).toBe(2);
    expect(find(".dbg-trunc")).toBeNull();
  });

  it("keep Copy all in reach where a filter hides some of a long log", async () => {
    await logMany(501);
    await show({ defaultMode: "full" });
    await type('"line 50"');
    expect(banners()).toContain("Showing 3 of 501 logs");
    await click(word("Copy all", ".dbg-log-banners"));
    expect(copied[0]!.split("\n")).toHaveLength(3);
    await type("");
    expect(banners()).toBe("");
  });
});

describe("R15: the counts", () => {
  it("tell the log, what the filters leave, and what is on screen apart", async () => {
    await logMany(3);
    await log("odd one", undefined, "error");
    await show({ defaultMode: "full" });
    await click(word("Settings"));
    expect([stat("Total"), stat("Filtered"), stat("Active")]).toEqual([
      { value: "4", tone: undefined }, { value: "4", tone: undefined }, { value: "4", tone: undefined },
    ]);
    expect(Number(stat("Points").value)).toBeGreaterThan(1);
    await click(word("Filters"));
    await click(word("Errors", ".dbg-filters [aria-label='Log level']"));
    expect([stat("Filtered"), stat("Active")]).toEqual([{ value: "1", tone: "led" }, { value: "1", tone: undefined }]);
    await click(word("Pause", ".dbg-rail"));
    await log("another", undefined, "error");
    expect([stat("Total"), stat("Filtered"), stat("Active")]).toEqual([
      { value: "5", tone: undefined }, { value: "2", tone: "led" }, { value: "1", tone: "warn" },
    ]);
  });
});

describe("R15: tags", () => {
  beforeEach(async () => {
    await log("one", ["net"]);
    await log("both", ["net", "slow"]);
    await log("none");
  });

  it("are chosen under Filters or on a row, and all or any of them have to match", async () => {
    await show({ defaultMode: "full" });
    await click(word("Filters"));
    const tags = (): string[] => texts(".dbg-tags .dbg-log-tag");
    expect(tags()).toEqual(["net", "slow"]);
    await click(word("net", ".dbg-tags"));
    expect(messages()).toEqual(["both", "one"]);
    // On the row, without opening it
    await click(word("slow", ".dbg-row"));
    expect(find(".dbg-log-expand")).toBeNull();
    expect(messages()).toEqual(["both"]);
    expect(word("slow", ".dbg-tags").getAttribute("aria-pressed")).toBe("true");
    await click(word(/^AND/));
    expect(messages()).toEqual(["both", "one"]);
    await click(word(/^Clr/));
    expect(messages()).toHaveLength(3);
    expect(word(/^All: showing every tag/)).toBeTruthy();

    // The find text narrows the offer, but its fields don't
    await type("sl level:info");
    expect(tags()).toEqual(["slow"]);
    await type("");
    await click(word("Clear", ".dbg-tray"));
    expect(tags(), "a clear takes none away").toEqual(["net", "slow"]);
    await click(word(/^Rst/));
    expect(find(".dbg-tags")).toBeNull();
  });

  it("have a way out where the filters leave nothing, in the full panel and in the tray", async () => {
    await show({ defaultMode: "full" });
    await click(word("Filters"));
    await click(word("slow", ".dbg-tags"));
    await type("level:error");
    expect(text(".dbg-log-empty")).toContain("No logs match the filters");
    await click(word("Clear filters", ".dbg-log-empty"));
    expect(messages()).toHaveLength(3);
    expect(shadow().activeElement).toBe(find("[data-dbg-query]"));

    await type("level:error");
    await click(word("Compact"));
    // Once the notice of the mode is over
    await wait(3100);
    expect(text(".dbg-readout-empty")).toBe("No logs match the filters");
    expect(word("Clear filters", ".dbg-tray").dataset.tone).toBe("caution");
    await click(word("Clear filters", ".dbg-tray"));
    expect(() => word("Clear filters", ".dbg-tray")).toThrow();
    expect(shadow().activeElement).toBe(word("Expand"));
    // Every focus counts as the keyboard's here, and shows what the word does
    await act(async () => word("Expand").blur());
    expect(texts(".dbg-readout-row .dbg-readout-msg")).toEqual(["none", "both"]);
  }, 10_000);

  it("write the level into the query and read its plain text", () => {
    const query = withLevelTerm("point:auth:* level:warn token", "level:error,critical");
    expect(query).toBe("point:auth:* token level:error,critical");
    expect(levelTermOf(query)).toBe("level:error,critical");
    expect(withLevelTerm(query, "")).toBe("point:auth:* token");
    expect(freeTextOf('-tag:x point:auth:* net /re+/ "slow one" level:warn')).toBe("net slow one");
  });
});

describe("R15: copying", () => {
  it("goes deeper by a click on Depth", async () => {
    await log("nested", undefined, "info", { a: { b: { c: 1 } } });
    await show({ defaultMode: "full" });
    const lit = (): number => all(".dbg-depth .dbg-segs i[data-on]").length;
    expect([lit(), text(".dbg-depth .dbg-word-label")]).toEqual([5, "all"]);
    await click(word(/^Depth of a copy/));
    expect([lit(), text(".dbg-depth .dbg-word-label")]).toEqual([0, "str"]);
    await click(word("Copy", ".dbg-rail"));
    expect(JSON.parse(copied[0]!)).toMatchObject({ message: "nested", data: '{"a":{"b":{"c":1}}}' });
    await click(word(/^Depth of a copy/));
    expect(lit()).toBe(1);
    await wait(3100);
    await click(word("Copy", ".dbg-rail"));
    expect(JSON.parse(copied[1]!)).toMatchObject({ data: { a: "… object(1)" } });
  }, 10_000);

  it("takes the newest 50, then all, and shows how far it is", async () => {
    await logMany(60);
    await show({ defaultMode: "full" });
    const fill = (): string => find(".dbg-rail .dbg-fill")!.style.width;
    const meter = (): string | null | undefined => find(".dbg-readout .dbg-meter")?.getAttribute("aria-valuenow");
    expect([fill(), meter()]).toEqual(["0%", undefined]);
    await click(word("Copy", ".dbg-rail"));
    expect([fill(), meter()]).toEqual(["50%", "50"]);
    expect(copied[0]!.split("\n").map((line) => (JSON.parse(line) as DebugEvent).message)[0]).toBe("line 11");
    expect(text(".dbg-readout-msg")).toContain("50 newest of 60");
    await click(word("Copy", ".dbg-rail"));
    expect([fill(), meter()]).toEqual(["100%", "100"]);
    expect(copied[1]!.split("\n")).toHaveLength(60);
    await click(word("Copy", ".dbg-rail"));
    expect([fill(), copied.length]).toEqual(["0%", 2]);
  });

  it("copies a row that is held down, or by its key, without opening it", async () => {
    await log("held", ["net"], "warn", { deep: { er: 1 } });
    await show({ defaultMode: "full" });
    const head = find(".dbg-row-head")!;
    const init = { bubbles: true, composed: true, isPrimary: true, button: 0, clientX: 5, clientY: 5 };
    await act(async () => void head.dispatchEvent(new PointerEvent("pointerdown", init)));
    await wait(560);
    await act(async () => void head.dispatchEvent(new PointerEvent("pointerup", init)));
    await click(head);
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatch(/WARN auth:session: held #net \| \{/);
    expect(find(".dbg-log-expand")).toBeNull();
    expect(text(".dbg-log-copied")).toBe("Copied");
    expect(text(".dbg-readout-msg")).toContain("Copied event");
    await wait(1550);
    expect(find(".dbg-log-copied")).toBeNull();

    await act(async () => find(".dbg-row")!.focus());
    await press({ key: "c" }, find(".dbg-row")!);
    expect(copied).toHaveLength(2);
    expect(find(".dbg-log-copied")).not.toBeNull();
  });

  it("copies one node of a value, whole, and never one under a secret name", async () => {
    await log("values", undefined, "info", { user: { id: 7, badge: { code: "blue-7" } } });
    // Only now does the app say that this one is a secret
    configureDebugsy({ redactKeys: ["badge"] });
    await show({ defaultMode: "full" });
    await click(find(".dbg-row-head")!);
    const copyNode = (name: string): Promise<void> => click(word(`Copy ${name} as JSON`));
    const open = (name: string): Promise<void> => click(all(".dbg-node-toggle").find((el) => el.querySelector(".dbg-name")?.textContent === name)!);
    await copyNode("user");
    expect(JSON.parse(copied[0]!)).toEqual({ id: 7, badge: "‹redacted›" });
    expect(text(".dbg-readout-msg")).toBe("Copied user");
    await open("user");
    await open("badge");
    await copyNode("code");
    await copyNode("id");
    expect(copied.slice(1)).toEqual(['"‹redacted›"', "7"]);
  });
});

describe("R15: dependencies, health and highlight", () => {
  it("turns tracking on, sets its level, and says in the strip what is logged", async () => {
    await show({ defaultMode: "tray" });
    expect(dsy.isEnabled("perf:renders")).toBe(false);
    await click(word("Deps"));
    expect(dsy.isEnabled("perf:renders")).toBe(true);
    await click(word(/^Level: Normal/));
    expect(getDepsControl().level).toBe("verbose");

    await click(word(/^Adv/));
    expect(texts(".dbg-advanced .dbg-label")).toEqual(["Level", "Changes", "Logged", "Console"]);
    expect(text(".dbg-advanced")).toContain("0 lines");
    emit(currentStore(), {
      kind: "render", point: "perf:renders", level: "debug", message: "Card rendered", component: "Card", commits: 3,
      changes: [{ key: "onClick", verdict: "fn-recreated" }, { key: "items", verdict: "equal-recreated" }, { key: "n", verdict: "value-changed", from: 1, to: 2 }],
    });
    await frame();
    expect(text(".dbg-advanced-value")).toBe("1 line · 3 renders · 1 function · 1 object · 1 value");
    expect(text(".dbg-advanced [aria-label='Logged']")).toMatch(/Latest at \d\d:\d\d:\d\d/);

    expect(text(".dbg-advanced")).not.toContain("Quiet leaves none");
    await click(word("Quiet", ".dbg-advanced"));
    await click(word("Functions", ".dbg-advanced"));
    expect(getDepsControl()).toMatchObject({ level: "quiet", filter: "functions-only" });
    expect(text(".dbg-advanced")).toContain("Quiet leaves none but those that keep changing");
    expect(texts(".dbg-advanced-code")).toEqual(["debugsy.deps.off()", "debugsy.deps.quiet()", "debugsy.deps.functionsOnly()"]);
    await click(word("debugsy.deps.quiet()"));
    expect(copied).toEqual(["debugsy.deps.quiet()"]);
    // Set in code to something the strip doesn't offer
    await act(async () => configureDeps({ filter: "loop-risks" }));
    expect(text(".dbg-advanced")).toContain('Set to "loop-risks" outside the panel');
    expect(shadow().innerHTML).not.toMatch(/probe/i);
    await click(word(/^Adv/));
    expect(find(".dbg-advanced")).toBeNull();
  });

  it("logs a health snapshot at the top of the live log, with its counts in the line", async () => {
    await logMany(10);
    await show({ defaultMode: "full" });
    await scroll(300);
    await click(word("Health"));
    expect(messages()[0]).toMatch(/^Health snapshot · 10 events, 0 errors, 0 renders, \d+ points/);
    expect([banners(), scroller().scrollTop]).toEqual(["", 0]);
    for (let i = 0; i < 5; i++) await log(`busy ${i}`);
    expect([messages()[0], banners()]).toEqual(["busy 4", ""]);

    await click(word("Pause", ".dbg-rail"));
    await click(word("Health"));
    expect(messages()[0]).toBe("busy 4");
    expect(text(".dbg-readout-msg")).toContain("Resume to see it");
  });

  it("switches the render highlight", async () => {
    await show({ defaultMode: "full" });
    expect(word("Highlight").getAttribute("aria-pressed")).toBe("true");
    await click(word("Highlight"));
    expect([isHighlightOn(), word("Highlight").getAttribute("aria-pressed")]).toEqual([false, "false"]);
  });

  it("shows the app's own actions in the tray", async () => {
    const onClick = vi.fn();
    const action = { id: "rq", label: "Query", title: "Toggle the query devtools", active: false, tone: "led" as const, onClick };
    await show({ defaultMode: "tray", extraActions: [action] });
    const before = texts(".dbg-readout-actions button");
    const query = word("Query", ".dbg-readout-actions");
    expect([query.getAttribute("aria-pressed"), query.dataset.tone]).toEqual(["false", "led"]);
    await act(async () => void query.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, composed: true })));
    expect(text(".dbg-readout-msg")).toBe("Toggle the query devtools");
    await click(query);
    expect(onClick).toHaveBeenCalledExactlyOnceWith();
    await show({ defaultMode: "tray", extraActions: [{ ...action, active: true }] });
    expect(word("Query").getAttribute("aria-pressed")).toBe("true");
    await show({ defaultMode: "tray" });
    expect(before).toEqual(["Query", ...texts(".dbg-readout-actions button")]);
  });

  it("groups points by module, those only logged to as well", async () => {
    dsy.enable("cart");
    dsy.log("cart:total", "info", "42");
    await show({ defaultMode: "tray" });
    await press({ key: "ArrowDown" }, word(/^cart, all points on/));
    await click(word("total", ".dbg-nav"));
    expect([dsy.isEnabled("cart:total"), dsy.isEnabled("auth:session")]).toEqual([false, true]);
    const cart = pointGroups(dsy.getSnapshot()).find(({ id }) => id === "cart");
    expect(cart!.points).toEqual([{ id: "cart:total", label: "total" }]);
  });

  describe("holding a module down", () => {
    const module = (): HTMLButtonElement => word(/^Auth, /, ".dbg-nav");
    const point = (type: string): Promise<void> =>
      act(async () => void module().dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0 })));
    const isOpen = (): boolean => find('.dbg-nav [aria-label="Auth points"]') !== null;
    beforeEach(async () => {
      await show({ defaultMode: "tray" });
      await point("pointerdown");
      await wait(400);
      expect([isOpen(), nameOf(module())]).toEqual([true, "Auth, all points on"]);
    });

    // React makes its `pointerleave` of a `pointerout`. A finger leaves the word before its click comes.
    it.each([["a mouse", ["pointerup"]], ["a finger", ["pointerup", "pointerout"]]])("ends in no click by %s, and the next one counts", async (_by, ends) => {
      for (const type of ends) await point(type);
      await click(module());
      expect(nameOf(module())).toBe("Auth, all points on");
      await click(module());
      expect([isOpen(), nameOf(module())]).toEqual([true, "Auth, all points off"]);
    });

    it.each(["pointerout", "pointercancel"])("is over with a %s: the next press counts", async (type) => {
      await point(type);
      await click(module(), { detail: 1 });
      expect(nameOf(module())).toBe("Auth, all points off");
    });

    it("never swallows the keyboard's click", async () => {
      await point("pointerup");
      await click(module(), { detail: 0 });
      expect(nameOf(module())).toBe("Auth, all points off");
    });
  });
});

describe("R15: what changed, and whether it matters", () => {
  const change = (key: string, from: unknown, to: unknown, more: Partial<ChangeRecord> = {}): ChangeRecord => ({
    key, verdict: "value-changed", from: snapshotValue(from), to: snapshotValue(to), ...more,
  });
  const rendered = (changes: ChangeRecord[], tags?: string[]): void =>
    void emit(currentStore(), {
      kind: "render", point: "perf:renders", level: "debug", message: "Card rendered", component: "Card", changes, ...(tags && { tags }),
    });

  it("opens a change to its entries, and rates it", async () => {
    rendered([
      change("user", { a: 1, b: 2, c: 3 }, { a: 1, b: 5, d: 1, e: 2 }),
      change("onClick", () => {}, () => {}, { verdict: "fn-recreated" }),
      change("items", [1], [1], { verdict: "equal-recreated", frequent: true }),
      change("n", 1, 4),
    ]);
    await show({ defaultMode: "full" });
    await click(word("Renders", ".dbg-views"));
    await click(find(".dbg-group-head")!);
    expect(text(".dbg-details")).toContain("Card rendered with 4 passed values changed: user (");
    const impacts = all(".dbg-diff-impact").map((el) => [el.firstChild!.textContent, el.dataset.impact]);
    expect(impacts).toEqual([["+1 key", "low"], ["fn recreated", "low"], ["ref change (equal)", "high"], ["+3", "low"]]);
    // Only a value with entries of its own opens
    expect(all("button.dbg-change-line")).toHaveLength(1);
    await click(find("button.dbg-change-line")!);
    expect(text(".dbg-diff-summary")).toBe("+2 -1 ~1");
    expect(all(".dbg-diff-entry").map((el) => [el.dataset.type, el.querySelector(".dbg-diff-sym")!.textContent, el.querySelector(".dbg-diff-key")!.textContent])).toEqual([
      ["changed", "~", "b"], ["removed", "-", "c"], ["added", "+", "d"], ["added", "+", "e"],
    ]);
  });

  it("calls nothing avoidable where a filter left changes out", () => {
    const equal = [change("items", [1], [1], { verdict: "equal-recreated" })];
    dsy.enable("perf:renders");
    rendered(equal);
    rendered(equal, [FILTERED_TAG]);
    expect(renderGroups(dsy.getSnapshot().events)).toMatchObject([{ component: "Card", commits: 2, avoidable: 1 }]);
  });
});

describe("R15: opening rows", () => {
  const heads = (): HTMLElement[] => all(".dbg-group-head");
  const opened = (): (string | null)[] => heads().map((head) => head.getAttribute("aria-expanded"));
  const headOf = (name: string): HTMLElement => heads().find((head) => head.querySelector(".dbg-group-name")!.textContent === name)!;
  /** What a line says, part by part */
  const parts = (name: string): string[] => [...headOf(name).children].slice(1).map((el) => el.textContent!);
  const detailsOf = (name: string): Element => headOf(name).closest(".dbg-group")!.querySelector(".dbg-details")!;
  const paragraphs = (name: string): string[] => [...detailsOf(name).querySelectorAll(":scope > p")].map((el) => el.textContent!);
  const view = (name: string): Promise<void> => click(word(name, ".dbg-views"));
  const allWord = (): HTMLButtonElement => find(".dbg-view-all button") as HTMLButtonElement;
  const rendered = (component: string, more: Partial<Extract<DebugEvent, { kind: "render" }>> = {}): void =>
    void emit(currentStore(), { kind: "render", point: "perf:renders", level: "debug", message: `${component} rendered`, component, ...more });

  it("opens each problem and each component on its own", async () => {
    await log("first", undefined, "error");
    await log("second", undefined, "warn");
    rendered("Card");
    rendered("Row");
    await show({ defaultMode: "full" });
    for (const name of ["Errors", "Renders"]) {
      await view(name);
      expect(opened(), name).toEqual(["false", "false"]);
      await click(heads()[0]!);
      await click(heads()[1]!);
      expect(opened(), name).toEqual(["true", "true"]);
      expect(all(".dbg-details")).toHaveLength(2);
      await click(heads()[0]!);
      expect(opened(), name).toEqual(["false", "true"]);
    }
    await view("Errors");
    expect(opened(), "kept while another view was on screen").toEqual(["false", "true"]);
  });

  it("opens and closes all of a view at once, each view by itself", async () => {
    await show({ defaultMode: "full" });
    for (const name of ["Stream", "Renders", "Errors"]) {
      await view(name);
      expect([allWord().textContent, allWord().disabled], name).toEqual(["Expand all", true]);
    }
    await log("first", undefined, "error");
    await log("second", undefined, "warn");
    rendered("Card");
    rendered("Row");
    await frame();
    const isOpen = { Stream: () => all(".dbg-row").map((row) => row.getAttribute("aria-expanded")), Renders: opened, Errors: opened };
    for (const [name, states] of Object.entries(isOpen)) {
      await view(name);
      const rows = states().length;
      expect(rows, name).toBe(name === "Stream" ? 4 : 2);
      expect(states(), "another view's rows are not this one's").toEqual(Array(rows).fill("false"));
      // One open row is not all of them
      await click(all(name === "Stream" ? ".dbg-row-head" : ".dbg-group-head")[0]!);
      expect(allWord().textContent).toBe("Expand all");
      await click(allWord());
      expect([states(), allWord().textContent]).toEqual([Array(rows).fill("true"), "Collapse all"]);
      await click(allWord());
      expect([states(), allWord().textContent]).toEqual([Array(rows).fill("false"), "Expand all"]);
    }
  });

  it("opens only the lines the filter leaves, and holds the stream for whoever reads them", async () => {
    await logMany(6);
    await log("odd one");
    await show({ defaultMode: "full" });
    await type("line");
    await click(allWord());
    expect(all(".dbg-log-expand")).toHaveLength(6);
    await type("");
    expect(allWord().textContent).toBe("Expand all");
    expect(all(".dbg-log-expand")).toHaveLength(6);
    for (let i = 0; i < 4; i++) await log(`more ${i}`);
    expect(banners()).toContain("Viewing snapshot");
  });

  it("offers List and Timeline for the stream alone", async () => {
    await show({ defaultMode: "full" });
    const names = (): string[] => texts(".dbg-views-start button");
    expect(names()).toEqual(["Stream", "Renders", "Errors", "List", "Timeline", "Expand all"]);
    for (const name of ["Renders", "Errors"]) {
      await view(name);
      expect(names(), name).toEqual(["Stream", "Renders", "Errors", "Expand all"]);
    }
    await view("Stream");
    await view("Timeline");
    expect(find(".dbg-ruler")).not.toBeNull();
    // As wide with either label
    expect(allWord().querySelector<HTMLElement>(".dbg-word-label")!.style.minWidth).toBe("13.2ch");
  });

  it("says of a component only what there is to say", async () => {
    const equal: ChangeRecord = { key: "items", verdict: "equal-recreated" };
    rendered("Plain", { phase: "mount" });
    rendered("Busy", { commits: 3, changes: [equal] });
    rendered("Busy", { level: "warn", commits: 3, message: "Busy renders too often" });
    rendered("Busy", { phase: "update", actualMs: 20, baseMs: 31 });
    rendered("Once", { phase: "mount", actualMs: 4, baseMs: 4 });
    rendered("Memo", { phase: "mount", actualMs: 4, baseMs: 9 });
    await show({ defaultMode: "full" });
    await view("Renders");
    expect(parts("Plain")).toEqual(["Plain", "1 commit"]);
    expect(parts("Busy")).toEqual(["Busy", "3 commits", "1 avoidable", "1 slow", "1 alert", "20 ms worst"]);
    expect([...headOf("Busy").querySelectorAll<HTMLElement>(".dbg-count")].map((el) => el.dataset.tone)).toEqual([undefined, "warn", "error", "warn", undefined]);
    expect(parts("Once")).toEqual(["Once", "1 commit", "4 ms"]);

    await click(allWord());
    expect(paragraphs("Plain")).toEqual(["Plain mounted."]);
    expect(paragraphs("Once")).toEqual(["Once rendered (mount) in 4.0 ms."]);
    expect(paragraphs("Memo")).toEqual(["Memo rendered (mount) in 4.0 ms.", "Slowest commit 4 ms, 9 ms without memoisation"]);
    expect(paragraphs("Busy").slice(1)).toEqual([
      "3 commits · 1 avoidable · 1 slow · 1 alert", "Busy rendered", "Slowest commit 20 ms, 31 ms without memoisation",
    ]);
  });

  it("says a short problem once, and a long one in full", async () => {
    const long = `${"long ".repeat(20)}end`;
    await log("short one", undefined, "error");
    await log("short one", undefined, "error");
    await log(long, undefined, "warn");
    await log("two\nlines", undefined, "warn");
    await show({ defaultMode: "full" });
    await view("Errors");
    expect(parts("short one")).toEqual([expect.stringMatching(/^\d\d:\d\d:\d\d$/), "error", "auth:session", "short one", "×2"]);
    expect(parts(long)).toHaveLength(4);
    await click(allWord());
    expect(paragraphs("short one")).toEqual([expect.stringMatching(/^auth:session · \d\d:\d\d:\d\d\.\d{3} · seq \d+ · 2 occurrences$/)]);
    for (const message of [long, "two\nlines"]) {
      expect(paragraphs(message)).toEqual([message, expect.stringMatching(/ · 1 occurrence$/)]);
    }
  });

  it("numbers only the objects that a reference points back to", async () => {
    const loop: Record<string, unknown> = { plain: { a: 1 } };
    loop.self = loop;
    await log("flat", undefined, "error", { ttl: 0 });
    await log("round", undefined, "error", loop);
    await log("in a map", undefined, "error", new Map([[loop, new Set([loop])]]));
    await show({ defaultMode: "full" });
    await view("Errors");
    await click(allWord());
    const tree = (name: string): Element => detailsOf(name).querySelector(".dbg-node")!;
    const ids = (name: string): string[] => [...tree(name).querySelectorAll(".dbg-node-toggle > .dbg-faint")].map((el) => el.textContent!);
    expect(tree("flat").querySelector(".dbg-node-toggle")!.textContent).toBe("Object(1)");
    expect(ids("round")).toEqual(["#1"]);
    expect(tree("round").textContent).toContain("[Circular #1]");
    // One level in, the root's knowledge still counts
    await click(tree("round").querySelector(".dbg-children .dbg-node-toggle")!);
    expect(ids("round")).toEqual(["#1"]);
    expect(ids("in a map")).toEqual([]);
  });
});

describe("R15: the look", () => {
  const mix = (over: string, under: string, share: number): string => {
    const channels = (hex: string): number[] => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
    const below = channels(under);
    return `#${channels(over).map((c, i) => Math.round(c * share + below[i]! * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
  };
  const HOVER = { dark: ["#ffffff", 0.06], light: ["#000000", 0.055], surface: ["#000000", 0.05], paper: ["#3c2814", 0.06], contrast: ["#000000", 0.08] } as const;

  it.each(Object.entries(THEMES))("%s keeps 4.5:1 on a row tinted by its level, with the pointer over it", (name, theme) => {
    const [wash, share] = HOVER[name as keyof typeof HOVER];
    const low: string[] = [];
    for (const [tint, amount] of [["error", 0.1], ["warn", 0.08], ["success", 0.08], ["accent", 0.1]] as const) {
      const surface = mix(wash, mix(theme[tint], theme.canvas, amount), share);
      // The accent's tint is a notice's or a mark's, which have no text in the other colours
      const inks = tint === "accent" ? (["text", "accent"] as const) : (["text", "muted", "accent", tint] as const);
      for (const ink of inks) if (contrastRatio(theme[ink], surface) < 4.5) low.push(`${ink} on ${tint}`);
    }
    expect(low).toEqual([]);
  });

  it("gives a tag a ground of its own, so that no row's tint takes from its 4.5:1", () => {
    const ground = (selector: string): string | undefined => {
      const at = PANEL_CSS.indexOf(`${selector}{`);
      return /[;{]background:([^;}]+)/.exec(PANEL_CSS.slice(at, PANEL_CSS.indexOf("}", at)))?.[1];
    };
    expect(ground(".dbg-log-tag,.dbg-chip,.dbg-badge")).toBe("var(--c-canvas)");
    expect(ground('.dbg-log-tag[aria-pressed="true"]')).toBe("color-mix(in srgb,var(--c-accent) 10%,var(--c-canvas))");
    for (const [name, { muted, accent, warn, canvas }] of Object.entries(THEMES)) {
      // `warn` is a badge's; the accent is also a tag's under the pointer
      for (const ink of [muted, accent, warn]) expect(contrastRatio(ink, canvas), `${name} ${ink}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(accent, mix(accent, canvas, 0.1)), `${name} pressed`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("moves as designed, brings nothing from elsewhere, and stands still where asked", () => {
    for (const name of ["rise", "sink", "drop", "fade", "tray-in", "signal", "unfold"]) expect(PANEL_CSS).toContain(`@keyframes dbg-k-${name}{`);
    expect(PANEL_CSS).toMatch(/\.dbg-chassis\[data-resizing="true"\] \.dbg-body\{transition:none\}/);
    expect(PANEL_CSS).not.toMatch(/@import|url\(|undefined|NaN/);
    // Every animation there is has its keyframes
    const used = [...PANEL_CSS.matchAll(/animation(?:-name)?:(dbg-k-[a-z-]+)/g)].map(([, name]) => name!);
    expect(used.filter((name) => !PANEL_CSS.includes(`@keyframes ${name}{`))).toEqual([]);
    expect(PANEL_CSS.trimEnd().endsWith("transition:none!important}}")).toBe(true);
  });

  const root = join(import.meta.dirname, "..");
  it("adds no dependency", () => {
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<string, unknown>;
    expect(manifest.dependencies).toBeUndefined();
    expect(manifest.sideEffects).toBe(false);
  });

  it.skipIf(!existsSync(join(root, "dist", "index.js")))("leaves the built entries as small as they were", () => {
    const sizes = execFileSync(process.execPath, [join(root, "scripts", "check-dist.mjs")], { encoding: "utf8" });
    const size = (name: string): number => Number(new RegExp(`^  ${name.replace(/[()]/g, "\\$&")}: (\\d+)$`, "m").exec(sizes)![1]);
    expect(size("index, defineModule and dsy (at most 4100)")).toBeLessThanOrEqual(4100);
    expect(size("core, every export (at most 5000)")).toBeLessThanOrEqual(5000);
    expect(size("index, every export (at most 7350)")).toBeLessThanOrEqual(7350);
    for (const name of ["panel", "agent"]) expect(size(name)).toBeLessThanOrEqual(150);
  });
});

it("R15: an agent's light and KILL stay when the panel is closed", async () => {
  await show();
  store().agent = { permission: "read", killed: false };
  await log("x");
  expect([dock(), panelHeight()]).toEqual(["hidden", ""]);
  expect(find('.dbg-strip [data-agent="read"]')).not.toBeNull();
  await click(word("Kill"));
  expect(store().agent?.killed).toBe(true);
  expect(find(".dbg-strip")).toBeNull();
});
