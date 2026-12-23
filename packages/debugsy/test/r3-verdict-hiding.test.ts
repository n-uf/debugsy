import fc from "fast-check";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeChangeVerdict, createDebugsy, snapshotValue } from "../index";
import { freshPage, hostileValue, NODE_ENVS, type NodeEnv, withNodeEnv } from "./helpers";

beforeEach(() => freshPage());

const HIDING = NODE_ENVS.filter((env) => env !== "development" && env !== "test");

/** Plain data with marks that must not come out again */
const marked = fc.anything({
  maxDepth: 3,
  withBigInt: true,
  withMap: true,
  withSet: true,
  values: [fc.string().map((s) => `MARK${s}`), fc.integer({ min: 777_000_000, max: 777_999_999 })],
});

/**
 * Clock readings and random hex ids, which may hold any run of digits by chance (`0.007771999…`). With backslashes
 * inside an exported trace. The app's own keys never stand like this: a snapshot lists them as values.
 */
const OWN_DIGITS =
  /\\*"(?:(?:ts|monoMs|durationMs)\\*":[\d.]+(?:e[-+]?\d+)?|(?:bootEpoch|tabId|traceId|spanId|parentSpanId)\\*":\\*"[\da-f]*\\*")/g;

/** Everything that leaves the store */
function outputs(prev: unknown, next: unknown): { text: string; verdicts: unknown } {
  const debugsy = createDebugsy({ console: true });
  const seen: unknown[] = [];
  const spies = (["debug", "info", "warn", "error"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation((...args) => void seen.push(args)),
  );
  const remove = debugsy.addCollector({ id: "r3", onBatch: (events) => void seen.push(events) });
  let state: unknown = prev;
  let notify = (): void => {};
  debugsy.attachStore({ name: "s", getSnapshot: () => ({ field: state }), subscribe: (l) => ((notify = l), () => {}) });
  state = next;
  notify();
  debugsy.log("a:b", "info", "message", next, { cause: prev });
  debugsy.log("a:b", "error", "failed", new Error(String("MARKerror")));
  debugsy.mark("mark", prev);
  const span = debugsy.defineModule("a", { label: "A", points: { b: { label: "B" } } }).b.span("span", prev);
  span.annotate({ next });
  span.end({ data: next });
  remove();
  spies.forEach((spy) => spy.mockRestore());
  const { events } = debugsy.getSnapshot();
  seen.push(events, debugsy.exportTrace(), snapshotValue(next));
  const verdicts = events.flatMap((e) => (e.kind === "store" ? e.changes.map((c) => [c.key, c.verdict]) : []));
  return { text: JSON.stringify(seen), verdicts };
}

describe("R3: what changed never depends on what is hidden", () => {
  it("gives the same verdict in every environment", () => {
    const value = fc.oneof(marked.map((v) => () => v as unknown), hostileValue);
    const pair = fc.oneof(
      fc.tuple(value, value),
      // The same content, made twice
      marked.map((v) => [() => v, () => structuredCloneOr(v)] as [() => unknown, () => unknown]),
    );
    fc.assert(
      fc.property(pair, ([makePrev, makeNext]) => {
        const [prev, next] = [makePrev(), makeNext()];
        const verdicts = NODE_ENVS.map((env) => withNodeEnv(env, () => computeChangeVerdict(prev, next)));
        expect(new Set(verdicts).size).toBe(1);
      }),
      { numRuns: 300 },
    );
  });

  it("lets no raw value out of any other environment than development and test", () => {
    fc.assert(
      fc.property(marked, marked, fc.constantFrom<NodeEnv>(...HIDING), (prev, next, env) => {
        const { text } = withNodeEnv(env, () => outputs(prev, next));
        expect(text.replace(OWN_DIGITS, "")).not.toMatch(/MARK|777\d{6}/);
      }),
      { numRuns: 150 },
    );
  });

  it("takes no clock reading or random id for a value that got out, and no value for one of those", () => {
    const own = { ts: 1777123456789, monoMs: 777123456.5, durationMs: 0.007771999999, traceId: "a777123456b", spanId: "", data: 1 };
    const rest = '{,,,,,"data":1}';
    expect(JSON.stringify(own).replace(OWN_DIGITS, "")).toBe(rest);
    expect(JSON.parse(JSON.stringify(JSON.stringify(own)).replace(OWN_DIGITS, ""))).toBe(rest);
    const leaked = JSON.stringify({ ts: 1, data: 777123456, message: "777123456" });
    expect(leaked.replace(OWN_DIGITS, "").match(/777\d{6}/g)).toHaveLength(2);
  });

  it("records the same store verdicts whether values show or not", () => {
    fc.assert(
      fc.property(marked, marked, (prev, next) => {
        const [shown, ...hidden] = NODE_ENVS.map((env) => withNodeEnv(env, () => outputs(prev, next).verdicts));
        for (const verdicts of hidden) expect(verdicts).toEqual(shown);
      }),
      { numRuns: 60 },
    );
  });

  it("shows values in development and test, unless configured not to", () => {
    for (const env of ["development", "test"] as const) {
      withNodeEnv(env, () => {
        expect(snapshotValue({ a: "seen" })).toMatchObject({ entries: [["a", "seen"]] });
        expect(snapshotValue({ a: "seen" }, { valueMode: "types-only" })).toEqual({ $t: "hidden", shape: "object(1)" });
        const debugsy = createDebugsy({ valueMode: "types-only" });
        debugsy.log("a:b", "info", "m", "fourteen chars");
        expect(debugsy.getSnapshot().events[0]!.data).toEqual({ $t: "hidden", shape: "string(14)" });
      });
    }
  });

  it("says what happened", () => {
    const f = (): void => {};
    const cases: [unknown, unknown, ReturnType<typeof computeChangeVerdict>][] = [
      [1, 1, null],
      [NaN, NaN, null],
      ["a", "b", "value-changed"],
      [null, {}, "type-changed"],
      [null, undefined, "type-changed"],
      [[], {}, "type-changed"],
      [f, () => {}, "fn-recreated"],
      [{ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }, "equal-recreated"],
      [{ a: 1, b: 2 }, { b: 2, a: 1 }, "equal-recreated"],
      [{ a: undefined }, { b: undefined }, "value-changed"],
      [{ a: 1 }, { a: 2 }, "value-changed"],
      [new Map([["a", { b: 1 }]]), new Map([["a", { b: 1 }]]), "equal-recreated"],
      [new Set([1]), new Set([2]), "value-changed"],
      [new Set([1]), new Set([1, 2]), "value-changed"],
      [new Map([[1, 2]]), new Map([[1, 2], [3, 4]]), "value-changed"],
      [new Date(5), new Date(5), "equal-recreated"],
      [Object.create(null), Object.create(null), "equal-recreated"],
      [{ f }, { f }, "equal-recreated"],
      [{ f }, { f: () => {} }, "value-changed"],
      [createElement("b", { a: 1 }), createElement("b", { a: 1 }), "equal-recreated"],
      [createElement("b", { a: 1 }), createElement("i", { a: 1 }), "value-changed"],
      [Array.from({ length: 300 }, (_, i) => i), Array.from({ length: 300 }, (_, i) => i), "equal-recreated"],
      // Not certain, so not called equal
      [new (class A { a = 1 })(), new (class A { a = 1 })(), "value-changed"],
      [new WeakMap(), new WeakMap(), "value-changed"],
      [{ get a() { return 1; } }, { get a() { return 1; } }, "value-changed"],
      [Array(501).fill(0), Array(501).fill(0), "value-changed"],
      [rows(9, 90), rows(9, 90), "value-changed"],
      [rows(9, 9), rows(9, 9), "equal-recreated"],
    ];
    for (const [prev, next, verdict] of cases) expect(computeChangeVerdict(prev, next)).toBe(verdict);
  });
});

const rows = (count: number, length: number): number[][] => Array.from({ length: count }, () => Array<number>(length).fill(0));

function structuredCloneOr(value: unknown): unknown {
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}
