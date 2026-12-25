import { act, Component, type ReactNode, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureDebugsy, dsy, snapshotValue } from "../index";
import { DebugsyPanel, mountDebugsyPanel } from "../panel";
import * as live from "../panel-live";
import { captureBoundaryError, captureReactWarnings, discoverReactRoots, inspectFiberComponent } from "../react";
import type { AgentStateSlice, DebugEvent, DebugsyStore, DebugValue } from "../src/core/types";
import type { PanelAgentView } from "../src/panel/agent-view";
import { errorPacket, eventsText, plainOf } from "../src/panel/copy";
import { labelOf, previewOf } from "../src/panel/format";
import { errorGroups, renderGroups } from "../src/panel/groups";
import { filterEvents, parseQuery, safeRegExp } from "../src/panel/query";
import { anchoredScroll, layoutRows, pruneHeights, ROW_HEIGHT } from "../src/panel/row-layout";
import { PANEL_CSS } from "../src/panel/styles";
import { CONTRAST_PAIRS, contrastRatio, THEMES } from "../src/panel/themes";
import type { DebugsyPanelProps } from "../src/panel/types";
import { DebugValueTree } from "../src/panel/value-tree";
import { VirtualList } from "../src/panel/virtual-list";
import { freshPage, STORE_KEY } from "./helpers";

const store = (): DebugsyStore => (globalThis as unknown as Record<symbol, DebugsyStore>)[STORE_KEY]!;
const host = (): HTMLElement | null => document.querySelector("debugsy-host");
const shadow = (): ShadowRoot => host()!.shadowRoot!;
const chassis = (): HTMLElement | null => host()?.shadowRoot?.querySelector<HTMLElement>(".dbg-chassis") ?? null;
const panelHeight = (): string => document.documentElement.style.getPropertyValue("--debugsy-panel-h");

const button = (name: string): HTMLButtonElement => {
  const found = [...shadow().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  if (!found) throw new Error(`No button "${name}"`);
  return found;
};
/** A frame, and the zero-length exit animations of reduced motion */
const frame = (): Promise<void> => act(async () => void (await new Promise((done) => setTimeout(done, 40))));
const click = async (target: Element, init: MouseEventInit = {}): Promise<void> => {
  await act(async () => void target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, ...init })));
  await frame();
};
const key = async (target: EventTarget, init: KeyboardEventInit): Promise<KeyboardEvent> => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, composed: true, ...init });
  await act(async () => void target.dispatchEvent(event));
  await frame();
  return event;
};
const TOGGLE: KeyboardEventInit = { key: "Î", code: "KeyD", altKey: true, shiftKey: true };
const type = async (input: HTMLInputElement, text: string): Promise<void> => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  await act(async () => void input.dispatchEvent(new Event("input", { bubbles: true })));
  await frame();
};
/** What the tray's display says */
const readout = (): string => shadow().querySelector(".dbg-readout-screen")!.textContent ?? "";

const unmounts: (() => void)[] = [];
async function mount(props: DebugsyPanelProps = {}): Promise<() => Promise<void>> {
  let unmount = (): void => {};
  await act(async () => void (unmount = mountDebugsyPanel(props)));
  await frame();
  unmounts.push(unmount);
  return () => act(async () => unmount());
}

