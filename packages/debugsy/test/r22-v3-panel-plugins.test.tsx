/**
 * The panel as a shell and its plugins (L3): what is fetched and when, each part's looks ahead of it, a part that fails
 * alone, an app's own plugins, budgets, the palette's key between the page and the panel, and the page's one agent pill.
 */
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPageAgentBridge } from "../bridge";
import { configureDebugsy, defineModule, dsy } from "../index";
import {
  DebugsyPanel,
  type DebugsyPanelPlugin,
  type DebugsyPanelProps,
  lazyPanelPlugin,
  type LoadedPanelPlugin,
  type PanelPluginContext,
  registerPanelPlugin,
} from "../panel-live";
import { evaluateBudgets } from "../src/inspect/budgets";
import { currentStore } from "../src/kernel/page";
import { emit, type EventInput } from "../src/kernel/store";
import { BUILT_INS } from "../src/panel/built-ins";
import { fetchPlugin, loadedPlugin } from "../src/panel/registry";
import { quickFilter } from "../src/panel/use-log";
import { freshPage } from "./helpers";

// The real one, counted
vi.mock("../src/inspect/budgets", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/inspect/budgets")>();
  return { ...real, evaluateBudgets: vi.fn(real.evaluateBudgets) };
});

const host = (): HTMLElement => document.querySelector<HTMLElement>("debugsy-host")!;
const shadow = (): ShadowRoot => host().shadowRoot!;
const dock = (): string | undefined => document.querySelector<HTMLElement>("debugsy-host")?.dataset.dock;
const find = <E extends HTMLElement = HTMLElement>(selector: string): E | null => shadow().querySelector<E>(selector);
const all = (selector: string): HTMLElement[] => [...shadow().querySelectorAll<HTMLElement>(selector)];
const text = (selector: string): string => find(selector)?.textContent ?? "";
const nameOf = (el: Element): string => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
const words = (name: string | RegExp, where = "*"): HTMLElement[] =>
  all(where === "*" ? "button" : `${where} button`).filter((b) => (typeof name === "string" ? nameOf(b) === name : name.test(nameOf(b))));
const word = (name: string | RegExp, where = "*"): HTMLButtonElement => {
  const [found] = words(name, where);
  if (!found) throw new Error(`No word "${String(name)}" in ${where}`);
  return found as HTMLButtonElement;
};
const cssThere = (): string =>
  shadow().adoptedStyleSheets.map((sheet) => [...sheet.cssRules].map((rule) => rule.cssText).join("\n")).join("\n");

const wait = (ms: number): Promise<void> => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
/** A frame, and the zero-length exit animations of reduced motion */
const frame = (): Promise<void> => wait(40);
const click = async (target: Element): Promise<void> => {
  await act(async () => void target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: 1 })));
  await frame();
};
const key = async (target: EventTarget, init: KeyboardEventInit): Promise<KeyboardEvent> => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, composed: true, ...init });
  await act(async () => void target.dispatchEvent(event));
  await frame();
  return event;
};
const type = async (field: HTMLInputElement, value: string): Promise<void> => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  await act(async () => void field.dispatchEvent(new Event("input", { bubbles: true })));
  await frame();
};
const focus = (element: HTMLElement): Promise<void> => act(async () => element.focus());
const CMD_K = { key: "k", code: "KeyK", metaKey: true };
const CTRL_K = { key: "k", code: "KeyK", ctrlKey: true };
const ESCAPE = { key: "Escape", code: "Escape" };

/** A `load` that waits to be told how it ends */
function deferred(): { load: () => Promise<LoadedPanelPlugin>; resolve(plugin: LoadedPanelPlugin): Promise<void>; reject(): Promise<void>; calls(): number } {
  let settle: { resolve(plugin: LoadedPanelPlugin): void; reject(error: Error): void };
  const load = vi.fn(() => new Promise<LoadedPanelPlugin>((resolve, reject) => (settle = { resolve, reject })));
  const then = async (run: () => void): Promise<void> => {
    await act(async () => run());
    await frame();
  };
  return {
    load,
    resolve: (plugin) => then(() => settle.resolve(plugin)),
    reject: () => then(() => settle.reject(new Error("ChunkLoadError"))),
    calls: () => load.mock.calls.length,
  };
}

let root: Root;
const show = async (props: DebugsyPanelProps = {}): Promise<void> => {
  await act(async () => root.render(<DebugsyPanel {...props} />));
  await frame();
};
/** debugsy's own parts, here before the panel is: all tests but those of how they come */
const fetchAll = async (): Promise<void> => void (await Promise.all(BUILT_INS.map(fetchPlugin)));

const undo: (() => void)[] = [];

