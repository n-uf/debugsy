/** The modules' three ways to open, the two layouts, the Help view, the rail's actions and the page's room. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureDebugsy, defineModule, dsy } from "../index";
import { DebugsyPanel, type DebugsyPanelProps } from "../panel-live";
import type { DebugsyStore } from "../src/core/types";
import { PANEL_CSS } from "../src/panel/styles";
import { freshPage, STORE_KEY } from "./helpers";

const store = (): DebugsyStore => (globalThis as unknown as Record<symbol, DebugsyStore>)[STORE_KEY]!;
const host = (): HTMLElement => document.querySelector<HTMLElement>("debugsy-host")!;
const shadow = (): ShadowRoot => host().shadowRoot!;
const dock = (): string | undefined => document.querySelector<HTMLElement>("debugsy-host")?.dataset.dock;
const find = (selector: string): HTMLElement | null => shadow().querySelector<HTMLElement>(selector);
const all = (selector: string): HTMLElement[] => [...shadow().querySelectorAll<HTMLElement>(selector)];
const text = (selector: string): string => find(selector)?.textContent ?? "";
const texts = (selector: string): string[] => all(selector).map((el) => el.textContent ?? "");
const nameOf = (el: Element): string => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
/** Every button of this name within `where` */
const words = (name: string | RegExp, where = ".dbg-chassis"): HTMLButtonElement[] =>
  [...(find(where)?.querySelectorAll("button") ?? [])].filter((b) => (typeof name === "string" ? nameOf(b) === name : name.test(nameOf(b))));
const word = (name: string | RegExp, where = ".dbg-chassis"): HTMLButtonElement => {
  const [found] = words(name, where);
  if (!found) throw new Error(`No word "${String(name)}" in ${where}`);
  return found;
};
const messages = (): string[] => all(".dbg-log-msg").map((el) => el.getAttribute("title") ?? "");
const said = (): string => text(".dbg-readout-msg");
const panelHeight = (): string => document.documentElement.style.getPropertyValue("--debugsy-panel-h");
const enabled = (): boolean[] => [dsy.isEnabled("auth:session"), dsy.isEnabled("auth:refresh")];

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
const pointer = async (target: Element, type: string): Promise<void> => {
  await act(async () => void target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0 })));
};
const type = async (value: string): Promise<void> => {
  const input = find("[data-dbg-query]") as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  await act(async () => void input.dispatchEvent(new Event("input", { bubbles: true })));
  await frame();
};
const log = async (message: string, level: "info" | "warn" | "error" = "info", tags?: string[]): Promise<void> => {
  dsy.log("auth:session", level, message, undefined, tags && { tags });
  await frame();
};

let root: Root;
const show = async (props: DebugsyPanelProps = {}): Promise<void> => {
  await act(async () => root.render(<DebugsyPanel {...props} />));
  await frame();
};
/** Takes the panel off the page and puts it on again, as a reload does, with what was kept */
const again = async (props: DebugsyPanelProps = {}): Promise<void> => {
  await act(async () => root.render(<main />));
  await frame();
  await show(props);
};

beforeEach(() => {
  freshPage();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query.includes("reduced-motion")
      ? ({ matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList)
      : matchMedia(query),
  );
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } });
  configureDebugsy({ persistKey: false });
  defineModule("auth", { label: "Auth", points: { session: { label: "Session", description: "Who is signed in" }, refresh: { label: "Refresh" } } });
  dsy.enable("auth:*");
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.render(<main />));
  await frame();
  await act(async () => root.unmount());
  document.body.replaceChildren();
  void document.activeElement;
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// =============================================================================
// The modules
// =============================================================================

const PANES = { capsule: '.dbg-nav [aria-label="Auth points"]', popover: ".dbg-popover", strip: ".dbg-module-strip" } as const;
const chip = (): HTMLButtonElement => word(/^Auth, /, ".dbg-nav");
/** The panes that are open, by their style */
const open = (): string[] => Object.entries(PANES).filter(([, selector]) => find(selector)).map(([style]) => style);
const holdDown = async (): Promise<void> => {
  await pointer(chip(), "pointerdown");
  await wait(390);
  await pointer(chip(), "pointerup");
  await click(chip());
};

