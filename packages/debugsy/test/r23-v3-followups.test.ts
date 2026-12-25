/** What the review of the second v3 wave left to do, where the file that would hold it belongs to another. */
import { describe, expect, it } from "vitest";
import { parseQuery, queryEvents } from "../inspect";
import type { DebugEvent } from "../src/kernel/types";

const event = (message: string, seq = 1): DebugEvent => ({ kind: "log", seq, ts: 0, monoMs: 0, point: "app:net", level: "info", message });
const found = (source: string, ...messages: string[]): string[] =>
  queryEvents(messages.map((message, i) => event(message, i + 1)), `/${source}/`).events.map(({ message }) => message);

describe("R23: patterns with short bounded repeats", () => {
  const ADDRESS = String.raw`\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}`;

  it("finds addresses, which take four of them", () => {
    expect(parseQuery(`/${ADDRESS}/`).error).toBeNull();
    expect(parseQuery(ADDRESS, true).error).toBeNull();
    expect(found(ADDRESS, "from 10.0.0.12", "from 192.168.100.254:8080", "version 1.2.3", "no address")).toEqual([
      "from 10.0.0.12",
      "from 192.168.100.254:8080",
    ]);
  });

  it("counts a repeat of up to 16 more by the ways through it, and a longer one among the three", () => {
    for (const source of [
      "a{0,16}b",
      "a{1,4}b{1,4}c{1,4}d{1,4}", // 256 ways, the most there may be
      "a{2}b{3}c{4}d{5}e{6}", // a fixed count is one way
      "a{0,99}b*c{1,}", // three long ones
      "a*b+c{5,}d{1,3}e{1,3}",
      "(?:ab){0,16}c",
    ]) {
      expect(parseQuery(`/${source}/`).error, source).toBeNull();
    }
    for (const source of [
      "a{0,99}b{0,99}c{0,99}d{0,99}", // four long ones
      "a{0,17}b*c+d{2,}",
      "a{1,4}b{1,4}c{1,4}d{1,4}e?", // 512 ways
      "a{0,16}b{0,16}",
      "a{0,9}".repeat(12),
      `${ADDRESS}${"x{0,3}".repeat(2)}`,
    ]) {
      expect(parseQuery(`/${source}/`).error, source).toContain("too slow");
    }
  });

  it("still starts nothing that could take ages", () => {
    const events = [event("a".repeat(2000))];
    const slow = [
      "(a+)+$",
      "[^](a+)+[^]", // `[^]` is any character, and closes at once: the group after it is no part of a class
      "(a|a)*b",
      "(a{0,9}){9}",
      "(a?){25}a{25}b",
      "(?:a?){25}a{25}b",
      String.raw`(?:\d{1,3}\.){3}\d{1,3}`, // a repeated group that varies inside, as a schema's pattern may not either
      `${"(?:a?)".repeat(20)}${"a".repeat(20)}b`,
      `${"(a|a)".repeat(20)}b`,
      "a{1,100}a{1,100}a{1,100}a{1,100}a{1,100}b",
      "a".repeat(257),
    ];
    const started = performance.now();
    for (const source of slow) expect(queryEvents(events, `/${source}/`).error, source).toContain("too slow");
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("says that a repeat whose ends are the wrong way round is no pattern", () => {
    expect(parseQuery("/a{5,1}b/").error).toBe("Not a valid pattern");
  });
});
