/** What the log holds, as an agent reads it. How an answer is made to fit is the bridge's to know. */
import type { DebugValue } from "../kernel/types";

export { byteLength, cut, DEFAULT_BYTES, MAX_BYTES, shrink, squeeze } from "../bridge/json";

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