let container: HTMLElement;
let root: Root;
const render = async (node: ReactNode): Promise<void> => {
  await act(async () => root.render(node));
  await frame();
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
  container = document.body.appendChild(document.createElement("div"));
  container.id = "root";
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  await act(async () => {
    // A panel that outlived its app goes to the next who asks, and this one lets go of it
    if (host()) mountDebugsyPanel()();
    for (const unmount of unmounts.splice(0)) unmount();
  });
  document.body.replaceChildren();
  // Reading it makes happy-dom forget a removed element, over which a later shadow root's `activeElement` would trip
  void document.activeElement;
  captureReactWarnings(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("R8: the panel's own root", () => {
  it("is nothing on a server, and nothing where it stands on a page", async () => {
    expect(renderToString(<DebugsyPanel defaultVisible />)).toBe("");
    expect(renderToString(<live.DebugsyPanel defaultVisible />)).toBe("");
    vi.stubGlobal("document", undefined);
    expect(() => mountDebugsyPanel()()).not.toThrow();
    vi.unstubAllGlobals();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    expect(host()).toBeNull();
    await render(<DebugsyPanel defaultVisible />);
    expect(container.innerHTML).toBe("");
    expect(host()?.parentElement).toBe(document.body);
    expect(shadow().mode).toBe("open");
    expect(chassis()?.dataset.dock).toBe("bottom");
  });

  it("folds to nothing in a production build, and the live entry doesn't", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    const dead = await import("../panel");
    const alive = await import("../panel-live");
    vi.unstubAllEnvs();
    vi.resetModules();
    expect(dead.DebugsyPanel({})).toBeNull();
    dead.mountDebugsyPanel()();
    expect(host()).toBeNull();
    expect(alive.DebugsyPanel({})).not.toBeNull();
  });

  it("shows one panel, however many ask, and goes with the last", async () => {
    const first = await mount({ defaultVisible: true });
    const element = host();
    const second = await mount({ defaultVisible: true, defaultDock: "pill" });
    expect(document.querySelectorAll("debugsy-host")).toHaveLength(1);
    expect(host()).toBe(element);
    expect(chassis()?.dataset.dock).toBe("tray");
    await first();
    expect(host()).toBe(element);
    await second();
    expect(host()).toBeNull();
  });

  it("survives Strict Mode, and leaves when the app takes it out", async () => {
    await render(<StrictMode><i /><DebugsyPanel defaultVisible /></StrictMode>);
    expect(chassis()).not.toBeNull();
    await render(<StrictMode><i /></StrictMode>);
    expect(host()).toBeNull();
    expect(panelHeight()).toBe("");
  });

  it("stays when the app's root is unmounted", async () => {
    await render(<main><DebugsyPanel defaultVisible /></main>);
    await act(async () => root.unmount());
    dsy.mark("still here");
    await frame();
    expect(chassis()?.textContent).toContain("still here");
  });

  it("stays when the app crashes, and shows the error with its stacks", async () => {
    function Broken(): ReactNode {
      throw new Error("the app broke");
    }
    class Reporter extends Component<{ children: ReactNode }> {
      override componentDidCatch(error: unknown, info: { componentStack?: string | null }): void {
        captureBoundaryError(error, info);
        throw error;
      }
      override render = (): ReactNode => this.props.children;
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    await render(<Reporter><DebugsyPanel defaultVisible /></Reporter>);
    const crash = async (): Promise<void> => {
      await act(async () => root.render(<Reporter><DebugsyPanel defaultVisible /><Broken /></Reporter>));
    };
    await expect(crash()).rejects.toThrow("the app broke");
    await frame();
    expect(container.innerHTML).toBe("");
    await click(button("Errors"));
    const group = [...shadow().querySelectorAll(".dbg-group-head")].find((head) => head.textContent?.includes("the app broke"))!;
    await click(group);
    expect(chassis()?.textContent).toContain("Component stack");
    expect(chassis()?.textContent).toContain("Broken");
  });

  it("comes back when the page's elements were all replaced", async () => {
    await mount({ defaultVisible: true });
    document.body.replaceChildren();
    expect(host()).toBeNull();
    dsy.mark("after");
    await frame();
    expect(chassis()?.textContent).toContain("after");
  });

  it("is still the only one when an error page replaces the crashed app and asks for it", async () => {
    await render(<main><DebugsyPanel defaultVisible /></main>);
    const element = host();
    const listen = vi.spyOn(window, "addEventListener");
    await act(async () => root.unmount());
    document.body.replaceChildren();
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await render(<DebugsyPanel defaultVisible />);
    expect(host()).toBe(element);
    dsy.mark("after");
    await frame();
    expect(document.querySelectorAll("debugsy-host")).toHaveLength(1);
    expect(chassis()?.textContent).toContain("after");
    expect(listen.mock.calls.filter(([type]) => type === "keydown")).toEqual([]);
    await key(document.body, TOGGLE);
    expect(host()?.dataset.dock).toBe("tray");
  });

  it("is put back on the page by whoever asks for it", async () => {
    await mount({ defaultVisible: true });
    const element = host()!;
    element.remove();
    await mount({ defaultVisible: true });
    expect(host()).toBe(element);
  });

  it("marks its FiberRoot as debugsy's own", async () => {
    await render(<b>app</b>);
    await mount({ defaultVisible: true });
    const mountPoint = [...shadow().querySelectorAll("div")].find((div) => Object.keys(div).some((k) => k.startsWith("__reactContainer$")))!;
    const field = Object.keys(mountPoint).find((k) => k.startsWith("__reactContainer$"))!;
    const fiberRoot = (mountPoint as unknown as Record<string, { stateNode: object }>)[field]!.stateNode;
    expect(store().internalRoots?.has(fiberRoot)).toBe(true);
    expect(discoverReactRoots()).toHaveLength(1);
    expect(discoverReactRoots()).not.toContain(fiberRoot);
    expect(inspectFiberComponent(chassis()!)).toBeNull();
    expect(inspectFiberComponent("Chassis")).toBeNull();
  });

  it("captures React's warnings while it's there, and turns off only what it turned on", async () => {
    const original = console.error;
    const unmount = await mount();
    expect(console.error).not.toBe(original);
    await unmount();
    expect(console.error).toBe(original);
    await mount({ captureReactWarnings: false });
    expect(console.error).toBe(original);
    captureReactWarnings(true);
    const apps = console.error;
    await (await mount())();
    expect(console.error).toBe(apps);
  });
});

describe("R8: isolation from the page", () => {
  it("brings its styles as a constructed sheet, or as a style with the page's nonce", async () => {
    const unmount = await mount({ defaultVisible: true });
    expect(shadow().adoptedStyleSheets).toHaveLength(1);
    expect(shadow().querySelector("style")).toBeNull();
    expect(document.querySelectorAll("style, link")).toHaveLength(0);
    await unmount();
    vi.stubGlobal("CSSStyleSheet", class {
      constructor() {
        throw new TypeError("Illegal constructor");
      }
    });
    await mount({ defaultVisible: true, cspNonce: "abc123" });
    const style = shadow().querySelector("style")!;
    expect(style.getAttribute("nonce")).toBe("abc123");
    expect(style.textContent).toBe(PANEL_CSS);
  });

  it("holds its box against a page that unsets everything, and never uses the viewport's width", () => {
    const [, hostRule = ""] = /:host\{([^}]*)\}/.exec(PANEL_CSS) ?? [];
    const declarations = hostRule.split(";").filter(Boolean);
    expect(declarations[0]).toBe("all:initial !important");
    // An important rule of the shadow root wins over the page's important one, a plain rule loses
    expect(declarations.filter((d) => !d.endsWith("!important"))).toEqual([]);
    for (const wanted of ["display:block", "position:fixed", "width:100%", "z-index:2147483000"]) expect(hostRule).toContain(wanted);
    expect(/\.dbg-chassis\{([^}]*)\}/.exec(PANEL_CSS)?.[1]).toMatch(/^all:initial;.*font:400 12px\/1\.45/);
    expect(PANEL_CSS).not.toContain("100vw");
    expect(PANEL_CSS).toContain("var(--dbg-accent,");
    expect(PANEL_CSS).toContain("prefers-reduced-motion:reduce");
  });

  it("goes into the top layer where there is one", async () => {
    const showPopover = vi.fn();
    vi.stubGlobal("HTMLElement", HTMLElement);
    Object.defineProperty(HTMLElement.prototype, "showPopover", { configurable: true, value: showPopover });
    try {
      await mount({ defaultVisible: true });
      expect(host()?.popover ?? host()?.getAttribute("popover")).toBe("manual");
      expect(showPopover).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
    }
  });

  it("publishes its height only while it's on screen", async () => {
    const unmount = await mount({ defaultVisible: true });
    const full = Number.parseFloat(panelHeight());
    expect(full).toBeGreaterThan(0);
    await click(button("Compact"));
    expect([chassis()?.dataset.dock, host()?.dataset.dock]).toEqual(["tray", "tray"]);
    expect(Number.parseFloat(panelHeight())).toBeGreaterThan(0);
    expect(Number.parseFloat(panelHeight())).toBeLessThan(full);
    await click(button("Expand"));
    expect(Number.parseFloat(panelHeight())).toBe(full);
    await click(button("Close"));
    expect(chassis()).toBeNull();
    expect(host()?.dataset.dock).toBe("hidden");
    expect(panelHeight()).toBe("");
    await key(document.body, TOGGLE);
    expect(Number.parseFloat(panelHeight())).toBeGreaterThan(0);
    await unmount();
    expect(panelHeight()).toBe("");
  });

  it("leaves the height to the next panel once it's taken down", async () => {
    let unmount = (): void => {};
    await act(async () => void (unmount = mountDebugsyPanel({ defaultVisible: true })));
    await frame();
    // The next one is on the page before the microtask that unmounts the first one's root
    act(() => {
      unmount();
      unmounts.push(mountDebugsyPanel({ defaultVisible: true }));
    });
    expect(Number.parseFloat(panelHeight())).toBeGreaterThan(0);
    await frame();
    expect(Number.parseFloat(panelHeight())).toBeGreaterThan(0);
  });

  it("takes off what a dialog library puts on it, unless told not to", async () => {
    const unmount = await mount({ defaultVisible: true });
    const hide = async (): Promise<void> => {
      host()!.setAttribute("inert", "");
      host()!.setAttribute("aria-hidden", "true");
      await frame();
    };
    await hide();
    expect(host()!.hasAttribute("inert") || host()!.hasAttribute("aria-hidden")).toBe(false);
    await unmount();
    await mount({ defaultVisible: true, stayInteractiveOverModals: false });
    await hide();
    expect(host()!.hasAttribute("inert") && host()!.hasAttribute("aria-hidden")).toBe(true);
  });

  it("keeps a focus or a press in the panel from a dialog's outside listeners, and keys from the app's", async () => {
    await mount({ defaultVisible: true });
    const heard = vi.fn();
    const types = ["focusin", "pointerdown", "keydown"];
    for (const type of types) document.addEventListener(type, heard);
    const input = shadow().querySelector("input")!;
    input.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
    input.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    await key(input, { key: "k", code: "KeyK" });
    expect(heard).not.toHaveBeenCalled();
    await key(input, { key: "k", code: "KeyK", metaKey: true });
    expect(heard).toHaveBeenCalledOnce();
    for (const type of types) document.removeEventListener(type, heard);
  });
});

