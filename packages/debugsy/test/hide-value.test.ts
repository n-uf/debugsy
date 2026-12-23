import { createElement } from "react";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hideValue, shownValue } from "../src/debugsy-deps/logic/hide-value";

/**
 * `hideValue(value)`: the one label a production build writes in place of a value passed to
 * `useWhyDidYouUpdate`. A label names the kind of the value and nothing of its content: no keys, no lengths
 * of strings, no class names.
 */
const LABEL = /^‹(string|number|bigint|boolean|symbol|function|null|undefined|object|date|map|set|promise|element|array of \d+)›$/;

describe("hideValue: the table", () => {
  it.each([
    ["a string", "abc", "‹string›"],
    ["an empty string", "", "‹string›"],
    ["a number", 42, "‹number›"],
    ["NaN", Number.NaN, "‹number›"],
    ["a bigint", 10n, "‹bigint›"],
    ["a boolean", true, "‹boolean›"],
    ["a symbol", Symbol("secret"), "‹symbol›"],
    ["a function", () => 1, "‹function›"],
    ["a class", class Secret {}, "‹function›"],
    ["null", null, "‹null›"],
    ["undefined", undefined, "‹undefined›"],
    ["a plain object", { apiKey: "sk-SECRET" }, "‹object›"],
    ["a typed array", new Uint8Array(3), "‹object›"],
    ["a boxed string", Object("abc"), "‹object›"],
    ["a WeakMap", new WeakMap(), "‹object›"],
    ["an Error", new Error("secret"), "‹object›"],
    ["a RegExp", /secret/, "‹object›"],
    ["an object without a prototype", Object.create(null), "‹object›"],
    ["a class instance", new (class Account { token = "t"; })(), "‹object›"],
    ["a date", new Date(0), "‹date›"],
    ["a map", new Map([["k", "v"]]), "‹map›"],
    ["a set", new Set(["a"]), "‹set›"],
    ["a promise", Promise.resolve("secret"), "‹promise›"],
    ["a React element", createElement("div", { title: "secret" }), "‹element›"],
    ["a React 18 element", { $$typeof: Symbol.for("react.element"), props: {} }, "‹element›"],
    ["an array", ["a", "b"], "‹array of 2›"],
    ["an empty array", [], "‹array of 0›"],
  ])("%s", (_name, value, label) => {
    expect(hideValue(value)).toBe(label);
  });

  it("never throws, whatever the value", () => {
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error("get trap");
        },
        getPrototypeOf() {
          throw new Error("prototype trap");
        },
        ownKeys() {
          throw new Error("keys trap");
        },
        has() {
          throw new Error("has trap");
        },
      },
    );
    expect(hideValue(hostile)).toMatch(LABEL);
  });

  it("does not run a getter or a toString of the value", () => {
    let ran = false;
    const value = {
      get secret() {
        ran = true;
        return "x";
      },
      toString() {
        ran = true;
        return "x";
      },
      [Symbol.toStringTag]: "Secret",
    };
    expect(hideValue(value)).toBe("‹object›");
    expect(ran).toBe(false);
  });
});

describe("hideValue: an array that lies about its length", () => {
  it("says only `‹object›` when the length is not a whole number of items", () => {
    for (const length of ["sk-SECRET", -1, 1.5, Number.NaN, 2 ** 60]) {
      const liar = new Proxy(["a"], {
        get: (target, key) => (key === "length" ? length : Reflect.get(target, key)),
      });
      expect(hideValue(liar)).toBe("‹object›");
    }
  });
});

describe("shownValue: only a development or test build shows a value", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(["development", "test"])("NODE_ENV %s: the value itself", (env) => {
    vi.stubEnv("NODE_ENV", env);
    expect(shownValue("sk-SECRET")).toBe("sk-SECRET");
  });

  it.each(["production", "staging", "Development", "", undefined])("NODE_ENV %s: its label", (env) => {
    vi.stubEnv("NODE_ENV", env);
    expect(shownValue("sk-SECRET")).toBe("‹string›");
  });

  it("without `process`: its label", () => {
    vi.stubGlobal("process", undefined);
    const shown = shownValue("sk-SECRET");
    vi.unstubAllGlobals();
    expect(shown).toBe("‹string›");
  });
});

describe("hideValue: for any value", () => {
  const marker = "SECRET-MARKER-";
  /** Strings of 6 or more characters that are not a substring of any label */
  const LABELS = ["‹string›", "‹number›", "‹bigint›", "‹boolean›", "‹symbol›", "‹function›", "‹null›", "‹undefined›", "‹object›", "‹date›", "‹map›", "‹set›", "‹promise›", "‹element›", "‹array of 12›"];
  const longString = fc.string({ minLength: 6 }).filter((t) => !LABELS.some((l) => l.includes(t)));

  it("returns one of the labels", () => {
    fc.assert(fc.property(fc.anything({ withMap: true, withSet: true, withBigInt: true, withDate: true, withNullPrototype: true }), (value) => {
      expect(hideValue(value)).toMatch(LABEL);
    }));
  });

  it("a string, whatever it holds, is only `‹string›`: not the string itself", () => {
    fc.assert(
      fc.property(longString, (text) => {
        const label = hideValue(text);
        expect(label).toBe("‹string›");
        expect(label).not.toContain(text);
      }),
    );
  });

  it("a number, whatever it is, is only `‹number›`: no digit of it", () => {
    fc.assert(
      fc.property(fc.oneof(fc.double(), fc.integer()), (n) => {
        const label = hideValue(n);
        expect(label).toBe("‹number›");
        expect(label).not.toContain(String(n));
      }),
    );
  });

  it("an object or a collection holding markers never lets one through", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), fc.integer({ min: 100_000, max: 999_999 }), (text, n) => {
        const values: unknown[] = [
          { [marker + text]: marker + text, n },
          new Map([[marker + text, { n }]]),
          new Set([marker + text, n]),
          [marker + text, n],
        ];
        for (const value of values) {
          const label = hideValue(value);
          expect(label).not.toContain(marker);
          expect(label).not.toContain(String(n));
        }
      }),
    );
  });

  it("an array says only its length", () => {
    fc.assert(
      fc.property(fc.array(fc.anything()), (items) => {
        expect(hideValue(items)).toBe(`‹array of ${items.length}›`);
      }),
    );
  });
});
