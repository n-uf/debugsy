/** `DebugValue` as text. Values are snapshots, already bounded and redacted, so nothing here stringifies them whole. */
import type { DebugEvent, DebugValue } from "../core/types";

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

const pad = (n: number, width = 2): string => String(n).padStart(width, "0");

export function clockOf(ts: number): string {
  const at = new Date(ts);
  return `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}.${pad(at.getMilliseconds(), 3)}`;
}

export function msOf(ms: number): string {
  if (ms >= 10_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${ms >= 100 ? Math.round(ms) : Number(ms.toFixed(1))} ms`;
}

/** What free text is looked for in. Events never change, so each is written out once. */
const texts = new WeakMap<DebugEvent, string>();

export function textOf(event: DebugEvent): string {
  let text = texts.get(event);
  if (text === undefined) {
    const data = event.data === undefined ? "" : previewOf(event.data);
    text = [event.point, event.message, ...(event.tags ?? []), data].join(" ");
    texts.set(event, text);
  }
  return text;
}
