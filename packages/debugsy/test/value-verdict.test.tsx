import { createElement, memo } from "react";
import { describe, expect, it, vi } from "vitest";
import { joinVerdicts, valueVerdict } from "../src/debugsy-deps/logic/value-verdict";

/**
 * `valueVerdict(from, to)`: whether two values `Object.is` tells apart are equal by content. `same` and
 * `different` are claims the log prints, so neither may be wrong; `unknown` is the way out.
 */
class Point {
  constructor(public x: number) {}
}
class Other {
  constructor(public x: number) {}
}

/** `depth` arrays around a leaf: the outermost is level 1, the leaf is level `depth + 1` */
function nested(depth: number, leaf: unknown): unknown {
  let value = leaf;
  for (let i = 0; i < depth; i++) value = [value];
  return value;
}

describe("the spec's table", () => {
  it.each([
    ["equal arrays of objects", [{ id: 1 }], [{ id: 1 }], "same"],
    ["a changed leaf", [{ id: 1 }], [{ id: 2 }], "different"],
    ["key order doesn't count", { a: 1, b: 2 }, { b: 2, a: 1 }, "same"],
    ["a key more", { a: 1 }, { a: 1, b: undefined }, "different"],
    ["another key", { a: undefined }, { b: undefined }, "different"],
    ["a longer array", [1], [1, 2], "different"],
    ["a hole and undefined", new Array(1), [undefined], "different"],
    ["null-prototype objects", Object.assign(Object.create(null), { a: 1 }), { a: 1 }, "same"],
    ["NaN inside", [NaN], [NaN], "same"],
    ["0 and -0 inside", [0], [-0], "different"],
    ["equal dates", new Date(5), new Date(5), "same"],
    ["two invalid dates", new Date(NaN), new Date(NaN), "same"],
    ["other dates", new Date(5), new Date(6), "different"],
    ["equal maps", new Map([["a", [1]]]), new Map([["a", [1]]]), "same"],
    ["a map value changed", new Map([["a", [1]]]), new Map([["a", [2]]]), "different"],
    ["a map key more", new Map([["a", 1]]), new Map([["a", 1], ["b", 1]]), "different"],
    ["a map key swapped for another", new Map([["a", undefined]]), new Map([["b", undefined]]), "different"],
    ["map keys count by identity", new Map([[{}, 1]]), new Map([[{}, 1]]), "different"],
    ["equal sets", new Set([1, 2]), new Set([2, 1]), "same"],
    ["set members count by identity", new Set([{}]), new Set([{}]), "different"],
    ["primitives", 1, 2, "different"],
    ["a primitive and an object", undefined, {}, "different"],
  ])("%s", (_, from, to, verdict) => {
    expect(valueVerdict(from, to)).toBe(verdict);
    expect(valueVerdict(to, from)).toBe(verdict);
  });

  it("calls two functions different, alone and inside a container", () => {
    expect(valueVerdict(() => 1, () => 1)).toBe("different");
    expect(valueVerdict({ on: () => 1 }, { on: () => 1 })).toBe("different");
    const on = () => 1;
    expect(valueVerdict({ on }, { on })).toBe("same");
  });

  it("calls values of different kinds different", () => {
    expect(valueVerdict([], {})).toBe("different");
    expect(valueVerdict({}, new Point(1))).toBe("different");
    expect(valueVerdict([], null)).toBe("different");
    expect(valueVerdict(new Point(1), new Other(1))).toBe("different");
    expect(valueVerdict(new Map(), new Set())).toBe("different");
  });

  it("doesn't claim anything about kinds it can't read", () => {
    expect(valueVerdict(new Point(1), new Point(1))).toBe("unknown");
    expect(valueVerdict(new Uint8Array(2), new Uint8Array(2))).toBe("unknown");
    expect(valueVerdict(Promise.resolve(), Promise.resolve())).toBe("unknown");
    expect(valueVerdict(document.createElement("i"), document.createElement("i"))).toBe("unknown");
    expect(valueVerdict(Object.assign(new Date(5), { zone: "a" }), new Date(5))).toBe("unknown");
    const point = new Point(1);
    expect(valueVerdict([point], [point])).toBe("same");
  });

  it("keeps looking for a difference past a member it can't read", () => {
    expect(valueVerdict([new Point(1), 1], [new Point(1), 1])).toBe("unknown");
    expect(valueVerdict([new Point(1), 1], [new Point(1), 2])).toBe("different");
  });
});