beforeEach(() => {
  freshPage();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
  await act(async () => root.unmount());
  for (const run of undo.splice(0)) run();
  document.body.replaceChildren();
  void document.activeElement;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// =============================================================================
// What is fetched, and when
// =============================================================================

// First in this file: once a part is here it is here for the page's whole life
describe("R22: a part is fetched when it first shows", () => {
  const here = (): string[] => BUILT_INS.filter((plugin) => loadedPlugin(plugin)).map(({ id }) => id).sort();
  /** Once these are here, and time enough for any that shouldn't be. A busy machine takes seconds to make a chunk. */
  const settle = async (...awaited: string[]): Promise<string[]> => {
    for (let i = 0; i < 100 && !awaited.every((id) => here().includes(id)); i++) await wait(50);
    for (let before = -1; before !== here().length; await wait(150)) before = here().length;
    return here();
  };

  it("nothing for a closed panel, the tray's for a tray, and each view's with the view", async () => {
    dsy.log("auth:session", "error", "broken", { why: 1 });
    await show();
    expect([dock(), await settle()]).toEqual(["hidden", []]);

    await key(document.body, { key: "Î", code: "KeyD", altKey: true, shiftKey: true });
    expect(await settle("react-tools", "tray")).toEqual(["react-tools", "tray"]);
    expect([dock(), find(".dbg-tray") !== null]).toEqual(["tray", true]);

    await click(word("Expand"));
    expect(await settle("log")).toEqual(["log", "react-tools", "tray"]);
    expect(all(".dbg-log-row")).toHaveLength(1);

    // The value tree with the first row that opens
    await click(find("[data-row-head]")!);
    expect(await settle("inspector")).toEqual(["inspector", "log", "react-tools", "tray"]);
    expect(text(".dbg-log-expand")).toContain("why");

    await click(word("Errors", ".dbg-views"));
    expect(await settle("groups")).toContain("groups");
    expect(here()).not.toContain("diff-budgets");
    await click(word("Settings", ".dbg-views"));
    expect(await settle("settings-help")).toContain("settings-help");
    expect(here()).not.toContain("palette");
    await focus(find(".dbg-chassis")!);
    await key(find(".dbg-chassis")!, CMD_K);
    expect(await settle("palette")).toContain("palette");
    expect(find(".dbg-palette")).not.toBeNull();
    for (const tab of ["Diff", "Budgets"]) await click(word(tab, ".dbg-tabs"));
    expect(await settle("diff-budgets")).toContain("diff-budgets");
    expect(here()).not.toContain("agent");

    // What reads trace files with the first of them
    expect(here()).not.toContain("replay");
    const drop = Object.assign(new Event("drop", { bubbles: true, cancelable: true, composed: true }), {
      dataTransfer: { files: [new File([JSON.stringify(dsy.getSnapshot())], "bug.debugsy.json")] },
    });
    await act(async () => void find(".dbg-control")!.dispatchEvent(drop));
    expect(await settle("replay")).toContain("replay");
    expect(text(".dbg-replay")).toContain("Viewing trace (bug.debugsy.json, 1 event)");
    await click(word("Exit replay"));
    await frame();
    expect(find(".dbg-replay")).toBeNull();
  }, 20_000);

  it("a panel that is mounted again has them at once, with their looks", async () => {
    await fetchAll();
    await act(async () => root.render(<DebugsyPanel defaultMode="full" />));
    expect([find(".dbg-tray") !== null, find(".dbg-views") !== null]).toEqual([true, true]);
    expect(cssThere()).toContain(".dbg-views");
  });
});

describe("R22: the panel comes on screen whole, or says why not", () => {
  /** With modules of their own, so that nothing is here yet, and `load` of one part replaced */
  const fresh = async (id: string, load: () => Promise<LoadedPanelPlugin>): Promise<typeof DebugsyPanel> => {
    vi.resetModules();
    const [{ DebugsyPanel: Fresh }, { BUILT_INS: parts }] = await Promise.all([import("../panel-live"), import("../src/panel/built-ins")]);
    Object.assign(parts.find((part) => part.id === id)!, { load });
    return Fresh;
  };
  const mount = async (Fresh: typeof DebugsyPanel, props: DebugsyPanelProps): Promise<void> => {
    await act(async () => root.render(<Fresh {...props} />));
    await frame();
  };
  afterEach(() => vi.resetModules());

  it("waits for the tray, and takes no room of the page's until it is there", async () => {
    const tray = deferred();
    const Fresh = await fresh("tray", tray.load);
    await mount(Fresh, { defaultMode: "tray" });
    await wait(500);
    expect([dock(), find(".dbg-chassis"), document.documentElement.style.getPropertyValue("--debugsy-panel-h")]).toEqual(["tray", null, ""]);
    await tray.resolve({ views: { frame: () => <div className="dbg-chassis">here</div> } });
    expect(text(".dbg-chassis")).toBe("here");
  });

  it("where it can't be had it says so, with a way to try again and one to close", async () => {
    const tray = deferred();
    const Fresh = await fresh("tray", tray.load);
    await mount(Fresh, { defaultMode: "full" });
    await tray.reject();
    expect(text(".dbg-chassis")).toContain("couldn’t be loaded");
    await click(word("Retry"));
    expect(tray.calls()).toBe(2);
    await tray.reject();
    await click(word("Close"));
    expect([dock(), find(".dbg-chassis")]).toEqual(["hidden", null]);
  });

  it("also where the tray fails only once the patience is over, and as often as it does", async () => {
    const tray = deferred();
    const Fresh = await fresh("tray", tray.load);
    await mount(Fresh, { defaultMode: "tray" });
    for (let tries = 1; tries <= 3; tries++) {
      expect([tray.calls(), find(".dbg-chassis")]).toEqual([tries, null]);
      await wait(450);
      await tray.reject();
      expect(text(".dbg-chassis")).toContain("couldn’t be loaded");
      await click(word("Retry"));
    }
    expect(tray.calls()).toBe(4);
    await tray.resolve({ views: { frame: () => <div className="dbg-chassis">here</div> } });
    // What it comes with may take its time again
    await wait(450);
    expect(text(".dbg-chassis")).toBe("here");
  }, 10_000);

  it("also where what comes with the tray has failed before it", async () => {
    const [tray, deps] = [deferred(), deferred()];
    const Fresh = await fresh("tray", tray.load);
    const { BUILT_INS: parts } = await import("../src/panel/built-ins");
    Object.assign(parts.find(({ id }) => id === "react-tools")!, { load: deps.load });
    await mount(Fresh, { defaultMode: "tray" });
    await deps.reject();
    await tray.reject();
    await click(word("Retry"));
    expect([tray.calls(), deps.calls()]).toEqual([2, 2]);
    await deps.reject();
    await tray.resolve({ views: { frame: () => <div className="dbg-chassis">here</div> } });
    expect(text(".dbg-chassis")).toBe("here");
  });

  it("with the light and the KILL of an agent that may look, which move no other word", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tray = deferred();
    const Fresh = await fresh("tray", tray.load);
    await mount(Fresh, { defaultMode: "tray" });
    await tray.reject();
    const names = (): string[] => all(".dbg-actions > *").map((element) => element.textContent!);
    expect(names()).toEqual(["Retry", "Close"]);
    currentStore().agent = { permission: "control", killed: false };
    dsy.log("auth:session", "info", "a change");
    await frame();
    expect(names()).toEqual(["Agent", "Kill", "Retry", "Close"]);
    expect(find(".dbg-tray [data-agent]")!.dataset.agent).toBe("control");
    await click(word("Kill", ".dbg-tray"));
    expect([currentStore().agent!.killed, names()]).toEqual([true, ["Retry", "Close"]]);
  });

  it("waits no longer than 400 ms for the rest of the tray, which says so in its own place", async () => {
    const deps = deferred();
    const Fresh = await fresh("react-tools", deps.load);
    await mount(Fresh, { defaultMode: "tray" });
    await vi.waitFor(async () => {
      await wait(50);
      expect(find(".dbg-tray")).not.toBeNull();
    }, 3000);
    expect(words("Deps")).toHaveLength(0);
    await deps.reject();
    expect(words("Retry deps")).toHaveLength(1);
    expect(words("Close", ".dbg-tray")).toHaveLength(1);
  }, 10_000);
});

// =============================================================================
// ⌘K and Escape between the page and the panel
// =============================================================================

describe("R14: ⌘K is the page's until the panel has the focus", () => {
  /** The page's own palette, as `cmdk` apps bind it: on the way down and on the way up */
  const heard: string[] = [];
  const listen = (event: KeyboardEvent): void => {
    if ((event.key === "k" && (event.metaKey || event.ctrlKey)) || event.key === "Escape") heard.push(`${event.key} ${event.eventPhase === 1 ? "down" : "up"}`);
  };
  /** What closes the page's dialog */
  const dialog = vi.fn();
  const onDialogKey = (event: KeyboardEvent): void => void (event.key === "Escape" && dialog());

  beforeEach(fetchAll);
  /** After the panel, as an app that mounts it first in its tree binds its own */
  const bindPage = (): void => {
    heard.length = 0;
    dialog.mockReset();
    document.addEventListener("keydown", listen, true);
    window.addEventListener("keydown", listen);
    document.addEventListener("keydown", onDialogKey);
    undo.push(() => {
      document.removeEventListener("keydown", listen, true);
      window.removeEventListener("keydown", listen);
      document.removeEventListener("keydown", onDialogKey);
    });
  };

  it.each(["none", "tray", "full"] as const)("with the panel at %s and the focus on the page both are the page's alone", async (defaultMode) => {
    await show({ defaultMode });
    bindPage();
    const field = document.body.appendChild(document.createElement("input"));
    for (const target of [document.body, field]) {
      if (target === field) field.focus();
      heard.length = 0;
      for (const init of [CMD_K, CTRL_K, ESCAPE]) expect((await key(target, init)).defaultPrevented).toBe(false);
      expect(heard).toEqual(["k down", "k up", "k down", "k up", "Escape down", "Escape up"]);
    }
    expect(find(".dbg-palette")).toBeNull();
    expect(dock()).toBe({ none: "hidden", tray: "tray", full: "bottom" }[defaultMode]);
  });

  it.each([["⌘K", CMD_K], ["Ctrl+K", CTRL_K]])("with it in the panel %s opens the palette, and the page hears nothing", async (_name, init) => {
    await show({ defaultMode: "tray" });
    bindPage();
    await focus(word("Expand"));
    const event = await key(word("Expand"), init);
    expect([event.defaultPrevented, heard, find(".dbg-palette") !== null]).toEqual([true, [], true]);
    expect(shadow().activeElement).toBe(find(".dbg-palette input"));
    await key(find(".dbg-palette input")!, init);
    expect([heard, find(".dbg-palette")]).toEqual([[], null]);
    expect(shadow().activeElement).toBe(word("Expand"));
  });

  it("Escape closes the palette, then a popover, then what is looked for, and the page's dialog stays", async () => {
    await show({ defaultMode: "full", defaultModuleNav: "popover" });
    bindPage();
    const query = find<HTMLInputElement>("[data-dbg-query]")!;
    await focus(query);
    await type(query, "level:error");
    const chip = word(/^Auth, /, ".dbg-nav");
    await focus(chip);
    await key(chip, { key: "ArrowUp" });
    const popover = find(".dbg-popover")!;
    expect(shadow().activeElement).toBe(popover);
    await key(popover, CTRL_K);
    const open = (): boolean[] => [find(".dbg-palette") !== null, find(".dbg-popover") !== null, query.value !== ""];
    expect(open()).toEqual([true, true, true]);

    await key(shadow().activeElement!, ESCAPE);
    expect([open(), shadow().activeElement]).toEqual([[false, true, true], popover]);
    await key(shadow().activeElement!, ESCAPE);
    expect([open(), shadow().activeElement]).toEqual([[false, false, true], chip]);
    await focus(query);
    await key(query, ESCAPE);
    expect([open(), dock()]).toEqual([[false, false, false], "bottom"]);
    expect([heard, dialog.mock.calls.length]).toEqual([[], 0]);
    await key(query, ESCAPE);
    expect([dock(), dialog.mock.calls.length]).toEqual(["hidden", 0]);
    // Closed, it leaves the key to the page again
    await key(document.body, ESCAPE);
    expect(dialog).toHaveBeenCalledOnce();
  });

  it("opens by its word beside the log, and runs what is chosen", async () => {
    dsy.log("auth:session", "error", "expired");
    await show({ defaultMode: "full" });
    await click(word("Commands", ".dbg-rail"));
    const field = find<HTMLInputElement>(".dbg-palette input")!;
    await type(field, "errors");
    expect(all(".dbg-option").map((option) => option.textContent)).toEqual(["Errors"]);
    await key(field, { key: "Enter" });
    expect(find(".dbg-palette")).toBeNull();
    expect(text(".dbg-groups")).toContain("expired");

    // A command that goes to a field leaves the focus there
    await focus(find(".dbg-chassis")!);
    await key(find(".dbg-chassis")!, CMD_K);
    await type(find<HTMLInputElement>(".dbg-palette input")!, "find in");
    await key(find(".dbg-palette input")!, { key: "Enter" });
    expect(shadow().activeElement).toBe(find("[data-dbg-query]"));
    await click(word("Commands", ".dbg-rail"));
    await type(find<HTMLInputElement>(".dbg-palette input")!, "left");
    await key(find(".dbg-palette input")!, { key: "Enter" });
    expect(dock()).toBe("left");
  });
});

// =============================================================================
// An app's plugins
// =============================================================================

describe("R15: a plugin's parts", () => {
  beforeEach(fetchAll);
  const tab = (id: string, label = id, more: object = {}): object => ({ tabs: [{ id, label, ...more }] });

  it("has its stylesheet in force before anything of it renders", async () => {
    const cart = deferred();
    const seen: boolean[] = [];
    function Cart(): ReactElement {
      seen.push(cssThere().includes(".cart-total"));
      return <p className="cart-total">42</p>;
    }
    await show({ defaultMode: "full", plugins: [lazyPanelPlugin({ id: "cart", ...tab("cart", "Cart") }, cart.load)] });
    await click(word("Cart", ".dbg-tabs"));
    expect([find(".cart-total"), cssThere().includes(".cart-total")]).toEqual([null, false]);
    await cart.resolve({ views: { cart: Cart }, css: ".cart-total { color: var(--ui-accent) }" });
    expect(text(".cart-total")).toBe("42");
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain(false);
    // It is asked for once, though the bar, the rows and the tab all wait for it
    expect(cart.calls()).toBe(1);
  });

  it("fails alone, and is fetched again by Retry", async () => {
    const cart = deferred();
    vi.spyOn(console, "error").mockImplementation(() => {});
    dsy.log("auth:session", "info", "still here");
    await show({ defaultMode: "full", plugins: [lazyPanelPlugin({ id: "cart", ...tab("cart", "Cart") }, cart.load)] });
    await click(word("Cart", ".dbg-tabs"));
    await cart.reject();
    expect(text("[role=alert]")).toContain("cart failed");
    // The shell, the bar and every other view go on
    for (const where of [".dbg-tray", ".dbg-views", ".dbg-rail"]) expect(find(where), where).not.toBeNull();
    await click(word("Retry cart"));
    expect([cart.calls(), find("[role=alert]")]).toEqual([2, null]);
    await cart.reject();
    expect(words("Retry cart")).toHaveLength(1);
    await click(word("Stream", ".dbg-views"));
    expect(all(".dbg-log-row")).toHaveLength(1);
    // Whoever comes back to the tab wants it: that is another try as well
    await click(word("Cart", ".dbg-tabs"));
    expect(cart.calls()).toBe(3);
    await cart.resolve({ views: { cart: () => <p>42</p> } });
    expect([text(".dbg-view"), find("[role=alert]")]).toEqual(["42", null]);
  });

  it("whose code throws takes only its own place, and Retry renders it anew", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isBroken = true;
    const Cart = (): ReactElement => {
      if (isBroken) throw new Error("no cart");
      return <p>42</p>;
    };
    const badge = (): never => {
      throw new Error("no badge");
    };
    await show({ defaultMode: "full", plugins: [lazyPanelPlugin({ id: "cart", ...tab("cart", "Cart", { badge }) }, async () => ({ views: { cart: Cart } }))] });
    await click(word("Cart", ".dbg-tabs"));
    expect(text("[role=alert]")).toContain("cart failed");
    expect(find(".dbg-views")).not.toBeNull();
    isBroken = false;
    await click(word("Retry cart"));
    expect(text(".dbg-view")).toBe("42");
  });

  it("has tabs in their order with badges, tray words, commands, rows, copy formats and settings of its own", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => void copied.push(value) } });
    undo.push(() => void Reflect.deleteProperty(navigator, "clipboard"));
    const seen: PanelPluginContext[] = [];
    const onTray = vi.fn((ctx: PanelPluginContext) => ctx.announce("Cart emptied", "error"));
    const onCommand = vi.fn((ctx: PanelPluginContext) => {
      ctx.setQuery("kind:ext:cart");
      ctx.setTab("stream");
      ctx.setMode("full");
    });
    const cart: DebugsyPanelPlugin = lazyPanelPlugin(
      {
        id: "cart",
        tabs: [
          { id: "late", label: "Late", order: 300 },
          { id: "cart", label: "Cart", order: 45, badge: ({ events }) => events.filter(({ kind }) => (kind as string) === "ext:cart").length || null },
        ],
        trayActions: [{ id: "empty", label: "Empty", title: "Empty the cart", tone: "caution", active: ({ query }) => query !== "", onClick: onTray }],
        commands: [{ id: "find", label: "Show the cart's lines", group: "Shop", keywords: ["basket"], run: onCommand }],
      },
      async () => ({
        views: {
          cart: ({ ctx }) => {
            seen.push(ctx);
            return <p>{`${ctx.snapshot.events.length} events, ${ctx.activeTab} on ${ctx.edge}`}</p>;
          },
        },
        rowRenderers: { "ext:cart": ({ event, expanded }) => <i className={expanded ? "cart-open" : "cart-line"}>{`${event.message}!`}</i> },
        copyFormatters: [{ id: "csv", label: "CSV", format: (events) => events.map(({ seq, message }) => `${seq},${message}`).join("\n") }],
        SettingsSection: () => <p>Cart settings</p>,
      }),
    );
    emit(currentStore(), { kind: "ext:cart", point: "auth:session", level: "info", message: "added", total: 42 } as unknown as EventInput);
    dsy.log("auth:session", "info", "plain");
    await show({ defaultMode: "full", plugins: [cart] });

    expect(all(".dbg-tabs [role=tab]").map((el) => el.textContent)).toEqual(["Fan-out", "Health", "Cart1", "Diff", "Budgets", "Late"]);
    // A row of its own, closed and open
    expect(all(".cart-line").map((el) => el.textContent)).toEqual(["added!"]);
    await click(find(".cart-line")!);
    expect([text(".cart-open"), all(".dbg-log-row")]).toEqual(["added!", expect.objectContaining({ length: 2 })]);
    await click(word(/^Cart/, ".dbg-tabs"));
    expect(text(".dbg-view")).toBe("2 events, cart on bottom");
    expect(seen.at(-1)).toMatchObject({ mode: "full", edge: "bottom", query: "", activeTab: "cart" });

    const empty = word("Empty", ".dbg-tray");
    expect([empty.dataset.tone, empty.getAttribute("aria-pressed")]).toEqual(["caution", "false"]);
    await click(empty);
    expect(onTray).toHaveBeenCalledOnce();
    expect(text(".dbg-readout-msg")).toBe("Cart emptied");
    expect(find(".dbg-readout-single")!.dataset.tone).toBe("caution");

    await click(word("Settings", ".dbg-views"));
    expect(text(".dbg-section[aria-label=Cart]")).toBe("CartCart settings");
    await click(word("CSV", ".dbg-drawer"));
    await click(word("Copy", ".dbg-rail"));
    expect(copied).toEqual(["1,added\n2,plain"]);

    await act(async () => seen.at(-1)!.openPalette());
    await frame();
    await type(find<HTMLInputElement>(".dbg-palette input")!, "basket");
    expect(text(".dbg-options")).toBe("ShopShow the cart's lines");
    await key(find(".dbg-palette input")!, { key: "Enter" });
    expect(onCommand).toHaveBeenCalledOnce();
    expect([all(".dbg-log-row").length, empty.getAttribute("aria-pressed")]).toEqual([1, "true"]);
  });

  it("is there for every panel once it is registered, and gone with its tab, sheet and rows when it is taken out", async () => {
    const load = vi.fn(async (): Promise<LoadedPanelPlugin> => ({ views: { cart: () => <p>cart</p> }, css: ".cart-only { color: red }" }));
    await show({ defaultMode: "full" });
    let remove = (): void => {};
    await act(async () => void (remove = registerPanelPlugin(lazyPanelPlugin({ id: "cart", ...tab("cart", "Cart") }, load))));
    await frame();
    await click(word("Cart", ".dbg-tabs"));
    expect([text(".dbg-view"), cssThere().includes(".cart-only")]).toEqual(["cart", true]);

    // Another with its name takes its place, and the first can't take that one out
    const second = registerPanelPlugin(lazyPanelPlugin({ id: "cart", ...tab("cart", "Basket") }, load));
    undo.push(second);
    await act(async () => remove());
    await frame();
    expect([words("Cart", ".dbg-tabs").length, words("Basket", ".dbg-tabs").length]).toEqual([0, 1]);
    await act(async () => second());
    await frame();
    expect([words("Basket", ".dbg-tabs").length, cssThere().includes(".cart-only"), find("[role=treegrid]") !== null]).toEqual([0, false, true]);
  });

  it("whose settings throw keeps the rest of the drawer, and Retry renders them anew", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let isBroken = true;
    const SettingsSection = (): ReactElement => {
      if (isBroken) throw new Error("no settings");
      return <p>Cart settings</p>;
    };
    await show({ defaultMode: "full", plugins: [lazyPanelPlugin({ id: "cart" }, async () => ({ SettingsSection }))] });
    await click(word("Settings", ".dbg-views"));
    expect(text(".dbg-section[aria-label=Cart] [role=alert]")).toContain("Cart settings failed");
    expect(all(".dbg-drawer .dbg-section").length).toBeGreaterThan(4);
    expect(find(".dbg-section[aria-label=Theme]")).not.toBeNull();
    isBroken = false;
    await click(word("Retry Cart settings"));
    expect(text(".dbg-section[aria-label=Cart]")).toBe("CartCart settings");
  });

  it("whose tray word can't say whether it is on has it off, and the panel stays", async () => {
    let isBroken = true;
    const onClick = vi.fn();
    const active = (): boolean => {
      if (isBroken) throw new Error("no state");
      return true;
    };
    const cart = lazyPanelPlugin({ id: "cart", trayActions: [{ id: "a", label: "Basket", active, onClick }, { id: "b", label: "Plain", onClick }] }, async () => ({}));
    await show({ defaultMode: "tray", plugins: [cart] });
    const pressed = (): (string | null)[] => ["Basket", "Plain"].map((name) => word(name, ".dbg-tray").getAttribute("aria-pressed"));
    expect(pressed()).toEqual(["false", null]);
    await click(word("Basket", ".dbg-tray"));
    expect(onClick).toHaveBeenCalledOnce();
    isBroken = false;
    dsy.log("auth:session", "info", "a change");
    await click(word("Expand"));
    expect(pressed()).toEqual(["true", null]);
  });

  it("is fetched anew where another is registered under its name, and what the first had is gone", async () => {
    const plugin = (name: string): LoadedPanelPlugin => ({
      views: { cart: () => <p>{name}</p> },
      rowRenderers: { "auth:session": () => <i className="cart-line">{name}</i> },
      SettingsSection: () => <p>{name}</p>,
      css: `.cart-${name} { color: red }`,
    });
    const sheets = (): boolean[] => ["one", "two", "three"].map((name) => cssThere().includes(`.cart-${name}`));
    const register = (load: () => Promise<LoadedPanelPlugin>, id = "cart"): Promise<void> =>
      act(async () => void undo.push(registerPanelPlugin(lazyPanelPlugin({ id: "cart", ...tab(id, "Cart") }, load))));
    dsy.log("auth:session", "info", "plain");
    await register(async () => plugin("one"));
    await show({ defaultMode: "full" });
    expect([text(".cart-line"), sheets()]).toEqual(["one", [true, false, false]]);
    await click(word("Cart", ".dbg-tabs"));
    expect(text(".dbg-view")).toBe("one");

    // On screen it changes in place. One that still loads, or then fails, has no say once a third is there
    const second = deferred();
    await register(second.load);
    await frame();
    expect([second.calls(), text(".dbg-view"), sheets()]).toEqual([1, "", [false, false, false]]);
    await register(async () => plugin("three"));
    await frame();
    await second.resolve(plugin("two"));
    expect([text(".dbg-view"), sheets()]).toEqual(["three", [false, false, true]]);
    await click(word("Stream", ".dbg-views"));
    expect(text(".cart-line")).toBe("three");

    // With its tab gone too there is nothing to stay on
    await click(word("Cart", ".dbg-tabs"));
    await register(async () => ({}), "basket");
    await frame();
    expect([find("[role=treegrid]") !== null, sheets()]).toEqual([true, [false, false, false]]);
  });

  it("isn't fetched again for an app that writes its `load` inline too, whatever is registered beside it", async () => {
    const load = vi.fn(async (): Promise<LoadedPanelPlugin> => ({ views: { cart: () => <input className="cart" /> } }));
    const inline = (): DebugsyPanelPlugin[] => [lazyPanelPlugin({ id: "cart", ...tab("cart", "Cart") }, () => load())];
    await show({ defaultMode: "full", plugins: inline() });
    await click(word("Cart", ".dbg-tabs"));
    const field = find(".cart");
    await show({ defaultMode: "full", plugins: inline() });
    await act(async () => void undo.push(registerPanelPlugin(lazyPanelPlugin({ id: "other" }, async () => ({})))));
    await show({ defaultMode: "full", plugins: inline() });
    expect([load.mock.calls.length, find(".cart") === field]).toEqual([1, true]);
  });

  it("may be written inline, where every render makes it anew", async () => {
    const load = vi.fn(async (): Promise<LoadedPanelPlugin> => ({ views: { cart: () => <input className="cart" /> } }));
    const inline = (): DebugsyPanelPlugin[] => [lazyPanelPlugin({ id: "cart", ...tab("cart", "Cart") }, load)];
    await show({ defaultMode: "full", plugins: inline() });
    await click(word("Cart", ".dbg-tabs"));
    const field = find(".cart");
    for (let i = 0; i < 3; i++) await show({ defaultMode: "full", plugins: inline() });
    expect([load.mock.calls.length, find(".cart") === field]).toEqual([1, true]);
  });

  it("can't take the place of one of debugsy's own", async () => {
    const load = vi.fn(async () => ({}));
    await show({ defaultMode: "full", plugins: [{ id: "tray", load }, { id: "log", load }] });
    expect([load.mock.calls.length, find(".dbg-tray") !== null, find(".dbg-views") !== null]).toEqual([0, true, true]);
  });
});

