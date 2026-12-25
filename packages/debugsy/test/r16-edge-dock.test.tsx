/** Docking to each edge of the window: the geometry's hooks, the rail, resizing, the page's room and the panes. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { configureDebugsy, defineModule, dsy } from "../index";
import { DebugsyPanel, type DebugsyPanelEdge, type DebugsyPanelProps } from "../panel-live";
import { BUILT_INS } from "../src/panel/built-ins";
import { fetchPlugin, loadedPlugin } from "../src/panel/registry";
import { UI_CSS } from "../src/ui-dom";
import { freshPage } from "./helpers";

// The panel's parts are here already: how they come is R22's to test
beforeAll(async () => void (await Promise.all(BUILT_INS.map(fetchPlugin))));

/** What the kit takes a rail and a tray of one row for, before it can measure them */
const RAIL_PX = 112;
const TRAY_PX = 60;

const host = (): HTMLElement => document.querySelector<HTMLElement>("debugsy-host")!;
const shadow = (): ShadowRoot => host().shadowRoot!;
const dock = (): string | undefined => document.querySelector<HTMLElement>("debugsy-host")?.dataset.dock;
const find = (selector: string): HTMLElement | null => shadow().querySelector<HTMLElement>(selector);
const all = (selector: string): HTMLElement[] => [...shadow().querySelectorAll<HTMLElement>(selector)];
const chassis = (): HTMLElement => find(".dbg-chassis")!;
const texts = (selector: string): string[] => all(selector).map((el) => el.textContent ?? "");
const nameOf = (el: Element): string => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
const word = (name: string | RegExp, where = ".dbg-chassis"): HTMLButtonElement => {
  const found = [...find(where)!.querySelectorAll("button")].find((b) => (typeof name === "string" ? nameOf(b) === name : name.test(nameOf(b))));
  if (!found) throw new Error(`No word "${String(name)}" in ${where}`);
  return found;
};
const room = (): { h: string; w: string } => ({
  h: document.documentElement.style.getPropertyValue("--debugsy-panel-h"),
  w: document.documentElement.style.getPropertyValue("--debugsy-panel-w"),
});
/** The log's, along the axis it is sized on */
const size = (): { height: string; width: string } => {
  const px = chassis().style.getPropertyValue("--size");
  return chassis().dataset.axis === "x" ? { height: "", width: px } : { height: px, width: "" };
};
const stat = (label: string): string => all(".dbg-drawer dt").find((el) => el.textContent === label)!.nextElementSibling!.textContent!;

const wait = (ms: number): Promise<void> => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
/** A frame, and the zero-length exit animations of reduced motion */
const frame = (): Promise<void> => wait(40);
const click = async (target: Element): Promise<void> => {
  await act(async () => void target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: 1 })));
  await frame();
};
const press = async (init: KeyboardEventInit, target: EventTarget): Promise<void> => {
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, composed: true, ...init })));
  await frame();
};
const drag = async (dx: number, dy: number): Promise<void> => {
  const edge = find(".dbg-edge")!;
  edge.setPointerCapture = () => {};
  const fire = (type: string, clientX: number, clientY: number): Promise<void> =>
    act(async () => void edge.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, button: 0, pointerId: 1, clientX, clientY })));
  await fire("pointerdown", 500, 500);
  await fire("pointermove", 500 + dx, 500 + dy);
  await fire("pointerup", 500 + dx, 500 + dy);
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
const moveTo = async (edge: string): Promise<void> => {
  if (!find(".dbg-drawer")) await click(word("Settings"));
  await click(word(edge, ".dbg-drawer [aria-label='Panel dock']"));
};
const windowSize = (width: number, height: number): void => {
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(width);
  vi.spyOn(window, "innerHeight", "get").mockReturnValue(height);
};