describe("React elements", () => {
  const Row = memo(function Row(_: { items?: unknown; children?: unknown }) {
    return null;
  });

  it("compares type, key and props", () => {
    expect(valueVerdict(<Row items={[1]} />, <Row items={[1]} />)).toBe("same");
    expect(valueVerdict(<Row key="a" items={[1]} />, <Row key="a" items={[1]} />)).toBe("same");
    expect(valueVerdict(<b>hi</b>, <b>hi</b>)).toBe("same");
    expect(valueVerdict(<b>hi</b>, <b>ho</b>)).toBe("different");
    expect(valueVerdict(<b>hi</b>, <i>hi</i>)).toBe("different");
    expect(valueVerdict(<b key="a" />, <b key="b" />)).toBe("different");
    expect(valueVerdict(<b />, { props: {} })).toBe("different");
  });

  it("never looks at underscore fields", () => {
    const element = (owner: unknown) => ({
      $$typeof: Symbol.for("react.transitional.element"),
      type: "b",
      key: null,
      props: {},
      _owner: owner,
      _store: { owner },
    });
    expect(valueVerdict(element(1), element(2))).toBe("same");
  });

  it("doesn't run React's own getter for `key` on props", () => {
    const props = (key: string) => (createElement("b", { key, title: "t" }) as { props: object }).props;
    expect(valueVerdict(props("a"), props("a"))).toBe("same");
  });
});

describe("what it never does", () => {
  it("never runs a getter", () => {
    let runs = 0;
    const withGetter = (extra: number) => ({
      get total() {
        runs++;
        return 1;
      },
      extra,
    });
    expect(valueVerdict(withGetter(1), withGetter(1))).toBe("unknown");
    expect(valueVerdict(withGetter(1), withGetter(2))).toBe("different");
    expect(valueVerdict([withGetter(1)], [{ total: 1, extra: 1 }])).toBe("unknown");
    expect(runs).toBe(0);
  });

  it("never throws, whatever a proxy does", () => {
    const hostile = () =>
      new Proxy(
        {},
        {
          getPrototypeOf() {
            throw new Error("no");
          },
        }
      );
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(valueVerdict(hostile(), hostile())).toBe("unknown");
    expect(valueVerdict(proxy, {})).toBe("unknown");
    expect(valueVerdict([hostile(), 1], [hostile(), 2])).toBe("different");
  });

  it("ends on cycles", () => {
    const ring = (leaf: number) => {
      const self: Record<string, unknown> = { leaf: [leaf] };
      self.self = self;
      return self;
    };
    expect(valueVerdict(ring(1), ring(1))).toBe("same");
    expect(valueVerdict(ring(1), ring(2))).toBe("different");
  });
});

