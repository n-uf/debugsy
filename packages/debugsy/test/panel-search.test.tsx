import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { registerModule } from "../src/config";
import { DebugsyLook } from "../src/debugsy-look";
import { captureReactWarnings } from "../src/debugsy-react/react-capture";
import { getDebugsy } from "../src/debugsy-space/debugsy-space";
import type { LogLevel } from "../src/debugsy-space";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const dsy = getDebugsy();

registerModule("find", {
  label: "Find",
  emoji: "🔎",
  description: "panel search tests",
  points: {
    srchone: { emoji: "1", label: "One", description: "Test lines" },
    srchtwo: { emoji: "2", label: "Two", description: "Test lines" },
  },
});

// ─── helpers ─────────────────────────────────────────────────────────────────

let container: HTMLElement;
let root: Root;
/** How the panel is put on the page: as is, or as the body of an `<html>` the React root owns (Next.js) */
let wrap: (ui: React.ReactElement) => React.ReactElement = (ui) => ui;

/** Set by a block that wants a React root on `document`: the app then renders `<html>` itself. One root serves
 *  the whole block, and each test only swaps what it renders. (React marks `document` as listened-to when any
 *  container root is made, and then a later root on `document` would add no event listeners: the marker is
 *  cleared first. A page has one root, so this is a test-only matter.) */
let docRoot: Root | null = null;

function startDocumentRoot(): void {
  for (const key of Object.keys(document)) if (key.startsWith("_reactListening")) delete (document as any)[key];
  docRoot = createRoot(document as unknown as HTMLElement);
}

const EMPTY_PAGE = (
  <html>
    <head />
    <body />
  </html>
);

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  dsy.enable("srchone");
  dsy.enable("srchtwo");
  dsy.clearLogs();
  if (docRoot) {
    root = docRoot;
    container = document.body;
    wrap = (ui) => (
      <html>
        <head />
        <body>{ui}</body>
      </html>
    );
  } else {
    wrap = (ui) => ui;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
});

afterEach(() => {
  if (docRoot) act(() => root.render(EMPTY_PAGE));
  else act(() => root.unmount());
  if (container !== document.body) container.remove();
  dsy.clearLogs();
  vi.restoreAllMocks();
});

type Line = { point?: "srchone" | "srchtwo"; message: string; level?: LogLevel; tags?: string[]; data?: unknown };

function logLines(lines: Line[]): void {
  act(() => {
    for (const l of lines) dsy.log(l.point ?? "srchone", l.message, l.data, l.level ?? "info", l.tags);
  });
}

const LINES: Line[] = [
  { message: "Header rendered", level: "info", tags: ["render"] },
  { message: "Cart slow update", level: "warn", tags: ["render", "perf"] },
  { message: "Cart request failed", level: "error", tags: ["network"], data: { hidden: "zebra" } },
  { message: "Payment crashed", level: "critical", point: "srchtwo", tags: ["network", "perf"] },
];

/** The log's subscribers are told at most once a frame: let that pass */
const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });

function openPanel(props: Partial<React.ComponentProps<typeof DebugsyLook>> = {}): void {
  act(() => root.render(wrap(<DebugsyLook initialVisible initialIsCompact={false} {...props} />)));
}

const field = () => container.querySelector<HTMLInputElement>('input[aria-label="Find in log"]');
const rows = () => [...container.querySelectorAll(".dbg-log-row")].map((r) => r.textContent ?? "");
const messages = () => rows().filter(Boolean);
const levelGroup = () => container.querySelector<HTMLElement>('[role="group"][aria-label="Log level"]');
const wordIn = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === label) ?? null;
const chips = () => [...container.querySelectorAll<HTMLButtonElement>(".dbg-chip")].map((c) => c.textContent);
const stat = (label: string) => {
  const labels = [...container.querySelectorAll(".dbg-stat-label")];
  return labels.find((l) => l.textContent === label)?.nextElementSibling?.textContent;
};

function type(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function press(el: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    el.dispatchEvent(event);
  });
  return event;
}

const click = (el: Element | null) => {
  expect(el).not.toBeNull();
  act(() => {
    (el as HTMLElement).click();
  });
};

const panelIsOpen = () => container.querySelector(".dbg-root") !== null;

// ─── B2: find a line by text and level ──────────────────────────────────────