describe.each(["capsule", "popover", "strip"] as const)("R16: a module's gestures, opening as a %s", (style) => {
  const start = (mode: "tray" | "full" = "tray"): Promise<void> => show({ defaultMode: mode, defaultModuleNav: style });

  it("toggle all its points by a click, and say so", async () => {
    await start();
    await click(chip());
    expect([enabled(), said(), open()]).toEqual([[false, false], "All Auth points disabled", []]);
    await click(chip());
    expect([enabled(), said()]).toEqual([[true, true], "All Auth points enabled"]);
    // Half on is not off: a click switches what is on off
    dsy.disable("auth:refresh");
    await frame();
    expect(nameOf(chip())).toBe("Auth, some points on");
    await click(chip());
    expect(enabled()).toEqual([false, false]);
  });

  it("open and close it by a hold, whose end toggles nothing", async () => {
    await start();
    await pointer(chip(), "pointerdown");
    expect(chip().querySelector<HTMLElement>(".dbg-charge")!.dataset.on).toBe("true");
    await wait(200);
    expect(open()).toEqual([]);
    await wait(190);
    expect([open(), chip().getAttribute("aria-expanded")]).toEqual([[style], "true"]);
    await pointer(chip(), "pointerup");
    expect(chip().querySelector<HTMLElement>(".dbg-charge")!.dataset.on).toBeUndefined();
    await click(chip());
    expect(enabled()).toEqual([true, true]);
    await holdDown();
    expect([open(), enabled()]).toEqual([[], [true, true]]);
  });

  it("open it by the arrows, and Escape closes it before the drawer and the panel", async () => {
    await start("full");
    await click(word("Settings"));
    for (const key of ["ArrowUp", "ArrowDown"]) {
      await press({ key }, chip());
      expect(open(), key).toEqual([style]);
      await press({ key }, chip());
      expect(open(), key).toEqual([]);
    }
    await press({ key: "ArrowUp" }, chip());
    await act(async () => chip().focus());
    await press({ key: "Escape" }, chip());
    expect([open(), find(".dbg-drawer") !== null, dock()]).toEqual([[], true, "bottom"]);
    expect(shadow().activeElement).toBe(chip());
    await press({ key: "Escape" }, chip());
    expect([find(".dbg-drawer"), dock()]).toEqual([null, "bottom"]);
    await press({ key: "Escape" }, chip());
    expect(dock()).toBe("hidden");
  });

  it("leave only it on by Alt+click, and put back what was on", async () => {
    dsy.enable("cart:total");
    dsy.log("cart:total", "info", "42");
    dsy.disable("auth:refresh");
    await start();
    await click(chip(), { altKey: true });
    expect([enabled(), dsy.isEnabled("cart:total")]).toEqual([[true, true], false]);
    await click(chip(), { altKey: true });
    expect([enabled(), dsy.isEnabled("cart:total")]).toEqual([[true, false], true]);
  });

  it("switch a point in the pane, alone by Alt+click, and close by its key with the focus back", async () => {
    await start();
    await press({ key: "ArrowUp" }, chip());
    const session = (): HTMLButtonElement => word(/^Session/, PANES[style]);
    await click(session());
    expect([enabled(), said()]).toEqual([[false, true], "Disabled Session"]);
    await click(session(), { altKey: true });
    expect([enabled(), dsy.isEnabled("system:errors")]).toEqual([[true, false], false]);
    await click(session(), { altKey: true });
    const close = word("Close Auth points", PANES[style]);
    await act(async () => close.focus());
    await click(close);
    expect([open(), shadow().activeElement]).toEqual([[], chip()]);
  });
});