beforeEach(() => {
  freshPage();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // happy-dom lays nothing out: the log is as large as it is told to be
  for (const [measure, axis] of [["offsetHeight", "y"], ["offsetWidth", "x"]] as const) {
    vi.spyOn(HTMLElement.prototype, measure, "get").mockImplementation(function (this: HTMLElement) {
      const shell = this.className === "dbg-extended" ? this.closest<HTMLElement>(".dbg-shell") : null;
      return shell?.dataset.axis === axis ? Number.parseFloat(shell.style.getPropertyValue("--size")) + 9 : 0;
    });
  }
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query.includes("reduced-motion")
      ? ({ matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList)
      : matchMedia(query),
  );
  configureDebugsy({ persistKey: false });
  defineModule("auth", { label: "Auth", points: { session: { label: "Session" }, refresh: { label: "Refresh" } } });
  dsy.enable("auth:*");
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.render(<main />));
  await frame();
  expect(room()).toEqual({ h: "", w: "" });
  await act(async () => root.unmount());
  document.body.replaceChildren();
  void document.activeElement;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const EDGES = ["bottom", "right", "left", "top"] as const satisfies readonly DebugsyPanelEdge[];
const isVertical = (edge: DebugsyPanelEdge): boolean => edge === "right" || edge === "left";

describe.each(EDGES)("R16: docked to the %s edge", (edge) => {
  const vertical = isVertical(edge);

  it("says its edge, keeps the tray's dock name on every edge, and publishes the room on its own axis", async () => {
    windowSize(1280, 800);
    await show({ defaultMode: "full", defaultEdge: edge });
    expect([dock(), chassis().dataset.dock, chassis().dataset.edge]).toEqual([edge, edge, edge]);
    expect(chassis().dataset.axis).toBe(vertical ? "x" : "y");
    const full = room();
    expect([full.h !== "", full.w !== ""]).toEqual([!vertical, vertical]);
    await click(word("Compact"));
    expect([dock(), chassis().dataset.dock, chassis().dataset.edge]).toEqual(["tray", "tray", edge]);
    const tray = room();
    expect([tray.h !== "", tray.w !== ""]).toEqual([!vertical, vertical]);
    expect(Number.parseFloat(vertical ? tray.w : tray.h)).toBeLessThan(Number.parseFloat(vertical ? full.w : full.h));
    await click(word("Close", ".dbg-tray"));
    expect([dock(), room()]).toEqual(["hidden", { h: "", w: "" }]);
  });

  it("sizes the log along its axis, and offers that axis's presets", async () => {
    windowSize(1280, 800);
    await show({ defaultMode: "full", defaultEdge: edge });
    expect(size()).toEqual(vertical ? { height: "", width: "440px" } : { height: "400px", width: "" });
    expect(find(".dbg-edge")!.getAttribute("aria-orientation")).toBe(vertical ? "vertical" : "horizontal");
    await click(word("Settings"));
    const axis = vertical ? "Width" : "Height";
    const presets = `.dbg-drawer .dbg-section[aria-label='${axis}'] button`;
    expect(texts(presets)).toEqual(vertical ? ["360", "440", "560", "Max"] : ["200", "400", "600", "Max"]);
    expect(find(`.dbg-drawer .dbg-section[aria-label='${vertical ? "Height" : "Width"}']`)).toBeNull();
    expect(stat(axis)).toBe(vertical ? "440px" : "400px");
    await click(word("Max", ".dbg-drawer"));
    // The window less the resize edge, and the tray as it is taken before it can be measured
    const max = vertical ? 1280 - 9 - RAIL_PX : 800 - 9 - TRAY_PX;
    expect([stat(axis), word("Max", ".dbg-drawer").getAttribute("aria-pressed")]).toEqual([`${max}px`, "true"]);
    expect(find(".dbg-edge")!.getAttribute("aria-valuemax")).toBe(String(max));
    await click(word(vertical ? "360" : "200", ".dbg-drawer"));
    expect(vertical ? size().width : size().height).toBe(vertical ? "360px" : "200px");
  });

  it("grows by a drag or an arrow into the page, and shrinks by the other way", async () => {
    windowSize(1280, 800);
    await show({ defaultMode: "full", defaultEdge: edge, defaultHeight: 300, defaultWidth: 400 });
    const now = (): number => Number.parseFloat(vertical ? size().width : size().height);
    const start = vertical ? 400 : 300;
    const inward = {
      bottom: { x: 0, y: -1, more: "ArrowUp", less: "ArrowDown" },
      top: { x: 0, y: 1, more: "ArrowDown", less: "ArrowUp" },
      right: { x: -1, y: 0, more: "ArrowLeft", less: "ArrowRight" },
      left: { x: 1, y: 0, more: "ArrowRight", less: "ArrowLeft" },
    }[edge];
    await drag(inward.x * 50, inward.y * 50);
    expect(now()).toBe(start + 50);
    await drag(inward.x * -80, inward.y * -80);
    expect(now()).toBe(start - 30);
    await press({ key: inward.more, shiftKey: true }, find(".dbg-edge")!);
    expect(now()).toBe(start + 70);
    await press({ key: inward.less }, find(".dbg-edge")!);
    expect(now()).toBe(start + 50);
    // The arrows of the other axis are not the edge's
    await press({ key: vertical ? "ArrowUp" : "ArrowLeft" }, find(".dbg-edge")!);
    expect(now()).toBe(start + 50);
  });

  it("opens a module's points and the dependency settings", async () => {
    windowSize(1280, 800);
    await show({ defaultMode: "full", defaultEdge: edge });
    const chip = word(/^Auth, /, ".dbg-nav");
    vi.spyOn(chip, "getBoundingClientRect").mockReturnValue(new DOMRect(edge === "right" ? 1174 : 6, 300, 100, 22));
    await press({ key: "ArrowUp" }, chip);
    // A rail has no room for a capsule, so its points open beside it
    expect([find(".dbg-popover") !== null, find('.dbg-nav [aria-label="Auth points"]') !== null]).toEqual([vertical, !vertical]);
    if (vertical) {
      // Out of the panel, so that nothing there moves or clips it, on the side of the rail that is the page's
      expect(find("[data-portal-root] > .dbg-popover")!.dataset.side).toBe(edge === "right" ? "left" : "right");
    }
    await click(word("Adv: dependency settings"));
    // Beside a rail they float as well; else they are a strip above the tray
    expect([find(".dbg-popover .dbg-advanced") !== null, find(".dbg-control > .dbg-advanced") !== null]).toEqual([vertical, !vertical]);
  });
});

describe("R16: a popover on the top edge", () => {
  it("opens below its word", async () => {
    await show({ defaultMode: "tray", defaultEdge: "top", defaultModuleNav: "popover" });
    await press({ key: "ArrowUp" }, word(/^Auth, /, ".dbg-nav"));
    expect(find(".dbg-popover")!.dataset.side).toBe("bottom");
  });
});

describe("R16: where the panel starts", () => {
  it("is along the bottom by default", async () => {
    await show({ defaultMode: "full" });
    expect(dock()).toBe("bottom");
  });

  it.each<[DebugsyPanelProps, string, string]>([
    [{ defaultVisible: true, defaultDock: "right" }, "right", "right"],
    [{ defaultDock: "right", defaultMode: "tray" }, "tray", "right"],
    [{ defaultVisible: true, defaultDock: "right", defaultEdge: "left" }, "left", "left"],
    [{ defaultDock: "pill" }, "tray", "bottom"],
    [{ defaultVisible: true, defaultDock: "bottom" }, "bottom", "bottom"],
  ])("starts %o as %s on the %s edge", async (props, docked, edge) => {
    await show(props);
    expect([dock(), chassis().dataset.edge]).toEqual([docked, edge]);
  });

  it("keeps the edge `defaultDock=\"right\"` names for a panel opened later", async () => {
    await show({ defaultDock: "right" });
    expect(dock()).toBe("hidden");
    await press({ key: "Î", code: "KeyD", altKey: true, shiftKey: true }, document.body);
    expect([dock(), chassis().dataset.edge]).toEqual(["tray", "right"]);
  });
});

describe("R16: moving the panel", () => {
  it("is chosen in the drawer, in one panel, with no sidebar and no second view or find control", async () => {
    await show({ defaultMode: "full" });
    const panel = chassis();
    await click(word("Settings"));
    expect(texts(".dbg-drawer [aria-label='Panel dock'] button")).toEqual(["Bottom", "Right", "Left", "Top"]);
    expect(find("[aria-label='Panel layout']")).toBeNull();
    for (const [name, edge] of [["Right", "right"], ["Left", "left"], ["Top", "top"], ["Bottom", "bottom"]] as const) {
      await moveTo(name);
      expect([dock(), chassis().dataset.edge], name).toEqual([edge, edge]);
      // The same element, so what was open stays open
      expect(chassis(), name).toBe(panel);
      expect(word(name, ".dbg-drawer [aria-label='Panel dock']").getAttribute("aria-pressed"), name).toBe("true");
      expect([find(".dbg-sidebar"), all("[data-dbg-query]").length, all(".dbg-views").length], name).toEqual([null, 1, 1]);
    }
  });

  it("changes the published property with the axis", async () => {
    await show({ defaultMode: "full" });
    expect([room().h !== "", room().w]).toEqual([true, ""]);
    await moveTo("Left");
    expect([room().h, room().w !== ""]).toEqual(["", true]);
    await moveTo("Top");
    expect([room().h !== "", room().w]).toEqual([true, ""]);
  });

  it("closes an open module's pane", async () => {
    await show({ defaultMode: "full" });
    await press({ key: "ArrowUp" }, word(/^Auth, /, ".dbg-nav"));
    await moveTo("Right");
    expect([find(".dbg-popover"), word(/^Auth, /, ".dbg-nav").getAttribute("aria-expanded")]).toEqual([null, "false"]);
  });

  it("keeps a height and a width apart", async () => {
    windowSize(1280, 800);
    await show({ defaultMode: "full" });
    await click(word("Settings"));
    await click(word("200", ".dbg-drawer"));
    await moveTo("Right");
    await click(word("560", ".dbg-drawer"));
    await moveTo("Bottom");
    expect(size().height).toBe("200px");
    await moveTo("Left");
    expect(size().width).toBe("560px");
  });

  it("is kept for the next visit, over the app's default, and not where persistence is off", async () => {
    configureDebugsy({ persistKey: "app" });
    await show({ defaultMode: "full" });
    await moveTo("Left");
    expect(localStorage.getItem("app:panel")).toBe('{"edge":"left"}');
    await again({ defaultMode: "full", defaultEdge: "top" });
    expect(dock()).toBe("left");

    configureDebugsy({ persistKey: false });
    await again({ defaultMode: "full", defaultEdge: "top" });
    expect(dock()).toBe("top");
  });

  it("ignores a saved value that names no edge", async () => {
    configureDebugsy({ persistKey: "app" });
    localStorage.setItem("app:panel", '{"edge":"middle","layout":"side"}');
    await show({ defaultMode: "full" });
    expect(dock()).toBe("bottom");
  });
});

describe("R16: a narrow window", () => {
  it.each(["right", "left"] as const)("keeps the log on the %s within it", async (edge) => {
    windowSize(375, 812);
    await show({ defaultMode: "full", defaultEdge: edge, defaultWidth: 560 });
    expect(size().width).toBe(`${375 - 9 - RAIL_PX}px`);
    // Rail, resize edge and log together are the window's width
    expect(Number.parseFloat(size().width) + 9 + RAIL_PX).toBeLessThanOrEqual(375);
  });

  it("leaves what opens beside the rail no more than that room, in the tray as well", async () => {
    windowSize(375, 812);
    await show({ defaultMode: "tray", defaultEdge: "right" });
    vi.spyOn(word("Adv: dependency settings"), "getBoundingClientRect").mockReturnValue(new DOMRect(375 - RAIL_PX + 6, 300, 100, 22));
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(340);
    await click(word("Adv: dependency settings"));
    const { left, maxWidth } = find(".dbg-popover")!.style;
    expect(Number.parseFloat(left)).toBeGreaterThanOrEqual(8);
    expect(Number.parseFloat(left) + Number.parseFloat(maxWidth)).toBeLessThanOrEqual(375 - RAIL_PX + 6);
  });

  it("leaves out the page's scrollbar", async () => {
    windowSize(1280, 800);
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(385);
    await show({ defaultMode: "full", defaultEdge: "right" });
    expect(size().width).toBe(`${385 - 9 - RAIL_PX}px`);
  });
});

describe("R16: the stylesheet", () => {
  it("floats the log beyond the tray on every edge, so the panel's own box stays", () => {
    expect(UI_CSS).toContain(".dbg-extended{position:absolute;");
    for (const [edge, beyond] of [["bottom", "inset-block-end"], ["top", "inset-block-start"], ["right", "inset-inline-end"], ["left", "inset-inline-start"]]) {
      expect(UI_CSS).toContain(`[data-edge=${edge}]>.dbg-extended{${beyond}:100%`);
    }
  });

  it("unfolds what opens beside the tray into the page on every edge: at the top below the row, which stays", async () => {
    await show({ defaultMode: "tray", defaultEdge: "top", defaultModuleNav: "strip" });
    await press({ key: "ArrowUp" }, word(/^Auth, /, ".dbg-nav"));
    // First in the page's order on each edge. So at the bottom it is above the row, and at the top the rule turns the two
    const parts = [...find(".dbg-control")!.children];
    expect(parts.map((part) => [".dbg-module-strip", ".dbg-tray"].find((name) => part.matches(name)))).toEqual([".dbg-module-strip", ".dbg-tray"]);
    const css = loadedPlugin(BUILT_INS.find(({ id }) => id === "tray")!)!.css!;
    expect(css).toContain("[data-edge=top]>.dbg-control{display:flex;flex-direction:column-reverse}");
  });

  it.each([["bottom", "0 100%"], ["top", "0 -100%"], ["right", "100%"], ["left", "-100%"]])("slides in from the %s edge and out by it", (edge, away) => {
    expect(UI_CSS).toContain(`--in:dbg-${edge};--away:${away}}`);
    expect(UI_CSS).toContain(`@keyframes dbg-${edge}{from{translate:${away}}}`);
  });
});
