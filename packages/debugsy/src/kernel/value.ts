/** The full copy of a value, for development and test only: a production build holds none of this file */
import { now } from "./env";
import { className, collectionOf, descriptor, find, own, sizeOf, text, typeName } from "./read";
import { isSecretKey, transformed } from "./redact";
import { cleanText, shapeOf, type SnapshotConfig } from "./snapshot";
import type { DebugValue } from "./types";

/** Soft limit on the time one snapshot may take */
const MAX_MS = 4;

const REACT_ELEMENTS: unknown[] = [Symbol.for("react.transitional.element"), Symbol.for("react.element")];

/** `div#id` for a DOM node, by its shape: no DOM classes, which Node doesn't have */
function domName(value: object): string | null {
  const type = find(value, "nodeType");
  if (!type) return null;
  // On a real node these are accessors of the platform's own `Node.prototype`: the only kind that is run
  const native = type.get && typeof Node === "function" && type.get === descriptor(Node.prototype, "nodeType")?.get;
  const node = value as { nodeName?: unknown; id?: unknown };
  if (native) return `${String(node.nodeName).toLowerCase()}${typeof node.id === "string" && node.id ? `#${node.id}` : ""}`;
  return typeof type.value === "number" ? text(value, "nodeName").toLowerCase() || null : null;
}

/**
 * An error's stack is an accessor in some engines: the engine's own is run, anyone else's isn't. Node writes the
 * stack only then, reading `name` and `message` as it does, so where one of those is an accessor there is no stack.
 */
function stackOf(error: object, native: boolean): string {
  const stack = find(error, "stack");
  const engine = stack?.get && stack.get === find(new Error(), "stack")?.get;
  const quiet = native || (!find(error, "name")?.get && !find(error, "message")?.get);
  const value: unknown = engine ? quiet && (error as Error).stack : stack?.value;
  return typeof value === "string" ? value : "";
}