describe("R16: the three ways a module opens", () => {
  it("a capsule stands beside the other modules, with its count", async () => {
    await show({ defaultMode: "tray" });
    await press({ key: "ArrowUp" }, chip());
    expect(text(`${PANES.capsule} .dbg-module-count`)).toBe("2/2 ON");
    expect(words(/points on|points off/, ".dbg-nav").length).toBeGreaterThan(2);
    expect(find(".dbg-tray-row")!.dataset.capsule).toBe("true");
    // Its word is inside, and toggles all
    await click(word(/^Auth, /, PANES.capsule));
    expect([enabled(), text(`${PANES.capsule} .dbg-module-count`)]).toEqual([[false, false], "0/2 ON"]);
  });

  it("a capsule swallows the click that ends a hold, on whatever it put under the pointer", async () => {
    await show({ defaultMode: "tray" });
    const session = (): HTMLButtonElement => word(/^Session/, PANES.capsule);
    await pointer(chip(), "pointerdown");
    await wait(390);
    await click(session());
    expect(enabled()).toEqual([true, true]);
    // The next press counts, though that hold may have ended in no click at all
    await pointer(chip(), "pointerdown");
    await wait(390);
    await pointer(chip(), "pointerup");
    await press({ key: "ArrowUp" }, chip());
    await pointer(session(), "pointerdown");
    await click(session());
    expect(enabled()).toEqual([false, true]);
  });

  it("a popover says what each point is for, stands outside the tray's row and closes by a press elsewhere", async () => {
    await show({ defaultMode: "tray", defaultModuleNav: "popover" });
    await press({ key: "ArrowUp" }, chip());
    expect(find(".dbg-popover")!.parentElement!.className).toBe("dbg-control");
    expect(text(".dbg-popover-head")).toContain("Auth2/2 ONAll");
    expect(text(".dbg-popover .dbg-module-desc")).toBe("Who is signed in");
    await click(word("All Auth points, all points on", ".dbg-popover"));
    expect(enabled()).toEqual([false, false]);
    await pointer(word("Session" + "Who is signed in", ".dbg-popover"), "pointerdown");
    await pointer(chip(), "pointerdown");
    await frame();
    expect(open()).toEqual(["popover"]);
    await pointer(document.body, "pointerdown");
    await frame();
    expect(open()).toEqual([]);
  });

  it("a strip runs above the tray, with its count and every point", async () => {
    await show({ defaultMode: "tray", defaultModuleNav: "strip" });
    await press({ key: "ArrowUp" }, chip());
    const strip = find(".dbg-module-strip")!;
    expect(strip.nextElementSibling).toBe(find(".dbg-tray"));
    expect(text(".dbg-module-strip-row")).toContain("Auth2/2 ONAll");
    expect(texts(".dbg-module-strip-points button")).toEqual(["Session", "Refresh"]);
    await click(word("All Auth points, all points on", ".dbg-module-strip"));
    expect(enabled()).toEqual([false, false]);
  });

  it("is chosen in Theme, and kept for the next visit unless persistence is off", async () => {
    configureDebugsy({ persistKey: "app" });
    await show({ defaultMode: "full" });
    await click(word("Settings"));
    const styles = (): string[] => words(/./, ".dbg-drawer [aria-label='Module style']").map((b) => `${b.textContent} ${b.getAttribute("aria-pressed")}`);
    expect(styles()).toEqual(["Capsule true", "Popover false", "Strip false"]);
    await click(word("Strip", ".dbg-drawer"));
    expect(localStorage.getItem("app:panel")).toBe('{"moduleNav":"strip"}');
    await again({ defaultMode: "tray" });
    await press({ key: "ArrowUp" }, chip());
    expect(open()).toEqual(["strip"]);

    configureDebugsy({ persistKey: false });
    await again({ defaultMode: "tray" });
    await press({ key: "ArrowUp" }, chip());
    expect(open()).toEqual(["capsule"]);
  });
});

// =============================================================================
// The layouts
// =============================================================================

