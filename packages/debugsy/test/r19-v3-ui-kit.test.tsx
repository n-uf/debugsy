/** The devtools UI kit (`ui/dom` and `ui`): what it may import, its stylesheet, its keys, and what is made of it. */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import fc from "fast-check";
import { act, type ReactElement, type ReactNode, StrictMode, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as noop from "../noop-ui";
import * as ui from "../ui";
import * as dom from "../ui-dom";
import { PILL_CSS } from "../src/ui-dom/styles";
import {
  type AgentPill,
  clampToViewport,
  type CommandItem,
  CommandPalette,
  computePlacement,
  type CopyProgression,
  DEFAULT_TOGGLE,
  DevtoolsShell,
  type DevtoolsShellProps,
  filterCommands,
  HOST_CSS,
  mountHeadlessAgentPill,
  mountShadowHost,
  PALETTE_SHORTCUT,
  Popover,
  type ReadoutControls,
  type Rect,
  type RowKey,
  type ScrollFollowing,
  type ShadowHost,
  type Side,
  type SmartClear,
  type SmartClearOptions,
  TabStrip,
  THEME_NAMES,
  TrayBar,
  UI_CSS,
  useClickOutside,
  useCopyProgression,
  useLogsSelection,
  useLongPress,
  useReadout,
  useScrollFollowing,
  useSmartClear,
  VirtualList,
  type VirtualListHandle,
  type VirtualListProps,
  Word,
} from "../ui";

const SRC = join(import.meta.dirname, "..", "src");
const SIDES: readonly Side[] = ["bottom", "right", "left", "top"];

let host: ShadowHost;
let root: Root;
let unmounted: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = mountShadowHost();
  root = createRoot(host.container);
  unmounted = false;
});
const unmount = (): void => {
  if (!unmounted) act(() => root.unmount());
  unmounted = true;
};
afterEach(() => {
  unmount();
  host.remove();
  expect(vi.getTimerCount(), "a timer outlived what set it").toBe(0);
  document.body.replaceChildren();
  document.documentElement.removeAttribute("style");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = (node: ReactNode): void => act(() => root.render(node));
const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));
const inShadow = <E extends HTMLElement = HTMLElement>(selector: string): E | null => host.shadowRoot.querySelector<E>(selector);
const allInShadow = (selector: string): HTMLElement[] => [...host.shadowRoot.querySelectorAll<HTMLElement>(selector)];
const named = (text: string): HTMLElement => {
  const found = allInShadow("button").find((button) => button.textContent === text);
  if (!found) throw new Error(`No "${text}"`);
  return found;
};
const click = (target: Element): void =>
  act(() => void target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: 1 })));
const pressOn = (target: EventTarget, init: PointerEventInit = {}): void =>
  act(() => void target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, composed: true, button: 0, isPrimary: true, ...init })));
const key = (target: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, composed: true, ...init });
  act(() => void target.dispatchEvent(event));
  return event;
};
const CTRL_K = { key: "k", code: "KeyK", ctrlKey: true };
const CMD_K = { key: "k", code: "KeyK", metaKey: true };
const ESCAPE = { key: "Escape", code: "Escape" };
/** What a person types into a field React controls */
const type = (field: HTMLInputElement, text: string): void =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  });

