/** `DebugValue` as text and as ordinary JSON. Values are snapshots, already bounded and redacted. */
import { currentStore } from "../kernel/page";
import { isSecretKey, redactText } from "../kernel/redact";
import type { DebugEvent, DebugValue } from "../kernel/types";

type Tagged = Extract<DebugValue, { readonly $t: string }>;

export const isTagged = (value: DebugValue): value is Tagged => typeof value === "object" && value !== null;

const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

/** One value in a few words, whatever its size. A container is its type and size. */
export function labelOf(value: DebugValue, max = 120): string {
  if (typeof value === "string") return JSON.stringify(cut(value, max));
  if (!isTagged(value)) return String(value);
  switch (value.$t) {
    case "undefined":
      return "undefined";
    case "number":
      return value.v;
    case "string":
      return `${JSON.stringify(cut(value.v, max))} (${value.length})`;
    case "bigint":
      return `${cut(value.v, max)}n`;
    case "symbol":
      return `Symbol(${cut(value.v, max)})`;
    case "date":
    case "regexp":
      return cut(value.v, max);
    case "function":
      return `ƒ ${value.name || "anonymous"}(${value.arity})`;
    case "error":
      return cut(`${value.name}: ${value.message}`, max);
    case "array":
      return `Array(${value.size})`;
    case "set":
      return `Set(${value.size})`;
    case "map":
      return `Map(${value.size})`;
    case "object":
      return `${value.name ?? "Object"}(${value.size})`;
    case "bytes":
      return `${value.type}(${value.byteLength})`;
    case "element":
      return `<${value.name || "Unknown"} />`;
    case "dom":
      return `<${value.name}>`;
    case "fiber":
      return `Fiber ${value.name || "Anonymous"}`;
    case "getter":
      return "‹getter›";
    case "ref":
      return `[Circular #${value.id}]`;
    case "cut":
      return `… ${value.shape}`;
    case "opaque":
      return "‹unreadable›";
    case "redacted":
      return "‹redacted›";
    case "hidden":
      return `‹${value.shape}›`;
  }
}

const SHOWN = 4;

/** The first few entries on one line. Looks one level in and no further, so its cost doesn't grow with the value. */
export function previewOf(value: DebugValue): string {
  if (!isTagged(value)) return labelOf(value, 60);
  const list = <T>(all: readonly T[], size: number, text: (item: T) => string): string =>
    all.slice(0, SHOWN).map(text).join(", ") + (size > SHOWN ? ", …" : "");
  const short = (item: DebugValue): string => labelOf(item, 40);
  switch (value.$t) {
    case "array":
      return `[${list(value.items, value.size, short)}]`;
    case "set":
      return `Set {${list(value.items, value.size, short)}}`;
    case "map":
      return `Map {${list(value.entries, value.size, ([key, item]) => `${short(key)} → ${short(item)}`)}}`;
    case "object":
      return `${value.name ? `${value.name} ` : ""}{${list(value.entries, value.size, ([key, item]) => `${cut(key, 40)}: ${short(item)}`)}}`;
    default:
      return labelOf(value, 80);
  }
}

/** What free text is looked for in. Events never change, so each is written out once. */
const texts = /* @__PURE__ */ new WeakMap<DebugEvent, string>();

export function textOf(event: DebugEvent): string {
  let text = texts.get(event);
  if (text === undefined) {
    const data = event.data === undefined ? "" : previewOf(event.data);
    text = [event.point, event.message, ...(event.tags ?? []), data].join(" ");
    texts.set(event, text);
  }
  return text;
}

/**
 * A value as ordinary JSON, down to a depth; what JSON has no word for is a short text. Every string goes through the
 * redactor once more, by the settings of now, which may name more keys than those it was logged by.
 */
export function plainOf(value: DebugValue, depth = 6): unknown {
  const { config } = currentStore();
  const clean = (text: string): string => redactText(text, config);
  const more = (shown: number, size: number): string[] => (size > shown ? [`… ${size - shown} more`] : []);

  const open = (item: DebugValue, left: number): unknown => {
    if (typeof item === "string") return clean(item);
    if (!isTagged(item)) return item;
    const under = (key: string, child: DebugValue): unknown => (isSecretKey(key, config) ? "‹redacted›" : open(child, left - 1));
    switch (item.$t) {
      case "string":
        return clean(item.v);
      case "error":
        return {
          name: clean(item.name),
          message: clean(item.message),
          ...(item.stack && { stack: clean(item.stack) }),
          ...(item.cause !== undefined && { cause: left > 0 ? open(item.cause, left - 1) : "…" }),
        };
      case "array":
      case "set": {
        if (left <= 0) return labelOf(item);
        const items = [...item.items.map((child) => open(child, left - 1)), ...more(item.items.length, item.size)];
        return item.$t === "set" ? { "‹Set›": items } : items;
      }
      case "map":
        if (left <= 0) return labelOf(item);
        return {
          "‹Map›": [
            ...item.entries.map(([key, child]) => [open(key, left - 1), typeof key === "string" ? under(key, child) : open(child, left - 1)]),
            ...more(item.entries.length, item.size),
          ],
        };
      case "object":
        if (left <= 0) return labelOf(item);
        return Object.fromEntries([
          ...(item.name ? [["‹class›", clean(item.name)]] : []),
          ...item.entries.map(([key, child]) => [clean(key), under(key, child)]),
          ...more(item.entries.length, item.size).map((text) => ["…", text]),
        ]);
      default:
        return clean(labelOf(item));
    }
  };
  return open(value, depth);
}