describe("the search field", () => {
  beforeEach(() => {
    logLines(LINES);
    openPanel();
  });

  it("is one field whose hint says what it searches, and it replaces the tag textarea", () => {
    expect(field()).not.toBeNull();
    expect(field()!.placeholder).toBe("message, point or tag");
    expect(container.querySelectorAll("input.dbg-field, textarea.dbg-field")).toHaveLength(1);
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("filters the log as you type: message, point name or tag, ignoring case", () => {
    expect(messages()).toHaveLength(4);
    type(field()!, "CART");
    expect(messages().map((m) => m)).toEqual([
      expect.stringContaining("Cart request failed"),
      expect.stringContaining("Cart slow update"),
    ]);
    type(field()!, "srchtwo"); // a point's name
    expect(messages()).toEqual([expect.stringContaining("Payment crashed")]);
    type(field()!, "NETWORK"); // a tag
    expect(messages()).toHaveLength(2);
  });

  it("does not search entry data, and takes plain text", () => {
    type(field()!, "zebra");
    expect(messages()).toHaveLength(0);
    type(field()!, "c.*t");
    expect(messages()).toHaveLength(0);
  });

  it("has the level words All, Warnings and Errors", () => {
    const group = levelGroup();
    expect(group).not.toBeNull();
    expect([...group!.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["All", "Warnings", "Errors"]);
    expect(wordIn(group, "All")!.getAttribute("aria-pressed")).toBe("true");
  });

  it("Warnings keeps warn, error and critical; Errors keeps error and critical", () => {
    click(wordIn(levelGroup(), "Warnings"));
    expect(messages()).toHaveLength(3);
    expect(messages().join("|")).not.toContain("Header rendered");
    click(wordIn(levelGroup(), "Errors"));
    expect(messages()).toHaveLength(2);
    expect(messages().join("|")).not.toContain("slow update");
    click(wordIn(levelGroup(), "All"));
    expect(messages()).toHaveLength(4);
  });

  it("applies text, level and tags together", () => {
    click(wordIn(levelGroup(), "Warnings"));
    const perf = [...container.querySelectorAll<HTMLButtonElement>(".dbg-chip")].find((c) => c.textContent === "perf")!;
    click(perf);
    expect(messages()).toHaveLength(2); // Cart slow update, Payment crashed
    type(field()!, "cart");
    expect(messages()).toEqual([expect.stringContaining("Cart slow update")]);
  });

  it("counts follow the filters, and the stats say so", () => {
    expect(stat("Total")).toBe("4");
    expect(stat("Filtered")).toBe("4");
    click(wordIn(levelGroup(), "Errors"));
    expect(stat("Total")).toBe("4");
    expect(stat("Filtered")).toBe("2");
    expect(stat("Active")).toBe("2");
  });

  it("narrows the offered tags, keeping the chosen ones", () => {
    expect(chips()).toEqual(["render", "perf", "network"]);
    click([...container.querySelectorAll<HTMLButtonElement>(".dbg-chip")].find((c) => c.textContent === "network")!);
    type(field()!, "per");
    expect(chips()).toEqual(["perf", "network"]); // network is chosen: it stays so it can be unchosen
    type(field()!, "");
    expect(chips()).toEqual(["render", "perf", "network"]);
  });

  it("copies the lines it shows", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    click(wordIn(levelGroup(), "Errors"));
    click(wordIn(container.querySelector(".dbg-actions"), "Copy"));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = String(writeText.mock.calls[0]![0]);
    expect(copied).toContain("Cart request failed");
    expect(copied).toContain("Payment crashed");
    expect(copied).not.toContain("Header rendered");
    expect(copied).not.toContain("Cart slow update");
  });

  it("applies to a paused list too, since the list is what you see", async () => {
    click(wordIn(container.querySelector(".dbg-actions"), "Pause"));
    logLines([{ message: "Cart arrived while paused", level: "info" }]);
    await flush();
    expect(messages()).toHaveLength(4);
    type(field()!, "payment");
    expect(messages()).toEqual([expect.stringContaining("Payment crashed")]);
    click(wordIn(levelGroup(), "Errors"));
    expect(messages()).toEqual([expect.stringContaining("Payment crashed")]);
    type(field()!, "");
    expect(messages()).toHaveLength(2);
  });

  it("freezes what the tags show, not what the text and level show", () => {
    type(field()!, "cart");
    click(wordIn(container.querySelector(".dbg-actions"), "Pause"));
    expect(messages()).toHaveLength(2);
    type(field()!, "payment"); // not in the lines shown at pause, but in the log then
    expect(messages()).toEqual([expect.stringContaining("Payment crashed")]);
  });

  it("says when the filters hide everything, and one action clears text, level and tags", () => {
    click([...container.querySelectorAll<HTMLButtonElement>(".dbg-chip")].find((c) => c.textContent === "render")!);
    click(wordIn(levelGroup(), "Errors"));
    type(field()!, "header");
    expect(messages()).toHaveLength(0);
    const empty = container.querySelector(".dbg-log-empty");
    expect(empty?.textContent).toContain("No logs match the filters");
    const clear = wordIn(empty, "Clear filters");
    click(clear);
    expect(field()!.value).toBe("");
    expect(wordIn(levelGroup(), "All")!.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll('.dbg-chip[data-active="true"]')).toHaveLength(0);
    expect(messages()).toHaveLength(4);
  });

  it("keeps the old empty message when there is nothing to filter", async () => {
    act(() => dsy.clearLogs());
    await flush();
    expect(container.querySelector(".dbg-log-empty")?.textContent).toContain("No debug logs yet");
    expect(wordIn(container.querySelector(".dbg-log-empty"), "Clear filters")).toBeNull();
  });

  it("keeps text, level and tags as long as the panel's tags stay: through close and reopen", () => {
    type(field()!, "cart");
    click(wordIn(levelGroup(), "Warnings"));
    click(wordIn(container.querySelector(".dbg-tray"), "Close"));
    expect(panelIsOpen()).toBe(false);
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "d", metaKey: true, bubbles: true }));
    });
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "d", metaKey: true, bubbles: true }));
    });
    expect(field()!.value).toBe("cart");
    expect(wordIn(levelGroup(), "Warnings")!.getAttribute("aria-pressed")).toBe("true");
  });
});

