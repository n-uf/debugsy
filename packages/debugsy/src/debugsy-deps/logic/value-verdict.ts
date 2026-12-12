/**
 * Equal by value: whether a changed prop is a new reference with the same content, so the render it caused could
 * have been avoided.
 *
 * Read by content: arrays, plain objects, `Date`, `Map` and `Set` (keys and members by identity), and React
 * elements (type, key, then props). Functions are never read: two of them are different. Any other object (a
 * class instance, a DOM node, a promise) is only compared by identity.
 *
 * No getter is run and nothing is thrown, whatever the app passes. A value past the limits, or of a kind that
 * isn't read, makes the answer `unknown` unless a difference turns up within the limits.
 */

export type ValueVerdict =
  /** A new reference, equal by content */
  | "same"
  /** A difference was found */
  | "different"
  /** No difference found, but not everything could be compared */
  | "unknown";

/** Several changes as one: `same` only if each was, else `different` if any was */
export function joinVerdicts(a: ValueVerdict, b: ValueVerdict): ValueVerdict {
  if (a === "different" || b === "different") return "different";
  return a === "same" && b === "same" ? "same" : "unknown";
}

/** Levels read, the changed value itself being the first */
const MAX_LEVELS = 10;
/** Pairs of values compared for one changed key, containers and leaves alike */
const MAX_PAIRS = 1_000;

interface Walk {
  /** Pairs taken so far */
  pairs: number;
  /** Something couldn't be compared */
  unsure: boolean;
  /** Pairs being compared right now, outermost first: meeting one again is a cycle */
  open: Array<[object, object]>;
  onHuge?: () => void;
}

/**
 * Compares two values of one key that `Object.is` tells apart.
 *
 * Counting an object's keys takes as long as it has keys, whatever the limits. One with more than 1,000 is only
 * counted, never read, and `onHuge` is called, so the caller can leave the value alone from then on.
 */
export function valueVerdict(from: unknown, to: unknown, onHuge?: () => void): ValueVerdict {
  const walk: Walk = { pairs: 0, unsure: false, open: [], onHuge };
  if (differ(walk, from, to, 1)) return "different";
  return walk.unsure ? "unknown" : "same";
}

/** Whether a difference was found. What can't be decided sets `walk.unsure` and counts as none found. */
function differ(walk: Walk, a: unknown, b: unknown, level: number): boolean {
  if (isSpent(walk)) return false;
  walk.pairs++;
  if (Object.is(a, b)) return false; // equal at any level
  if (level > MAX_LEVELS) return unsure(walk);
  if (!isObject(a) || !isObject(b)) return true; // primitives, functions, or an object against either
  if (walk.open.some(([x, y]) => x === a && y === b)) return false;

  walk.open.push([a, b]);
  try {
    return contentDiffers(walk, a, b, level);
  } catch {
    return unsure(walk); // a proxy's trap threw
  } finally {
    walk.open.pop();
  }
}

function unsure(walk: Walk): false {
  walk.unsure = true;
  return false;
}

/** Whether the pairs are used up. Asked only when one more is needed, so a yes leaves the answer unsure. */
function isSpent(walk: Walk): boolean {
  if (walk.pairs < MAX_PAIRS) return false;
  walk.unsure = true;
  return true;
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

type Kind = "array" | "plain" | "element" | "date" | "map" | "set" | "other";

const ELEMENT_TYPES: ReadonlySet<unknown> = new Set([
  Symbol.for("react.transitional.element"),
  Symbol.for("react.element"),
]);

function kindOf(value: object): Kind {
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null) {
    return ELEMENT_TYPES.has(ownValue(value, "$$typeof")) ? "element" : "plain";
  }
  if (proto === Array.prototype) return Array.isArray(value) ? "array" : "other";
  // Own fields on a built-in aren't part of what is compared below, so it can't be called equal
  if (proto === Date.prototype) return Reflect.ownKeys(value).length === 0 ? "date" : "other";
  if (proto === Map.prototype) return Reflect.ownKeys(value).length === 0 ? "map" : "other";
  if (proto === Set.prototype) return Reflect.ownKeys(value).length === 0 ? "set" : "other";
  return "other";
}