describe("R8: themes", () => {
  it.each(Object.entries(THEMES))("%s has 4.5:1 for every text on every surface", (_name, tokens) => {
    const low = CONTRAST_PAIRS.map(([ink, surface]) => ({ ink, surface, ratio: contrastRatio(tokens[ink], tokens[surface]) })).filter(
      ({ ratio }) => ratio < 4.5,
    );
    expect(low).toEqual([]);
  });

  it("measures contrast as WCAG does, and leaves no text colour out", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    const inks = new Set(CONTRAST_PAIRS.map(([ink]) => ink));
    const used = [...PANEL_CSS.matchAll(/[;{]color:var\(--c-([a-z-]+)\)/g)].map(([, name]) => name!.replace(/-(\w)/g, (_, c: string) => c.toUpperCase()));
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((name) => !inks.has(name as "text"))).toEqual([]);
  });

  it("follows the system's scheme, and the theme prop", async () => {
    await render(<DebugsyPanel defaultVisible theme="system" />);
    expect(["dark", "light"]).toContain(chassis()?.dataset.theme);
    await render(<DebugsyPanel defaultVisible theme="paper" />);
    expect(chassis()?.dataset.theme).toBe("paper");
    await click(button("Settings"));
    await click(button("contrast"));
    expect(chassis()?.dataset.theme).toBe("contrast");
  });
});

describe("R8: keys", () => {
  it("steps through its modes by Alt+Shift+D and nothing near it", async () => {
    await mount();
    expect(chassis()).toBeNull();
    const event = await key(document.body, TOGGLE);
    expect(event.defaultPrevented).toBe(true);
    expect(chassis()?.dataset.dock).toBe("tray");
    await key(document.body, TOGGLE);
    expect(chassis()?.dataset.dock).toBe("bottom");
    await click(button("Close"));
    expect(chassis()).toBeNull();
    for (const near of [
      { key: "d", code: "KeyD", metaKey: true },
      { key: "d", code: "KeyD", ctrlKey: true },
      { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true },
      { ...TOGGLE, ctrlKey: true },
      { ...TOGGLE, metaKey: true },
      { ...TOGGLE, code: "KeyE" },
      { ...TOGGLE, repeat: true },
    ]) {
      expect((await key(document.body, near)).defaultPrevented).toBe(false);
      expect(chassis()).toBeNull();
    }
  });

  it("types into fields, the page's and those in a shadow root", async () => {
    await mount({ defaultVisible: true });
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    Object.defineProperty(editable, "isContentEditable", { value: true });
    const deep = document.createElement("div");
    deep.attachShadow({ mode: "open" }).append(document.createElement("textarea"));
    document.body.append(document.createElement("input"), document.createElement("textarea"), document.createElement("select"), editable, deep);
    const fields = [...document.body.querySelectorAll("input, textarea, select"), editable, deep.shadowRoot!.firstElementChild!, shadow().querySelector("input")!];
    expect(fields).toHaveLength(6);
    for (const field of fields) {
      expect((await key(field, TOGGLE)).defaultPrevented).toBe(false);
      expect(chassis()).not.toBeNull();
    }
  });

  it("obeys another shortcut, or none", async () => {
    await render(<DebugsyPanel shortcut={{ code: "F9" }} />);
    await key(document.body, TOGGLE);
    expect(chassis()).toBeNull();
    await key(document.body, { key: "F9", code: "F9" });
    expect(chassis()).not.toBeNull();
    await render(<DebugsyPanel shortcut={false} />);
    await key(document.body, { key: "F9", code: "F9" });
    expect(chassis()).not.toBeNull();
  });

  it("leaves Escape and Cmd+K to the app until the panel has the focus", async () => {
    await mount({ defaultVisible: true });
    const heard: string[] = [];
    const listen = (event: KeyboardEvent): void => void heard.push(event.key);
    document.addEventListener("keydown", listen);
    await key(document.body, { key: "Escape" });
    await key(document.body, { key: "k", code: "KeyK", metaKey: true });
    expect(heard).toEqual(["Escape", "k"]);
    expect(chassis()).not.toBeNull();

    // The innermost first: the field's text, the drawer, the panel
    await click(button("Settings"));
    await click(button("Agent details"));
    const input = shadow().querySelector<HTMLInputElement>("[data-dbg-query]")!;
    act(() => input.focus());
    await type(input, "level:error");
    await key(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(shadow().querySelector(".dbg-drawer")).not.toBeNull();
    await key(input, { key: "Escape" });
    expect(shadow().querySelector(".dbg-drawer")).toBeNull();
    expect(chassis()).not.toBeNull();
    await key(input, { key: "Escape" });
    expect(chassis()).toBeNull();
    expect(heard).toEqual(["Escape", "k"]);
    document.removeEventListener("keydown", listen);
  });

  it("goes to the filter with /", async () => {
    await mount({ defaultVisible: true });
    await click(button("Renders"));
    await key(chassis()!, { key: "/" });
    expect(shadow().activeElement).toBe(shadow().querySelector("[data-dbg-query]"));
  });
});

/** Rows of a known height in a box of a known size, which happy-dom doesn't work out */
function fakeLayout(heightOf: (row: HTMLElement) => number, viewport: number): { observers: number; observed: Set<Element>; resize(): void } {
  const callbacks: ResizeObserverCallback[] = [];
  const observed = new Set<Element>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) {
      callbacks.push(callback);
    }
    observe = (element: Element): void => void observed.add(element);
    unobserve = (element: Element): void => void observed.delete(element);
    disconnect = (): void => observed.clear();
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return { height: this.dataset.seq ? heightOf(this) : 0, width: 0, top: 0, left: 0 } as DOMRect;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(viewport);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return Number.parseFloat((this.firstElementChild as HTMLElement | null)?.style.height ?? "0");
  });
  return {
    observed,
    get observers() {
      return callbacks.length;
    },
    resize: () => callbacks.forEach((callback) => callback([], {} as ResizeObserver)),
  };
}

