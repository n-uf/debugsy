/**
 * A logged value as plain data an agent can read: no DOM nodes, functions, cycles or class instances, and never
 * more than about the characters it's given.
 *
 * The library's own cleaning (`sanitizeLogData`, then `cutObjectDepth`) does the last step. It reads a value to its
 * end, though, which takes seconds for a list of 100,000 rows, and runs getters. So a bounded copy is made first,
 * level by level, so that what is near the top of a value is kept and what is deep in it goes.
 *
 * Reading runs none of the app's code: fields are read by their descriptors, and built-ins through their own
 * prototypes, so a getter or an overridden method isn't called. The exception is a `Proxy`. Nothing tells one apart,
 * so its traps do run; what they throw is caught.
 */
import { sanitizeLogData } from "../debugsy-logs/logic/log-data-sanitization";
import { cutObjectDepth } from "../shared/object-depth-utils";

/** Members kept of one array, object, Map or Set (under the 50 at which `cutObjectDepth` cuts for itself) */
const MAX_MEMBERS = 40;
/** Levels of nesting kept */
const MAX_LEVELS = 6;
/** What one member costs beside its key and text: quotes, a comma, its indentation */
const MEMBER_COST = 20;
/** What a member that is an object or array costs on top, so that its own members have room too */
const NESTED_COST = 40;
/** Keys the cleaning fails on: superjson refuses the first three, and calls an own `hasOwnProperty` */
const REFUSED_KEYS: readonly string[] = ["__proto__", "constructor", "prototype", "hasOwnProperty"];
/** An object with more keys than this is a label with its size */
const MAX_KEYS_OPENED = 1_000;
/**
 * Keys listed for one answer before it opens no more objects. A list of keys can't be stopped halfway, and takes about
 * a second for a million of them: this way one answer does that once, not for every record.
 */
const MAX_KEYS_LISTED = 100_000;
const NOT_OPENED = "[object, not opened]";

function notOpenedNote(): string {
  return (
    `Objects shown as "${NOT_OPENED}" may hold anything: they were not read, because those read before them for this ` +
    `answer had over ${MAX_KEYS_LISTED.toLocaleString("en-US")} keys together.`
  );
}

function isElementType(type: unknown): boolean {
  return type === Symbol.for("react.transitional.element") || type === Symbol.for("react.element");
}

