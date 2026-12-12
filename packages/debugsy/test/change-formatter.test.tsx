import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import type { ChangeRecord, RecordedChange } from "../src/debugsy-deps/logic/change-record";
import type { LogEntryData } from "../src/ui/ui-blocks/log-entry/log-entry";
import {
  ChangeExpansionContent,
  hasChangePattern,
} from "../src/ui/ui-blocks/log-entry/formatters/change-formatter";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The panel's diff view reads the change record `useWhyDidYouUpdate` logs, and the app's own from/to data */
const change = (from: unknown, to: unknown, isFrequent = false): RecordedChange => ({
  from,
  to,
  verdict: "different",
  tracking: { count: 5, isFrequent, isStable: !isFrequent, changeType: "object" },
});

const record = (changes: ChangeRecord["changes"]): ChangeRecord => ({ component: "Card", renders: 1, changes });

function propHeads(data: unknown): string[] {
  const log: LogEntryData = { id: 1, timestamp: "12:00", point: "dependencies", message: "m", data };
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<ChangeExpansionContent log={log} />));
  const heads = [...container.querySelectorAll(".dbg-diff-prophead")].map((head) => {
    const name = head.querySelector(".dbg-diff-propname")?.textContent;
    const meta = head.querySelector<HTMLElement>(".dbg-diff-meta");
    return `${name} ${meta?.textContent ?? ""}${meta?.dataset.hot ? " hot" : ""}`.trim();
  });
  act(() => root.unmount());
  return heads;
}

describe("the diff view", () => {
  it("shows each changed key of a change record, with its count and the frequent mark", () => {
    const data = record({ items: change([1], [2]), style: change({ gap: 1 }, { gap: 2 }, true) });
    expect(hasChangePattern(data)).toBe(true);
    expect(propHeads(data)).toEqual(["items (#5)", "style (#5) FREQUENT hot"]);
  });

  it("isn't fooled by props called `from` and `to`", () => {
    const data = record({ from: change(1, 2), to: change(3, 4) });
    expect(propHeads(data)).toEqual(["from (#5)", "to (#5)"]);
  });

  it("finds no diff in a record without changed keys", () => {
    expect(hasChangePattern(record({}))).toBe(false);
  });

  it("still reads an app's own from/to data, nested or not", () => {
    expect(hasChangePattern({ from: 1, to: 2 })).toBe(true);
    expect(propHeads({ width: { from: 1, to: 2 } })).toEqual(["width"]);
    expect(hasChangePattern({ width: 1 })).toBe(false);
    expect(hasChangePattern({ component: "Card", renders: 2, changes: { a: null, b: 1 } })).toBe(false);
  });
});