/** `key`: the name the value itself goes by, where it has one */
export function openValue(value: unknown, config: SnapshotConfig, key?: string): DebugValue {
  const { maxDepth = 6, maxKeys = 50, maxArrayItems = 50, maxNodes = 400, maxStringBytes = 2048 } = config;
  const ids = new Map<object, number>();
  const deadline = now() + MAX_MS;
  let nodes = 0;
  let timedOut = false;

  /** Scrubbed, and cut to the limit in UTF-8 bytes */
  const clean = (s: string): string => {
    const text = cleanText(s, config);
    if (text.length * 3 <= maxStringBytes) return text;
    const fits = new TextEncoder().encodeInto(text, new Uint8Array(maxStringBytes)).read;
    return fits < text.length ? `${text.slice(0, fits).replace(/…$/, "")}…` : text;
  };

  /** Up to `max` of `count` children, while the node budget lasts */
  const take = <T>(count: number, max: number, read: (index: number) => T): T[] => {
    const taken: T[] = [];
    for (let i = 0; i < count && i < max && nodes < maxNodes; i++) taken.push(read(i));
    return taken;
  };

  const property = (object: object, name: PropertyKey, depth: number): DebugValue => {
    const found = descriptor(object, name);
    if (found?.get) return { $t: "getter" };
    return typeof name === "string" && isSecretKey(name, config)
      ? { $t: "redacted", reason: "key" }
      : walk(found?.value, depth, typeof name === "string" ? name : undefined);
  };

  const walk = (v: unknown, depth: number, name?: string): DebugValue => {
    nodes++;
    if (depth > 0 && !timedOut && (nodes & 15) === 0 && now() > deadline) timedOut = true;
    const redacted = transformed(name, v, config);
    if (redacted) return redacted;
    if (v === null || typeof v === "boolean") return v;
    switch (typeof v) {
      case "string": {
        const s = clean(v);
        return s.endsWith("…") && !v.endsWith("…") ? { $t: "string", v: s, length: v.length } : s;
      }
      case "number":
        return Number.isFinite(v) && !Object.is(v, -0)
          ? v
          : { $t: "number", v: (v === 0 ? "-0" : String(v)) as "NaN" };
      case "undefined":
        return { $t: "undefined" };
      case "bigint":
        return { $t: "bigint", v: clean(String(v)) };
      case "symbol":
        return { $t: "symbol", v: clean(v.description ?? "") };
    }
    try {
      return open(v as object, depth);
    } catch {
      return { $t: "opaque" };
    }
  };

  const open = (v: object, depth: number): DebugValue => {
    if (typeof v === "function") return { $t: "function", name: clean(text(v, "name")), arity: Number(own(v, "length")) || 0 };
    const known = ids.get(v);
    if (known) return { $t: "ref", id: known };

    if (REACT_ELEMENTS.includes(own(v, "$$typeof"))) return { $t: "element", name: clean(typeName(own(v, "type"))) };
    const dom = domName(v);
    if (dom) return { $t: "dom", name: clean(dom) };
    if (typeof own(v, "tag") === "number" && descriptor(v, "stateNode") && descriptor(v, "return")) {
      return { $t: "fiber", name: clean(typeName(own(v, "type"))) };
    }
    if (v instanceof Date) {
      const time = Date.prototype.getTime.call(v);
      return { $t: "date", v: Number.isNaN(time) ? "Invalid Date" : new Date(time).toISOString() };
    }
    if (v instanceof RegExp) return { $t: "regexp", v: clean(RegExp.prototype.toString.call(v)) };
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) {
      const view = ArrayBuffer.isView(v) ? v : new DataView(v);
      const preview = [...new Uint8Array(view.buffer, view.byteOffset, Math.min(16, view.byteLength))];
      return { $t: "bytes", type: className(v), byteLength: view.byteLength, preview };
    }

    // The clock, read at every 16th node in walk() and latched once expired, never cuts the root value itself
    if (depth >= maxDepth || nodes > maxNodes || (depth > 0 && timedOut)) {
      return { $t: "cut", shape: shapeOf(v) };
    }
    const id = ids.size + 1;
    ids.set(v, id);

    if (v instanceof Error) {
      const native = typeof DOMException === "function" && v instanceof DOMException;
      const stack = stackOf(v, native);
      return {
        $t: "error",
        id,
        name: clean(native ? v.name : text(v, "name")),
        message: clean(native ? v.message : text(v, "message")),
        ...(stack && { stack: clean(stack) }),
        ...(descriptor(v, "cause") && { cause: property(v, "cause", depth + 1) }),
      };
    }
    if (Array.isArray(v)) {
      const size = own(v, "length") as number;
      return { $t: "array", id, size, items: take(size, maxArrayItems, (i) => property(v, i, depth + 1)) };
    }
    const type = collectionOf(v);
    if (type) {
      const size = sizeOf(type, v);
      const next = type.prototype.entries.call(v as never) as Iterator<
        [unknown, unknown]
      >;
      if (v instanceof Set) return { $t: "set", id, size, items: take(size, maxArrayItems, () => walk(next.next().value[0], depth + 1)) };
      return {
        $t: "map",
        id,
        size,
        entries: take(size, maxKeys, () => {
          const [k, item] = next.next().value as [unknown, unknown];
          return [
            walk(k, depth + 1),
            typeof k === "string" && isSecretKey(k, config)
              ? { $t: "redacted", reason: "key" }
              : walk(item, depth + 1, typeof k === "string" ? k : undefined),
          ];
        }),
      };
    }
    const keys = Object.keys(v);
    const name = className(v);
    return {
      $t: "object",
      id,
      ...(name && { name: clean(name) }),
      size: keys.length,
      entries: take(keys.length, maxKeys, (i) => [clean(keys[i]!), property(v, keys[i]!, depth + 1)]),
    };
  };

  return walk(value, 0, key);
}