// ─── frozen lists, compact mode, truncation, expanded rows ──────────────────

const chip = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>(".dbg-chip")].find((c) => c.textContent === label) ?? null;

/** The user scrolls the log away from its newest end */
function scrollAway(): void {
  const scroller = container.querySelector<HTMLElement>(".dbg-log-scroll")!;
  Object.defineProperty(scroller, "scrollTop", { configurable: true, writable: true, value: 600 });
  act(() => {
    scroller.dispatchEvent(new Event("scroll"));
  });
}

const clickRow = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });

describe("a frozen list goes through the same point, tag, text and level chain as the live one", () => {
  beforeEach(() => {
    logLines(LINES);
    openPanel();
  });

  it("scrolled away with a tag chosen, it still shows only that tag's lines", () => {
    click(chip("network"));
    expect(messages()).toHaveLength(2);
    scrollAway();
    expect(container.textContent).toContain("Viewing snapshot");
    expect(messages()).toHaveLength(2);
    expect(messages().join("|")).not.toContain("Header rendered");
  });

  it("scrolled away, it does not bring back the lines of a disabled point", async () => {
    act(() => dsy.disable("srchtwo"));
    await flush();
    expect(messages()).toHaveLength(3);
    scrollAway();
    expect(messages()).toHaveLength(3);
    expect(messages().join("|")).not.toContain("Payment crashed");
    act(() => dsy.enable("srchtwo"));
  });

  it("picking a tag while paused narrows the frozen list", () => {
    click(wordIn(container.querySelector(".dbg-actions"), "Pause"));
    expect(messages()).toHaveLength(4);
    click(chip("network"));
    expect(messages()).toHaveLength(2);
    click(chip("network"));
    expect(messages()).toHaveLength(4);
  });

  it("pausing while the tags match nothing freezes the log, not an empty list", () => {
    click(chip("render"));
    click(chip("network")); // AND: no line has both
    expect(messages()).toHaveLength(0);
    click(wordIn(container.querySelector(".dbg-actions"), "Pause"));
    click(chip("network"));
    expect(messages()).toHaveLength(2); // render
    click(chip("render"));
    expect(messages()).toHaveLength(4);
  });

  it("pausing while the text matches nothing freezes the log too", () => {
    type(field()!, "zzzz");
    click(wordIn(container.querySelector(".dbg-actions"), "Pause"));
    type(field()!, "");
    expect(messages()).toHaveLength(4);
  });
});

