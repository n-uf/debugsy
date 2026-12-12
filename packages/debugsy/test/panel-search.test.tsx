import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerModule } from "../src/config";
import { DebugsyLook } from "../src/debugsy-look";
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

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  dsy.enable("srchone");
  dsy.enable("srchtwo");
  dsy.clearLogs();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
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
  act(() => root.render(<DebugsyLook initialVisible initialIsCompact={false} {...props} />));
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

describe("typing in the field", () => {
  let seen: KeyboardEvent[];
  const record = (e: Event) => seen.push(e as KeyboardEvent);

  beforeEach(() => {
    seen = [];
    logLines(LINES);
    openPanel();
    document.addEventListener("keydown", record);
    document.addEventListener("keyup", record);
  });
  afterEach(() => {
    document.removeEventListener("keydown", record);
    document.removeEventListener("keyup", record);
  });

  it("keeps plain keys to itself: neither the panel nor the app's own shortcuts hear them", () => {
    for (const key of ["d", "k", "a", "ArrowDown", "ArrowUp", "ArrowLeft", "Enter", "Backspace"]) {
      press(field()!, key);
      act(() => {
        field()!.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
      });
    }
    expect(seen).toHaveLength(0);
  });

  it("keeps Cmd/Ctrl+D and Cmd/Ctrl+K from the panel's shortcuts and the app's", () => {
    press(field()!, "d", { metaKey: true });
    press(field()!, "d", { ctrlKey: true });
    press(field()!, "k", { metaKey: true });
    expect(seen).toHaveLength(0);
    // still extended, and no clear happened
    expect(container.querySelector(".dbg-body")).not.toBeNull();
    expect(messages()).toHaveLength(4);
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