describe("R22: the filter before the query language is here", () => {
  it("finds plain words anywhere, in any case, and keeps marks", () => {
    dsy.log("auth:session", "info", "Token Refreshed", undefined, { tags: ["Net"] });
    dsy.log("auth:refresh", "info", "other");
    dsy.mark("here");
    const { events } = dsy.getSnapshot();
    const found = (query: string): string[] => quickFilter(events, query).map(({ message }) => message);
    expect(found("token NET")).toEqual(["Token Refreshed", "here"]);
    expect(found("auth:refresh")).toEqual(["other", "here"]);
    expect(quickFilter(events, "  ")).toBe(events);
  });
});

// =============================================================================
// Budgets
// =============================================================================

describe("R15: the `budgets` prop", () => {
  beforeEach(fetchAll);
  const badge = (): string | undefined => {
    const [found] = words(/^Budgets/, ".dbg-tray");
    return found && nameOf(found);
  };
  /** A tick of 250 ms, and the page's idle moment after it */
  const tick = (): Promise<void> => wait(330);

  it("costs nothing where it isn't given", async () => {
    vi.mocked(evaluateBudgets).mockClear();
    dsy.log("auth:session", "error", "broken");
    await show({ defaultMode: "tray" });
    await tick();
    expect([badge(), vi.mocked(evaluateBudgets).mock.calls.length]).toEqual([undefined, 0]);
  });

  it("shows a badge while a limit is broken, which leads to the verdicts", async () => {
    dsy.log("auth:session", "error", "broken");
    await show({ defaultMode: "tray", budgets: { maxErrors: 1, maxStoreChanges: 0 } });
    await tick();
    expect(badge()).toBeUndefined();
    dsy.log("auth:session", "error", "broken again");
    await frame();
    await tick();
    expect(badge()).toBe("Budgets: 1 over");
    await click(words(/^Budgets/, ".dbg-tray")[0]!);
    expect(dock()).toBe("bottom");
    expect(all(".dbg-facts > div").map((line) => line.textContent)).toEqual(["errors2, at most 1 over", "store changes0, at most 0 within"]);
    await act(async () => dsy.clear());
    await frame();
    await tick();
    expect(badge()).toBeUndefined();
  });

  it("is looked at once for a burst, and a breach that is logged sets off no other", async () => {
    vi.mocked(evaluateBudgets).mockClear();
    const looks = (): number => vi.mocked(evaluateBudgets).mock.calls.length;
    dsy.enable("system:budgets");
    // As an app may: it logs each breach as an error, which is one more error
    const stop = dsy.subscribe(() => {
      const { events } = dsy.getSnapshot();
      if (events.length < 60 && events.at(-1)?.level === "error") dsy.log("system:budgets", "error", "over budget");
    });
    undo.push(stop);
    await show({ defaultMode: "tray", budgets: { maxErrors: 0 } });
    await tick();
    expect(looks()).toBe(1);
    for (let i = 0; i < 20; i++) dsy.log("auth:session", "error", `broken ${i}`);
    await frame();
    await tick();
    expect([looks(), badge()]).toEqual([2, "Budgets: 1 over"]);
    for (let i = 0; i < 3; i++) await tick();
    expect(dsy.getSnapshot().events.length).toBeGreaterThan(20);
    expect(looks()).toBe(2);
  });

  it("says what is wrong with limits that are none", async () => {
    await show({ defaultMode: "tray", budgets: { maxErors: 0 } as object });
    await tick();
    expect(badge()).toBe("Budgets can't be read");
    await click(words(/^Budgets/, ".dbg-tray")[0]!);
    expect(text(".dbg-view")).toContain('Unknown budget "maxErors"');
  });
});

