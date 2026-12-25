/** Outlines of the component tree, and which components a commit rendered. Reads descriptors only. */
import { now } from "../kernel/env";
import { own, typeName } from "../kernel/read";
import { cleanText, hidesValues } from "../kernel/snapshot";
import type { DebugsyConfig } from "../kernel/types";
import { discoverReactRoots, isInternal } from "../react/fiber";

/** An outline is made on demand; a commit's walk runs inside the commit */
const OUTLINE_MS = 8;
const COMMIT_MS = 2;
const MAX_ROWS = 500;

/** React's tags: function, class, forwardRef, simple memo. A `memo` with a compare function has one of these below it. */
const COMPONENT_TAGS = new Set([0, 1, 11, 15]);
const HOST_COMPONENT = 5;
/** On a Fiber whose component function ran */
const PERFORMED_WORK = 1;

const objectAt = (object: object, key: string): object | null => {
  const value = own(object, key);
  return typeof value === "object" && value !== null ? value : null;
};

const nameOf = (fiber: object): string => typeName(own(fiber, "type")) || typeName(own(fiber, "elementType")) || "Anonymous";
/** A component of the app. `DebugsyProfiler`, debugsy's own in the app's tree, isn't one, as in `inspect`. */
const isComponent = (fiber: object): boolean => COMPONENT_TAGS.has(own(fiber, "tag") as number) && !isInternal(fiber);

export type ReactInspector = "devtools-hook" | "early-hook" | "dom-snapshot-only" | "unavailable";

/** How much of React can be seen: every commit, or only the tree as it is now */
export function reactInspector(): ReactInspector {
  try {
    const hook = (globalThis as { __REACT_DEVTOOLS_GLOBAL_HOOK__?: { renderers?: Map<unknown, unknown> } })
      .__REACT_DEVTOOLS_GLOBAL_HOOK__;
    if (hook?.renderers?.size) return "rendererInterfaces" in hook ? "devtools-hook" : "early-hook";
    return discoverReactRoots().length > 0 ? "dom-snapshot-only" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export interface OutlineRow {
  readonly depth: number;
  readonly name: string;
  readonly key?: string;
}

/** The components on the page, in order, down to a depth. With a name, only what is in components called that. */
export function outline(config: DebugsyConfig, maxDepth: number, component?: string): { rows: OutlineRow[]; complete: boolean } {
  const rows: OutlineRow[] = [];
  // A depth of -1 is outside the component asked for
  const stack = discoverReactRoots()
    .map((root): [object | null, number] => [objectAt(root, "current"), component === undefined ? 0 : -1])
    .reverse();
  const deadline = now() + OUTLINE_MS;
  for (let visited = 1; stack.length > 0; visited++) {
    if (rows.length >= MAX_ROWS || ((visited & 31) === 0 && now() > deadline)) return { rows, complete: false };
    const [fiber, depth] = stack.pop()!;
    if (!fiber) continue;
    stack.push([objectAt(fiber, "sibling"), depth]);
    let below = depth;
    if (isComponent(fiber) && (depth >= 0 || nameOf(fiber) === component)) {
      const key = own(fiber, "key");
      rows.push({
        depth: Math.max(0, depth),
        name: cleanText(nameOf(fiber), config),
        ...(typeof key === "string" && !hidesValues(config) && { key: cleanText(key, config) }),
      });
      below = Math.max(0, depth) + 1;
    }
    if (below < maxDepth) stack.push([objectAt(fiber, "child"), below]);
  }
  return { rows, complete: true };
}

export interface RenderedFiber {
  readonly name: string;
  readonly mounted: boolean;
  /** Raw, for the verdicts */
  readonly before: object;
  readonly after: object;
  readonly fiber: object;
}

/**
 * Calls `visit` for each component with one of these names that ran in the commit just made. Subtrees React left
 * alone are the same objects in both of its trees, and are skipped.
 */
export function renderedIn(root: object, names: { has(name: string): boolean }, visit: (found: RenderedFiber) => void): void {
  const stack = [objectAt(root, "current")];
  const deadline = now() + COMMIT_MS;
  for (let visited = 1; stack.length > 0; visited++) {
    if ((visited & 31) === 0 && now() > deadline) return;
    const fiber = stack.pop();
    if (!fiber) continue;
    const previous = objectAt(fiber, "alternate");
    if (isComponent(fiber) && names.has(nameOf(fiber)) && (!previous || Number(own(fiber, "flags")) & PERFORMED_WORK)) {
      visit({
        name: nameOf(fiber),
        mounted: !previous,
        before: (previous && objectAt(previous, "memoizedProps")) ?? {},
        after: objectAt(fiber, "memoizedProps") ?? {},
        fiber,
      });
      // Comparing props is the slow part, so the clock is read after each
      if (now() > deadline) return;
    }
    const child = objectAt(fiber, "child");
    if (previous && child === objectAt(previous, "child")) continue;
    for (let at = child; at; at = objectAt(at, "sibling")) stack.push(at);
  }
}

/** The first element a component rendered */
export function elementOf(fiber: object): Element | null {
  let at: object | null = fiber;
  for (let i = 0; at && i < 100; i++) {
    if (own(at, "tag") === HOST_COMPONENT) {
      const node = own(at, "stateNode");
      return node instanceof Element ? node : null;
    }
    at = objectAt(at, "child");
  }
  return null;
}
