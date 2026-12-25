import fc from "fast-check";
import { vi } from "vitest";

export const STORE_KEY = Symbol.for("@n-uf/debugsy.store.v2");
export const SCOPE_KEY = Symbol.for("@n-uf/debugsy.scope.v2");
export const BRIDGE_KEY = Symbol.for("n-uf.page-agent.v1");

export const NODE_ENVS = ["development", "test", "staging", "production", undefined] as const;
export type NodeEnv = (typeof NODE_ENVS)[number];

/** Runs with another NODE_ENV, for code that reads it as it runs */
export function withNodeEnv<T>(env: NodeEnv, run: () => T): T {
  vi.stubEnv("NODE_ENV", env);
  try {
    return run();
  } finally {
    vi.unstubAllEnvs();
  }
}

/** A page that has never seen debugsy, nor an agent that was cut off */
export function freshPage(search = ""): void {
  Reflect.deleteProperty(globalThis, STORE_KEY);
  Reflect.deleteProperty(globalThis, BRIDGE_KEY);
  if (typeof window === "undefined") return;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", `/${search}`);
}

/** Lets the microtask of a coalesced notification run */
export const settled = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

/** How often a getter of a hostile graph ran */
export const getters = { ran: 0 };

const withGetter = (target: object, key: string): object =>
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get() {
      getters.ran++;
      throw new Error("a getter ran");
    },
  });

const throwing = (): never => {
  throw new Error("a trap ran");
};

function revoked(target: object): object {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

type Make = () => unknown;

const LEAVES: readonly Make[] = [
  () => () => {},
  () => class Named {},
  () => new Promise(() => {}),
  () => new WeakMap(),
  () => new URL("https://example.com/?token=abc"),
  () => Object.create(Map.prototype),
  () => Object.create(Date.prototype),
  () => ({ $$typeof: Symbol.for("react.transitional.element"), type: "div", key: null, props: { a: 1 } }),
  () => ({ nodeType: 1, nodeName: "DIV", ownerDocument: {} }),
  () => ({ tag: 0, stateNode: null, return: null, type: function Card() {} }),
  ...["x", "nodeType", "$$typeof", "message", "toJSON", "constructor", "tag"].map((key) => () => withGetter({ a: 1 }, key)),
  ...["extra", "message", "stack", "name", "cause"].map((key) => () => withGetter(new Error("boom"), key)),
  () => withGetter([1, 2], "0"),
  () => withGetter(new Map([[1, 2]]), "size"),
  () => withGetter(function named() {}, "displayName"),
  () => new Proxy({}, { ownKeys: throwing, getOwnPropertyDescriptor: throwing, getPrototypeOf: throwing, get: throwing }),
  () => revoked({}),
  () => revoked([]),
  () => revoked(() => {}),
];

/**
 * Makes values no logger should have to see, some with cycles. Functions that build them, because fast-check looks
 * inside the values it handles, which a revoked Proxy doesn't survive.
 */
export const hostileValue: fc.Arbitrary<Make> = fc.letrec<{ node: Make }>((tie) => {
  const record = fc.array(fc.tuple(fc.string(), tie("node")), { maxLength: 6 });
  const fill = (target: object, entries: [string, Make][]): object => {
    for (const [key, make] of entries) {
      Object.defineProperty(target, key, { value: make(), enumerable: true, configurable: true, writable: true });
    }
    return target;
  };
  return {
    node: fc.oneof(
      { maxDepth: 4, withCrossShrink: true },
      fc.constantFrom(...LEAVES),
      fc
        .oneof(
          fc.string(),
          fc.double(),
          fc.bigInt(),
          fc.boolean(),
          fc.constantFrom(null, undefined, NaN, -0, Infinity, /x+/gi),
          fc.date({ noInvalidDate: false }),
          fc.uint8Array(),
        )
        .map((value) => () => value),
      fc.string().map((s) => () => Symbol(s)),
      fc.array(tie("node"), { maxLength: 6 }).map((items) => () => items.map((make) => make())),
      record.map((entries) => () => fill({}, entries)),
      record.map((entries) => () => fill(Object.create(null) as object, entries)),
      fc.array(fc.tuple(tie("node"), tie("node")), { maxLength: 4 }).map(
        (entries) => () => new Map(entries.map(([key, value]) => [key(), value()])),
      ),
      fc.array(tie("node"), { maxLength: 4 }).map((items) => () => new Set(items.map((make) => make()))),
      tie("node").map((cause) => () => new Error("outer", { cause: cause() })),
      record.map((entries) => () => {
        const self = fill({}, entries) as Record<string, unknown>;
        return Object.defineProperty(self, "self", { value: [self, new Map([[self, self]])], enumerable: true });
      }),
    ),
  };
}).node;
