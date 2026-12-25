/**
 * How deep a copy of a value goes. It works on the redacted snapshots alone: whatever they hide stays hidden, and a
 * value cut here looks like one cut as it was logged.
 */
import type { DebugValue } from "../kernel/types";
import { childrenOf } from "./diff";
import { isTagged, plainOf } from "./text";

/** `str`: the whole value on one line of at most 1,000 characters. A number: that many levels opened. */
export type DepthSetting = "str" | "1" | "3" | "5" | "10" | "all";

type Container = Extract<DebugValue, { readonly id: number; readonly $t: "array" | "set" | "map" | "object" | "error" }>;

const isContainer = (value: DebugValue): value is Container =>
  isTagged(value) && /^(array|set|map|object|error)$/.test(value.$t);

/** In the words of the core's `shapeOf` */
function shapeOf(value: Container): string {
  if (value.$t === "error") return "error";
  return `${value.$t === "map" ? "Map" : value.$t === "set" ? "Set" : value.$t}(${value.size})`;
}

/** The shape of every container in a value, by its id */
function shapesIn(value: DebugValue, shapes = new Map<number, string>()): Map<number, string> {
  if (isContainer(value)) {
    shapes.set(value.id, shapeOf(value));
    for (const child of childrenOf(value)) shapesIn(child, shapes);
  }
  return shapes;
}

function pruneLevels(root: DebugValue, levels: number): DebugValue {
  const kept = new Set<number>();
  let shapes: Map<number, string> | undefined;

  // In the order the snapshot was made, so a `ref` comes after what it points to
  const walk = (value: DebugValue, left: number): DebugValue => {
    if (isTagged(value) && value.$t === "ref" && !kept.has(value.id)) {
      // What it points to was cut away
      const shape = (shapes ??= shapesIn(root)).get(value.id);
      return shape === undefined ? value : { $t: "cut", shape };
    }
    if (!isContainer(value)) return value;
    if (left <= 0 && value.$t !== "error") return { $t: "cut", shape: shapeOf(value) };
    kept.add(value.id);
    switch (value.$t) {
      case "error": {
        // Even past the last level an error says what it is, though no more
        const { cause, stack, ...error } = value;
        const past = left <= 0;
        const under = (item: DebugValue): DebugValue =>
          past && isContainer(item) ? { $t: "cut", shape: shapeOf(item) } : walk(item, left - 1);
        return {
          ...error,
          ...(!past && stack !== undefined && { stack }),
          ...(cause !== undefined && { cause: under(cause) }),
        };
      }
      case "map":
        return { ...value, entries: value.entries.map(([key, item]) => [walk(key, left - 1), walk(item, left - 1)] as const) };
      case "object":
        return { ...value, entries: value.entries.map(([key, item]) => [key, walk(item, left - 1)] as const) };
      default:
        return { ...value, items: value.items.map((item) => walk(item, left - 1)) };
    }
  };
  return walk(root, levels);
}

const MAX_TEXT = 1000;

/** Never through the middle of a surrogate pair */
const cap = (text: string): string =>
  text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : text;

/** A value down to a depth. It is a snapshot still, and `hidden` and `redacted` stay what they are at any depth. */
export function pruneDebugValue(value: DebugValue, depth: DepthSetting): DebugValue {
  if (depth === "all") return value;
  if (depth !== "str") return pruneLevels(value, Number(depth));
  if (isTagged(value) && value.$t === "string") return { ...value, v: cap(value.v) };
  if (typeof value !== "string" && !isContainer(value)) return value;
  const text = typeof value === "string" ? value : JSON.stringify(plainOf(value, Infinity));
  return text.length > MAX_TEXT ? { $t: "string", v: cap(text), length: text.length } : text;
}