describe("limits", () => {
  it("reads 10 levels, the changed value being the first", () => {
    expect(valueVerdict(nested(9, 1), nested(9, 1))).toBe("same");
    expect(valueVerdict(nested(9, 1), nested(9, 2))).toBe("different");
    // One level too deep: an identical value is equal anywhere, anything else isn't read
    expect(valueVerdict(nested(10, 1), nested(10, 1))).toBe("same");
    expect(valueVerdict(nested(10, 1), nested(10, 2))).toBe("unknown");
    expect(valueVerdict(nested(10, []), nested(10, []))).toBe("unknown");
    // A set's members are a level of their own
    expect(valueVerdict(nested(8, new Set([1])), nested(8, new Set([2])))).toBe("different");
    expect(valueVerdict(nested(9, new Set([1])), nested(9, new Set([1])))).toBe("same");
    expect(valueVerdict(nested(9, new Set([1])), nested(9, new Set([2])))).toBe("unknown");
    expect(valueVerdict(nested(9, []), nested(9, []))).toBe("same");
  });

  it("only counts the keys of an object with more than 1,000", () => {
    const keyed = (count: number, value = 0) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, value]));
    const onHuge = vi.fn();
    expect(valueVerdict(keyed(1000), keyed(1000, 1), onHuge)).toBe("different");
    expect(onHuge).not.toHaveBeenCalled();
    expect(valueVerdict(keyed(1001), keyed(1001, 1), onHuge)).toBe("unknown");
    expect(onHuge).toHaveBeenCalledTimes(1);
    expect(valueVerdict(keyed(1001), keyed(1002))).toBe("different");
    expect(valueVerdict(keyed(1001), keyed(3))).toBe("different");
    // Inside another value it is one member that can't be read: the walk goes on
    expect(valueVerdict([keyed(1001), 1], [keyed(1001), 1], onHuge)).toBe("unknown");
    expect(valueVerdict([keyed(1001), 1], [keyed(1001), 2], onHuge)).toBe("different");
    expect(onHuge).toHaveBeenCalledTimes(3);
    // The same object on both sides is never enumerated
    const shared = new Proxy({}, { ownKeys: () => { throw new Error("enumerated"); } });
    expect(valueVerdict([shared], [shared], onHuge)).toBe("same");
  });

  it("compares 1,000 pairs, the changed value being the first", () => {
    const numbers = (length: number) => Array.from({ length }, (_, i) => i);
    const last = (length: number) => [...numbers(length - 1), -1];
    expect(valueVerdict(numbers(999), numbers(999))).toBe("same");
    expect(valueVerdict(numbers(999), last(999))).toBe("different");
    expect(valueVerdict(numbers(1000), numbers(1000))).toBe("unknown");
    expect(valueVerdict(numbers(1000), last(1000))).toBe("unknown");
    expect(valueVerdict(new Set(numbers(1000)), new Set(numbers(1000)))).toBe("unknown");
    expect(valueVerdict(new Set(numbers(999)), new Set(numbers(999)))).toBe("same");
  });

  it("finds an early difference in a huge array", () => {
    const huge = (first: number) => [first, ...new Array(100_000).fill(0)];
    expect(valueVerdict(huge(1), huge(2))).toBe("different");
    expect(valueVerdict(huge(1), huge(1))).toBe("unknown");
  });
});

describe("several verdicts as one", () => {
  it.each([
    ["same", "same", "same"],
    ["same", "unknown", "unknown"],
    ["unknown", "unknown", "unknown"],
    ["same", "different", "different"],
    ["unknown", "different", "different"],
  ] as const)("%s and %s: %s", (a, b, joined) => {
    expect(joinVerdicts(a, b)).toBe(joined);
    expect(joinVerdicts(b, a)).toBe(joined);
  });
});

// =============================================================================
// Properties, over generated values
// =============================================================================

/** A small seeded generator (mulberry32): a failing seed is named in the test's message */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sharedFunction = () => {};
const sharedSymbol = Symbol("leaf");
const LEAVES = [0, -0, 1, NaN, "", "a", true, false, null, undefined, 10n, sharedSymbol, sharedFunction] as const;

/**
 * Builds the same random value each time it is called with the same seed, so two calls make an equal clone
 * sharing only functions and symbols. `mutate` is the number of the leaf to replace (counted as they are made).
 */