describe("what the kit imports", () => {
  const filesOf = (folder: string): string[] => readdirSync(join(SRC, folder), { recursive: true, encoding: "utf8" }).map((file) => join(SRC, folder, file));
  const importsOf = (file: string): string[] => ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles.map(({ fileName }) => fileName);
  /** The folder of `src` a relative import ends up in */
  const folderOf = (file: string, path: string): string => relative(SRC, resolve(dirname(file), path)).split("/")[0]!;

  it("ui-dom: nothing but its own files, so no React either", () => {
    const files = filesOf("ui-dom");
    expect(files.map((file) => relative(join(SRC, "ui-dom"), file)).sort()).toEqual([
      "agent-pill.ts", "bare-host.ts", "host.ts", "index.ts", "rect.ts", "shortcuts.ts", "styles.ts", "themes.ts",
    ]);
    const all = files.flatMap((file) => importsOf(file).map((path) => ({ file, path })));
    expect(all.length).toBeGreaterThan(5);
    for (const { file, path } of all) {
      expect(path, file).toMatch(/^\.\.?\//);
      expect(folderOf(file, path), `${file}: ${path}`).toBe("ui-dom");
    }
  });

  it("ui-react: React, its own files and ui-dom", () => {
    const all = filesOf("ui-react").flatMap((file) => importsOf(file).map((path) => ({ file, path })));
    expect(all.length).toBeGreaterThan(5);
    for (const { file, path } of all) {
      if (path.startsWith(".")) expect(["ui-react", "ui-dom"], `${file}: ${path}`).toContain(folderOf(file, path));
      else expect(["react", "react-dom"], file).toContain(path);
    }
  });

  it("the entries: `use client` on the React one alone, all of ui-dom in ui, and a stand-in for every name", () => {
    const entry = (name: string): string => readFileSync(join(SRC, "..", name), "utf8");
    expect(entry("ui.ts").startsWith('"use client";')).toBe(true);
    for (const name of ["ui-dom.ts", "noop-ui.ts"]) expect(entry(name)).not.toMatch(/^\s*["']use client/m);
    expect(Object.keys(ui)).toEqual(expect.arrayContaining(Object.keys(dom)));
    expect(Object.keys(noop).sort()).toEqual(Object.keys(ui).sort());
  });
});

describe("the no-op kit", () => {
  it("puts nothing on the page and still holds a React tree", () => {
    const before = document.documentElement.outerHTML;
    const none = noop.mountShadowHost();
    const other = createRoot(none.container);
    const run = vi.fn();
    act(() =>
      other.render(
        <noop.DevtoolsShell host={none} label="x" mode="full" size={1} tray={null} onModeChange={run} onSizeChange={run}>
          <noop.Word>x</noop.Word>
        </noop.DevtoolsShell>,
      ),
    );
    none.raise();
    expect(noop.mountHeadlessAgentPill({ mode: "read", onKill: run }).element).toBeNull();
    expect(none.container.textContent).toBe("");
    expect(document.documentElement.outerHTML).toBe(before);
    act(() => other.unmount());
  });
});

describe("the stylesheet", () => {
  it("is at most 2,650 bytes gzip, the host's part with it", () => {
    expect(gzipSync(HOST_CSS + UI_CSS, { level: 9 }).length).toBeLessThanOrEqual(2650);
  });

  it("is whole: every brace is closed, every property and keyframe it uses is there, and motion can be turned off", () => {
    const css = HOST_CSS + UI_CSS;
    expect(css.split("{").length).toBe(css.split("}").length);
    const matches = (pattern: RegExp): Set<string> => new Set([...css.matchAll(pattern)].map((match) => match[1]!));
    const set = matches(/[{;](--[\w-]+):/g);
    // The shell's own, and those with a fallback
    const free = new Set(["--size", ...matches(/var\((--[\w-]+),/g)]);
    for (const name of matches(/var\((--[\w-]+)\)/g)) expect(set.has(name) || free.has(name), name).toBe(true);
    const frames = matches(/@keyframes ([\w-]+)/g);
    for (const name of [...matches(/animation:(dbg-[\w-]+)/g), ...matches(/--in:([\w-]+)/g)]) expect(frames.has(name), name).toBe(true);
    expect(css).toContain("@media(prefers-reduced-motion:reduce)");
  });

  it("lays out all four edges on two axes, in logical properties", () => {
    for (const axis of ["x", "y"]) expect(UI_CSS).toContain(`[data-axis=${axis}]`);
    const at: Record<Side, string> = { bottom: "block-end", top: "block-start", right: "inline-end", left: "inline-start" };
    for (const side of SIDES) {
      expect(UI_CSS).toContain(`[data-edge=${side}]{inset-${at[side]}:0;`);
      expect(UI_CSS).toContain(`[data-edge=${side}]>.dbg-extended{inset-${at[side]}:100%`);
    }
  });

  type Rgba = readonly [r: number, g: number, b: number, a: number];
  const hex = (text: string): Rgba => {
    const long = text.length < 7 ? [...text.slice(1)].map((digit) => digit + digit).join("") : text.slice(1);
    const at = (i: number): number => Number.parseInt(long.slice(i, i + 2), 16);
    return [at(0), at(2), at(4), long.length > 6 ? at(6) / 255 : 1];
  };
  /** The arguments between a function's brackets */
  const args = (text: string): string[] => {
    const parts = [""];
    let depth = 0;
    for (const char of text) {
      if (char === "(") depth++;
      if (char === ")") depth--;
      if (char === "," && depth === 0) parts.push("");
      else parts[parts.length - 1] += char;
    }
    return parts.map((part) => part.trim());
  };
  type Vars = ReadonlyMap<string, string>;
  const inner = (text: string): string => text.slice(text.indexOf("(") + 1, -1);
  const substitute = (text: string, vars: Vars): string => {
    const at = text.indexOf("var(");
    if (at < 0) return text;
    let end = at + 4;
    for (let depth = 1; depth > 0; end++) depth += text[end] === "(" ? 1 : text[end] === ")" ? -1 : 0;
    const [name, ...rest] = args(text.slice(at + 4, end - 1));
    const value = vars.get(name!) ?? (rest.length > 0 ? rest.join(",") : undefined);
    if (value === undefined) throw new Error(`${name} isn't set`);
    return substitute(text.slice(0, at) + value + text.slice(end), vars);
  };
  /** As CSS Color 5 has it for sRGB: by alpha-weighted channels */
  const color = (text: string, vars: Vars): Rgba => {
    const value = substitute(text, vars);
    if (value.startsWith("#")) return hex(value);
    if (!value.startsWith("color-mix(")) throw new Error(`Not a colour: ${value}`);
    const [space, ...parts] = args(inner(value));
    expect(space).toBe("in srgb");
    const [a, b] = parts.map((part) => {
      const share = / ([\d.]+)%$/.exec(part);
      return { color: color(part.replace(/ [\d.]+%$/, ""), vars), share: share ? Number(share[1]) / 100 : undefined };
    });
    const p = a!.share ?? 1 - b!.share!;
    const alpha = a!.color[3] * p + b!.color[3] * (1 - p);
    const mix = (i: 0 | 1 | 2): number => (alpha === 0 ? 0 : (a!.color[i] * a!.color[3] * p + b!.color[i] * b!.color[3] * (1 - p)) / alpha);
    return [mix(0), mix(1), mix(2), alpha];
  };
  const over = ([r, g, b, a]: Rgba, [r2, g2, b2]: Rgba): Rgba => [r * a + r2 * (1 - a), g * a + g2 * (1 - a), b * a + b2 * (1 - a), 1];
  const luminance = (rgb: Rgba): number => {
    const [r, g, b] = rgb.slice(0, 3).map((channel) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: Rgba, b: Rgba): number => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
    return (high + 0.05) / (low + 0.05);
  };

  /** What a theme sets on the host, in the order of the cascade */
  const varsOf = (theme: string, isDark: boolean, outside: Record<string, string> = {}): Vars => {
    const vars = new Map(Object.entries(outside));
    const dark = "@media(prefers-color-scheme:dark){";
    const at = UI_CSS.indexOf(dark);
    const end = UI_CSS.indexOf("}}", at) + 2;
    const read = (css: string): void => {
      for (const [, selector, body] of css.matchAll(/(:host[^{]*)\{([^}]*)\}/g)) {
        if (selector !== ":host" && selector !== `:host([data-theme=${theme}])`) continue;
        for (const line of body!.split(";")) {
          const colon = line.indexOf(":");
          if (line.startsWith("--")) vars.set(line.slice(0, colon), line.slice(colon + 1));
        }
      }
    };
    read(UI_CSS.slice(0, at));
    if (isDark) read(`${UI_CSS.slice(at + dark.length, end - 1)}`);
    read(UI_CSS.slice(end));
    return vars;
  };
  const INKS = ["fg", "dim", "accent", "ok", "warn", "err", "caution"];
  const cases = THEME_NAMES.flatMap((theme) => (theme === "system" ? [[theme, false], [theme, true]] : [[theme, false]]) as [string, boolean][]);

  it.each(cases)("%s (dark system: %s): all text is at least 4.5:1 on whatever it stands on", (theme, isDark) => {
    const vars = varsOf(theme, isDark);
    const at = (name: string): Rgba => color(`var(--ui-${name})`, vars);
    const surfaces = ["bg", "canvas", "raised"].map((name) => [name, at(name)] as const);
    const washed = surfaces.map(([name, below]) => [`${name}, hovered`, over(at("hover"), below)] as const);
    // `.dbg-row[data-tone]`
    const share = /\.dbg-row\[data-tone\]\{background:color-mix\(in srgb,var\(--tone\) (\d+)%,#0000\)/.exec(UI_CSS)![1]!;
    const tinted = ["accent", "ok", "warn", "err", "caution"].map(
      (name) => [`canvas, ${name}`, over(color(`color-mix(in srgb,var(--ui-${name}) ${share}%,#0000)`, vars), at("canvas"))] as const,
    );
    for (const [name, surface] of [...surfaces, ...washed, ...tinted]) {
      expect(surface[3], name).toBe(1);
      for (const ink of INKS) expect(contrast(at(ink), surface), `${ink} on ${name}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("system is dark or light, as the reader's system is", () => {
    const mixed = (theme: string, isDark: boolean): Rgba[] => [...INKS, "bg", "canvas", "raised", "line"].map((name) => color(`var(--ui-${name})`, varsOf(theme, isDark)));
    expect(mixed("system", true)).toEqual(mixed("dark", false));
    expect(mixed("system", false)).toEqual(mixed("light", false));
    expect(mixed("dark", true)).toEqual(mixed("dark", false));
    expect(mixed("paper", true)).toEqual(mixed("paper", false));
  });

  it("takes every colour from the page's `--dbg-*` first, and mixes the rest from it", () => {
    const names = {
      bg: "bg", fg: "text", dim: "muted", accent: "accent", ok: "success", warn: "warn", err: "error", line: "line",
      canvas: "canvas", raised: "raised", hover: "hover", caution: "caution", off: "led-off",
    };
    for (const [theme, isDark] of cases) {
      for (const [name, outside] of Object.entries(names)) {
        expect(color(`var(--ui-${name})`, varsOf(theme, isDark, { [`--dbg-${outside}`]: "#123456" })), `${theme} ${name}`).toEqual([18, 52, 86, 1]);
      }
    }
    expect(color("var(--ui-raised)", varsOf("light", false, { "--dbg-bg": "#000000" }))).toEqual([127.5, 127.5, 127.5, 1]);
  });
});

describe("rect", () => {
  const viewport: Rect = { x: 0, y: 0, width: 1000, height: 800 };
  const middle: Rect = { x: 480, y: 390, width: 40, height: 20 };
  const size = { width: 200, height: 100 };

  it("puts a box on any side, its start, center or end in line", () => {
    const at = (side: Side, align?: -1 | 0 | 1): Rect => computePlacement({ anchor: middle, size, viewport, side, align }).rect;
    expect(at("top")).toEqual({ x: 480, y: 286, ...size });
    expect(at("bottom", 0)).toEqual({ x: 400, y: 414, ...size });
    expect(at("bottom", 1)).toEqual({ x: 320, y: 414, ...size });
    expect(at("left")).toEqual({ x: 276, y: 390, ...size });
    expect(at("right", 1)).toEqual({ x: 524, y: 310, ...size });
  });

  it.each([
    ["top", "bottom", { x: 480, y: 10 }],
    ["bottom", "top", { x: 480, y: 770 }],
    ["left", "right", { x: 10, y: 390 }],
    ["right", "left", { x: 950, y: 390 }],
  ] as const)("flips from the %s to the %s where it doesn't fit", (side, other, corner) => {
    const anchor = { ...middle, ...corner };
    expect(computePlacement({ anchor, size, viewport, side })).toMatchObject({ side: other, flipped: true, resized: false });
    const kept = computePlacement({ anchor, size, viewport, side, flip: false });
    expect(kept).toMatchObject({ side, flipped: false, slid: true });
  });

  it("is cut to the larger side where it fits on neither", () => {
    const placed = computePlacement({ anchor: { x: 100, y: 500, width: 40, height: 20 }, size: { width: 200, height: 900 }, viewport, side: "bottom" });
    expect(placed).toEqual({ rect: { x: 100, y: 8, width: 200, height: 488 }, side: "top", flipped: true, slid: false, resized: true });
  });

  it("clamps without resizing, and shows the start of what is too large", () => {
    expect(clampToViewport({ x: -50, y: 790, width: 100, height: 100 }, viewport)).toEqual({ x: 0, y: 700, width: 100, height: 100 });
    expect(clampToViewport({ x: 950, y: -5, width: 100, height: 10 }, viewport, 8)).toEqual({ x: 892, y: 8, width: 100, height: 10 });
    expect(clampToViewport({ x: 300, y: 0, width: 2000, height: 10 }, viewport)).toMatchObject({ x: 0, width: 2000 });
  });

  it("stays in the viewport, and clear of its anchor where there is room", () => {
    const length = fc.integer({ min: 0, max: 1500 });
    fc.assert(
      fc.property(
        fc.record({ x: fc.integer({ min: -100, max: 1100 }), y: fc.integer({ min: -100, max: 900 }), width: fc.integer({ min: 0, max: 300 }), height: fc.integer({ min: 0, max: 300 }) }),
        fc.record({ width: length, height: length }),
        fc.constantFrom(...SIDES),
        fc.constantFrom(-1 as const, 0 as const, 1 as const),
        (anchor, wants, side, align) => {
          const { rect, resized, side: on } = computePlacement({ anchor, size: wants, viewport, side, align });
          expect(rect.x).toBeGreaterThanOrEqual(8);
          expect(rect.y).toBeGreaterThanOrEqual(8);
          expect(rect.x + rect.width).toBeLessThanOrEqual(992);
          expect(rect.y + rect.height).toBeLessThanOrEqual(792);
          expect(resized).toBe(rect.width < wants.width || rect.height < wants.height);
          const room = { top: anchor.y - 12, left: anchor.x - 12, bottom: 788 - anchor.y - anchor.height, right: 988 - anchor.x - anchor.width }[on];
          const isApart = { top: rect.y + rect.height <= anchor.y, bottom: rect.y >= anchor.y + anchor.height, left: rect.x + rect.width <= anchor.x, right: rect.x >= anchor.x + anchor.width }[on];
          const isOnPage = anchor.x >= 0 && anchor.y >= 0 && anchor.x + anchor.width <= 1000 && anchor.y + anchor.height <= 800;
          if (room >= 96 && isOnPage) expect(isApart).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe("mountShadowHost", () => {
  const cssOf = (of: ShadowHost): string[] =>
    of.shadowRoot.adoptedStyleSheets.map((sheet) => [...sheet.cssRules].map((rule) => rule.cssText).join("\n"));

  it("is on the page at once, styled, with a portal root beside the container", () => {
    expect(host.element.isConnected).toBe(true);
    expect(host.element.localName).toBe("devtools-host");
    expect(host.element.shadowRoot).toBe(host.shadowRoot);
    expect(host.element.dataset.theme).toBe("system");
    expect(host.portalRoot.parentNode).toBe(host.shadowRoot);
    expect(host.container.parentNode).toBe(host.shadowRoot);
    expect(host.container.contains(host.portalRoot)).toBe(false);
    expect(host.portalRoot.matches("[data-portal-root]")).toBe(true);
    expect(host.shadowRoot.adoptedStyleSheets).toHaveLength(2);
    host.setTheme("paper");
    expect(host.element.dataset.theme).toBe("paper");
  });

  it("adds, replaces and removes sheets in the same breath, and keeps their order", () => {
    host.addSheet("a", ".a{color:red}");
    host.addSheet("b", ".b{color:red}");
    expect(cssOf(host).slice(2)).toEqual([expect.stringContaining(".a"), expect.stringContaining(".b")]);
    const [, , first] = host.shadowRoot.adoptedStyleSheets;
    host.addSheet("a", ".a2{color:red}");
    expect(host.shadowRoot.adoptedStyleSheets[2]).toBe(first);
    expect(cssOf(host)[2]).toContain(".a2");
    host.setBaseCss(".mine{color:red}");
    expect(cssOf(host)[1]).toContain(".mine");
    host.removeSheet("a");
    host.removeSheet("nothing");
    expect(cssOf(host).slice(2)).toEqual([expect.stringContaining(".b")]);
    expect(host.shadowRoot.querySelector("style")).toBeNull();
  });

  it("no plugin's id is one of its own sheets", () => {
    for (const id of ["host", "base"]) {
      host.addSheet(id, ".x{color:red}");
      host.removeSheet(id);
    }
    expect(host.shadowRoot.adoptedStyleSheets).toHaveLength(2);
  });

  it.each([
    ["there are no constructed sheets", class { constructor() { throw new TypeError("Illegal constructor"); } }],
    ["they can't be filled", class {}],
    ["filling one throws", class { replaceSync() { throw new Error("no"); } }],
  ])("falls back to `<style>` with the nonce where %s", (_where, sheet) => {
    vi.stubGlobal("CSSStyleSheet", sheet);
    const old = mountShadowHost({ cspNonce: "n0nce", theme: "dark" });
    old.addSheet("a", ".a{}");
    old.addSheet("b", ".b{}");
    old.addSheet("a", ".a2{}");
    const styles = (): HTMLStyleElement[] => [...old.shadowRoot.querySelectorAll("style")];
    expect(styles().map(({ textContent }) => textContent)).toEqual([HOST_CSS, UI_CSS, ".a2{}", ".b{}"]);
    expect(styles().every((style) => style.nonce === "n0nce" || style.getAttribute("nonce") === "n0nce")).toBe(true);
    // Ahead of what they style
    expect(old.container.previousElementSibling).toBe(styles()[3]);
    // None was adopted on the way
    expect(old.shadowRoot.adoptedStyleSheets).toHaveLength(0);
    old.removeSheet("a");
    expect(styles()).toHaveLength(3);
    old.remove();
  });

  it("goes on the root element where a script in the head runs before there is a body", () => {
    const body = vi.spyOn(document, "body", "get").mockReturnValue(null as unknown as HTMLElement);
    const early = mountShadowHost({ tagName: "early-host" });
    expect(early.element.parentNode).toBe(document.documentElement);
    body.mockRestore();
    early.remove();
  });

  it("takes off what a dialog library puts on it, unless it is told not to", async () => {
    const hide = (of: ShadowHost): void => {
      of.element.setAttribute("inert", "");
      of.element.setAttribute("aria-hidden", "true");
    };
    const settle = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    hide(host);
    await settle();
    expect(host.element.hasAttribute("inert") || host.element.hasAttribute("aria-hidden")).toBe(false);
    host.setStayInteractive(false);
    hide(host);
    await settle();
    expect(host.element.hasAttribute("inert") && host.element.hasAttribute("aria-hidden")).toBe(true);
    host.setStayInteractive(true);
    expect(host.element.hasAttribute("inert") || host.element.hasAttribute("aria-hidden")).toBe(false);
  });

  it("keeps presses and plain keys from the page's own handlers", () => {
    const heard = vi.fn();
    const types = ["pointerdown", "mousedown", "focusin", "keydown"];
    for (const name of types) document.addEventListener(name, heard);
    const field = host.container.appendChild(document.createElement("input"));
    pressOn(field);
    act(() => field.focus());
    key(field, { key: "a", code: "KeyA" });
    expect(heard).not.toHaveBeenCalled();
    host.setStayInteractive(false);
    pressOn(field);
    expect(heard).toHaveBeenCalledOnce();
    for (const name of types) document.removeEventListener(name, heard);
  });

  it("goes into the top layer, on top each time, with its focus kept", () => {
    const calls: string[] = [];
    const proto = HTMLElement.prototype as { showPopover?: () => void; hidePopover?: () => void };
    const before = { ...Object.getOwnPropertyDescriptors(proto) };
    proto.showPopover = () => void calls.push("show");
    proto.hidePopover = () => void calls.push("hide");
    const field = host.container.appendChild(document.createElement("input"));
    field.focus();
    host.element.remove();
    host.raise();
    expect(host.element.isConnected).toBe(true);
    expect(calls).toEqual(["show"]);
    for (const name of ["showPopover", "hidePopover"] as const) {
      if (before[name]) Object.defineProperty(proto, name, before[name]);
      else delete proto[name];
    }
  });

  it("publishes the room it takes on one axis at a time, under any names", () => {
    const other = mountShadowHost({ tagName: "my-tools", heightVar: "--h", widthVar: "--w" });
    const room = (): string[] => ["--h", "--w"].map((name) => document.documentElement.style.getPropertyValue(name));
    other.publishRoom(120.4, "bottom");
    expect(room()).toEqual(["120px", ""]);
    other.publishRoom(300, "left");
    expect(room()).toEqual(["", "300px"]);
    other.publishRoom(null, "right");
    expect(room()).toEqual(["", ""]);
    other.publishRoom(9, "top");
    other.remove();
    expect(room()).toEqual(["", ""]);
    // What is unmounted late says nothing of the room any more
    other.publishRoom(9, "top");
    other.raise();
    expect(room()).toEqual(["", ""]);
    expect(other.element.isConnected).toBe(false);
  });
});

describe("shortcuts", () => {
  const run = vi.fn();
  let inside: HTMLInputElement;
  let outside: HTMLInputElement;
  beforeEach(() => {
    run.mockReset();
    inside = host.container.appendChild(document.createElement("input"));
    outside = document.body.appendChild(document.createElement("input"));
  });

  it("the toggle counts anywhere but in a field, by the key's place and exactly its modifiers", () => {
    host.shortcuts.setToggle(DEFAULT_TOGGLE, run);
    const toggle = { key: "Î", code: "KeyD", altKey: true, shiftKey: true };
    expect(key(document.body, toggle).defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    for (const more of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: false }, { code: "KeyE" }, { repeat: true }]) {
      expect(key(document.body, { ...toggle, ...more }).defaultPrevented).toBe(false);
    }
    key(outside, toggle);
    key(inside, toggle);
    for (const tag of ["textarea", "select"]) key(document.body.appendChild(document.createElement(tag)), toggle);
    const editable = document.body.appendChild(document.createElement("div"));
    Object.defineProperty(editable, "isContentEditable", { value: true });
    key(editable, toggle);
    expect(run).toHaveBeenCalledTimes(1);
    host.shortcuts.setToggle(false);
    key(document.body, toggle);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("its own keys count only with the focus inside, and a plain one not in a field", () => {
    const unbind = host.shortcuts.bind(PALETTE_SHORTCUT, run);
    host.shortcuts.bind({ code: "Slash" }, run);
    key(outside, CTRL_K);
    expect(run).not.toHaveBeenCalled();
    inside.focus();
    key(inside, CTRL_K);
    key(inside, CMD_K);
    expect(run).toHaveBeenCalledTimes(2);
    // Both at once is another key
    key(inside, { ...CTRL_K, metaKey: true });
    key(inside, { key: "/", code: "Slash" });
    expect(run).toHaveBeenCalledTimes(2);
    const button = host.container.appendChild(document.createElement("button"));
    button.focus();
    key(button, { key: "/", code: "Slash" });
    expect(run).toHaveBeenCalledTimes(3);
    unbind();
    key(button, CTRL_K);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("a key held down is taken from the page and runs once", () => {
    host.shortcuts.bind(PALETTE_SHORTCUT, run);
    inside.focus();
    key(inside, CTRL_K);
    expect(key(inside, { ...CTRL_K, repeat: true }).defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledOnce();
  });

  it("Escape closes the last thing opened, whatever the order they go in, and the base last", () => {
    const closed: string[] = [];
    const stack: { readonly name: string; pop(): void }[] = [];
    const push = (name: string, base = false): void => {
      const pop = host.shortcuts.pushEscape(() => {
        closed.push(name);
        pop();
      }, { base });
      stack.push({ name, pop });
    };
    push("popover");
    push("panel", true);
    push("gone");
    push("palette");
    stack[2]!.pop();
    inside.focus();
    for (let i = 0; i < 3; i++) expect(key(inside, ESCAPE).defaultPrevented).toBe(true);
    expect(closed).toEqual(["palette", "popover", "panel"]);
    // With nothing left to close it is the page's
    expect(key(inside, ESCAPE).defaultPrevented).toBe(false);
  });

  it("hears nothing once disposed", () => {
    host.shortcuts.bind(PALETTE_SHORTCUT, run);
    host.shortcuts.setToggle(DEFAULT_TOGGLE, run);
    host.remove();
    document.body.append(host.element);
    inside.focus();
    key(inside, CTRL_K);
    key(document.body, { code: "KeyD", altKey: true, shiftKey: true });
    expect(run).not.toHaveBeenCalled();
  });
});

describe("R14: ⌘K and Escape between the page and the panel", () => {
  const onHostCapture = vi.fn();
  const onHostBubble = vi.fn();
  const listen = (event: KeyboardEvent, heard: () => void): void => {
    if (event.code === "KeyK" || event.key === "Escape") heard();
  };
  const capture = (event: KeyboardEvent): void => listen(event, onHostCapture);
  const bubble = (event: KeyboardEvent): void => listen(event, onHostBubble);
  beforeEach(() => {
    onHostCapture.mockReset();
    onHostBubble.mockReset();
    window.addEventListener("keydown", capture, true);
    document.addEventListener("keydown", bubble);
  });
  afterEach(() => {
    window.removeEventListener("keydown", capture, true);
    document.removeEventListener("keydown", bubble);
  });
  const heard = (): number[] => [onHostCapture.mock.calls.length, onHostBubble.mock.calls.length];
  const onClosePanel = vi.fn();

  function Panel(): ReactElement {
    const [palette, setPalette] = useState(false);
    const [popover, setPopover] = useState(false);
    const anchor = useRef<HTMLButtonElement>(null);
    const tray = <Word ref={anchor} onClick={() => setPopover(true)}>Open</Word>;
    return (
      <DevtoolsShell host={host} label="tools" mode="tray" size={300} tray={tray} onModeChange={onClosePanel} onSizeChange={() => {}}>
        <Popover host={host} anchorRef={anchor} open={popover} label="box" onClose={() => setPopover(false)}>
          <button type="button">In the box</button>
        </Popover>
        <CommandPalette host={host} items={[]} open={palette} onOpenChange={setPalette} />
      </DevtoolsShell>
    );
  }
  // The shell shows its children in `full` only; here both float over the tray alone
  function Floating(): ReactElement {
    const [palette, setPalette] = useState(false);
    const [popover, setPopover] = useState(false);
    const anchor = useRef<HTMLButtonElement>(null);
    return (
      <>
        <DevtoolsShell
          host={host}
          label="tools"
          mode="tray"
          size={300}
          tray={<Word ref={anchor} onClick={() => setPopover(true)}>Open</Word>}
          onModeChange={onClosePanel}
          onSizeChange={() => {}}
        />
        <Popover host={host} anchorRef={anchor} open={popover} label="box" onClose={() => setPopover(false)}>
          <button type="button">In the box</button>
        </Popover>
        <CommandPalette host={host} items={[]} open={palette} onOpenChange={setPalette} />
      </>
    );
  }

  it("without the focus in the panel both are the page's alone", () => {
    render(<Floating />);
    for (const init of [CTRL_K, CMD_K, ESCAPE]) expect(key(document.body, init).defaultPrevented).toBe(false);
    expect(heard()).toEqual([3, 3]);
    expect(inShadow(".dbg-palette")).toBeNull();
    expect(onClosePanel).not.toHaveBeenCalled();
  });

  it("with it they are the panel's alone, and Escape closes what was opened last", () => {
    onClosePanel.mockReset();
    render(<Floating />);
    act(() => named("Open").focus());
    click(named("Open"));
    expect(inShadow(".dbg-popover")!.contains(host.shadowRoot.activeElement)).toBe(true);
    expect(key(host.shadowRoot.activeElement!, CTRL_K).defaultPrevented).toBe(true);
    expect(inShadow(".dbg-palette")).not.toBeNull();
    expect(host.shadowRoot.activeElement).toBe(inShadow(".dbg-palette input"));

    key(host.shadowRoot.activeElement!, ESCAPE);
    pass(200);
    expect([inShadow(".dbg-palette"), inShadow(".dbg-popover") !== null]).toEqual([null, true]);
    // Back where it came from
    expect(inShadow(".dbg-popover")!.contains(host.shadowRoot.activeElement)).toBe(true);
    key(host.shadowRoot.activeElement!, ESCAPE);
    pass(200);
    expect(inShadow(".dbg-popover")).toBeNull();
    expect(host.shadowRoot.activeElement).toBe(named("Open"));
    expect(onClosePanel).not.toHaveBeenCalled();
    key(host.shadowRoot.activeElement!, ESCAPE);
    expect(onClosePanel).toHaveBeenCalledExactlyOnceWith("none");
    expect(heard()).toEqual([0, 0]);
  });

  it("⌘K closes the palette again", () => {
    render(<Floating />);
    act(() => named("Open").focus());
    key(named("Open"), CMD_K);
    key(host.shadowRoot.activeElement!, CMD_K);
    pass(200);
    expect(inShadow(".dbg-palette")).toBeNull();
    expect(heard()).toEqual([0, 0]);
  });

  it("nothing of a closed panel hears them", () => {
    render(<Panel />);
    key(document.body, CTRL_K);
    unmount();
    key(document.body, CTRL_K);
    key(document.body, ESCAPE);
    expect(heard()).toEqual([3, 3]);
  });
});

describe("mountHeadlessAgentPill", () => {
  let pill: AgentPill;
  // happy-dom says it is automated
  beforeEach(() => void vi.spyOn(navigator, "webdriver", "get").mockReturnValue(false));
  afterEach(() => {
    pill.remove();
    vi.advanceTimersByTime(200);
  });
  const pillHost = (): HTMLElement | null => document.querySelector("devtools-agent-pill");
  const words = (): string[] =>
    [...pill.element!.querySelectorAll<HTMLElement>(".dbg-word")].filter(({ style }) => style.display !== "none").map((word) => word.textContent!);
  const press = (text: string): void => [...pill.element!.querySelectorAll("button")].find((button) => button.textContent!.startsWith(text))!.click();

  it("shows what the agent may do in a host of its own, and KILL cuts it off once", () => {
    const onKill = vi.fn();
    pill = mountHeadlessAgentPill({ mode: "control", onKill });
    expect(pillHost()!.shadowRoot!.contains(pill.element)).toBe(true);
    expect(words()).toEqual(["Agent", "Kill"]);
    const [status] = pill.element!.querySelectorAll<HTMLElement>("[role=status]");
    expect(status!.title).toContain("read and steer");
    expect(pill.element!.querySelector<HTMLElement>(".dbg-lamp")!.dataset.tone).toBe("warn");
    pill.update({ mode: "read" });
    expect(pill.element!.querySelector<HTMLElement>(".dbg-lamp")!.dataset.tone).toBe("led");
    press("Kill");
    press("Kill");
    expect(onKill).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(200);
    expect(pillHost()).toBeNull();
  });

  it("stays where the kill failed: the agent may still be there", () => {
    const onKill = vi.fn(() => {
      throw new Error("no");
    });
    const onError = vi.fn((event: Event) => event.preventDefault());
    window.addEventListener("error", onError);
    pill = mountHeadlessAgentPill({ mode: "read", onKill });
    try {
      press("Kill");
    } catch {
      // happy-dom may hand it on
    }
    vi.advanceTimersByTime(200);
    expect(onKill).toHaveBeenCalledOnce();
    expect(pillHost()).not.toBeNull();
    window.removeEventListener("error", onError);
  });

  it("offers to pair, with the code, or to reconnect, while no agent is there", () => {
    const [onPair, onReconnect] = [vi.fn(), vi.fn()];
    pill = mountHeadlessAgentPill({ mode: "read", connected: false, pairingCode: "4711", onKill: vi.fn(), onPair, onReconnect });
    expect(words()).toEqual(["Agent", "Pair 4711", "Kill"]);
    press("Pair");
    expect(onPair).toHaveBeenCalledOnce();
    pill.update({ connected: true });
    expect(words()).toEqual(["Agent", "Kill"]);
    pill.remove();
    vi.advanceTimersByTime(200);
    pill = mountHeadlessAgentPill({ mode: "read", connected: false, pairingCode: "4711", onKill: vi.fn(), onReconnect });
    expect(words()).toEqual(["Agent 4711", "Reconnect", "Kill"]);
    press("Reconnect");
    expect(onReconnect).toHaveBeenCalledOnce();
  });

  it("lives in a host it is given, and leaves that one on the page", () => {
    pill = mountHeadlessAgentPill({ shadowHost: host, mode: "write", onKill: vi.fn() });
    expect(pillHost()).toBeNull();
    expect(pill.element!.parentNode).toBe(host.shadowRoot);
    pill.remove();
    vi.advanceTimersByTime(200);
    expect(pill.element!.isConnected).toBe(false);
    expect(host.element.isConnected).toBe(true);
  });

  it("has a sheet of its own there, with every colour the dark theme's", () => {
    pill = mountHeadlessAgentPill({ mode: "read", onKill: vi.fn() });
    const root = pillHost()!.shadowRoot!;
    expect(root.adoptedStyleSheets).toHaveLength(1);
    expect(root.querySelector("style")).toBeNull();
    const colours = [...PILL_CSS.matchAll(/var\((--dbg-[\w-]+),(#\w+)\)/g)].map(([whole]) => whole);
    expect(new Set(colours).size).toBeGreaterThanOrEqual(5);
    const dark = UI_CSS.slice(UI_CSS.indexOf(":host([data-theme=dark])"), UI_CSS.indexOf(":host([data-theme=surface])"));
    for (const colour of colours) expect(dark).toContain(colour);
    expect(PILL_CSS).toContain("prefers-reduced-motion:reduce");
    pill.remove();
    vi.advanceTimersByTime(200);

    vi.stubGlobal("CSSStyleSheet", class {});
    pill = mountHeadlessAgentPill({ mode: "read", onKill: vi.fn() });
    expect(pillHost()!.shadowRoot!.querySelector("style")!.textContent).toBe(PILL_CSS);
  });

  it("can be used while a dialog library hides everything beside its dialog", async () => {
    pill = mountHeadlessAgentPill({ mode: "read", onKill: vi.fn() });
    pillHost()!.setAttribute("inert", "");
    pillHost()!.setAttribute("aria-hidden", "true");
    await vi.advanceTimersByTimeAsync(0);
    expect(pillHost()!.hasAttribute("inert") || pillHost()!.hasAttribute("aria-hidden")).toBe(false);
  });

  it("keeps Kill pointerdown, click, and plain keydown events from bubbling to the page", () => {
    const onKill = vi.fn();
    const seen: string[] = [];
    const record = (event: Event): void => void seen.push(event.type);
    for (const type of ["pointerdown", "click", "keydown"]) document.body.addEventListener(type, record);
    try {
      pill = mountHeadlessAgentPill({ mode: "read", onKill });
      const kill = [...pillHost()!.shadowRoot!.querySelectorAll("button")].find((button) => button.textContent === "Kill")!;
      pressOn(kill);
      key(kill, { key: "Enter", code: "Enter" });
      click(kill);
      expect(onKill).toHaveBeenCalledOnce();
      expect(seen).toEqual([]);
    } finally {
      for (const type of ["pointerdown", "click", "keydown"]) document.body.removeEventListener(type, record);
    }
  });

  it("shows nothing to a browser under automation", () => {
    vi.spyOn(navigator, "webdriver", "get").mockReturnValue(true);
    pill = mountHeadlessAgentPill({ mode: "read", onKill: vi.fn() });
    expect(pill.element).toBeNull();
    expect(pillHost()).toBeNull();
    pill.update({ connected: false });
  });
});

/** Boxes of known sizes, which happy-dom doesn't work out */
const sized = (sizes: Readonly<Record<string, readonly [width: number, height: number]>>): void => {
  const of = (el: HTMLElement): readonly [number, number] => Object.entries(sizes).find(([selector]) => el.matches(selector))?.[1] ?? [0, 0];
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return of(this)[0];
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return of(this)[1];
  });
};

describe("DevtoolsShell", () => {
  const onModeChange = vi.fn();
  const onSizeChange = vi.fn();
  beforeEach(() => {
    onModeChange.mockReset();
    onSizeChange.mockReset();
  });
  const show = (props: Partial<DevtoolsShellProps> = {}): void =>
    render(
      <StrictMode>
        <DevtoolsShell host={host} label="tools" mode="full" size={300} tray={<TrayBar actions={<Word>Close</Word>}>ready</TrayBar>} onModeChange={onModeChange} onSizeChange={onSizeChange} {...props}>
          <input id="view" />
        </DevtoolsShell>
      </StrictMode>,
    );
  const shell = (): HTMLElement => inShadow(".dbg-shell")!;
  const room = (): string[] => ["--debugsy-panel-h", "--debugsy-panel-w"].map((name) => document.documentElement.style.getPropertyValue(name));

  it.each(SIDES)("docks to the %s: its axis, the room it takes, and a slide back out", (edge) => {
    sized({ ".dbg-control": [110, 60], ".dbg-extended": [309, 309] });
    const across = edge === "left" || edge === "right";
    show({ edge });
    expect(shell().dataset).toMatchObject({ edge, axis: across ? "x" : "y", mode: "full" });
    expect(shell().style.getPropertyValue("--size")).toBe("300px");
    expect(room()).toEqual(across ? ["", "419px"] : ["369px", ""]);
    // The view stands beside the tray, not around it: it is no part of the tray's box
    expect(inShadow(".dbg-extended")!.nextElementSibling).toBe(inShadow(".dbg-control"));

    show({ edge, mode: "tray" });
    expect(inShadow(".dbg-extended")!.dataset.leaving).toBe("true");
    expect(inShadow(".dbg-extended")!.hasAttribute("inert")).toBe(true);
    expect(room()).toEqual(across ? ["", "110px"] : ["60px", ""]);
    pass(180);
    expect(inShadow(".dbg-extended")).toBeNull();

    show({ edge, mode: "none" });
    expect(shell().dataset.leaving).toBe("true");
    expect(room()).toEqual(["", ""]);
    pass(180);
    expect(shell()).toBeNull();
  });

  it("renders on a server, which has no window to measure", () => {
    const html = renderToString(
      <DevtoolsShell host={host} label="tools" mode="full" size={300} tray="ready" onModeChange={onModeChange} onSizeChange={onSizeChange} />,
    );
    expect(html).toContain("--size:0px");
    expect(html).toContain("ready");
  });

  it("goes to another edge with what is in it as it was", () => {
    show({ edge: "bottom" });
    const field = inShadow("#view");
    show({ edge: "left" });
    expect(inShadow("#view")).toBe(field);
    expect(shell().dataset.edge).toBe("left");
  });

  it.each([["bottom", 0, -40, "ArrowUp"], ["top", 0, 40, "ArrowDown"], ["right", -40, 0, "ArrowLeft"], ["left", 40, 0, "ArrowRight"]] as const)(
    "at the %s is made larger by a drag or a key into the page",
    (edge, dx, dy, arrow) => {
      show({ edge });
      const handle = inShadow(".dbg-edge")!;
      handle.setPointerCapture = () => {};
      const point = (name: string, x: number, y: number): void =>
        act(() => void handle.dispatchEvent(new PointerEvent(name, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y })));
      point("pointerdown", 400, 400);
      expect(shell().dataset.resizing).toBe("true");
      point("pointermove", 400 + dx, 400 + dy);
      expect(onSizeChange).toHaveBeenLastCalledWith(340);
      point("pointerup", 400, 400);
      expect(shell().dataset.resizing).toBeUndefined();
      key(handle, { key: arrow, shiftKey: true });
      expect(onSizeChange).toHaveBeenLastCalledWith(400);
      key(handle, { key: arrow });
      expect(onSizeChange).toHaveBeenLastCalledWith(320);
    },
  );

  it("is never larger than the window has room for", () => {
    sized({ ".dbg-control": [110, 60] });
    show({ size: 99_999 });
    expect(shell().style.getPropertyValue("--size")).toBe(`${window.innerHeight - 69}px`);
  });

  it("closes at a press on the page where it is told to, and not at one inside", () => {
    show({ closesOutside: true });
    pressOn(inShadow("#view")!);
    expect(onModeChange).not.toHaveBeenCalled();
    pressOn(document.body);
    expect(onModeChange).toHaveBeenCalledExactlyOnceWith("none");
    show({ closesOutside: false });
    pressOn(document.body);
    expect(onModeChange).toHaveBeenCalledOnce();
  });
});

describe("TabStrip", () => {
  it("moves by the arrows and around the end, and keeps a place for a count", () => {
    const onSelect = vi.fn();
    const tabs = [{ id: "a", label: "Log", badge: 120 }, { id: "b", label: "Errors", badge: null }, { id: "c", label: "Help" }];
    render(<TabStrip tabs={tabs} active="a" label="Views" panelId="p" onSelect={onSelect} />);
    const [a, b, c] = allInShadow("[role=tab]") as [HTMLElement, HTMLElement, HTMLElement];
    expect([a, b, c].map((tab) => [tab.getAttribute("aria-selected"), tab.tabIndex])).toEqual([["true", 0], ["false", -1], ["false", -1]]);
    expect([a, b, c].map((tab) => tab.querySelector("span")?.textContent)).toEqual(["99+", "", undefined]);
    expect(a.querySelector("span")!.style.minWidth).toBe(b.querySelector("span")!.style.minWidth);
    a.focus();
    key(a, { key: "ArrowLeft" });
    expect(onSelect).toHaveBeenLastCalledWith("c");
    expect(host.shadowRoot.activeElement).toBe(c);
    key(a, { key: "ArrowRight" });
    expect(onSelect).toHaveBeenLastCalledWith("b");
    click(c);
    expect(onSelect).toHaveBeenLastCalledWith("c");
  });
});

describe("Popover", () => {
  const onClose = vi.fn();
  beforeEach(() => onClose.mockReset());
  /** In a drawer that is moved, as while it slides in */
  function Drawer({ open, side }: { readonly open: boolean; readonly side?: Side }): ReactElement {
    const anchor = useRef<HTMLButtonElement>(null);
    return (
      <div id="drawer" style={{ transform: "translateY(10px)", backdropFilter: "blur(2px)" }}>
        <button type="button" id="anchor" ref={anchor}>x</button>
        <Popover host={host} anchorRef={anchor} open={open} side={side} label="Points" onClose={onClose}>
          <button type="button" id="inside">y</button>
        </Popover>
      </div>
    );
  }
  const box = (): HTMLElement => inShadow(".dbg-popover")!;
  const anchorAt = (rect: Rect): void => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return (this.id === "anchor" ? { ...rect, left: rect.x, top: rect.y } : { left: 0, top: 0, width: 0, height: 0 }) as DOMRect;
    });
  };

  it("stands in the portal root, outside anything that is transformed, where `rect` puts it", () => {
    sized({ ".dbg-popover": [200, 100] });
    for (const side of SIDES) {
      const anchor = { x: 300, y: 300, width: 40, height: 20 };
      anchorAt(anchor);
      render(<Drawer open side={side} />);
      expect(box().parentNode).toBe(host.portalRoot);
      expect(inShadow("#drawer")!.contains(box())).toBe(false);
      for (let at: Element | null = box(); at; at = at.parentElement) expect((at as HTMLElement).style.transform).toBe("");
      const { rect } = computePlacement({ anchor, size: { width: 200, height: 100 }, viewport: { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }, side });
      expect([box().style.left, box().style.top, box().dataset.side]).toEqual([`${rect.x}px`, `${rect.y}px`, side]);
    }
  });

  it("follows its anchor, and flips where it no longer fits", () => {
    sized({ ".dbg-popover": [200, 100] });
    anchorAt({ x: 300, y: 300, width: 40, height: 20 });
    render(<Drawer open />);
    expect(box().dataset.side).toBe("top");
    anchorAt({ x: 300, y: 20, width: 40, height: 20 });
    act(() => void window.dispatchEvent(new Event("resize")));
    expect([box().dataset.side, box().style.top]).toEqual(["bottom", "44px"]);
    anchorAt({ x: 100, y: 20, width: 40, height: 20 });
    act(() => void inShadow("#drawer")!.dispatchEvent(new Event("scroll")));
    expect(box().style.left).toBe("100px");
  });

  it("closes at a press anywhere but in it and on its anchor, and gives the focus back", () => {
    render(<Drawer open />);
    expect(host.shadowRoot.activeElement).toBe(box());
    pressOn(inShadow("#inside")!);
    pressOn(inShadow("#anchor")!);
    expect(onClose).not.toHaveBeenCalled();
    pressOn(inShadow("#drawer")!);
    pressOn(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);
    render(<Drawer open={false} />);
    expect(box().dataset.leaving).toBe("true");
    expect(host.shadowRoot.activeElement).toBe(inShadow("#anchor"));
    pressOn(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);
    pass(180);
    expect(box()).toBeNull();
  });

  it("is measured no more on its way out, which in Chromium would take the focus before it goes back", () => {
    let measured = 0;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      if (!this.classList.contains("dbg-popover")) return 0;
      measured++;
      // A layout takes the focus from what is inert by then
      if (this.hasAttribute("inert") && this.contains(host.shadowRoot.activeElement)) (host.shadowRoot.activeElement as HTMLElement).blur();
      return 200;
    });
    render(<Drawer open />);
    inShadow("#inside")!.focus();
    const before = measured;
    expect(before).toBeGreaterThan(0);
    render(<Drawer open={false} />);
    act(() => void window.dispatchEvent(new Event("resize")));
    expect([measured, host.shadowRoot.activeElement]).toEqual([before, inShadow("#anchor")]);
  });
});

describe("CommandPalette", () => {
  const runs = { log: vi.fn(), clear: vi.fn(), theme: vi.fn(), errors: vi.fn() };
  const items: readonly CommandItem[] = [
    { id: "log", label: "Show the log", group: "View", run: runs.log },
    { id: "clear", label: "Clear", group: "Log", keywords: ["empty", "reset"], shortcut: "C", run: runs.clear },
    { id: "theme", label: "Theme: paper", group: "Look", run: runs.theme },
    { id: "errors", label: "Show errors", group: "View", run: runs.errors },
  ];
  const ids = (query: string): string[] => filterCommands(items, query).map(({ id }) => id);
  const onOpenChange = vi.fn();
  beforeEach(() => {
    onOpenChange.mockReset();
    for (const run of Object.values(runs)) run.mockReset();
  });
  const show = (open = true): void => render(<CommandPalette host={host} items={items} open={open} onOpenChange={onOpenChange} />);
  const field = (): HTMLInputElement => inShadow<HTMLInputElement>(".dbg-palette input")!;
  const selected = (): string[] => allInShadow("[role=option][aria-selected=true]").map(({ textContent }) => textContent!);

  it("finds by every word, in the label, the group or the keywords, the best first and groups together", () => {
    expect(ids("")).toEqual(["log", "errors", "clear", "theme"]);
    expect(ids("  SHOW err ")).toEqual(["errors"]);
    expect(ids("empty")).toEqual(["clear"]);
    // "Clear" is in the group Log; "Show the log" has it in its label
    expect(ids("log")).toEqual(["log", "clear"]);
    expect(ids("show")).toEqual(["log", "errors"]);
    expect(ids("nothing")).toEqual([]);
  });

  it("filters as it is typed in, under the groups' headings", () => {
    show();
    expect(inShadow(".dbg-palette")!.closest("[data-portal-root]")).toBe(host.portalRoot);
    expect(host.shadowRoot.activeElement).toBe(field());
    expect(allInShadow(".dbg-group").map(({ textContent }) => textContent)).toEqual(["View", "Log", "Look"]);
    expect(inShadow("kbd")!.textContent).toBe("C");
    type(field(), "pap");
    expect(allInShadow("[role=option]").map(({ textContent }) => textContent)).toEqual(["Theme: paper"]);
    type(field(), "zzz");
    expect(inShadow(".dbg-options")!.textContent).toBe("No match");
    expect(key(field(), { key: "Enter" }).defaultPrevented).toBe(true);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("goes around by the arrows, and Enter runs what is chosen", () => {
    show();
    expect(selected()).toEqual(["Show the log"]);
    key(field(), { key: "ArrowUp" });
    expect(selected()).toEqual(["Theme: paper"]);
    expect(host.shadowRoot.getElementById(field().getAttribute("aria-activedescendant")!)!.textContent).toBe("Theme: paper");
    key(field(), { key: "ArrowDown" });
    key(field(), { key: "ArrowDown" });
    expect(selected()).toEqual(["Show errors"]);
    // Letters put together by an input method are not a choice yet
    key(field(), { key: "Enter", isComposing: true });
    expect(runs.errors).not.toHaveBeenCalled();
    key(field(), { key: "Enter" });
    expect(runs.errors).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("runs what is clicked, closes at a press beside it, and starts at the best match again", () => {
    show();
    key(field(), { key: "ArrowDown" });
    type(field(), "show");
    expect(selected()).toEqual(["Show the log"]);
    click(allInShadow("[role=option]")[1]!);
    expect(runs.errors).toHaveBeenCalledOnce();
    pressOn(field());
    expect(onOpenChange).toHaveBeenCalledOnce();
    pressOn(inShadow(".dbg-scrim")!);
    expect(onOpenChange).toHaveBeenCalledTimes(2);
    show(false);
    expect(inShadow(".dbg-scrim")!.dataset.leaving).toBe("true");
    key(field(), { key: "Enter" });
    expect(runs.log).not.toHaveBeenCalled();
    pass(180);
    expect(inShadow(".dbg-scrim")).toBeNull();
  });
});

describe("VirtualList", () => {
  interface Row {
    readonly id: RowKey;
  }
  const ROW = 24;
  const numbers = (from: number, to: number): Row[] => Array.from({ length: to - from + 1 }, (_, i) => ({ id: from + i }));
  const texts = (from: number, to: number): Row[] => numbers(from, to).map(({ id }) => ({ id: `row-${id}` }));
  const keyOf = ({ id }: Row): RowKey => id;
  let resize: () => void;
  let observers: number;
  /** Rows of known heights in a box of 240 px */
  const layOut = (heightOf: (row: HTMLElement) => number): void => {
    const callbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) {
        callbacks.push(callback);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { height: this.dataset.index ? heightOf(this) : 0, width: 0, top: 0, left: 0 } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(240);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
      return Number.parseFloat((this.firstElementChild as HTMLElement | null)?.style.height ?? "0");
    });
    observers = 0;
    resize = () => act(() => callbacks.forEach((callback) => callback([], {} as ResizeObserver)));
    Object.defineProperty(layOut, "count", { configurable: true, get: () => callbacks.length });
  };
  const show = (items: readonly Row[], more: Partial<VirtualListProps<Row>> = {}): void => {
    render(
      <VirtualList items={items} getKey={keyOf} label="rows" {...more}>
        {({ id }) => <span data-row-head="">{id}</span>}
      </VirtualList>,
    );
    pass(1);
    observers = (layOut as unknown as { count: number }).count;
  };
  const grid = (): HTMLElement => inShadow("[aria-label=rows]")!;
  const row = (id: RowKey): HTMLElement | undefined => allInShadow("[data-index]").find(({ textContent }) => textContent === String(id));
  const offset = (id: RowKey): number => Number.parseFloat(/translateY\((.*)px\)/.exec(row(id)!.style.transform)![1]!) - grid().scrollTop;
  const scrollTo = (top: number): void =>
    act(() => {
      grid().scrollTop = top;
      grid().dispatchEvent(new Event("scroll"));
    });

  it.each([["numbers", numbers, (n: number) => n], ["ids", texts, (n: number) => `row-${n}`]] as const)(
    "known by %s, moves no visible row as others open, grow, come and go",
    (_, rows, id) => {
      let inner = 200;
      layOut((el) => (el.getAttribute("aria-expanded") === "true" ? inner : ROW));
      const onExpand = vi.fn();
      show(rows(1, 400), { onExpand });
      expect(allInShadow("[data-index]").length).toBeLessThan(40);
      expect(observers).toBe(1);
      scrollTo(100 * ROW + 7);
      expect(offset(id(101))).toBe(-7);
      const expanded = new Set([id(104)]);
      show(rows(1, 400), { onExpand, expanded });
      expect(offset(id(101))).toBe(-7);
      expect(offset(id(105)) - offset(id(104))).toBe(200);
      show(rows(61, 440), { onExpand, expanded });
      expect(Math.abs(offset(id(101)) + 7)).toBeLessThanOrEqual(1);
      inner = 320;
      resize();
      expect(Math.abs(offset(id(101)) + 7)).toBeLessThanOrEqual(1);
      expect(offset(id(105)) - offset(id(104))).toBe(320);
      // One above what is on screen
      scrollTo(grid().scrollTop + 480);
      const before = offset(id(115));
      inner = 100;
      resize();
      show(rows(90, 460), { onExpand, expanded });
      expect(Math.abs(offset(id(115)) - before)).toBeLessThanOrEqual(1);
      expect(observers).toBe(1);
    },
  );

  it("holds the first row on screen that is left, whatever goes or comes around it", { timeout: 30_000 }, () => {
    let held = 0;
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 24, max: 300 }), { minLength: 80, maxLength: 80 }),
        fc.integer({ min: 0, max: 60 * ROW }),
        fc.uniqueArray(fc.integer({ min: 1, max: 80 }), { maxLength: 40 }),
        fc.integer({ min: 0, max: 30 }),
        (heights, top, gone, more) => {
          vi.restoreAllMocks();
          layOut((el) => heights[Number(el.textContent) - 1] ?? ROW);
          show(numbers(1, 80));
          scrollTo(top);
          // What a reader sees, by the heights alone: the first row with any of it below the top edge
          const onScreen = allInShadow("[data-index]")
            .map(({ textContent }) => Number(textContent))
            .sort((x, y) => x - y)
            .filter((id) => offset(id) + heights[id - 1]! > 0 && offset(id) < 240);
          const kept = onScreen.find((id) => !gone.includes(id));
          const before = kept === undefined ? 0 : offset(kept);
          show(numbers(1, 80 + more).filter(({ id }) => !gone.includes(id as number)));
          const now = grid().scrollTop;
          // At either end there is nowhere to scroll to
          if (kept !== undefined && now > 0 && now < grid().scrollHeight - 241) {
            held++;
            expect(Math.abs(offset(kept) - before)).toBeLessThanOrEqual(1);
          }
          render(null);
        },
      ),
      { numRuns: 60 },
    );
    expect(held).toBeGreaterThan(20);
  });

  it("shifts by hand, which is no scroll of the reader's", () => {
    layOut(() => ROW);
    const handleRef = { current: null as VirtualListHandle | null };
    const onScrollEvent = vi.fn();
    show(numbers(1, 100), { handleRef, onScrollEvent });
    scrollTo(480);
    expect(onScrollEvent).toHaveBeenCalledOnce();
    act(() => handleRef.current!.shift(30));
    act(() => void grid().dispatchEvent(new Event("scroll")));
    expect(grid().scrollTop).toBe(510);
    expect(onScrollEvent).toHaveBeenCalledOnce();
  });

  it("follows the end where it is told to, stops for whoever scrolls away, and goes back", () => {
    layOut(() => ROW);
    show(numbers(1, 50), { follow: "end" });
    expect(grid().scrollTop).toBe(50 * ROW - 240);
    show(numbers(1, 60), { follow: "end" });
    expect(grid().scrollTop).toBe(60 * ROW - 240);
    scrollTo(100);
    expect(named("Latest").hasAttribute("disabled")).toBe(false);
    show(numbers(1, 70), { follow: "end" });
    expect(grid().scrollTop).toBe(100);
    click(named("Latest"));
    // A browser stops at the end of the content, which happy-dom doesn't
    expect(grid().scrollTop).toBeGreaterThanOrEqual(70 * ROW - 240);
    expect(named("Latest").hasAttribute("disabled")).toBe(true);
    show(numbers(1, 80), { follow: "end" });
    expect(grid().scrollTop).toBe(80 * ROW - 240);
  });

  it("follows the start, and stops for a row that opens", () => {
    layOut(() => ROW);
    const down = (from: number, to: number): Row[] => numbers(from, to).reverse();
    show(down(1, 50), { follow: "start", onExpand: vi.fn() });
    show(down(1, 60), { follow: "start", onExpand: vi.fn() });
    expect(offset(60)).toBe(0);
    show(down(1, 60), { follow: "start", onExpand: vi.fn(), expanded: new Set([60]) });
    show(down(1, 65), { follow: "start", onExpand: vi.fn(), expanded: new Set([60]) });
    expect(offset(60)).toBe(0);
    expect(grid().scrollTop).toBe(5 * ROW);
  });

  it("is a treegrid to the keyboard, and a row that goes hands the focus on", () => {
    layOut(() => ROW);
    const [onExpand, onCopy] = [vi.fn(), vi.fn()];
    show(numbers(1, 100), { onExpand, onCopy });
    expect(grid().getAttribute("role")).toBe("treegrid");
    act(() => row(1)!.focus());
    key(row(1)!, { key: "ArrowDown" });
    expect(host.shadowRoot.activeElement).toBe(row(2));
    key(row(2)!, { key: "ArrowRight" });
    expect(onExpand).toHaveBeenLastCalledWith(2, true);
    key(row(2)!, { key: "c" });
    expect(onCopy).toHaveBeenCalledExactlyOnceWith({ id: 2 });
    show(numbers(5, 100), { onExpand, onCopy });
    expect(host.shadowRoot.activeElement).toBe(row(5));
    key(row(5)!, { key: "End" });
    expect(host.shadowRoot.activeElement).toBe(row(100));
    click(row(100)!.querySelector("[data-row-head]")!);
    expect(onExpand).toHaveBeenLastCalledWith(100, true);
  });
});

/** Runs a hook in a component of its own, under StrictMode, which mounts every effect twice */
function hook<P, R>(use: (props: P) => R, props: P): { readonly now: R; rerender(props: P): void } {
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
  };
}

describe("the hooks, over any items", () => {
  const letters = [..."abcdefgh"];

  it("useCopyProgression: the newest, then all, then over again", () => {
    const copy = hook<{ newestFirst?: boolean }, CopyProgression<string>>((given) => useCopyProgression<string>({ partialCount: 3, ...given }), {});
    expect(copy.now).toMatchObject({ state: 0, progress: 0, nextLabel: "Copy 3" });
    expect(copy.now.selectItems(letters)).toEqual(["f", "g", "h"]);
    expect(copy.now.hoverText(8, "depth: 3")).toBe("Copy the 3 newest of 8 (depth: 3)");
    expect(copy.now.hoverText(0)).toBe("Nothing to copy");
    copy.rerender({ newestFirst: true });
    expect(copy.now.selectItems(letters)).toEqual(["a", "b", "c"]);
    act(() => copy.now.advance());
    expect(copy.now.selectItems(letters)).toBe(letters);
    act(() => copy.now.advance());
    expect(copy.now).toMatchObject({ state: 2, progress: 100, nextLabel: "Copied" });
    expect(copy.now.selectItems(letters)).toEqual([]);
    pass(2999);
    expect(copy.now.state).toBe(2);
    pass(1);
    expect(copy.now.state).toBe(0);
  });

  it("useReadout: the pointer's text, then a notice, then the newest items", () => {
    const readout = hook<readonly string[], ReadoutControls<string>>((given) => useReadout(given), letters);
    expect(readout.now.readout).toEqual({ kind: "live", items: ["h", "g"] });
    act(() => readout.now.notify("Copied", { tone: "ok", progress: 150 }));
    expect(readout.now.readout).toEqual({ kind: "notice", text: "Copied", tone: "ok", progress: 100 });
    act(() => readout.now.hoverProps("Empties the log").onPointerEnter({} as never));
    expect(readout.now.readout).toEqual({ kind: "hover", text: "Empties the log" });
    act(() => readout.now.hoverProps("another's").onPointerLeave({} as never));
    expect(readout.now.readout.kind).toBe("hover");
    act(() => readout.now.hover(null));
    expect(readout.now.readout.kind).toBe("notice");
    pass(3000);
    expect(readout.now.readout.kind).toBe("live");
    act(() => readout.now.notify("Stays", { durationMs: Infinity }));
    pass(60_000);
    expect(readout.now.readout.kind).toBe("notice");
    act(() => readout.now.dismiss());
    expect(readout.now.readout.kind).toBe("live");
  });

  it("useSmartClear: one press on a live list, two where a snapshot shows", () => {
    const [onClearStorage, onResume] = [vi.fn(), vi.fn()];
    const at = (isPaused: boolean, isFollowing: boolean): SmartClearOptions => ({ isPaused, isFollowing, onClearStorage, onResume });
    const clear = hook<SmartClearOptions, SmartClear>(useSmartClear, at(false, true));
    const press = (): string => {
      let step = "";
      act(() => void (step = clear.now.handleClear()));
      return step;
    };
    expect(press()).toBe("cleared");
    clear.rerender(at(false, false));
    expect(press()).toBe("kept-snapshot");
    expect(clear.now.confirming).toBe(true);
    expect(press()).toBe("resumed");
    expect([onClearStorage.mock.calls.length, onResume.mock.calls.length]).toEqual([2, 1]);
    clear.rerender(at(true, true));
    press();
    pass(3000);
    expect(clear.now.confirming).toBe(false);
    press();
    clear.rerender(at(false, true));
    expect(clear.now.confirming).toBe(false);
  });

  it("useClickOutside: a press in none of the elements, while it is on", () => {
    const onClose = vi.fn();
    const [a, b] = [document.body.appendChild(document.createElement("div")), document.body.appendChild(document.createElement("div"))];
    const closing = hook<boolean, void>((on) => useClickOutside([{ current: a }, { current: b }, { current: host.element }], onClose, on), true);
    for (const target of [a, b, host.container]) pressOn(target);
    expect(onClose).not.toHaveBeenCalled();
    pressOn(document.body);
    expect(onClose).toHaveBeenCalledOnce();
    closing.rerender(false);
    pressOn(document.body);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("useLongPress: a hold, and not the click that ends it", () => {
    const [onHold, onClick] = [vi.fn(), vi.fn()];
    function Held(): ReactElement {
      return <div id="held" {...useLongPress(onHold)}><button type="button" onClick={onClick}>x</button></div>;
    }
    render(<Held />);
    pressOn(inShadow("#held")!);
    pass(500);
    expect(onHold).toHaveBeenCalledOnce();
    click(named("x"));
    expect(onClick).not.toHaveBeenCalled();
    click(named("x"));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("useLogsSelection: select all takes the container, from anywhere in the panel but a field", () => {
    const setBaseAndExtent = vi.fn();
    vi.spyOn(window, "getSelection").mockReturnValue({ setBaseAndExtent } as unknown as Selection);
    Object.assign(host.shadowRoot, { getSelection: () => ({ setBaseAndExtent }) });
    function Log(): ReactElement {
      const ref = useRef<HTMLDivElement>(null);
      useLogsSelection(ref);
      return <><div id="log" ref={ref}><i /><i /></div><button type="button">x</button><input /></>;
    }
    render(<Log />);
    const all = { key: "a", code: "KeyA", metaKey: true };
    expect(key(named("x"), all).defaultPrevented).toBe(true);
    expect(setBaseAndExtent).toHaveBeenCalledExactlyOnceWith(inShadow("#log"), 0, inShadow("#log"), 2);
    expect(key(inShadow("input")!, all).defaultPrevented).toBe(false);
    expect(key(document.body, all).defaultPrevented).toBe(false);
    // A press that focuses nothing leaves the key to the body
    pressOn(named("x"));
    expect(key(document.body, all).defaultPrevented).toBe(true);
    expect(setBaseAndExtent).toHaveBeenCalledTimes(2);
  });

  describe.each([{ newestFirst: true }, { newestFirst: false }])("useScrollFollowing, newest first: $newestFirst", ({ newestFirst }) => {
    let height = 1000;
    let now: ScrollFollowing<readonly number[]>;
    const at = (px: number): number => (newestFirst ? px : height - 200 - px);
    function List({ live, isPaused, report }: { readonly live: readonly number[]; readonly isPaused?: boolean; report(value: typeof now): void }): ReactElement {
      const containerRef = useRef<HTMLDivElement>(null);
      const value = useScrollFollowing({ containerRef, live, newestFirst, isPaused, itemHeight: 20 });
      report(value);
      return <div id="list" ref={containerRef} onScroll={value.onScroll} />;
    }
    const show = (live: readonly number[], isPaused = false): void => render(<List live={live} isPaused={isPaused} report={(value) => (now = value)} />);
    const scroll = (top: number): void =>
      act(() => {
        inShadow("#list")!.scrollTop = top;
        inShadow("#list")!.dispatchEvent(new Event("scroll", { bubbles: true }));
      });
    beforeEach(() => {
      height = 1000;
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => height);
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
      vi.spyOn(HTMLElement.prototype, "scrollTo").mockImplementation(function (this: HTMLElement, to?: unknown) {
        this.scrollTop = Math.min((to as ScrollToOptions).top!, height - 200);
      } as HTMLElement["scrollTo"]);
    });

    it("stays at the newest, freezes three rows away, and runs again when asked", () => {
      show([1]);
      expect(inShadow("#list")!.scrollTop).toBe(at(0));
      height = 1400;
      const live = [1, 2];
      show(live);
      expect(inShadow("#list")!.scrollTop).toBe(at(0));
      scroll(at(60));
      expect(now.isFollowing).toBe(true);
      scroll(at(61));
      expect(now.snapshot).toBe(live);
      const top = inShadow("#list")!.scrollTop;
      show([1, 2, 3]);
      expect(now.snapshot).toBe(live);
      expect(inShadow("#list")!.scrollTop).toBe(top);
      act(() => now.returnToFollowing());
      expect(now).toMatchObject({ isFollowing: true, snapshot: null });
      expect(inShadow("#list")!.scrollTop).toBe(at(0));
    });

    it("leaves a paused list alone", () => {
      show([1], true);
      scroll(at(300));
      expect(now.isFollowing).toBe(true);
      const top = inShadow("#list")!.scrollTop;
      show([1, 2], true);
      expect(inShadow("#list")!.scrollTop).toBe(top);
    });
  });
});
