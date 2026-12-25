/**
 * Reading other people's objects without running their code: only property descriptors are looked at, and an
 * accessor's `get` is never called. A Proxy's traps can still throw, so callers catch.
 */

export const descriptor = Object.getOwnPropertyDescriptor;

/** An own data property's value; undefined for anything else */
export function own(object: object, key: PropertyKey): unknown {
  return descriptor(object, key)?.value;
}

/** The descriptor of a property wherever it sits on the prototype chain */
export function find(object: object, key: PropertyKey): PropertyDescriptor | undefined {
  let at: object | null = object;
  for (let i = 0; at && i < 16; i++) {
    const found = descriptor(at, key);
    if (found) return found;
    at = Object.getPrototypeOf(at) as object | null;
  }
  return undefined;
}

/** A string property anywhere on the chain, or "" */
export function text(object: object, key: PropertyKey): string {
  const value: unknown = find(object, key)?.value;
  return typeof value === "string" ? value : "";
}

/** `Map` or `Set` when the value is one */
export const collectionOf = (value: unknown): MapConstructor | SetConstructor | null =>
  value instanceof Map ? Map : value instanceof Set ? Set : null;

/** Its size, by the built-in's own getter. Throws on an impostor. */
export const sizeOf = (type: MapConstructor | SetConstructor, value: unknown): number =>
  Reflect.get(type.prototype, "size", value) as number;

/** The class name; "" for a plain or prototype-less object */
export function className(object: object): string {
  const made: unknown = find(object, "constructor")?.value;
  return typeof made === "function" && made !== Object ? text(made, "name") : "";
}

/** The name of a React element type or a Fiber's type, looking inside `memo` and `forwardRef` */
export function typeName(type: unknown, depth = 0): string {
  if (typeof type === "string") return type;
  if (typeof type === "symbol") return type.description ?? "";
  if (!type || depth > 4) return "";
  return (
    text(type, "displayName") ||
    (typeof type === "function" ? text(type, "name") : typeName(own(type, "type") ?? own(type, "render"), depth + 1))
  );
}