describe("compact mode with filters hiding every line", () => {
  beforeEach(async () => {
    logLines(LINES);
    openPanel();
    type(field()!, "zzzz");
    click(wordIn(container.querySelector(".dbg-tray"), "Compact"));
    // The tray shows "Mode: Compact" first, for 1.5 s, then the lines or the empty message
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1700));
    });
  });

  it("says no logs match the filters, not that the log is empty, and offers Clear filters in the tray", () => {
    expect(container.querySelector(".dbg-body")).toBeNull();
    const tray = container.querySelector<HTMLElement>(".dbg-tray")!;
    expect(tray.textContent).toContain("No logs match the filters.");
    expect(tray.textContent).not.toContain("No debug logs yet");
    expect(wordIn(tray, "Clear filters")).not.toBeNull();
  });

  it("Clear filters brings the lines back", () => {
    click(wordIn(container.querySelector(".dbg-tray"), "Clear filters"));
    const tray = container.querySelector<HTMLElement>(".dbg-tray")!;
    expect(tray.textContent).not.toContain("No logs match");
    expect(tray.textContent).toContain("Payment crashed");
    expect(wordIn(tray, "Clear filters")).toBeNull();
  });

  it("still says the log is empty when it is", async () => {
    click(wordIn(container.querySelector(".dbg-tray"), "Clear filters"));
    act(() => dsy.clearLogs());
    await flush();
    expect(container.querySelector(".dbg-tray")!.textContent).toContain("No debug logs yet");
  });
});

describe("the truncation banner counts the filtered list", () => {
  const writeText = vi.fn();
  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    logLines(LINES);
    act(() => {
      for (let i = 0; i < 1100; i++) dsy.log("srchone", `bulk ${i}`, undefined, "info", ["bulk"]);
    });
    openPanel();
  });

  it("filters that leave few lines show no 'latest 1000 of N' banner, and Copy all stays reachable", () => {
    type(field()!, "cart");
    expect(messages()).toHaveLength(2);
    expect(container.textContent).not.toContain("Showing latest");
    expect(container.textContent).not.toMatch(/\d+ hidden/);
    click(wordIn(container.querySelector(".dbg-log-scroll"), "Copy all"));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(writeText.mock.calls[0]![0]))).toHaveLength(1104); // every entry
  });

  it("filters that still leave more than 1000 say so from the filtered count", () => {
    expect(container.textContent).toContain("Showing latest 1000 of 1104 logs");
    type(field()!, "bulk");
    expect(container.textContent).toContain("Showing latest 1000 of 1100 logs");
    expect(container.textContent).toContain("100 hidden");
    click(wordIn(container.querySelector(".dbg-log-scroll"), "Copy all"));
    expect(JSON.parse(String(writeText.mock.calls[0]![0]))).toHaveLength(1104);
  });
});

describe("an expanded row is tracked by its entry", () => {
  beforeEach(() => {
    logLines(LINES);
    openPanel();
  });

  const expandedRows = () => [...container.querySelectorAll(".dbg-log-row[data-expanded='true']")].map((r) => r.textContent ?? "");

  it("stays on the same entry as the list changes under it", async () => {
    const row = [...container.querySelectorAll(".dbg-log-row")].find((r) => r.textContent?.includes("Cart request failed"))!;
    clickRow(row);
    expect(expandedRows()).toEqual([expect.stringContaining("Cart request failed")]);
    type(field()!, "cart"); // the entry's position in the list changes
    expect(expandedRows()).toEqual([expect.stringContaining("Cart request failed")]);
    type(field()!, "");
    expect(expandedRows()).toEqual([expect.stringContaining("Cart request failed")]);
    logLines([{ message: "A newer line" }]); // a new line shifts every position
    await flush();
    expect(expandedRows()).toEqual([expect.stringContaining("Cart request failed")]);
  });
});

describe("after Clear filters", () => {
  it("the focus goes to the field", () => {
    logLines(LINES);
    openPanel();
    type(field()!, "zzzz");
    click(wordIn(container.querySelector(".dbg-log-empty"), "Clear filters"));
    expect(document.activeElement).toBe(field());
  });

  it("in compact mode, where the field is hidden, the focus goes to the neighbouring Expand word", () => {
    logLines(LINES);
    openPanel();
    type(field()!, "zzzz");
    click(wordIn(container.querySelector(".dbg-tray"), "Compact"));
    expect(container.querySelector(".dbg-body")).toBeNull();
    click(wordIn(container.querySelector(".dbg-tray"), "Clear filters"));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(wordIn(container.querySelector(".dbg-tray"), "Expand"));
  });
});

