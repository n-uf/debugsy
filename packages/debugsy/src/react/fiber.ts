/**
 * Looking at live components without instrumenting them. Everything here only reads, by property descriptors, and
 * every value that comes out went through the redactor.
 */
import { now } from "../kernel/env";
import { own, text, typeName } from "../kernel/read";
import { cleanText, hidesValues, snapshot } from "../kernel/snapshot";
import type { DebugValue } from "../kernel/types";
import { reactStore } from "./state";

/** A walk over the tree gives up after this long */
const WALK_MS = 2;
/** And one along a single path after this many Fibers */
const MAX_STEPS = 10_000;
const MAX_HOOKS = 50;
const MAX_OWNERS = 20;

/** React's tags for the Fibers that hold a component of the app */
const HOST_ROOT = 3;
const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
const CLASS_COMPONENT = 1;
const MEMO_COMPONENT = 14;

export interface FiberInspection {
  readonly name: string;
  /** Null when there is none, and where values are hidden */
  readonly key: string | null;
  /** The components above it, nearest first */
  readonly parents: readonly string[];
  readonly props: DebugValue;
  /** The state of each hook in call order, or a class's one state */
  readonly hooks: readonly DebugValue[];
  readonly contexts: readonly { readonly name: string; readonly value: DebugValue }[];
}

const objectAt = (object: object, key: string): object | null => {
  const value = own(object, key);
  return typeof value === "object" && value !== null ? value : null;
};

/** On a component of debugsy's own that sits in the app's tree. Shared, so that a second copy knows it too. */
const INTERNAL_COMPONENT = Symbol.for("@n-uf/debugsy.internal.v2");

/** Call it as `@__PURE__`: a bundler can then drop the component, which it can't with the symbol as a key in place */
export const markInternal = <T extends object>(component: T): T => Object.assign(component, { [INTERNAL_COMPONENT]: true });

/** Whether a Fiber holds a component marked so */
export function isInternal(fiber: object): boolean {
  const type = own(fiber, "type");
  return typeof type === "function" && own(type, INTERNAL_COMPONENT) === true;
}

/** Whether a Fiber holds a component of the app */
const isComponent = (fiber: object): boolean => COMPONENT_TAGS.has(own(fiber, "tag") as number) && !isInternal(fiber);

/** A component's name, with `memo` and `forwardRef` taken off */
const fiberName = (fiber: object): string =>
  typeName(own(fiber, "type")) || typeName(own(fiber, "elementType")) || "Anonymous";

/** What React hangs on a DOM node under a name with a random end */
function attached(node: object, prefix: string): object | null {
  const key = Object.keys(node).find((name) => name.startsWith(prefix));
  return key ? objectAt(node, key) : null;
}

function findRoots(): object[] {
  if (typeof document === "undefined") return [];
  const { internalRoots } = reactStore();
  const roots = new Set<object>();
  const places = [
    document,
    document.documentElement,
    document.body,
    ...document.querySelectorAll("#root, #__next, #app, body > *"),
  ];
  for (const place of places) {
    const hostRoot = place && attached(place, "__reactContainer$");
    const root = hostRoot && objectAt(hostRoot, "stateNode");
    if (root && !internalRoots.has(root)) roots.add(root);
  }
  return [...roots];
}

/**
 * The FiberRoots on the page, found on the containers they were made in. Works however late debugsy loads; debugsy's
 * own roots are left out. Development only.
 */
export const discoverReactRoots: typeof findRoots = process.env.NODE_ENV === "production" ? () => [] : findRoots;

/** Goes through a tree depth first until `visit` says true or the time is up */
function walk(root: object, deadline: number, visit: (fiber: object) => boolean): object | null {
  const stack: object[] = [root];
  let visited = 0;
  while (stack.length > 0) {
    if (visited > 0 && (visited & 31) === 0 && now() >= deadline) return null;
    visited++;
    const fiber = stack.pop()!;
    if (visit(fiber)) return fiber;
    const sibling = objectAt(fiber, "sibling");
    const child = objectAt(fiber, "child");
    if (sibling) stack.push(sibling);
    if (child) stack.push(child);
  }
  return null;
}

function findByName(name: string): object | null {
  const roots = discoverReactRoots();
  const deadline = now() + WALK_MS;
  for (const root of roots) {
    const current = objectAt(root, "current");
    const found = current && walk(current, deadline, (fiber) => isComponent(fiber) && fiberName(fiber) === name);
    if (found) return found;
  }
  return null;
}

/** A Fiber and those above it, nearest first. A made-up one may go round in a circle, so there is a limit. */
function pathUp(fiber: object): object[] {
  const path = [fiber];
  for (let at = objectAt(fiber, "return"); at && path.length < MAX_STEPS; at = objectAt(at, "return")) path.push(at);
  return path;
}

/** The FiberRoot at the end of a path; null once it's unmounted */
function rootOf(path: readonly object[]): object | null {
  const top = path.at(-1)!;
  return own(top, "tag") === HOST_ROOT ? objectAt(top, "stateNode") : null;
}

/**
 * React keeps two copies of a Fiber. The one on screen is found from the root down, along the path: a `return` may
 * lead into the other tree, so where a copy's own path ends doesn't tell which of the two it is.
 */