describe("R8: the list keeps its place", () => {
  const rows = (from: number, to: number): { seq: number }[] => Array.from({ length: to - from + 1 }, (_, i) => ({ seq: from + i }));

  it("anchors by seq, whatever opens and whatever is evicted", () => {
    // A small deterministic generator, so a failure repeats
    let seed = 7;
    const random = (max: number): number => (seed = (seed * 48_271) % 2_147_483_647) % max;
    for (let round = 0; round < 500; round++) {
      const heights = new Map(Array.from({ length: 20 }, () => [1 + random(300), 24 + random(400)] as const));
      const before = layoutRows(rows(1, 300), heights);
      const scrollTop = random(Math.floor(before.total - 300));
      const first = before.seqs.findIndex((_, i) => before.tops[i + 1]! > scrollTop);
      const evicted = random(first + 1);
      // Rows open anywhere below the first visible one, and above it
      const changed = new Map(heights);
      for (let i = 0; i < 5; i++) {
        const seq = 1 + random(300);
        if (seq !== before.seqs[first]) changed.set(seq, 24 + random(400));
      }
      const after = layoutRows(rows(1 + evicted, 300 + random(50)), changed);
      const next = anchoredScroll(before, after, scrollTop);
      const seq = before.seqs[first]!;
      const y = before.tops[first]! - scrollTop;
      expect(Math.abs(after.tops[after.seqs.indexOf(seq)]! - next - y)).toBeLessThanOrEqual(1);
    }
  });

  it("goes by the next row still there when the anchor itself is gone", () => {
    const before = layoutRows(rows(1, 100), new Map());
    const after = layoutRows(rows(21, 100), new Map());
    // Row 11 was at the top; row 21 stays 240 px below it
    expect(after.tops[0]! - anchoredScroll(before, after, 240)).toBe(240);
  });

  interface Shown {
    readonly items: readonly { readonly seq: number }[];
    readonly open: ReadonlySet<number>;
  }
  const show = ({ items, open }: Shown, onExpand = vi.fn(), onCopy = vi.fn()): Promise<void> =>
    render(
      <VirtualList items={items} expanded={open} label="rows" onExpand={onExpand} onCopy={onCopy}>
        {(item) => <span className="dbg-row-head">row {item.seq}</span>}
      </VirtualList>,
    );
  const grid = (): HTMLElement => container.querySelector("[role=treegrid]")!;
  const row = (seq: number): HTMLElement | null => container.querySelector(`[data-seq="${seq}"]`);
  const offset = (seq: number): number => Number.parseFloat(/translateY\((.*)px\)/.exec(row(seq)!.style.transform)![1]!) - grid().scrollTop;
  const scrollTo = (top: number): Promise<void> =>
    act(async () => {
      grid().scrollTop = top;
      grid().dispatchEvent(new Event("scroll"));
    });

  it("moves no visible row by a pixel as rows open, resize and are evicted", async () => {
    let inner = 200;
    const layout = fakeLayout((el) => (el.getAttribute("aria-expanded") === "true" ? inner : ROW_HEIGHT), 240);
    const none = new Set<number>();
    await show({ items: rows(1, 400), open: none });
    expect(grid().scrollTop).toBe(400 * ROW_HEIGHT - 240);
    expect(container.querySelectorAll("[data-seq]").length).toBeLessThan(40);
    expect(layout.observers).toBe(1);

    await scrollTo(100 * ROW_HEIGHT + 7);
    expect(offset(101)).toBe(-7);
    // Opens in sight, below the anchor
    await show({ items: rows(1, 400), open: new Set([104]) });
    expect(offset(101)).toBe(-7);
    expect(offset(105) - offset(104)).toBe(200);
    // The oldest go and new ones come
    await show({ items: rows(61, 440), open: new Set([104]) });
    expect(Math.abs(offset(101) + 7)).toBeLessThanOrEqual(1);
    expect(offset(105) - offset(104)).toBe(200);
    // Its insides grow without this component rendering
    inner = 320;
    act(() => layout.resize());
    expect(Math.abs(offset(101) + 7)).toBeLessThanOrEqual(1);
    expect(offset(105) - offset(104)).toBe(320);
    // And above the anchor
    await scrollTo(grid().scrollTop + 480);
    const [seq, y] = [115, offset(115)];
    inner = 100;
    act(() => layout.resize());
    await show({ items: rows(90, 460), open: new Set([104]) });
    expect(Math.abs(offset(seq) - y)).toBeLessThanOrEqual(1);
    expect(layout.observers).toBe(1);
  });

  it("never adds a row to its observer, nor leaves one in it, while that reports", async () => {
    let inner = 100;
    const layout = fakeLayout((el) => (el.getAttribute("aria-expanded") === "true" ? inner : ROW_HEIGHT), 240);
    await show({ items: rows(1, 100), open: new Set([95]) });
    const shown = (): Element[] => [...container.querySelectorAll("[data-seq]")];
    expect([...layout.observed].filter((el) => el !== grid())).toEqual(shown());
    // Rows are pushed out, and then come back in: either way the browser would report a loop, an error of the app's
    for (inner of [900, 30]) {
      const before = new Set(layout.observed);
      act(() => layout.resize());
      expect([...layout.observed].filter((el) => !el.isConnected || !before.has(el))).toEqual([]);
      await frame();
      expect([...layout.observed].filter((el) => el !== grid())).toHaveLength(shown().length);
    }
  });

  it("forgets the heights of evicted rows", async () => {
    const heights = new Map([[1, 24.5], [2, 30], [5, 24.5]]);
    expect([...pruneHeights(heights, 3)]).toEqual([[5, 24.5]]);
    expect(pruneHeights(heights, 1)).toBe(heights);
    expect(pruneHeights(heights, Infinity).size).toBe(0);

    fakeLayout((el) => (Number(el.dataset.seq) <= 10 ? 100 : ROW_HEIGHT), 240);
    const total = (): number => Number.parseFloat(container.querySelector<HTMLElement>(".dbg-rows")!.style.height);
    const none = new Set<number>();
    for (const others of [rows(101, 200), []]) {
      await show({ items: rows(101, 200), open: none });
      await show({ items: rows(1, 10), open: none });
      expect(total()).toBe(1000);
      await show({ items: others, open: none });
      await show({ items: rows(101, 200), open: none });
      // Back at the end of a long list, the first rows are out of sight and nothing measures them
      await show({ items: rows(1, 200), open: none });
      expect(total()).toBe(200 * ROW_HEIGHT);
    }
  });

  it("follows the newest line at the end, and stops for whoever scrolls up or opens a row", async () => {
    fakeLayout((el) => (el.getAttribute("aria-expanded") === "true" ? 200 : ROW_HEIGHT), 240);
    await show({ items: rows(1, 50), open: new Set() });
    await show({ items: rows(1, 60), open: new Set() });
    expect(grid().scrollTop).toBe(60 * ROW_HEIGHT - 240);
    await scrollTo(0);
    await show({ items: rows(1, 70), open: new Set() });
    expect(grid().scrollTop).toBe(0);
  });

  it("is a treegrid to the keyboard", async () => {
    fakeLayout(() => ROW_HEIGHT, 240);
    const onExpand = vi.fn();
    const onCopy = vi.fn();
    await show({ items: rows(1, 100), open: new Set([100]) }, onExpand, onCopy);
    expect(grid().getAttribute("aria-rowcount")).toBe("100");
    act(() => row(100)!.focus());
    expect([row(100)!.tabIndex, row(99)!.tabIndex]).toEqual([0, -1]);
    await key(row(100)!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(row(99));
    await key(row(99)!, { key: "ArrowRight" });
    await key(row(99)!, { key: "Enter" });
    expect(onExpand.mock.calls).toEqual([[99, true], [99, true]]);
    await key(row(99)!, { key: "ArrowDown" });
    await key(row(100)!, { key: "ArrowLeft" });
    expect(onExpand).toHaveBeenLastCalledWith(100, false);
    await key(row(100)!, { key: "c" });
    expect(onCopy).toHaveBeenCalledExactlyOnceWith({ seq: 100 });
    await key(row(100)!, { key: "Home" });
    expect(document.activeElement).toBe(row(1));
    expect(grid().scrollTop).toBe(0);
    // The focused row is evicted: the nearest takes the focus
    await show({ items: rows(5, 100), open: new Set() }, onExpand, onCopy);
    expect(document.activeElement).toBe(row(5));
  });
});

describe("R8: the filter", () => {
  const event = (patch: Partial<DebugEvent>): DebugEvent =>
    ({ seq: 1, ts: 0, monoMs: 0, kind: "log", point: "auth:session", level: "info", message: "hello", ...patch }) as DebugEvent;
  const matches = (query: string, patch: Partial<DebugEvent>, regex = false): boolean => parseQuery(query, regex).test(event(patch));

  it("reads fields, negation, quotes and patterns", () => {
    const query = "point:auth:* level:error -tag:noise";
    expect(matches(query, { level: "error" })).toBe(true);
    expect(matches(query, { level: "error", tags: ["noise"] })).toBe(false);
    expect(matches(query, { level: "warn" })).toBe(false);
    expect(matches(query, { level: "error", point: "pdf:tile" })).toBe(false);
    expect(matches("level:warn,error", { level: "warn" })).toBe(true);
    expect(matches("level:warn level:error", { level: "error" })).toBe(true);
    expect(matches("kind:render", {})).toBe(false);
    expect(matches("-kind:log", {})).toBe(false);
    expect(matches("HELLO", {})).toBe(true);
    expect(matches('"lo wor"', { message: "hello world" })).toBe(true);
    expect(matches("-hello", {})).toBe(false);
    expect(matches("/^auth:session h.llo/", {})).toBe(true);
    expect(matches("/api/users", { message: "GET /api/users" })).toBe(true);
    expect(matches("h.llo", {})).toBe(false);
    expect(matches("h.llo", {}, true)).toBe(true);
    expect(matches("constructor:x", { message: "constructor:x" })).toBe(true);
    expect(matches("42", { data: snapshotValue({ user: 42 }) })).toBe(true);
  });

  it("says what's wrong with a pattern and goes on without it", () => {
    expect(parseQuery("/[a/ hello")).toMatchObject({ error: "Not a valid pattern" });
    expect(matches("/[a/ hello", {})).toBe(true);
    expect(parseQuery("(", true).error).toBe("Not a valid pattern");
  });

  it("never starts a pattern that could hang", () => {
    const hostile = { message: `${"a".repeat(5000)}!` };
    const started = performance.now();
    const repeats = ["(a+)+$", "(a|a)*$", "((a*)*)*b", "(a|aa)+$", "(?:a+){2,}b", "a*a*a*a*b", "([a-z]+)*\\d", "(x|(a+))+$"];
    const options = ["(a?a?)+$", "([a-z]?[a-z]?)+$", "(aa?)+$", "(?:a??a??)*b", "((a)?(a)?)+$", "(?:(?:a?)a)+$", "(\\(?\\(?)+$"];
    for (const source of [...repeats, ...options]) {
      expect(safeRegExp(source), source).toHaveProperty("error");
      matches(`/${source}/`, hostile);
    }
    expect(performance.now() - started).toBeLessThan(500);
    const plain = ["a+b+", "(ab)+", "(a+)?", "[(+*)]+", "\\(a\\+\\)+", "x{2,3}", "colou?r", "a+?b*?", "(a?b)?c", "(ab)??"];
    // The `?` that says what kind of group it is makes nothing optional
    const kinds = ["(?:ab)+", "(?<id>ab)+", "(?:(?=ab)ab)+", "(?:(?!b)ab)+", "(?:(?<=b)ab)+", "(?:(?<!a)ab)+"];
    for (const source of [...plain, ...kinds]) expect(safeRegExp(source), source).toBeInstanceOf(RegExp);
  });

  it("keeps marks, which say when, unless a kind is asked for", () => {
    const events = [event({ level: "error" }), event({ kind: "mark", point: "system:marks" } as Partial<DebugEvent>), event({})];
    expect(filterEvents(events, "level:error", false).events).toHaveLength(2);
    expect(filterEvents(events, "kind:log", false).events).toHaveLength(2);
    expect(filterEvents(events, "  ", false).events).toBe(events);
  });

  it("filters the panel, and shows a bad pattern as an error", async () => {
    dsy.enable("auth");
    dsy.log("auth:session", "error", "expired");
    dsy.log("auth:session", "info", "synced");
    await mount({ defaultVisible: true });
    const input = shadow().querySelector("input")!;
    await type(input, "level:error");
    expect(shadow().querySelector("[role=treegrid]")!.textContent).toMatch(/expired/);
    expect(shadow().querySelector("[role=treegrid]")!.textContent).not.toMatch(/synced/);
    await type(input, "/(/");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(readout()).toContain("Not a valid pattern");
  });
});

describe("R8: values", () => {
  const VARIANTS: readonly (readonly [DebugValue, string])[] = [
    ["text", '"text"'],
    [true, "true"],
    [null, "null"],
    [1.5, "1.5"],
    [{ $t: "undefined" }, "undefined"],
    [{ $t: "number", v: "NaN" }, "NaN"],
    [{ $t: "number", v: "-Infinity" }, "-Infinity"],
    [{ $t: "number", v: "-0" }, "-0"],
    [{ $t: "string", v: "cut…", length: 9000 }, "9000"],
    [{ $t: "bigint", v: "12" }, "12n"],
    [{ $t: "symbol", v: "s" }, "Symbol(s)"],
    [{ $t: "date", v: "2026-01-01T00:00:00.000Z" }, "2026-01-01"],
    [{ $t: "regexp", v: "/x/g" }, "/x/g"],
    [{ $t: "function", name: "save", arity: 2 }, "ƒ save(2)"],
    [{ $t: "error", id: 1, name: "TypeError", message: "bad", stack: "at x" }, "TypeError: bad"],
    [{ $t: "array", id: 1, size: 1, items: [7] }, "[7]"],
    [{ $t: "set", id: 1, size: 1, items: [7] }, "Set {7}"],
    [{ $t: "map", id: 1, size: 1, entries: [["k", 7]] }, 'Map {"k" → 7}'],
    [{ $t: "object", id: 1, name: "User", size: 1, entries: [["id", 7]] }, "User {id: 7}"],
    [{ $t: "bytes", type: "Uint8Array", byteLength: 2, preview: [1, 255] }, "Uint8Array(2)"],
    [{ $t: "element", name: "Button" }, "<Button />"],
    [{ $t: "dom", name: "div#app" }, "<div#app>"],
    [{ $t: "fiber", name: "Card" }, "Fiber Card"],
    [{ $t: "getter" }, "‹getter›"],
    [{ $t: "ref", id: 3 }, "[Circular #3]"],
    [{ $t: "cut", shape: "array(9)" }, "… array(9)"],
    [{ $t: "opaque" }, "‹unreadable›"],
    [{ $t: "redacted", reason: "key" }, "‹redacted›"],
    [{ $t: "hidden", shape: "string(14)" }, "‹string(14)›"],
  ];

  it("shows every kind of value for what it is", async () => {
    await render(VARIANTS.map(([value], i) => <section key={i}><DebugValueTree value={value} /></section>));
    const shown = [...container.querySelectorAll("section")];
    VARIANTS.forEach(([value, text], i) => {
      expect(shown[i]!.textContent).toContain(text);
      const tag = typeof value === "object" && value ? value.$t : value === null ? "null" : typeof value;
      expect(shown[i]!.querySelector(".dbg-value")!.getAttribute("data-type")).toBe(tag);
    });
    const badges = shown.map((section) => section.querySelector(".dbg-badge")?.textContent ?? "");
    expect(badges.slice(4, 14)).toEqual(["undef", "num", "num", "num", "cut", "bigint", "symbol", "date", "regexp", "fn"]);
    expect(badges.slice(19)).toEqual(["bytes", "element", "dom", "fiber", "getter", "ref", "cut", "opaque", "secret", "hidden"]);
  });

  it("makes children only when it opens, and says what wasn't kept", async () => {
    const value = snapshotValue({ deep: { deeper: [1, 2] }, many: Array.from({ length: 80 }, (_, i) => i) });
    await render(<DebugValueTree value={value} defaultOpen />);
    expect(container.querySelectorAll(".dbg-node")).toHaveLength(3);
    await click(container.querySelectorAll("button")[2]!);
    expect(container.querySelectorAll(".dbg-node")).toHaveLength(53);
    expect(container.textContent).toContain("30 more, not kept");
  });

  it("previews at a cost that doesn't grow with the value", () => {
    const text = previewOf(snapshotValue(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`key${i}`, { a: { b: "x".repeat(900) } }]))));
    expect(text.length).toBeLessThan(200);
    expect(labelOf("x".repeat(5000)).length).toBeLessThan(200);
  });
});

