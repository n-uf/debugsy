/** Answers that fit: every one is a single line of JSON within a limit in UTF-8 bytes. */
import type { DebugValue } from "../core/types";

export const DEFAULT_BYTES = 32_768;
/** Under the 64 KB that in-page evaluation tools let through */
export const MAX_BYTES = 49_152;

export const byteLength = (text: string): number => new TextEncoder().encode(text).length;

const fits = (text: string, cap: number): boolean => text.length * 3 <= cap || byteLength(text) <= cap;

/** Longest string, most items of a list and deepest level, tried in this order */
const LADDER = [
  [2000, 100, 12],
  [1000, 50, 8],
  [400, 25, 6],
  [200, 10, 5],
  [120, 5, 4],
  [60, 3, 3],
  [40, 1, 2],
] as const;

/** Never fewer: the fields of an answer itself */
const MIN_KEYS = 16;

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

/** A smaller copy: long strings cut, long lists shortened, deep levels left out */
export function cut(value: unknown, strings: number, items: number, depth: number): unknown {
  if (typeof value === "string") return clip(value, strings);
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) {
    return depth > 0 ? value.slice(0, items).map((item) => cut(item, strings, items, depth - 1)) : `[${value.length}]`;
  }
  if (depth <= 0) return "{…}";
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, Math.max(items, MIN_KEYS))
      .map(([key, item]) => [clip(key, strings), cut(item, strings, items, depth - 1)]),
  );
}

/** The JSON of an object at the first step of the ladder that fits, or null */
export function shrink(value: object, cap: number): string | null {
  for (const [strings, items, depth] of LADDER) {
    const text = JSON.stringify(cut(value, strings, items, depth));
    if (fits(text, cap)) return text;
  }
  return null;
}

/** The JSON of a whole answer. One that had to be made smaller says `truncated`. */
export function squeeze(answer: object, cap: number): string {
  const text = JSON.stringify(answer);
  if (fits(text, cap)) return text;
  const smaller = shrink({ truncated: true, ...answer, ...("truncated" in answer && { truncated: true }) }, cap);
  if (smaller) return smaller;
  const least = '{"truncated":true}';
  return least.length <= cap ? least : "{}";
}

/** A stored value as ordinary JSON, which takes an agent far fewer tokens than the tagged form */
export function plain(value: DebugValue): unknown {
  if (typeof value !== "object" || value === null) return value;
  const more = (size: number, shown: number): string[] => (size > shown ? [`… +${size - shown}`] : []);
  switch (value.$t) {
    case "string":
    case "number":
    case "date":
    case "regexp":
      return value.v;
    case "bigint":
      return `${value.v}n`;
    case "symbol":
      return `Symbol(${value.v})`;
    case "function":
      return `ƒ ${value.name}(${value.arity})`;
    case "error":
      return {
        error: `${value.name}: ${value.message}`,
        ...(value.stack && { stack: value.stack }),
        ...(value.cause !== undefined && { cause: plain(value.cause) }),
      };
    case "array":
      return [...value.items.map(plain), ...more(value.size, value.items.length)];
    case "set":
      return { set: [...value.items.map(plain), ...more(value.size, value.items.length)] };
    case "map":
      return {
        map: [...value.entries.map(([key, item]) => [plain(key), plain(item)]), ...more(value.size, value.entries.length)],
      };
    case "object":
      return Object.fromEntries([
        ...value.entries.map(([key, item]) => [key, plain(item)] as const),
        ...more(value.size, value.entries.length).map((rest) => ["…", rest] as const),
      ]);
    case "bytes":
      return `${value.type}(${value.byteLength})`;
    case "element":
      return `<${value.name} />`;
    case "dom":
    case "fiber":
      return `‹${value.$t} ${value.name}›`;
    case "ref":
      return `‹same as #${value.id}›`;
    case "cut":
    case "hidden":
      return `‹${value.shape}›`;
    default:
      return `‹${value.$t}›`;
  }
}
