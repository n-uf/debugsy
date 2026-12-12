import { describe, expect, it } from "vitest";
import {
  filterLogsByTextAndLevel,
  matchesLogLevel,
  matchesLogText,
  type LogLevelFilter,
} from "../src/debugsy-look/log-filter";
import type { DebugLogEntry, LogLevel } from "../src/debugsy-space";

const entry = (over: Partial<DebugLogEntry> = {}): DebugLogEntry => ({
  timestamp: 0,
  level: "info",
  point: "react",
  message: "Cannot update Parent while rendering Child",
  sessionId: "default",
  ...over,
});

describe("matchesLogText: the one rule behind the panel's search field", () => {
  it("matches the message, ignoring case", () => {
    expect(matchesLogText(entry(), "parent")).toBe(true);
    expect(matchesLogText(entry(), "RENDERING")).toBe(true);
    expect(matchesLogText(entry(), "grandparent")).toBe(false);
  });

  it("matches the point's name, ignoring case", () => {
    expect(matchesLogText(entry({ point: "react", message: "x" }), "REA")).toBe(true);
    expect(matchesLogText(entry({ point: "react", message: "x" }), "errors")).toBe(false);
  });

  it("matches one of the tags, ignoring case", () => {
    const tagged = entry({ message: "x", point: "deps" as DebugLogEntry["point"], tags: ["no-prop-change", "Avoidable"] });
    expect(matchesLogText(tagged, "prop-ch")).toBe(true);
    expect(matchesLogText(tagged, "AVOID")).toBe(true);
    expect(matchesLogText(tagged, "frequent")).toBe(false);
  });

  it("does not look into the entry's data", () => {
    const withData = entry({ message: "x", data: { secret: "needle", nested: ["needle"] } });
    expect(matchesLogText(withData, "needle")).toBe(false);
    expect(matchesLogText(withData, "secret")).toBe(false);
  });

  it("is plain text: no patterns, no wildcards, spaces count", () => {
    const e = entry({ message: "items: object changed (#5)" });
    expect(matchesLogText(e, "items.*changed")).toBe(false);
    expect(matchesLogText(e, "items|nothing")).toBe(false);
    expect(matchesLogText(e, "(#5)")).toBe(true);
    expect(matchesLogText(e, "object changed")).toBe(true);
    expect(matchesLogText(e, "object  changed")).toBe(false);
    expect(matchesLogText(entry({ message: "a.b" }), ".")).toBe(true);
    expect(matchesLogText(entry({ message: "ab", point: "react" }), ".")).toBe(false);
  });

  it("matches everything for empty text, and entries without tags", () => {
    expect(matchesLogText(entry(), "")).toBe(true);
    expect(matchesLogText(entry({ tags: undefined }), "zzz")).toBe(false);
  });
});

describe("matchesLogLevel", () => {
  const levels: LogLevel[] = ["info", "success", "warn", "error", "critical"];
  const keptBy = (filter: LogLevelFilter) => levels.filter((l) => matchesLogLevel(l, filter));

  it("All keeps every level", () => {
    expect(keptBy("all")).toEqual(levels);
  });

  it("Warnings keeps warn, error and critical", () => {
    expect(keptBy("warnings")).toEqual(["warn", "error", "critical"]);
  });

  it("Errors keeps error and critical", () => {
    expect(keptBy("errors")).toEqual(["error", "critical"]);
  });
});

describe("filterLogsByTextAndLevel", () => {
  const logs = [
    entry({ message: "render ok", level: "info" }),
    entry({ message: "render slow", level: "warn" }),
    entry({ message: "render failed", level: "error" }),
    entry({ message: "other failed", level: "critical" }),
  ];

  it("returns the same array when nothing is asked", () => {
    expect(filterLogsByTextAndLevel(logs, "", "all")).toBe(logs);
  });

  it("requires every filter at once", () => {
    expect(filterLogsByTextAndLevel(logs, "render", "all").map((l) => l.message)).toEqual([
      "render ok",
      "render slow",
      "render failed",
    ]);
    expect(filterLogsByTextAndLevel(logs, "render", "warnings").map((l) => l.message)).toEqual([
      "render slow",
      "render failed",
    ]);
    expect(filterLogsByTextAndLevel(logs, "render", "errors").map((l) => l.message)).toEqual(["render failed"]);
    expect(filterLogsByTextAndLevel(logs, "", "errors").map((l) => l.message)).toEqual([
      "render failed",
      "other failed",
    ]);
  });
});