describe("R22: what differs between two marks", () => {
  beforeEach(fetchAll);

  it("compares the last two until others are chosen, and offers to put one where there are none", async () => {
    await show({ defaultMode: "full" });
    await click(word("Diff", ".dbg-tabs"));
    expect(text(".dbg-view")).toContain("Put a mark, use the app, and put another");
    await click(word("Put a mark"));
    dsy.log("auth:session", "error", "broken");
    dsy.mark("after");
    dsy.log("auth:session", "info", "later");
    dsy.mark("much later");
    await frame();
    expect(text(".dbg-view")).toContain("Events between them: 1");
    await click(words(/^Mark /, "[aria-label=from]")[0]!);
    expect(text(".dbg-view")).toContain("Events between them: 3");
    expect(text(".dbg-block[aria-label=Errors]")).toContain("auth:session: broken");
    expect(find(".dbg-notice")).toBeNull();
    // What the log has lost is said, and not passed over
    await act(async () => configureDebugsy({ maxEvents: 2, persistKey: false }));
    dsy.log("auth:session", "info", "one more");
    await frame();
    expect(text(".dbg-notice")).toContain("Not all of the log is there");
  });
});

// =============================================================================
// The page's one pill
// =============================================================================

describe("R15: the agent's headless pill makes way for the panel", () => {
  beforeEach(fetchAll);
  // happy-dom says it is driven by automation, which it is, and there is no pill then
  beforeEach(() => void vi.spyOn(navigator, "webdriver", "get").mockReturnValue(false));
  const pill = (): HTMLElement | null => document.querySelector("devtools-agent-pill");
  const owned = (): boolean => getPageAgentBridge()!.getState().hostOwned;
  /** Another library lets an agent in: debugsy's own tools aren't on this page */
  const letIn = async (): Promise<void> => {
    const bridge = getPageAgentBridge()!;
    const { unregister } = bridge.register({
      namespace: "doodl", label: "Doodl", version: "1",
      tools: [{ name: "list", description: "Lists", inputSchema: { type: "object" }, tier: "read", handler: () => [] }],
    });
    const stop = bridge.enable();
    undo.push(stop, unregister);
    await frame();
  };

  it("while it is mounted, closed too, and comes back when it is taken out", async () => {
    await letIn();
    expect([owned(), pill() !== null]).toEqual([false, true]);
    await show();
    await wait(200);
    expect([owned(), pill()]).toEqual([true, null]);
    // The panel's own light and KILL are there in its place
    expect(text(".dbg-strip")).toBe("AgentKillOpen");
    await act(async () => root.render(<main />));
    await frame();
    expect([owned(), pill() !== null]).toEqual([false, true]);
  });

  it("also where another host has given it up in the meantime", async () => {
    await show({ defaultMode: "tray" });
    await letIn();
    // As debugsy's own agent tools do when the app turns them off
    await act(async () => getPageAgentBridge()!.setHostOwner(false));
    await wait(200);
    expect([owned(), pill()]).toEqual([true, null]);
  });

  it("and its light in the tray says what it may do, also through the key that covers it", async () => {
    currentStore().agent = { permission: "read", killed: false };
    await show({ defaultMode: "tray" });
    expect(word("Show agent details").title).toBe(find(".dbg-tray [data-agent]")!.title);
    expect(word("Show agent details").title).toContain("may read the log");
    // The key is over the word, which hears of no pointer itself
    expect(cssThere().includes(".dbg-agent-slot:has(>button:hover)>.dbg-word")).toBe(true);
  });
});
