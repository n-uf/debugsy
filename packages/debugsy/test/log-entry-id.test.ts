import { describe, expect, it } from "vitest";
import { carryEntryId, entryId } from "../src/debugsy-space/log-entry-id";
import type { DebugLogEntry } from "../src/debugsy-space/debugsy-constants";

const entry = (message: string): DebugLogEntry =>
  ({ timestamp: 1, point: "react", message, level: "info", sessionId: "s" }) as DebugLogEntry;

describe("log entry ids", () => {
  it("gives one entry one id, and two entries two", () => {
    const a = entry("a");
    const b = entry("b");
    expect(entryId(a)).toBe(entryId(a));
    expect(entryId(a)).not.toBe(entryId(b));
  });

  it("gives an equal copy its own id", () => {
    const a = entry("a");
    expect(entryId({ ...a })).not.toBe(entryId(a));
  });

  it("carries an id to the entry that replaces another", () => {
    const before = entry("a");
    const after = { ...before, message: "a (×2)" };
    const id = entryId(before);
    carryEntryId(before, after);
    expect(entryId(after)).toBe(id);
  });

  it("carries nothing when the old entry never had an id", () => {
    const after = entry("b");
    carryEntryId(entry("a"), after);
    expect(entryId(after)).toBe(entryId(after));
  });
});