describe("R16: the two layouts", () => {
  const VIEW_NAMES = ["Stream", "Renders", "Errors", "Expand all", "Help"];
  // `Errors` names a level too, which is no view
  const once = (): number[] => VIEW_NAMES.map((name) => words(name).filter((b) => !b.closest("[aria-label='Log level']")).length);

  it("are Top by default, and switch with no view control twice", async () => {
    await show({ defaultMode: "full" });
    expect([find(".dbg-views") !== null, find(".dbg-sidebar")]).toEqual([true, null]);
    expect(once()).toEqual([1, 1, 1, 1, 1]);
    expect(texts(".dbg-views-end button")).toEqual([".*", "Filters", "Settings", "Side", "Help"]);
    await click(word("Switch to Side layout"));
    expect([find(".dbg-views"), find(".dbg-sidebar") !== null]).toEqual([null, true]);
    expect(once()).toEqual([1, 1, 1, 1, 1]);
    expect(texts(".dbg-sidebar [aria-label='View'] button")).toEqual(["Expand all", "Top", "Stream", "Timeline", "Renders", "Errors", "Help"]);
    expect(texts(".dbg-section-title")).toEqual(["View", "Find", "Info", "Height", "Theme", "Shortcuts", "Settings"]);
    await click(word("Switch to Top layout"));
    expect([find(".dbg-views") !== null, find(".dbg-sidebar")]).toEqual([true, null]);
  });

  it.each(["top", "side"] as const)("has one find field in %s, which `/` goes to", async (defaultLayout) => {
    await show({ defaultMode: "full", defaultLayout });
    await click(word("Renders"));
    await press({ key: "/" }, find(".dbg-chassis")!);
    expect(all("[data-dbg-query]")).toHaveLength(1);
    expect(shadow().activeElement).toBe(find("[data-dbg-query]"));
  });

  it("keep the settings behind Settings in Top, and close that drawer in Side", async () => {
    await show({ defaultMode: "full" });
    expect(words("paper")).toHaveLength(0);
    await click(word("Settings"));
    expect(text(".dbg-drawer-head")).toBe("Settings");
    expect(texts(".dbg-drawer .dbg-section-title")).toEqual(["Info", "Height", "Theme", "Shortcuts", "Settings"]);
    await click(word("Side", ".dbg-drawer [aria-label='Panel layout']"));
    expect([find(".dbg-drawer"), find(".dbg-sidebar") !== null]).toEqual([null, true]);
  });

  it("are kept for the next visit, over the app's default", async () => {
    configureDebugsy({ persistKey: "app" });
    await show({ defaultMode: "full" });
    await click(word("Switch to Side layout"));
    await again({ defaultMode: "full", defaultLayout: "top" });
    expect(find(".dbg-sidebar")).not.toBeNull();
    expect(localStorage.getItem("app:panel")).toBe('{"layout":"side"}');
  });

  it("open the levels and tags under the bar, by Filters or while one narrows the log", async () => {
    await log("one", "info", ["net"]);
    await log("two", "error");
    await show({ defaultMode: "full" });
    expect(find(".dbg-filters")).toBeNull();
    await click(word("Filters"));
    await click(word("Errors", ".dbg-filters [aria-label='Log level']"));
    expect(messages()).toEqual(["two"]);
    expect(word("Filters").getAttribute("aria-pressed")).toBe("true");
    await click(word("All", ".dbg-filters [aria-label='Log level']"));
    await click(word("net", ".dbg-filters"));
    expect(messages()).toEqual(["one"]);
    await click(word("Filters"));
    expect([find(".dbg-filters"), messages()]).toEqual([null, ["one"]]);

    // A level typed in opens them unasked
    await again({ defaultMode: "full" });
    await type("level:error");
    expect(find(".dbg-filters")).not.toBeNull();
    await type("");
    expect(find(".dbg-filters")).toBeNull();
  });
});

// =============================================================================
// Help
// =============================================================================