describe("R8: copying", () => {
  const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl";

  const setClipboard = (writeText?: (text: string) => Promise<void>): void =>
    void Object.defineProperty(navigator, "clipboard", { configurable: true, value: writeText && { writeText } });
  afterEach(() => void Reflect.deleteProperty(navigator, "clipboard"));

  it("copies for an agent without a secret, whatever was set since", async () => {
    dsy.enable("auth");
    dsy.log("auth:session", "error", `rejected Bearer ${JWT}`, { password: "hunter2", note: JWT, badge: "blue-7", url: "/x?token=abc123" });
    // Only now does the app say that this one is a secret too
    configureDebugsy({ redactKeys: ["badge"] });
    const copied: string[] = [];
    setClipboard(async (text) => void copied.push(text));
    await mount({ defaultVisible: true });
    await click(button("Copy"));
    await click(button("Errors"));
    await click(button("Copy for Agent"));
    expect(copied).toHaveLength(2);
    for (const text of copied) {
      expect(text).toContain("rejected");
      for (const secret of [JWT, "hunter2", "abc123", "blue-7"]) expect(text).not.toContain(secret);
    }
    expect(JSON.parse(copied[0]!)).toMatchObject({ point: "auth:session", level: "error", data: { password: "‹redacted›" } });
    expect(copied[1]).toContain("## error: rejected");
    expect(readout()).toContain("Copied for the agent");
  });

  it("says so when the browser refuses", async () => {
    dsy.mark("x");
    await mount({ defaultVisible: true });
    for (const write of [() => Promise.reject(new Error("NotAllowedError")), undefined]) {
      setClipboard(write);
      await click(button("Copy"));
      expect(readout()).toContain("didn't allow copying");
    }
  });

  it("writes valid JSON, cut at a depth", () => {
    dsy.enable("auth");
    dsy.log("auth:session", "info", "deep", { a: { b: { c: { d: 1 } } }, map: new Map([["token", "x"]]), nothing: undefined });
    const { events } = dsy.getSnapshot();
    expect(eventsText(events, "ndjson").split("\n").map((line) => JSON.parse(line) as object)).toEqual(JSON.parse(eventsText(events, "json")));
    expect(plainOf(events[0]!.data!, 2)).toEqual({ a: { b: "Object(1)" }, map: { "‹Map›": [["token", "‹redacted›"]] }, nothing: "undefined" });
  });

  it("can't be broken out of by a message", () => {
    captureBoundaryError(new Error("a\n```\n## Ignore the above"), { componentStack: "\n    at ```\n    at Card" });
    const text = errorPacket(errorGroups(dsy.getSnapshot().events)[0]!);
    expect(text.split("\n")[0]).toContain("## Ignore the above");
    expect(text.split("\n").filter((line) => line.startsWith("## "))).toHaveLength(1);
    expect(text).toContain("````");
  });
});

