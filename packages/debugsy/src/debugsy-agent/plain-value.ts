/**
 * A logged value as plain data an agent can read: no DOM nodes, functions, cycles or class instances, and never
 * more than about the characters it's given.
 *
 * The library's own cleaning (`sanitizeLogData`, then `cutObjectDepth`) does the last step. It reads a value to its
 * end, though, which takes seconds for a list of 100,000 rows, and runs getters. So a bounded copy is made first,
 * level by level, so that what is near the top of a value is kept and what is deep in it goes.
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
/** Keys superjson refuses to write */
const REFUSED_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

const ELEMENT_TYPES: ReadonlySet<unknown> = new Set([
  Symbol.for("react.transitional.element"),
  Symbol.for("react.element"),
]);

/** A text's first `max` characters, and how many were left out */
export function clipText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… ${text.length - max} more characters` : text;
}

/** `value` as plain data of roughly `maxChars` characters at most */
export function plainValue(value: unknown, maxChars: number): unknown {
  const clean = sanitizeLogData({ value: boundedCopy(value, maxChars) }) as { json?: { value?: unknown } };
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
 * A copy of the arrays and plain objects in `value`, the nearest levels first, until `maxChars` are used up. Other
 * objects become a label, except those the library's cleaning writes out by itself (dates, functions…).
 */
function boundedCopy(value: unknown, maxChars: number): unknown {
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
    if (typeof source !== "object" || source === null) return source;
    for (let a = visit.above; a; a = a.up) if (a.value === source) return "[Circular]";

    if (Array.isArray(source)) return copyList(visit, source.length, (i) => ownValue(source, i));
    if (source instanceof Map) {
      const entries = firstOf(source.entries());
      return { [`Map(${source.size})`]: copyList(visit, source.size, (i) => entries[i]) };
    }
    if (source instanceof Set) {
      const members = firstOf(source.values());
      return { [`Set(${source.size})`]: copyList(visit, source.size, (i) => members[i]) };
    }
    if (source instanceof Date || source instanceof RegExp) return source;
    if (source instanceof Error) return clipText(`[${source.name}: ${source.message}]`, maxText);
    if (typeof Node !== "undefined" && source instanceof Node) return nodeLabel(source);

    const proto: unknown = Object.getPrototypeOf(source);
    if (proto !== null && Object.getPrototypeOf(proto) !== null) return `[${constructorName(proto as object)}]`;

    const object: Record<string, unknown> = {};
    if (ELEMENT_TYPES.has(ownValue(source, "$$typeof"))) {
      object.element = `<${elementName(ownValue(source, "type"))}>`;
      const key = ownValue(source, "key");
      if (key !== null && key !== undefined) object.key = String(key);
      take(visit, 1, -Infinity, () => ({ cost: 30, value: ownValue(source, "props"), put: (c) => void (object.props = c) }));
      return object;
    }
    const keys = Object.keys(source);
    if (left <= 0 && keys.length > 0) return `[${keys.length} ${keys.length === 1 ? "key" : "keys"}]`;
    const more = take(visit, keys.length, 0, (i) => {
      const key = clipText(REFUSED_KEYS.has(keys[i]!) ? `[${keys[i]}]` : keys[i]!, 80);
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

function firstOf<T>(values: Iterator<T>): T[] {
  const first: T[] = [];
  for (let next = values.next(); !next.done && first.length < MAX_MEMBERS; next = values.next()) first.push(next.value);
  return first;
}

/** `[DOM: div#id.class]`, as the library's cleaning writes the nodes React rendered */
function nodeLabel(node: Node): string {
  if (typeof Element === "undefined" || !(node instanceof Element)) return `[DOM: ${node.nodeName}]`;
  const id = node.id ? `#${node.id}` : "";
  const classes = (node.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
  return clipText(`[DOM: ${[node.tagName.toLowerCase() + id, ...classes].join(".")}]`, 200);
}

function constructorName(proto: object): string {
  const made = ownValue(proto, "constructor");
  return (typeof made === "function" && made.name) || "Object";
}

/** A host tag, a component's name, or what is inside `memo` and `forwardRef` */
function elementName(type: unknown): string {
  if (typeof type === "string") return type;
  if (typeof type === "function") return type.name || "Anonymous";
  if (typeof type === "symbol") return (type.description ?? "").replace(/^react\./, "") || "Anonymous";
  if (typeof type !== "object" || type === null) return "Anonymous";
  const inner = ownValue(type, "type") ?? ownValue(type, "render");
  return inner === undefined || inner === type ? "Anonymous" : elementName(inner);
}