describe("R16: the Help view", () => {
  const card = (): string => text(".dbg-help-name");
  const state = (): string => text(".dbg-help-state");
  const help = (): Promise<void> => click(word("Help", ".dbg-chassis"));

  it("is at the far right of the bar, and in the sidebar's View", async () => {
    await show({ defaultMode: "full" });
    expect(texts(".dbg-views-end button").at(-1)).toBe("Help");
    await help();
    expect([card(), find("[role=treegrid]")]).toEqual(["Overview", null]);
    expect(words("Expand all")[0]!.disabled).toBe(true);
    await click(word("Switch to Side layout"));
    expect(word("Help", ".dbg-sidebar [aria-label='View']").getAttribute("aria-pressed")).toBe("true");
    // The switch was the last control used, and the view stayed
    expect([card(), state()]).toEqual(["Layout", "LAYOUT: Side"]);
  });

  it("follows the rail, the tray and the settings, and stays", async () => {
    await show({ defaultMode: "full" });
    await help();
    await click(word(/^Depth of a copy/));
    expect([card(), state(), text(".dbg-help-head .dbg-chip")]).toEqual(["Depth", "DEPTH: str — 1,000-char string", "Action Rail"]);
    expect(word("Copy", ".dbg-rail").disabled).toBe(true);
    await click(word("Highlight", ".dbg-rail"));
    expect(state()).toBe("HIGHLIGHT: off · dev only");
    await click(word("Highlight", ".dbg-rail"));
    expect(state()).toBe("HIGHLIGHT: ON · dev only");
    await click(word("Mark", ".dbg-rail"));
    expect([card(), state()]).toEqual(["Mark", "MARK: ready"]);
    await click(word("Pause", ".dbg-rail"));
    expect(state()).toBe("PAUSE: paused, +0 queued");
    await click(word("Resume", ".dbg-rail"));
    expect(state()).toBe("PAUSE: live");
    await click(word("Health", ".dbg-rail"));
    expect([card(), find(".dbg-help") !== null, said()]).toEqual(["Health", true, "Health snapshot logged"]);
    await click(chip());
    expect([card(), state()]).toEqual(["Modules", expect.stringMatching(/^MODULES: Capsule · \d+\/\d+ points on$/)]);
    await click(word("Deps", ".dbg-tray"));
    expect([card(), state()]).toEqual(["Deps", "DEPS: ON · level normal"]);
    await click(word("Settings"));
    await click(word("paper", ".dbg-drawer"));
    expect([card(), state()]).toEqual(["Theme", "THEME: paper"]);
    await click(word("Console", ".dbg-drawer"));
    expect([card(), state()]).toEqual(["Console", "CONSOLE: ON"]);
    await click(word("Console", ".dbg-drawer"));
    expect(find(".dbg-help")).not.toBeNull();
  });

  it("says what Copy can't do on an empty log", async () => {
    await show({ defaultMode: "full" });
    await help();
    await click(word("About Copy"));
    expect(state()).toBe("COPY: disabled (0 visible logs)");
  });

  it("shows a topic from its list or a related one, without using the control", async () => {
    await show({ defaultMode: "full" });
    await help();
    expect(all(".dbg-help-group").map((group) => group.getAttribute("aria-label"))).toEqual([
      "Action Rail", "Tray: Modules & Deps", "Views & Filters", "Settings & Layout",
    ]);
    await click(word("About Pause", ".dbg-help-topics"));
    expect([card(), state(), words("Resume").length]).toEqual(["Pause", "PAUSE: live", 0]);
    expect(word("About Pause", ".dbg-help-topics").getAttribute("aria-pressed")).toBe("true");
    await click(word("About Stream", ".dbg-help-related"));
    expect([card(), find(".dbg-help") !== null]).toEqual(["Stream", true]);
    await click(word("About Health", ".dbg-help-topics"));
    expect(dsy.getSnapshot().events).toHaveLength(0);
    // Every topic has its card
    for (const topic of all(".dbg-help-topics button")) {
      await click(topic);
      expect(text(".dbg-help-card")).toContain("What it does");
      expect(state()).toMatch(/^[A-Z .]+: .+/);
    }
  }, 20_000);
});

// =============================================================================
// The rail
// =============================================================================