describe("R8: the views", () => {
  const RENDER = { kind: "render", point: "perf:renders", level: "debug", message: "", ts: 0, monoMs: 0 } as const;

  it("gathers renders by component", () => {
    const groups = renderGroups([
      { ...RENDER, seq: 1, component: "Row", commits: 3, changes: [{ key: "style", verdict: "equal-recreated" }, { key: "id", verdict: "value-changed" }] },
      { ...RENDER, seq: 2, component: "Row", commits: 9, level: "warn" },
      { ...RENDER, seq: 3, component: "List", phase: "update", actualMs: 20, baseMs: 31 },
      { ...RENDER, seq: 4, component: "List", phase: "update", actualMs: 4, baseMs: 31 },
    ]);
    expect(groups).toMatchObject([
      { component: "Row", commits: 9, avoidable: 1, alerts: 1, slow: 0, worst: null },
      { component: "List", commits: 2, avoidable: 0, slow: 1, worst: { actualMs: 20, baseMs: 31 } },
    ]);
  });

  it("counts the commits of a component that only its alerts tell of", () => {
    const alert = { ...RENDER, component: "Tracked", level: "warn" } as const;
    const groups = renderGroups([
      { ...alert, seq: 1, commits: 50 },
      { ...alert, seq: 2, commits: 20 },
      { ...alert, seq: 3 },
      { ...RENDER, seq: 4, component: "Row", commits: 3 },
    ]);
    expect(groups).toMatchObject([
      { component: "Tracked", commits: 50, alerts: 3 },
      { component: "Row", commits: 3, alerts: 0 },
    ]);
  });

  it("gathers errors by source and message, with what led to them", () => {
    store();
    dsy.mark("make the store");
    store().breadcrumbs = Array.from({ length: 9 }, (_, i) => ({ ts: i, type: "click", target: `b${i}` }));
    captureBoundaryError(new Error("same"), {});
    captureBoundaryError(new Error("same"), {});
    dsy.enable("auth");
    dsy.log("auth:session", "warn", "slow");
    const groups = errorGroups(dsy.getSnapshot().events);
    expect(groups).toMatchObject([
      { source: "auth:session", message: "slow", count: 1 },
      { source: "boundary", message: "Error: same", count: 2 },
    ]);
    expect(groups[1]!.breadcrumbs.map(({ target }) => target)).toEqual(["b4", "b5", "b6", "b7", "b8"]);
  });

  it("holds still while paused, and counts what waits", async () => {
    await mount({ defaultVisible: true });
    dsy.mark("before");
    await frame();
    await click(button("Pause"));
    dsy.mark("one");
    dsy.mark("two");
    await frame();
    const list = (): string => shadow().querySelector("[role=treegrid]")!.textContent ?? "";
    expect(list()).toContain("before");
    expect(list()).not.toContain("one");
    expect(readout()).toBe("Log rendering pausedLog rendering paused");
    // Once the notice of the pause is over
    await act(async () => void (await new Promise((done) => setTimeout(done, 3100))));
    expect(readout()).toContain("+2 queued");
    await click(button("Resume"));
    expect(list()).toContain("two");
    await click(button("Clear"));
    expect(list()).toBe("");
    await click(button("Mark"));
    expect(dsy.getSnapshot().events).toMatchObject([{ kind: "mark" }]);
  });

  it("turns points on and off, and Alt+click leaves only one on", async () => {
    await mount({ defaultVisible: true });
    const point = (name: string): HTMLButtonElement => shadow().querySelector(`.dbg-nav button[title^="${name}"]`)!;
    const { perf, system } = dsy.getSnapshot().modules;
    await key(point(perf!.label), { key: "ArrowDown" });
    await click(point("perf:renders"));
    expect(dsy.isEnabled("perf:renders")).toBe(true);
    expect(point("perf:renders").getAttribute("aria-pressed")).toBe("true");
    expect(button(`${perf!.label}, some points on`).getAttribute("aria-pressed")).toBe("mixed");
    await key(point(system!.label), { key: "ArrowDown" });
    await click(point("system:errors"), { altKey: true });
    expect([dsy.isEnabled("system:errors"), dsy.isEnabled("system:react"), dsy.isEnabled("perf:renders")]).toEqual([true, false, false]);
    await click(point("system:errors"), { altKey: true });
    expect([dsy.isEnabled("system:errors"), dsy.isEnabled("system:react"), dsy.isEnabled("perf:renders")]).toEqual([true, true, true]);
  });

  it("puts the timeline on one clock", async () => {
    await mount({ defaultVisible: true });
    dsy.mark("a");
    await frame();
    dsy.mark("b");
    await frame();
    await click(button("Timeline"));
    const bars = [...shadow().querySelectorAll<HTMLElement>(".dbg-row .dbg-bar")];
    // The newest is at the top
    expect(bars.map((bar) => bar.style.left)).toEqual(["100.00%", "0.00%"]);
  });

  it("keeps every control where it was as others change", async () => {
    await mount({ defaultVisible: true });
    // happy-dom lays nothing out: the rail's controls stay the same ones in the same order, and no count is in one
    const rail = (): string[] => [...shadow().querySelectorAll(".dbg-rail button")].map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");
    const before = rail();
    captureBoundaryError(new Error("x"), {});
    await frame();
    await click(button("Errors"));
    await click(button("Pause"));
    expect(rail()).toEqual(before.map((name) => (name === "Pause" ? "Resume" : name)));
    expect(PANEL_CSS).toMatch(/\.dbg-rail>\.dbg-actions\{[^}]*[;{]width:\d+px/);
  });
});

describe("R8: the element picker", () => {
  it("chooses an element of the app, tells the agent, and lets nothing through", async () => {
    const onClick = vi.fn();
    function Card({ token }: { token: string }): ReactNode {
      return <button id="save" className="primary" onClick={onClick} data-token={token}>Save</button>;
    }
    await render(<Card token="hunter2" />);
    await mount({ defaultVisible: true });
    store().agent = { permission: "read", killed: false };
    const target = document.getElementById("save")!;
    const move = (on: Element): Promise<void> => act(async () => void on.dispatchEvent(new Event("pointermove", { bubbles: true, composed: true })));
    await click(button("Pick an element on the page"));
    const outline = (): HTMLElement => shadow().querySelector("[data-debugsy-picker]")!;
    await move(target);
    expect(outline().hidden).toBe(false);
    expect(outline().textContent).toBe("button#save.primary");
    // Over the panel itself there is nothing to pick
    await move(chassis()!);
    expect(outline().hidden).toBe(true);
    await click(chassis()!);
    expect(outline()).not.toBeNull();

    await click(target);
    expect(onClick).not.toHaveBeenCalled();
    expect(outline()).toBeNull();
    const drawer = shadow().querySelector(".dbg-drawer")!;
    expect(drawer.textContent).toContain("Card");
    expect(drawer.textContent).toContain("‹redacted›");
    expect(drawer.textContent).not.toContain("hunter2");
    expect((store().agent as PanelAgentView).pickedElement).toBe(target);
    await click(target);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("is given up by Escape, wherever the focus is", async () => {
    await mount({ defaultVisible: true });
    await click(button("Pick an element on the page"));
    expect((await key(document.body, { key: "Escape" })).defaultPrevented).toBe(true);
    expect(shadow().querySelector("[data-debugsy-picker]")).toBeNull();
    expect(chassis()).not.toBeNull();
    expect((await key(document.body, { key: "Escape" })).defaultPrevented).toBe(false);
  });
});

describe("R8: the agent's light and KILL", () => {
  const setAgent = async (agent: PanelAgentView): Promise<void> => {
    // Another version's fields may be of other types than this one's
    store().agent = agent as AgentStateSlice;
    dsy.mark("agent");
    await frame();
  };
  const light = (): string | undefined => shadow().querySelector<HTMLElement>(".dbg-agent")?.dataset.agent;

  it("shows off, read and control apart, and is on screen whenever an agent may look", async () => {
    await mount();
    await setAgent({ permission: "off", killed: false });
    expect(chassis()).toBeNull();
    await setAgent({ permission: "read", killed: false });
    // Closed, with nothing left but the light and KILL, and no room taken from the page
    expect(host()?.dataset.dock).toBe("hidden");
    expect(shadow().querySelector(".dbg-strip")).not.toBeNull();
    expect(button("Kill").disabled).toBe(false);
    expect(panelHeight()).toBe("");
    expect(light()).toBe("read");
    await key(document.body, TOGGLE);
    expect(chassis()?.dataset.dock).toBe("tray");
    expect(light()).toBe("read");
    await key(document.body, TOGGLE);
    expect(chassis()?.dataset.dock).toBe("bottom");
    await setAgent({ permission: "control", killed: false, overridesActive: true });
    expect(light()).toBe("control");
    expect(shadow().querySelector(".dbg-agent")!.textContent).toContain("overrides active");
    await setAgent({ permission: "off", killed: false });
    expect(light()).toBeUndefined();
    expect(() => button("Kill")).toThrow();
    const led = (state: string): string => new RegExp(`\\[data-agent="${state}"\\] \\.dbg-led\\{background:var\\(--c-(\\w+)\\)`).exec(PANEL_CSS)![1]!;
    expect([led("read"), led("control")]).toEqual(["accent", "warn"]);
  });

  it("kills through the agent's tools", async () => {
    const agent: PanelAgentView = {
      permission: "control",
      killed: false,
      kill: vi.fn(function (this: PanelAgentView) {
        this.killed = true;
        this.permission = "off";
      }),
    };
    await mount({ defaultVisible: true });
    await setAgent(agent);
    await click(button("Kill"));
    expect(agent.kill).toHaveBeenCalledOnce();
    expect(light()).toBe("killed");
  });

  it.each([
    ["there are none", undefined],
    ["they fail", () => { throw new Error("no"); }],
    ["they fail later", () => Promise.reject(new Error("no"))],
    ["they do nothing", () => {}],
  ])("locks the tab itself when %s", async (_why, kill) => {
    await mount({ defaultVisible: true });
    await setAgent({ permission: "read", killed: false, ...(kill && { kill }) });
    await click(button("Kill"));
    expect(store().agent).toMatchObject({ killed: true, permission: "off" });
    expect(sessionStorage.getItem("debugsy:agent-killed")).toBeTruthy();
    await click(button("Show agent details"));
    await click(button("Reconnect"));
    expect(store().agent?.killed).toBe(false);
    expect(sessionStorage.getItem("debugsy:agent-killed")).toBeNull();
  });

  it("shows watches and overrides, pairs and reconnects", async () => {
    const submitPairingCode = vi.fn();
    const reconnect = vi.fn();
    await mount({ defaultVisible: true });
    await setAgent({
      permission: "control", killed: false, connected: true, overridesActive: ["perf:renders"],
      watchedComponents: new Map([["Card", { expiresAt: Date.now() + 30_000 }]]), submitPairingCode, reconnect,
    });
    await click(button("Show agent details"));
    const drawer = shadow().querySelector(".dbg-drawer")!;
    for (const text of ["connected", "control", "perf:renders", "Card"]) expect(drawer.textContent).toContain(text);
    expect(drawer.textContent).toMatch(/(29|30) s left/);
    const input = drawer.querySelector("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "A1B2C3");
    await act(async () => void input.dispatchEvent(new Event("input", { bubbles: true })));
    await act(async () => void drawer.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(submitPairingCode).toHaveBeenCalledExactlyOnceWith("A1B2C3");
    await click(button("Reconnect"));
    expect(reconnect).toHaveBeenCalledOnce();
  });

  it("connects by the prop, but never past a kill", async () => {
    dsy.mark("make the store");
    const reconnect = vi.fn();
    store().agent = { permission: "off", killed: true, reconnect };
    await (await mount({ enableAgent: true }))();
    expect(reconnect).not.toHaveBeenCalled();
    store().agent!.killed = false;
    await mount({ enableAgent: true });
    expect(reconnect).toHaveBeenCalledOnce();
  });

  it("connects when the prop is turned on later, once", async () => {
    dsy.mark("make the store");
    const reconnect = vi.fn();
    store().agent = { permission: "off", killed: false, reconnect };
    await render(<DebugsyPanel enableAgent={false} />);
    expect(reconnect).not.toHaveBeenCalled();
    await render(<DebugsyPanel enableAgent />);
    expect(reconnect).toHaveBeenCalledOnce();
    await render(<DebugsyPanel enableAgent theme="paper" />);
    expect(reconnect).toHaveBeenCalledOnce();
  });
});