describe("an open React-warning row stays open when the warning repeats", () => {
  const CAPTURE_KEY = Symbol.for("@n-uf/debugsy/react-capture");
  const MAX_DEPTH =
    "Maximum update depth exceeded. This can happen when a component calls setState inside useEffect, but useEffect either doesn't have a dependency array, or one of the dependencies changes on every render.";
  const realError = console.error;
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });

  beforeEach(() => {
    dsy.enable("react");
  });
  afterEach(() => {
    captureReactWarnings(false);
    delete (globalThis as Record<symbol, unknown>)[CAPTURE_KEY];
    console.error = realError;
  });

  it("a repeat replaces the entry object, and the row keeps its expansion", async () => {
    captureReactWarnings(true);
    console.error(MAX_DEPTH);
    await settle();
    openPanel();
    const row = () => [...container.querySelectorAll(".dbg-log-row")].find((r) => r.textContent?.includes("Maximum update depth"))!;
    clickRow(row());
    expect(row().getAttribute("data-expanded")).toBe("true");
    console.error(MAX_DEPTH); // the same warning again: ×2, a new entry object in the log
    await settle();
    expect(row().textContent).toContain("×2");
    expect(row().getAttribute("data-expanded")).toBe("true");
  });
});

describe("Copy all stays in reach whenever fewer lines are shown than stored", () => {
  const writeText = vi.fn();
  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    act(() => {
      for (let i = 0; i < 900; i++) dsy.log("srchone", `one ${i}`, undefined, "info", ["a"]);
      for (let i = 0; i < 101; i++) dsy.log("srchtwo", `two ${i}`, undefined, "info", ["b"]);
    });
  });
  afterEach(() => act(() => dsy.enable("srchtwo")));

  it("a point is off and no filter is set: the notice and Copy all show, without '(filters on)'", async () => {
    act(() => dsy.disable("srchtwo"));
    openPanel();
    await flush();
    expect(container.textContent).toContain("Showing 900 of 1001 logs");
    expect(container.textContent).not.toContain("(filters on)");
    click(wordIn(container.querySelector(".dbg-log-scroll"), "Copy all"));
    expect(JSON.parse(String(writeText.mock.calls[0]![0]))).toHaveLength(1001);
  });

  it("a filter is on: it says so", async () => {
    openPanel();
    type(field()!, "one 1");
    expect(container.textContent).toContain("(filters on)");
  });

  it("nothing is hidden: no notice", () => {
    openPanel();
    expect(container.textContent).not.toContain("Showing 1001 of");
    expect(container.textContent).not.toContain("(filters on)");
  });
});

describe("the Pause and Health banners say how many of the frozen lines are shown", () => {
  beforeEach(() => {
    logLines(LINES);
    openPanel();
  });
  afterEach(() => act(() => dsy.enable("srchtwo")));
  const banner = () => container.querySelector(".dbg-log-scroll")!.textContent ?? "";

  it("Pause: 'M logs frozen' when nothing is hidden, 'N of M logs frozen' when the filters hide some", () => {
    click(wordIn(container.querySelector(".dbg-actions"), "Pause"));
    expect(banner()).toContain("4 logs frozen");
    expect(banner()).not.toContain(" of 4 logs frozen");
    type(field()!, "cart");
    expect(banner()).toContain("2 of 4 logs frozen");
    type(field()!, "");
    expect(banner()).toContain("4 logs frozen");
  });

  it("Pause: a point that is off hides lines too", async () => {
    click(wordIn(container.querySelector(".dbg-actions"), "Pause"));
    act(() => dsy.disable("srchtwo"));
    await flush();
    expect(banner()).toContain("3 of 4 logs frozen");
  });

  it("Health: the snapshot goes through the filters, and its banner counts shown of frozen", () => {
    click(wordIn(container.querySelector(".dbg-actions"), "Health"));
    expect(container.textContent).toContain("Viewing snapshot");
    expect(messages()).toHaveLength(4);
    expect(banner()).toContain("Viewing snapshot at 4 logs");
    click(chip("network"));
    expect(messages()).toHaveLength(2);
    expect(messages().join("|")).not.toContain("Header rendered");
    expect(banner()).toContain("Viewing snapshot at 2 of 4 logs");
    click(chip("network")); // unpicked: the snapshot's own lines are all back
    expect(messages()).toHaveLength(4);
    type(field()!, "cart");
    expect(messages()).toHaveLength(2);
  });
});