describe("R16: the rail's actions", () => {
  it("names the agent's copy Brief, and keeps its accessible name", async () => {
    await log("x");
    await show({ defaultMode: "full" });
    const brief = word("Copy for Agent", ".dbg-rail");
    expect(brief.textContent).toBe("Brief");
    await click(brief);
    expect(said()).toBe("Copied a summary for the agent");
  });

  it("saves a trace by a link that is in the page only for its click, and not of an empty log", async () => {
    await show({ defaultMode: "full" });
    expect(word("Trace").disabled).toBe(true);
    await log("x");
    const clicked: boolean[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this.isConnected);
    });
    await click(word("Trace"));
    expect([clicked, document.querySelectorAll("a").length]).toEqual([[true], 0]);
  });

  it("says that the pause holds, and that a mark wasn't logged while logging is stopped", async () => {
    await show({ defaultMode: "full" });
    await click(word("Pause", ".dbg-rail"));
    expect([said(), find(".dbg-readout-single")!.dataset.tone]).toEqual(["Log rendering paused", "warn"]);
    await click(word("Resume", ".dbg-rail"));
    await act(async () => dsy.emergencyStop(true));
    await click(word("Mark"));
    expect([said(), dsy.getSnapshot().events]).toEqual(["Nothing logged: logging is stopped", []]);
    await act(async () => dsy.emergencyStop(false));
    await click(word("Mark"));
    expect(said()).toMatch(/^Added mark-/);
  });

  it("logs health with its counts and goes on following", async () => {
    await log("broken", "error");
    await show({ defaultMode: "full" });
    await click(word("Errors"));
    await click(word("Health"));
    expect(messages()[0]).toMatch(/^Health snapshot · 1 events, 1 errors, 0 renders, \d+ points/);
    expect([text(".dbg-log-banners"), words("Stream")[0]!.getAttribute("aria-pressed")]).toEqual(["", "true"]);
    await log("after");
    expect(messages()[0]).toBe("after");
  });

  describe("picking by a finger", () => {
    let button: HTMLButtonElement;
    const heard: string[] = [];
    const listen = (event: Event): void => void heard.push(event.type);
    const TYPES = ["touchstart", "touchend", "click"];
    const touch = async (kind: string, x: number): Promise<Event> => {
      const point = { clientX: x, clientY: 10, identifier: 1, target: button } as unknown as Touch;
      const event = new TouchEvent(kind, {
        bubbles: true,
        cancelable: true,
        composed: true,
        touches: kind === "touchend" ? [] : [point],
        changedTouches: [point],
      });
      await act(async () => void button.dispatchEvent(event));
      await frame();
      return event;
    };
    const picking = (): boolean => find("[data-debugsy-picker]") !== null;

    beforeEach(async () => {
      button = document.body.appendChild(document.createElement("button"));
      button.id = "save";
      heard.length = 0;
      for (const kind of TYPES) button.addEventListener(kind, listen);
      await show({ defaultMode: "full" });
      await click(word("Pick an element on the page"));
    });

    it("takes a tap, leaves its start alone and lets the app hear none of it", async () => {
      expect((await touch("touchstart", 10)).defaultPrevented).toBe(false);
      expect((await touch("touchend", 14)).defaultPrevented).toBe(true);
      expect([picking(), text(".dbg-drawer .dbg-full")]).toEqual([false, "button#save"]);
      // A click the browser makes all the same is swallowed, once
      await click(button);
      expect(heard).toEqual([]);
      await click(button);
      expect(heard).toEqual(["click"]);
    });

    it("takes no finger that moved for a tap", async () => {
      await touch("touchstart", 10);
      await touch("touchmove", 40);
      await touch("touchend", 10);
      expect([picking(), find(".dbg-drawer"), heard]).toEqual([true, null, []]);
    });
  });

  it("opens the agent's details by its light, in the full panel", async () => {
    await show({ defaultMode: "tray" });
    store().agent = { permission: "read", killed: false };
    await log("an agent");
    const light = (): HTMLButtonElement => word("Show agent details");
    expect(find(".dbg-agent")!.getAttribute("role")).toBe("status");
    await click(light());
    expect([dock(), text(".dbg-drawer-head"), light().getAttribute("aria-expanded")]).toEqual(["bottom", "Agent", "true"]);
    await click(light());
    expect(find(".dbg-drawer")).toBeNull();
  });
});

// =============================================================================
// Rows, and the page's room
// =============================================================================

describe("R16: opening every row", () => {
  it("keeps the rows a filter hides open as they were", async () => {
    await log("apple");
    await log("pear");
    await show({ defaultMode: "full" });
    const pear = all(".dbg-row-head").find((row) => row.textContent?.includes("pear"))!;
    await click(pear);
    await type("apple");
    await click(word("Expand all"));
    await type("");
    expect(all(".dbg-log-expand")).toHaveLength(2);
  });
});

describe("R16: the page's room", () => {
  it("is the tray and the log above it, which stands out of the panel's own box", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.className === "dbg-control" ? 61 : this.className === "dbg-extended" ? 409 : 0;
    });
    await show({ defaultMode: "full" });
    expect(panelHeight()).toBe("470px");
    await click(word("Compact"));
    expect(panelHeight()).toBe("61px");
    await click(word("Expand"));
    expect(panelHeight()).toBe("470px");
    // Never past the window's top
    expect(find(".dbg-edge")!.getAttribute("aria-valuemax")).toBe(String(window.innerHeight - 61 - 9));
    expect(PANEL_CSS).toContain(".dbg-extended{position:absolute;left:0;right:0;bottom:100%;z-index:0;");
    expect(PANEL_CSS).toContain(".dbg-control{position:relative;z-index:1;");
    expect(PANEL_CSS).toContain('.dbg-chassis[data-leaving="true"]>.dbg-extended{animation:dbg-k-sink');
  });
});
