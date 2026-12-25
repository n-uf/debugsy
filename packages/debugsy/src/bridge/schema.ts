/**
 * JSON Schema, as little of it as tools need: what a library may write (`cleanSchema`), and whether a call fits it
 * (`mismatch`). `packages/debugsy-mcp/src/manifest.ts` takes schemas by the same rules, which r21 holds the two to.
 */
import type { JsonSchema } from "./types";

const TYPES = ["object", "array", "string", "number", "integer", "boolean", "null"];
/** Bytes, more or less: what one tool may take of an agent's context */
const MAX_SCHEMA = 8192;
const MAX_LEVELS = 8;
const MAX_NAMES = 64;
const MAX_TEXT = 512;
const NAME = /^[\w$.-]{1,64}$/;

type Raw = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const isPlain = (value: unknown): boolean =>
  value === null || typeof value === "boolean" || Number.isFinite(value) || (typeof value === "string" && value === cleanLine(value, 256));

/**
 * One line of visible text. What an agent reads and a human doesn't see goes: control characters, zero-width and
 * direction marks, tags and variation selectors.
 */
export function cleanLine(text: unknown, max = MAX_TEXT): string {
  const visible = String(text)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/[\p{Cf}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  // Never half of a character
  return visible.length > max ? `${visible.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : visible;
}

/** By how many times a repeat may differ from itself: 0 for `{3}`, 1 for `?`, 2 for `{1,3}`, no end for `+` */
function spanOf(repeat: string): number {
  if (repeat === "" || repeat === "?") return repeat.length;
  const [, least, most = least] = /^\{(\d+)(?:,(\d*))?\}$/.exec(repeat) ?? [];
  return most ? Number(most) - Number(least) : Infinity;
}

/**
 * Whether a pattern may take ages on some input: a repeated group that chooses, or repeats a varying number of times,
 * inside; more than three repeats whose count may differ by over 16; more than 1024 ways through its short repeats,
 * optional parts and choices together; a look around or a reference back
 */
function isRisky(pattern: string): boolean {
  /** Whether each group around this place varies, and how many forms it offers. The first is the pattern itself. */
  const groups = [{ varies: false, forms: 1 }];
  let endless = 0;
  let ways = 1;
  // An escape and a class of characters count as one plain character, and the `?` of `(?:` makes nothing optional
  const parts = pattern.replace(/\\[^]/g, "_").replace(/\[[^\]]*\]/g, "_").replaceAll("(?:", "(");
  for (let i = 0; i < parts.length; i++) {
    const [repeat = ""] = /^(?:[*+?]|\{\d+(?:,\d*)?\})/.exec(parts.slice(i + 1)) ?? [];
    const span = spanOf(repeat);
    let inner: boolean | undefined;
    if (parts[i] === "(") groups.push({ varies: false, forms: 1 });
    else if (parts[i] === ")") {
      const group = groups.pop();
      inner = group?.varies;
      ways *= group?.forms ?? 1;
      // Once or not at all is no repeat
      if (inner && repeat && repeat !== "?") return true;
    }
    const around = groups.at(-1);
    if (!around) return true;
    if (inner || span > 0 || parts[i] === "|") around.varies = true;
    if (parts[i] === "|") around.forms++;
    if (span > 16) endless++;
    else ways *= span + 1;
    if (endless > 3 || ways > 1024) return true;
  }
  return /\\[\dk]|\(\?[=!<]/.test(pattern);
}

function patternOf(value: unknown): RegExp | null {
  if (typeof value !== "string" || value.length > 200 || isRisky(value)) return null;
  try {
    return new RegExp(value, "u");
  } catch {
    return null;
  }
}

const isCount = (value: unknown): boolean => Number.isInteger(value) && (value as number) >= 0;
const isListOf = (value: unknown, max: number, is: (item: unknown) => boolean): boolean =>
  Array.isArray(value) && value.length > 0 && value.length <= max && value.every(is);

/** The keywords there are, and what each may hold. Those with schemas in them are seen to in `clean`. */
const KEYWORDS: Readonly<Record<string, (value: unknown) => boolean>> = {
  type: (value) => TYPES.includes(value as string),
  title: (value) => typeof value === "string",
  description: (value) => typeof value === "string",
  default: isPlain,
  properties: isObject,
  required: (value) => Array.isArray(value) && value.length <= MAX_NAMES && value.every((name) => typeof name === "string"),
  additionalProperties: (value) => typeof value === "boolean",
  items: isObject,
  minItems: isCount,
  maxItems: isCount,
  enum: (value) => isListOf(value, MAX_NAMES, isPlain),
  const: isPlain,
  // Functions of their own: reading `Number.isFinite` as this loads would keep all of it in a production bundle
  minimum: (value) => Number.isFinite(value),
  maximum: (value) => Number.isFinite(value),
  minLength: isCount,
  maxLength: isCount,
  pattern: (value) => patternOf(value) !== null,
  anyOf: (value) => isListOf(value, MAX_LEVELS, isObject),
};

/** `around` is what the object has that this is a form of (`anyOf`), so that a form may only require some of it */
function clean(raw: unknown, at: string, level: number, around?: Raw): JsonSchema {
  const fail = (what: string): never => {
    throw new Error(`${at || "the schema"} ${what}`);
  };
  if (!isObject(raw)) return fail("isn't an object");
  if (level > MAX_LEVELS) return fail("goes too deep");
  const inside = (value: unknown, key: string, of?: Raw): JsonSchema => clean(value, `${at}/${key}`, level + 1, of);
  /** The forms of this one are of the same object */
  const named = isObject(raw.properties) ? raw.properties : around;
  const schema: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    if (!Object.hasOwn(KEYWORDS, key)) fail(`has "${cleanLine(key, 40)}", which isn't supported`);
    if (!KEYWORDS[key]!(value)) fail(`has a "${key}" that isn't supported`);
    if (key === "title" || key === "description") schema[key] = cleanLine(value);
    else if (key === "items") schema.items = inside(value, key);
    else if (key === "anyOf") schema.anyOf = Object.freeze((value as unknown[]).map((one, i) => inside(one, `anyOf/${i}`, named)));
    else if (key === "properties") {
      const names = Object.keys(value as Raw);
      if (names.length > MAX_NAMES || !names.every((name) => NAME.test(name))) fail("has too many properties, or a name that isn't plain");
      schema.properties = Object.fromEntries(names.map((name) => [name, inside((value as Raw)[name], name)]));
    } else schema[key] = Array.isArray(value) ? Object.freeze([...(value as unknown[])]) : value;
  }
  const requires = (known: object): void => {
    if (!((schema.required ?? []) as string[]).every((name) => Object.hasOwn(known, name))) fail("requires a property it doesn't have");
  };
  // A form that only requires stays as it is: closed, with no properties of its own, it would refuse them all
  if (around && "required" in schema && !("properties" in schema)) requires(around);
  // One that says what an object holds is of an object, also where it leaves the type out
  else if (schema.type === "object" || "properties" in schema || "required" in schema) {
    schema.properties ??= {};
    schema.additionalProperties ??= false;
    requires(schema.properties as object);
  }
  // All the way down: `listTools` hands out the very schemas that calls are checked by
  if (schema.properties) Object.freeze(schema.properties);
  return Object.freeze(schema) as JsonSchema;
}

/** A copy of a tool's `inputSchema` that is safe to hand to agents and to check calls by. Throws with the reason why not. */
export function cleanSchema(raw: unknown): JsonSchema {
  const schema = clean(raw, "", 0);
  if (schema.type !== "object") throw new Error('the schema must be of "type": "object"');
  // It says which tab to ask, and never gets here
  if (Object.hasOwn(schema.properties!, "tabId")) throw new Error('the schema has "tabId", which is the broker\'s own');
  if (JSON.stringify(schema).length > MAX_SCHEMA) throw new Error(`the schema is over ${MAX_SCHEMA} bytes`);
  return schema;
}

function typeOf(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}

/** What of a JSON value doesn't fit a schema that `cleanSchema` let through, in words for the agent. Nothing: it fits. */
export function mismatch(schema: JsonSchema, value: unknown, at = "The parameters"): string | undefined {
  const { type, properties = {}, required = [], items, anyOf } = schema;
  const actual = typeOf(value);
  if (type && type !== actual && !(type === "integer" && Number.isInteger(value))) return `${at} must be of type ${type}`;
  if ("const" in schema && value !== schema.const) return `${at} must be ${JSON.stringify(schema.const)}`;
  if (schema.enum && !schema.enum.includes(value as string)) return `${at} must be one of ${schema.enum.join(", ")}`;
  if (anyOf && anyOf.every((one) => mismatch(one, value, at))) return `${at} fits none of its forms`;
  if (typeof value === "number") {
    if (value < (schema.minimum ?? -Infinity)) return `${at} must be at least ${schema.minimum}`;
    if (value > (schema.maximum ?? Infinity)) return `${at} must be at most ${schema.maximum}`;
  }
  if (typeof value === "string") {
    const { minLength = 0, maxLength = Infinity, pattern } = schema;
    // Characters, not halves of them
    const length = [...value].length;
    if (length < minLength || length > maxLength) return `${at} is too ${length < minLength ? "short" : "long"}`;
    // Even a careful pattern gets slow on a long text
    if (pattern !== undefined && (length > 512 || !patternOf(pattern)?.test(value))) return `${at} must match ${pattern}`;
  }
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) return `${at} has too few items`;
    if (value.length > (schema.maxItems ?? Infinity)) return `${at} has too many items`;
    if (items) return first(value, (item, i) => mismatch(items, item, `${at}, item ${i},`));
  } else if (isObject(value)) {
    const missing = required.find((name) => !Object.hasOwn(value, name));
    if (missing !== undefined) return `"${missing}" is missing`;
    return first(Object.keys(value), (name) => {
      if (Object.hasOwn(properties, name)) return mismatch(properties[name]!, value[name], `"${name}"`);
      return schema.additionalProperties === false ? `There is no parameter "${cleanLine(name, 40)}"` : undefined;
    });
  }
  return undefined;
}

function first<T>(items: readonly T[], find: (item: T, index: number) => string | undefined): string | undefined {
  for (let i = 0; i < items.length; i++) {
    const found = find(items[i]!, i);
    if (found) return found;
  }
  return undefined;
}
