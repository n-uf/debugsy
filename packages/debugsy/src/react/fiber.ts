/**
 * Looking at live components without instrumenting them. Everything here only reads, by property descriptors, and
 * every value that comes out went through the redactor.
 */
import { now } from "../core/env";
import { own, text, typeName } from "../core/read";
import { cleanText, snapshot } from "../core/snapshot";
import type { DebugValue } from "../core/types";
import { reactStore } from "./state";

/** A walk over the tree gives up after this long */
const WALK_MS = 2;
const MAX_HOOKS = 50;
const MAX_OWNERS = 20;

/** React's tags for the Fibers that hold a component of the app */
const HOST_ROOT = 3;
const COMPONENT_TAGS = new Set([0, 1, 11, 14, 15]);
const CLASS_COMPONENT = 1;

export interface FiberInspection {
  readonly name: string;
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

const isComponent = (fiber: object): boolean => COMPONENT_TAGS.has(own(fiber, "tag") as number);

/** A component's name, with `memo` and `forwardRef` taken off */
const fiberName = (fiber: object): string =>
  typeName(own(fiber, "type")) || typeName(own(fiber, "elementType")) || "Anonymous";

/** What React hangs on a DOM node under a name with a random end */
function attached(node: object, prefix: string): object | null {
  const key = Object.keys(node).find((name) => name.startsWith(prefix));
  return key ? objectAt(node, key) : null;
}

/**
 * The FiberRoots on the page, found on the containers they were made in. Works however late debugsy loads; debugsy's
 * own roots are left out.
 */
export function discoverReactRoots(): object[] {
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

/** Goes through a tree depth first until `visit` says true or the time is up */
function walk(root: object, deadline: number, visit: (fiber: object) => boolean): object | null {
  const stack: object[] = [root];
  while (stack.length > 0 && now() < deadline) {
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
  const deadline = now() + WALK_MS;
  for (const root of discoverReactRoots()) {
    const current = objectAt(root, "current");
    const found = current && walk(current, deadline, (fiber) => isComponent(fiber) && fiberName(fiber) === name);
    if (found) return found;
  }
  return null;
}

/** The FiberRoot a Fiber hangs in; null once it's unmounted */
function rootOf(fiber: object): object | null {
  let at: object | null = fiber;
  for (let i = 0; at && i < 10_000; i++) {
    const above = objectAt(at, "return");
    if (!above) return own(at, "tag") === HOST_ROOT ? objectAt(at, "stateNode") : null;
    at = above;
  }
  return null;
}

/** React keeps two copies of a Fiber: the one in the tree on screen, when that is found in time */
function onScreen(fiber: object, root: object): object {
  const current = objectAt(root, "current");
  const other = objectAt(fiber, "alternate");
  if (!current || !other) return fiber;
  return walk(current, now() + WALK_MS, (f) => f === fiber || f === other) ?? fiber;
}

function inspect(target: Element | object | string): FiberInspection | null {
  try {
    let fiber =
      typeof target === "string"
        ? findByName(target)
        : typeof own(target, "tag") === "number"
          ? target
          : attached(target, "__reactFiber$");
    // From an element up to the component that rendered it
    while (fiber && !isComponent(fiber)) fiber = objectAt(fiber, "return");
    const root = fiber && rootOf(fiber);
    const s = reactStore();
    if (!fiber || !root || s.internalRoots.has(root)) return null;
    fiber = onScreen(fiber, root);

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

    const parents: string[] = [];
    let above = objectAt(fiber, "return");
    for (; above && parents.length < MAX_OWNERS; above = objectAt(above, "return")) {
      if (isComponent(above)) parents.push(cleanText(fiberName(above), s.config));
    }

    const key = own(fiber, "key");
    return {
      name: cleanText(fiberName(fiber), s.config),
      key: key === null || key === undefined ? null : cleanText(String(key), s.config),
      parents,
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