/** A text's first `max` characters, and how many were left out */
export function clipText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… ${text.length - max} more characters` : text;
}

/** Gives `value` as plain data of roughly `maxChars` characters at most */
export type ReadValue = (value: unknown, maxChars: number) => unknown;

/**
 * Makes the items of one answer from `found`. Their values share the keys the answer may list; `notes` says so when
 * one of the items it's given has an object that was therefore not opened.
 */
export function itemReader<T>(make: (found: T, read: ReadValue) => unknown): {
  item: (found: T) => unknown;
  notes: (items: unknown[]) => string[];
} {
  const listKeys = keyLister();
  const partial = new Set<unknown>();
  let notOpened = 0;
  const read: ReadValue = (value, maxChars) =>
    plainValue(value, maxChars, (source) => {
      const listed = listKeys(source);
      if (!listed) notOpened++;
      return listed;
    });
  return {
    item: (found) => {
      const before = notOpened;
      const item = make(found, read);
      if (notOpened > before) partial.add(item);
      return item;
    },
    notes: (items) => (items.some((item) => partial.has(item)) ? [notOpenedNote()] : []),
  };
}

/** An object's first keys and how many it has; undefined once the answer has listed too many */
type ListKeys = (source: object) => { first: string[]; total: number } | undefined;

function keyLister(): ListKeys {
  const known = new WeakMap<object, { first: string[]; total: number }>();
  let listed = 0;
  return (source) => {
    const before = known.get(source);
    if (before) return before;
    if (listed > MAX_KEYS_LISTED) return undefined;
    const keys = Object.keys(source);
    listed += keys.length;
    const found = { first: keys.slice(0, MAX_MEMBERS), total: keys.length };
    known.set(source, found);
    return found;
  };
}

function plainValue(value: unknown, maxChars: number, listKeys: ListKeys): unknown {
  const clean = sanitizeLogData({ value: boundedCopy(value, maxChars, listKeys) }) as { json?: { value?: unknown } };
  if (!clean.json) return "[unreadable]";
  const cut = cutObjectDepth(clean.json, MAX_LEVELS + 1, {
    // The copy is small already: the time limit would only make the same value come out differently
    maxProcessingTime: Infinity,
    preserveArrayLength: false,
  }) as { value: unknown };
  return cut.value;
}

/** The objects a value sits in, innermost first */
interface Above {
  value: object;
  up: Above | null;
}

/** A value to copy, and where its copy goes */
interface Visit {
  value: unknown;
  above: Above | null;
  put: (copy: unknown) => void;
}

/**
 * A copy of the arrays and plain objects in `value`, the nearest levels first, until `maxChars` are used up.
 * Functions and other objects become a text or a label.
 */
function boundedCopy(value: unknown, maxChars: number, listKeys: ListKeys): unknown {
  let copy: unknown;
  let left = maxChars;
  const maxText = Math.ceil(maxChars / 3);
  const visits: Visit[] = [{ value, above: null, put: (c) => void (copy = c) }];

  /** Queues members until only `keep` characters are left, and returns how many members were left out */
  const take = (
    visit: Visit,
    total: number,
    keep: number,
    member: (i: number) => { cost: number; value: unknown; put: Visit["put"] }
  ) => {
    const above = { value: visit.value as object, up: visit.above };
    let taken = 0;
    while (taken < total && taken < MAX_MEMBERS && left > keep) {
      const { cost, value: inner, put } = member(taken++);
      left -= MEMBER_COST + cost + (typeof inner === "object" && inner !== null ? NESTED_COST : 0);
      visits.push({ value: inner, above, put });
    }
    return total - taken;
  };

  /** A list spends half of what is left on how many members it shows, so the other half shows what is in them */
  const copyList = (visit: Visit, total: number, at: (i: number) => unknown): unknown => {
    if (left <= 0 && total > 0) return `[${total} ${total === 1 ? "item" : "items"}]`;
    const list: unknown[] = [];
    const more = take(visit, total, left / 2, (i) => ({ cost: 0, value: at(i), put: (c) => void (list[i] = c) }));
    if (more > 0) list[total - more] = `… ${more} more`;
    return list;
  };

  const copyOf = (visit: Visit): unknown => {
    const { value: source } = visit;
    if (typeof source === "string") {
      const text = clipText(source, Math.max(MEMBER_COST, Math.min(maxText, left)));
      left -= text.length;
      return text;
    }
    if (typeof source === "bigint") return `${source}n`;
    if (typeof source === "function") return `[Function: ${functionName(source) ?? "anonymous"}]`;
    if (typeof source !== "object" || source === null) return source;
    for (let a = visit.above; a; a = a.up) if (a.value === source) return "[Circular]";

    if (Array.isArray(source)) return copyList(visit, source.length, (i) => ownValue(source, i));
    if (source instanceof Map) {
      const size = getWith(Map.prototype, "size", source) as number;
      const entries = firstOf(Map.prototype.entries.call(source));
      return { [`Map(${size})`]: copyList(visit, size, (i) => entries[i]) };
    }
    if (source instanceof Set) {
      const size = getWith(Set.prototype, "size", source) as number;
      const members = firstOf(Set.prototype.values.call(source));
      return { [`Set(${size})`]: copyList(visit, size, (i) => members[i]) };
    }
    if (source instanceof Date) return dateText(source);
    if (typeof Node !== "undefined" && source instanceof Node) return nodeLabel(source);

    const proto: unknown = Object.getPrototypeOf(source);
    if (source instanceof Error) {
      // A DOMException (an aborted fetch) has both on its prototype, as getters of the browser's own
      const native = typeof DOMException !== "undefined" && source instanceof DOMException ? DOMException.prototype : {};
      const name = ownText(source, "name") ?? getWith(native, "name", source) ?? constructorName(proto as object);
      const message = ownText(source, "message") ?? getWith(native, "message", source);
      return clipText(message ? `[${name}: ${message}]` : `[${name}]`, maxText);
    }
    // Its text is made of fields: only a plain one's are sure to be its own
    if (proto === RegExp.prototype && Reflect.ownKeys(source).length === 1) return RegExp.prototype.toString.call(source);
    if (proto !== null && Object.getPrototypeOf(proto) !== null) return `[${constructorName(proto as object)}]`;

    const object: Record<string, unknown> = {};
    if (isElementType(ownValue(source, "$$typeof"))) {
      object.element = `<${elementName(ownValue(source, "type"))}>`;
      const key = ownText(source, "key");
      if (key !== undefined) object.key = clipText(key, 80);
      take(visit, 1, -Infinity, () => ({ cost: 30, value: ownValue(source, "props"), put: (c) => void (object.props = c) }));
      return object;
    }
    const listed = listKeys(source);
    if (!listed) return NOT_OPENED;
    const { first: keys, total } = listed;
    if (total > MAX_KEYS_OPENED || (left <= 0 && total > 0)) return `[${total} ${total === 1 ? "key" : "keys"}]`;
    const more = take(visit, total, 0, (i) => {
      const key = clipText(REFUSED_KEYS.includes(keys[i]!) ? `[${keys[i]}]` : keys[i]!, 80);
      object[key] = undefined; // keeps the keys in their order
      return { cost: key.length, value: ownValue(source, keys[i]!), put: (c) => void (object[key] = c) };
    });
    if (more > 0) object["…"] = `${more} more`;
    return object;
  };

  // The list grows while it's read: a value's members are visited after everything on its own level
  for (const visit of visits) {
    try {
      visit.put(copyOf(visit));
    } catch {
      visit.put("[unreadable]"); // a proxy's trap threw
    }
  }
  return copy;
}

/** An own field's value; a getter isn't run */
function ownValue(source: object, key: PropertyKey): unknown {
  const field = Object.getOwnPropertyDescriptor(source, key);
  return field && (field.get || field.set) ? "[getter]" : field?.value;
}

function ownText(source: object, key: PropertyKey): string | undefined {
  const value = ownValue(source, key);
  return typeof value === "string" && value !== "[getter]" ? value : undefined;
}

/** What `proto`'s own getter says of `source`, whatever a class in between or the object itself says */
function getWith(proto: object, key: PropertyKey, source: object): unknown {
  return Object.getOwnPropertyDescriptor(proto, key)?.get?.call(source);
}

/** A function's or class's own name, unless the app computes it */
function functionName(source: unknown): string | undefined {
  return typeof source === "function" ? ownText(source, "name") || undefined : undefined;
}

function dateText(date: Date): string {
  try {
    return Date.prototype.toISOString.call(date);
  } catch {
    return "[Invalid Date]";
  }
}

function firstOf<T>(values: Iterator<T>): T[] {
  const first: T[] = [];
  for (let next = values.next(); !next.done && first.length < MAX_MEMBERS; next = values.next()) first.push(next.value);
  return first;
}

/** `[DOM: div#id.class]`, as the library's cleaning writes the nodes React rendered */
function nodeLabel(node: Node): string {
  if (typeof Element === "undefined" || !(node instanceof Element)) {
    return `[DOM: ${getWith(Node.prototype, "nodeName", node) || constructorName(Object.getPrototypeOf(node) as object)}]`;
  }
  const attribute = (name: string) => Element.prototype.getAttribute.call(node, name);
  const tag = String(getWith(Element.prototype, "tagName", node)).toLowerCase();
  const id = attribute("id");
  const classes = (attribute("class") ?? "").split(/\s+/).filter(Boolean);
  return clipText(`[DOM: ${[id ? `${tag}#${id}` : tag, ...classes].join(".")}]`, 200);
}

function constructorName(proto: object): string {
  return functionName(ownValue(proto, "constructor")) ?? "Object";
}

/** A host tag, a component's name, or what is inside `memo` and `forwardRef` */
function elementName(type: unknown): string {
  if (typeof type === "string") return type;
  if (typeof type === "function") return functionName(type) ?? "Anonymous";
  if (typeof type === "symbol") return (type.description ?? "").replace(/^react\./, "") || "Anonymous";
  if (typeof type !== "object" || type === null) return "Anonymous";
  const inner = ownValue(type, "type") ?? ownValue(type, "render");
  return inner === undefined || inner === type ? "Anonymous" : elementName(inner);
}