function build(seed: number, mutate = -1): { value: unknown; leaves: number } {
  const next = random(seed);
  const pick = (n: number) => Math.floor(next() * n);
  const open: unknown[] = [];
  let leaves = 0;

  const leaf = (): unknown => {
    const value = LEAVES[pick(LEAVES.length)];
    return leaves++ === mutate ? { mutated: true } : value;
  };
  const make = (level: number): unknown => {
    const kind = level > 5 ? 0 : pick(level === 1 ? 7 : 10);
    const size = pick(4);
    if (level > 1 && kind >= 7) return leaf();
    if (level > 5) return leaf();
    // Now and then a cycle: back to a container being built
    if (open.length > 0 && pick(12) === 0) return open[pick(open.length)];
    if (kind === 0) {
      const array: unknown[] = [];
      open.push(array);
      for (let i = 0; i < size; i++) array.push(make(level + 1));
      open.pop();
      return array;
    }
    if (kind <= 2) {
      const object: Record<string, unknown> = kind === 2 ? Object.create(null) : {};
      open.push(object);
      for (let i = 0; i < size; i++) object[`k${i}`] = make(level + 1);
      open.pop();
      return object;
    }
    if (kind === 3) {
      const map = new Map<string, unknown>();
      open.push(map);
      for (let i = 0; i < size; i++) map.set(`k${i}`, make(level + 1));
      open.pop();
      return map;
    }
    if (kind === 4) return new Set(Array.from({ length: size }, (_, i) => i));
    if (kind === 5) return new Date(pick(1000));
    return createElement("b", { key: pick(2) ? "k" : null, title: make(level + 1) as string }, leaf() as string);
  };

  const value = make(1);
  return { value, leaves };
}

describe("over generated values", () => {
  const seeds = Array.from({ length: 1500 }, (_, i) => i + 1);

  it("an equal clone is never different, and is the same when within the limits", () => {
    let same = 0;
    for (const seed of seeds) {
      const verdict = valueVerdict(build(seed).value, build(seed).value);
      expect(verdict, `seed ${seed}`).not.toBe("different");
      if (verdict === "same") same++;
    }
    // Every generated kind is one it can read, so "unknown" comes from the limits alone
    expect(same).toBeGreaterThan(seeds.length * 0.95);
  });

  it("one changed leaf is never the same", () => {
    let checked = 0;
    for (const seed of seeds) {
      const { value, leaves } = build(seed);
      if (leaves === 0) continue;
      const mutated = build(seed, seed % leaves).value;
      expect(valueVerdict(value, mutated), `seed ${seed}`).not.toBe("same");
      expect(valueVerdict(mutated, value), `seed ${seed}`).not.toBe("same");
      checked++;
    }
    expect(checked).toBeGreaterThan(500);
  });

  it("no pair of inputs throws, and the verdict doesn't depend on the order", () => {
    const strange = [
      ...LEAVES,
      new Point(1),
      new Proxy({}, { ownKeys: () => { throw new Error("no"); } }),
      new Proxy([1], { getOwnPropertyDescriptor: () => { throw new Error("no"); } }),
      Object.create({ inherited: 1 }),
      /x/,
      new Error("e"),
      new WeakMap(),
      globalThis,
      document,
      ...seeds.slice(0, 40).map((seed) => build(seed).value),
    ];
    for (const a of strange) {
      for (const b of strange) {
        const verdict = valueVerdict(a, b);
        expect(["same", "different", "unknown"]).toContain(verdict);
        expect(valueVerdict(b, a)).toBe(verdict);
      }
    }
  });

  it("holds the visit limit however wide and deep the value is", () => {
    for (const width of [2, 10, 100, 5000]) {
      let reads = 0;
      const wide = (level: number): object =>
        new Proxy(
          {},
          {
            ownKeys: () => Array.from({ length: width }, (_, i) => `k${i}`),
            getOwnPropertyDescriptor: () => {
              reads++;
              return { value: wide(level + 1), enumerable: true, configurable: true, writable: true };
            },
          }
        );
      expect(valueVerdict(wide(1), wide(1))).toBe("unknown");
      // A pair is read once from each side, besides the $$typeof look at each value (an element or not)
      expect(reads, `width ${width}`).toBeLessThanOrEqual(1000 * 4 + 4);
    }
  });
});
