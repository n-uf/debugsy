/**
 * How deep a copy goes. It works on the redacted snapshots alone: whatever they hide stays hidden, and a value cut
 * here looks like one cut as it was logged.
 */
import { isSecretKey, redactText } from "../core/redact";
import { currentStore } from "../core/store";
import type { ChangeRecord, DebugEvent, DebugValue } from "../core/types";
import { plainOf } from "../panel/copy";
import { clockOf, isTagged, msOf } from "../panel/format";

/** `str`: the whole value on one line of at most 1,000 characters. A number: that many levels opened. */
export type DepthSetting = "str" | "1" | "3" | "5" | "10" | "all";

/** From the least to the most */
export const DEPTH_SETTINGS: readonly DepthSetting[] = ["str", "1", "3", "5", "10", "all"];

const DESCRIPTIONS: Readonly<Record<DepthSetting, string>> = {
  str: "String format (1000 chars)",
  "1": "1 level only",
  "3": "3 levels deep",
  "5": "5 levels deep",
  "10": "10 levels deep",
  all: "Full depth (no limits)",
};

export const getDepthDescription = (depth: DepthSetting): string => DESCRIPTIONS[depth];

/** Which of the five LEDs are lit: none for `str`, all for `all` */
export function getDepthSegments(depth: DepthSetting): readonly boolean[] {
  const level = DEPTH_SETTINGS.indexOf(depth);
  return [1, 2, 3, 4, 5].map((segment) => segment <= level);
}

type Container = Extract<DebugValue, { readonly id: number; readonly $t: "array" | "set" | "map" | "object" | "error" }>;

const isContainer = (value: DebugValue): value is Container =>
  isTagged(value) && /^(array|set|map|object|error)$/.test(value.$t);

/** In the words of the core's `shapeOf` */
function shapeOf(value: Container): string {
  if (value.$t === "error") return "error";
  return `${value.$t === "map" ? "Map" : value.$t === "set" ? "Set" : value.$t}(${value.size})`;
}

function childrenOf(value: Container): readonly DebugValue[] {
  if (value.$t === "error") return value.cause === undefined ? [] : [value.cause];
  if (value.$t === "object") return value.entries.map(([, item]) => item);
  return value.$t === "map" ? value.entries.flat() : value.items;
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

/** All of a value as JSON, redacted once more by the settings of now. What JSON has no word for is bare text; a cut string is a string. */
function jsonOf(value: DebugValue, indent?: number): string {
  const plain = plainOf(value, Infinity);
  return typeof plain === "string" && isTagged(value) && value.$t !== "string" ? plain : JSON.stringify(plain, null, indent);
}

/** A value down to a depth. It is a snapshot still, and `hidden` and `redacted` stay what they are at any depth. */
export function pruneDebugValue(value: DebugValue, depth: DepthSetting): DebugValue {
  if (depth === "all") return value;
  if (depth !== "str") return pruneLevels(value, Number(depth));
  if (isTagged(value) && value.$t === "string") return { ...value, v: cap(value.v) };
  if (typeof value !== "string" && !isContainer(value)) return value;
  const text = typeof value === "string" ? value : jsonOf(value);
  return text.length > MAX_TEXT ? { $t: "string", v: cap(text), length: text.length } : text;
}

/** An event with all it holds pruned to a depth, for a copy as JSON */
export function pruneEvent(event: DebugEvent, depth: DepthSetting): DebugEvent {
  if (depth === "all") return event;
  const prune = (value: DebugValue): DebugValue => pruneDebugValue(value, depth);
  const pruned: Record<string, unknown> = { ...event };
  for (const key of ["data", "cause", "result"]) if (pruned[key] !== undefined) pruned[key] = prune(pruned[key] as DebugValue);
  if ("annotations" in event && event.annotations) pruned.annotations = event.annotations.map(prune);
  if ("changes" in event && event.changes) {
    pruned.changes = event.changes.map(({ from, to, ...change }) => ({
      ...change,
      ...(from !== undefined && { from: prune(from) }),
      ...(to !== undefined && { to: prune(to) }),
    }));
  }
  return pruned as unknown as DebugEvent;
}

const factsOf = (event: DebugEvent): string => {
  if (event.kind === "span") return ` (${event.status}, ${msOf(event.durationMs)})`;
  return event.kind === "error" && event.count > 1 ? ` (${event.count}×)` : "";
};

/**
 * One event as text: `[12:00:01.123] WARN auth:session: message #tag | data`, then a line for each other value it
 * holds. An error's stacks are left to its packet (`errorPacket`).
 */
export function formatEventForCopy(event: DebugEvent, depth: DepthSetting): string {
  const { config } = currentStore();
  const clean = (text: string): string => redactText(text, config);
  const show = (value: DebugValue): string =>
    depth === "str" ? cap(jsonOf(value)) : jsonOf(pruneDebugValue(value, depth), 2);
  const side = (key: string, value: DebugValue | undefined): string =>
    value === undefined ? "–" : isSecretKey(key, config) ? "‹redacted›" : show(value);
  const change = ({ key, verdict, from, to }: ChangeRecord): string =>
    `${clean(key) || "value"} (${verdict}): ${side(key, from)} → ${side(key, to)}`;

  const level = (event.kind === "mark" ? "mark" : event.level).toUpperCase();
  const tags = (event.tags ?? []).map((tag) => ` #${clean(tag)}`).join("");
  const data = event.data === undefined ? "" : ` | ${show(event.data)}`;
  const lines = [
    `[${clockOf(event.ts)}] ${level} ${redactText(event.point, config, true)}: ${clean(event.message)}${factsOf(event)}${tags}${data}`,
  ];
  if ("cause" in event && event.cause !== undefined) lines.push(`cause: ${show(event.cause)}`);
  if (event.kind === "span") {
    for (const note of event.annotations ?? []) lines.push(`note: ${show(note)}`);
    if (event.result !== undefined) lines.push(`result: ${show(event.result)}`);
  }
  if ("changes" in event) lines.push(...(event.changes ?? []).map(change));
  return lines.join("\n");
}