/** An own data field's value; undefined for a missing one and for a getter, which isn't run */
function ownValue(value: object, key: PropertyKey): unknown {
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

function contentDiffers(walk: Walk, a: object, b: object, level: number): boolean {
  const kind = kindOf(a);
  const other = kindOf(b);
  if (kind === "other" || other === "other") {
    return Object.getPrototypeOf(a) === Object.getPrototypeOf(b) ? unsure(walk) : true;
  }
  if (kind !== other) return true;
  switch (kind) {
    case "element":
      return (
        !Object.is(ownValue(a, "type"), ownValue(b, "type")) ||
        !Object.is(ownValue(a, "key"), ownValue(b, "key")) ||
        differ(walk, ownValue(a, "props"), ownValue(b, "props"), level + 1)
      );
    case "date":
      return !Object.is((a as Date).getTime(), (b as Date).getTime());
    case "map":
      return mapsDiffer(walk, a as Map<unknown, unknown>, b as Map<unknown, unknown>, level);
    case "set":
      return setsDiffer(walk, a as Set<unknown>, b as Set<unknown>, level);
    default:
      return fieldsDiffer(walk, a, b, level);
  }
}

function mapsDiffer(walk: Walk, a: Map<unknown, unknown>, b: Map<unknown, unknown>, level: number): boolean {
  if (a.size !== b.size) return true;
  for (const [key, value] of a) {
    if (isSpent(walk)) return false;
    if (!b.has(key) || differ(walk, value, b.get(key), level + 1)) return true;
  }
  return false;
}

function setsDiffer(walk: Walk, a: Set<unknown>, b: Set<unknown>, level: number): boolean {
  if (a.size !== b.size) return true;
  for (const member of a) {
    if (isSpent(walk)) return false;
    walk.pairs++;
    // The members are a level of their own: past the last one, only an identical member is equal
    if (!b.has(member)) return level < MAX_LEVELS || unsure(walk);
  }
  return false;
}

/** Arrays and plain objects, field by field */
function fieldsDiffer(walk: Walk, a: object, b: object, level: number): boolean {
  if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) return true;
  const keys = fieldsOf(a);
  const others = fieldsOf(b).length;
  const isHuge = Math.max(keys.length, others) > MAX_PAIRS;
  if (isHuge) walk.onHuge?.();
  if (keys.length !== others) return true;
  if (isHuge) return unsure(walk);
  for (const key of keys) {
    if (isSpent(walk)) return false;
    const from = Object.getOwnPropertyDescriptor(a, key);
    const to = Object.getOwnPropertyDescriptor(b, key);
    if (!from && !to) {
      walk.pairs++; // a hole in both of two long arrays
      continue;
    }
    if (!from || !to || from.enumerable !== to.enumerable) return true;
    if (from.get || from.set || to.get || to.set) {
      walk.pairs++;
      unsure(walk);
      continue;
    }
    if (differ(walk, from.value, to.value, level + 1)) return true;
  }
  return false;
}

/** The keys to compare: every own one, or just enough indexes of an array that is past the limit anyway */
function fieldsOf(value: object): PropertyKey[] {
  if (!Array.isArray(value)) return Reflect.ownKeys(value).filter((key) => !isReactsKeyGetter(value, key));
  if (value.length > MAX_PAIRS) return Array.from({ length: MAX_PAIRS }, (_, i) => String(i));
  return Reflect.ownKeys(value).filter((key) => key !== "length");
}

/** React defines `key` on a keyed element's props as a getter that only warns: it isn't the app's data */
function isReactsKeyGetter(value: object, key: PropertyKey): boolean {
  if (key !== "key") return false;
  const getter = Object.getOwnPropertyDescriptor(value, key)?.get as { isReactWarning?: boolean } | undefined;
  return getter?.isReactWarning === true;
}