function onScreen(path: readonly object[], root: object): object {
  const [fiber] = path as [object];
  if (!objectAt(fiber, "alternate")) return fiber;
  let at = objectAt(root, "current");
  let steps = 0;
  for (let i = path.length - 2; at && i >= 0; i--) {
    const one = path[i]!;
    const other = objectAt(one, "alternate");
    at = objectAt(at, "child");
    while (at && at !== one && at !== other) at = ++steps < MAX_STEPS ? objectAt(at, "sibling") : null;
  }
  return at ?? fiber;
}

function inspect(target: Element | object | string): FiberInspection | null {
  try {
    const named = typeof target === "string";
    const start = named
      ? findByName(target)
      : typeof own(target, "tag") === "number"
        ? target
        : attached(target, "__reactFiber$");
    if (!start) return null;
    // From an element up to the component that rendered it
    const up = pathUp(start);
    const nearest = up.findIndex(isComponent);
    const root = rootOf(up);
    const s = reactStore();
    if (nearest < 0 || !root || s.internalRoots.has(root)) return null;
    let fiber = onScreen(up.slice(nearest), root);
    // `memo` around more than a plain function has a Fiber of its own; the hooks are in the one below
    while (named && own(fiber, "tag") === MEMO_COMPONENT) {
      const below = objectAt(fiber, "child");
      if (!below) break;
      fiber = below;
    }

    const copy = (value: unknown, key?: string): DebugValue => snapshot(value, s.config, key);
    const hooks: DebugValue[] = [];
    const state = own(fiber, "memoizedState");
    if (own(fiber, "tag") === CLASS_COMPONENT) hooks.push(copy(state));
    else {
      let hook = objectAt(fiber, "memoizedState");
      for (; hook && hooks.length < MAX_HOOKS; hook = objectAt(hook, "next")) hooks.push(copy(own(hook, "memoizedState")));
    }

    const contexts: FiberInspection["contexts"][number][] = [];
    const dependencies = objectAt(fiber, "dependencies");
    let context = dependencies && objectAt(dependencies, "firstContext");
    for (; context && contexts.length < MAX_HOOKS; context = objectAt(context, "next")) {
      const type = objectAt(context, "context");
      const name = cleanText((type && text(type, "displayName")) || "Context", s.config);
      contexts.push({ name, value: copy(own(context, "memoizedValue"), name) });
    }

    const parents = pathUp(fiber).slice(1).filter(isComponent).slice(0, MAX_OWNERS);
    const key = own(fiber, "key");
    return {
      name: cleanText(fiberName(fiber), s.config),
      // Often an id or an address: a value like any other
      key: key === null || key === undefined || hidesValues(s.config) ? null : cleanText(String(key), s.config),
      parents: parents.map((above) => cleanText(fiberName(above), s.config)),
      props: copy(own(fiber, "memoizedProps")),
      hooks,
      contexts,
    };
  } catch {
    return null; // a Fiber from a React this doesn't know
  }
}

/**
 * The props, hook states and contexts of a live component: by its name, by a DOM element it rendered, or by its
 * Fiber. Null when it isn't mounted, isn't found within 2 ms or is debugsy's own. Development only.
 */
export const inspectFiberComponent: typeof inspect = process.env.NODE_ENV === "production" ? () => null : inspect;

// =============================================================================
// The DevTools hook
// =============================================================================

const HOOK_NAME = "__REACT_DEVTOOLS_GLOBAL_HOOK__";
/** On a hook debugsy listens to, so a second copy doesn't listen twice */
const TAPPED = Symbol.for("@n-uf/debugsy.hook.v2");

interface DevToolsHook {
  [TAPPED]?: true;
  onCommitFiberRoot?: (...args: unknown[]) => unknown;
}

function onCommit(root: unknown): void {
  const { commitObservers, internalRoots } = reactStore();
  if (commitObservers.size === 0 || typeof root !== "object" || !root || internalRoots.has(root)) return;
  for (const observe of [...commitObservers]) {
    try {
      observe(root);
    } catch {
      // an observer must never break a commit
    }
  }
}

function installHook(): boolean {
  if (typeof window === "undefined") return false;
  const page = globalThis as { [HOOK_NAME]?: DevToolsHook };
  try {
    let hook = page[HOOK_NAME];
    if (!hook) {
      const renderers = new Map<number, unknown>();
      hook = {
        supportsFiber: true,
        renderers,
        inject(renderer: unknown): number {
          const id = renderers.size + 1;
          renderers.set(id, renderer);
          return id;
        },
        onCommitFiberRoot() {},
        onCommitFiberUnmount() {},
        onPostCommitFiberRoot() {},
        onScheduleFiberRoot() {},
        checkDCE() {},
      } as DevToolsHook;
      Object.defineProperty(page, HOOK_NAME, { configurable: true, enumerable: false, writable: true, value: hook });
    }
    if (hook[TAPPED]) return true;
    const original = hook.onCommitFiberRoot;
    const tapped = function (this: unknown, ...args: unknown[]): unknown {
      try {
        onCommit(args[1]);
      } catch {
        // nor may anything else here
      }
      return original && Reflect.apply(original, this, args);
    };
    hook.onCommitFiberRoot = tapped;
    if (hook.onCommitFiberRoot !== tapped) return false;
    hook[TAPPED] = true;
    return true;
  } catch {
    return false; // a sealed hook
  }
}

/**
 * Lets debugsy see every commit without the browser extension. Import and call it before `react-dom` loads: React
 * looks for the hook once. React DevTools' own hook, when there is one, keeps working and is only listened to.
 * Returns whether it is in place. Development only.
 */
export const installEarlyReactHook: typeof installHook =
  process.env.NODE_ENV === "production" ? () => false : installHook;