// Next.js App Router hydrates into `document`: React's own listeners then sit on the very node the panel's
// shortcuts listen on, and stopPropagation in a React handler cannot stop a sibling listener there. The same
// block runs with the root on a container and on the document.
describe.each(["container", "document"] as const)("typing in the field (React root on a %s)", (kind) => {
  let seen: KeyboardEvent[];
  const record = (e: Event) => seen.push(e as KeyboardEvent);

  beforeAll(() => {
    if (kind === "document") startDocumentRoot();
  });
  afterAll(() => {
    if (docRoot) act(() => docRoot!.unmount());
    docRoot = null;
  });

  beforeEach(() => {
    seen = [];
    logLines(LINES);
    openPanel();
    document.addEventListener("keydown", record);
    document.addEventListener("keyup", record);
    document.addEventListener("keypress", record);
  });
  afterEach(() => {
    document.removeEventListener("keydown", record);
    document.removeEventListener("keyup", record);
    document.removeEventListener("keypress", record);
  });

  it("keeps plain keys to itself: neither the panel nor the app's own shortcuts hear them", () => {
    for (const key of ["d", "k", "a", "ArrowDown", "ArrowUp", "ArrowLeft", "Enter", "Backspace"]) {
      press(field()!, key);
      act(() => {
        field()!.dispatchEvent(new KeyboardEvent("keypress", { key, bubbles: true }));
        field()!.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
      });
    }
    expect(seen).toHaveLength(0);
    expect(container.querySelector(".dbg-body")).not.toBeNull();
  });

  it.each([
    ["Cmd", { metaKey: true }],
    ["Ctrl", { ctrlKey: true }],
  ] as const)("%s+D from the field does what it does elsewhere: toggles the mode, and the panel prevents the default", (_name, mods) => {
    expect(container.querySelector(".dbg-body")).not.toBeNull();
    const event = press(field()!, "d", mods);
    expect(event.defaultPrevented).toBe(true);
    expect(container.querySelector(".dbg-body")).toBeNull(); // compact now
    expect(panelIsOpen()).toBe(true);
  });

  it.each([
    ["Cmd", { metaKey: true }],
    ["Ctrl", { ctrlKey: true }],
  ] as const)("%s+K from the field clears the logs, as elsewhere", async (_name, mods) => {
    const event = press(field()!, "k", mods);
    expect(event.defaultPrevented).toBe(true);
    await flush();
    expect(messages()).toHaveLength(0);
  });

  it.each([
    ["Cmd", { metaKey: true }],
    ["Ctrl", { ctrlKey: true }],
  ] as const)("%s+A in the field stays the field's: the app does not hear it, and the browser selects the field's text", (_name, mods) => {
    const event = press(field()!, "a", mods);
    expect(event.defaultPrevented).toBe(false); // the default selects the field's text
    expect(seen).toHaveLength(0);
    expect(container.querySelector(".dbg-body")).not.toBeNull();
  });

  it("does not clear the text on an Escape that belongs to an input method", () => {
    type(field()!, "cart");
    press(field()!, "Escape", { isComposing: true });
    expect(field()!.value).toBe("cart");
    press(field()!, "Escape", { keyCode: 229 });
    expect(field()!.value).toBe("cart");
    expect(seen).toHaveLength(0);
    expect(panelIsOpen()).toBe(true);
  });

  it("an Escape that belongs to an input method does not close the panel either, in an empty field", () => {
    expect(field()!.value).toBe("");
    press(field()!, "Escape", { isComposing: true });
    expect(panelIsOpen()).toBe(true);
    press(field()!, "Escape", { keyCode: 229 });
    expect(panelIsOpen()).toBe(true);
    expect(seen).toHaveLength(0);
  });

  it("Escape clears the text first and does not close the panel", () => {
    type(field()!, "cart");
    const event = press(field()!, "Escape");
    expect(field()!.value).toBe("");
    expect(event.defaultPrevented).toBe(true);
    expect(seen).toHaveLength(0);
    expect(panelIsOpen()).toBe(true);
    expect(messages()).toHaveLength(4);
  });

  it("Escape in an empty field does what it does today: closes the panel", () => {
    expect(field()!.value).toBe("");
    press(field()!, "Escape");
    expect(panelIsOpen()).toBe(false);
  });

  it("Escape on the level words or elsewhere still closes the panel, whatever the text", () => {
    type(field()!, "cart");
    press(wordIn(levelGroup(), "Errors")!, "Escape");
    expect(panelIsOpen()).toBe(false);
  });
});

