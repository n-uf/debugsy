/**
 * What a page says its libraries can be asked. A page may send anything, and what it sends is read by a model, so all
 * of it is checked here once more: names, numbers, lengths, invisible characters, and schemas to the last keyword.
 *
 * The rules are those of `@n-uf/debugsy/bridge`, which this package can't load (it needs nothing but `ws`). A test of
 * that package, r21, holds the two to the same verdicts.
 */
import { isRecord } from "./protocol";

export const MAX_NAMESPACES = 16;
export const MAX_TOOLS = 32;
const MAX_TEXT = 512;
const MAX_SCHEMA = 8192;
const MAX_LEVELS = 8;
const MAX_NAMES = 64;
const MAX_CALL_MS = 30_000;

const NAMESPACE = /^[a-z][a-z0-9]{1,23}$/;
const RESERVED = ["bridge", "broker", "mcp", "system"];
const TOOL = /^[a-z][a-z0-9_]{0,38}$/;
const NAME = /^[\w$.-]{1,64}$/;
const TYPES = ["object", "array", "string", "number", "integer", "boolean", "null"];

/** From least to most */
export const TIERS = ["off", "read", "write", "control"] as const;
export type Grant = (typeof TIERS)[number];
export type Tier = Exclude<Grant, "off">;

export type Schema = Readonly<Record<string, unknown>>;

export interface PageTool {
  /** Without the namespace, which only the broker puts before it */
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Schema;
  readonly tier: Tier;
  readonly timeoutMs: number;
}

export interface PageNamespace {
  readonly namespace: string;
  readonly version: string;
  readonly label: string;
  /** What the app grants agents here */
  readonly permission: Grant;
  readonly tools: ReadonlyMap<string, PageTool>;
}

export interface PageManifest {
  readonly namespaces: ReadonlyMap<string, PageNamespace>;
  /** What was left out, and why */
  readonly problems: readonly string[];
}

/** One line of visible text: no control characters, and none that a model reads and a human doesn't see */
export function cleanLine(text: unknown, max = MAX_TEXT): string {
  const visible = (typeof text === "string" ? text : "")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/[\p{Cf}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return visible.length > max ? `${visible.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : visible;
}

const isPlain = (value: unknown): boolean =>
  value === null || typeof value === "boolean" || Number.isFinite(value) || (typeof value === "string" && value === cleanLine(value, 256));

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

function isPattern(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 200 || isRisky(value)) return false;
  try {
    return !!new RegExp(value, "u");
  } catch {
    return false;
  }
}

const isText = (value: unknown): boolean => typeof value === "string";
const isCount = (value: unknown): boolean => Number.isInteger(value) && (value as number) >= 0;
const isListOf = (value: unknown, max: number, is: (item: unknown) => boolean): boolean =>
  Array.isArray(value) && value.length > 0 && value.length <= max && value.every(is);

/** All there are. `$ref`, `$id` and the like would let a schema point elsewhere. */
const KEYWORDS: Readonly<Record<string, (value: unknown) => boolean>> = {
  type: (value) => TYPES.includes(value as string),
  title: isText,
  description: isText,
  default: isPlain,
  properties: isRecord,
  required: (value) => Array.isArray(value) && value.length <= MAX_NAMES && value.every(isText),
  additionalProperties: (value) => typeof value === "boolean",
  items: isRecord,
  minItems: isCount,
  maxItems: isCount,
  enum: (value) => isListOf(value, MAX_NAMES, isPlain),
  const: isPlain,
  minimum: Number.isFinite,
  maximum: Number.isFinite,
  minLength: isCount,
  maxLength: isCount,
  pattern: isPattern,
  anyOf: (value) => isListOf(value, MAX_LEVELS, isRecord),
};

/** `around` is what the object has that this is a form of (`anyOf`), so that a form may only require some of it */
function clean(raw: unknown, level: number, around?: Readonly<Record<string, unknown>>): Schema {
  if (!isRecord(raw) || level > MAX_LEVELS) throw new Error("goes too deep, or isn't an object");
  /** The forms of this one are of the same object */
  const named = isRecord(raw.properties) ? raw.properties : around;
  const schema: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(KEYWORDS, key) || !KEYWORDS[key]!(value)) throw new Error(`has a "${cleanLine(key, 40)}" that isn't supported`);
    if (key === "title" || key === "description") schema[key] = cleanLine(value);
    else if (key === "items") schema.items = clean(value, level + 1);
    else if (key === "anyOf") schema.anyOf = (value as unknown[]).map((one) => clean(one, level + 1, named));
    else if (key === "properties") {
      const entries = Object.entries(value as object);
      if (entries.length > MAX_NAMES || !entries.every(([name]) => NAME.test(name))) throw new Error("has too many properties, or a name that isn't plain");
      schema.properties = Object.fromEntries(entries.map(([name, one]) => [name, clean(one, level + 1)]));
    } else schema[key] = value;
  }
  const requires = (known: object): void => {
    if (!((schema.required ?? []) as string[]).every((name) => Object.hasOwn(known, name))) throw new Error("requires a property it doesn't have");
  };
  // A form that only requires stays as it is: closed, with no properties of its own, it would refuse them all
  if (around && "required" in schema && !("properties" in schema)) requires(around);
  // One that says what an object holds is of an object, also where it leaves the type out
  else if (schema.type === "object" || "properties" in schema || "required" in schema) {
    schema.properties ??= {};
    schema.additionalProperties ??= false;
    requires(schema.properties as object);
  }
  return schema;
}

/** Throws with the reason when an agent mustn't be shown this schema */
export function cleanSchema(raw: unknown): Schema {
  const schema = clean(raw, 0);
  if (schema.type !== "object") throw new Error('must be of "type": "object"');
  if (Object.hasOwn(schema.properties as object, "tabId")) throw new Error('has "tabId", which is the broker\'s own');
  if (JSON.stringify(schema).length > MAX_SCHEMA) throw new Error(`is over ${MAX_SCHEMA} bytes`);
  return schema;
}

function toolOf(raw: unknown): PageTool {
  const { name, description, inputSchema, tier, timeoutMs } = isRecord(raw) ? raw : {};
  if (typeof name !== "string" || !TOOL.test(name)) throw new Error("a tool without a proper name");
  const text = cleanLine(description);
  if (!text) throw new Error(`"${name}" has no description`);
  let schema: Schema;
  try {
    schema = cleanSchema(inputSchema);
  } catch (error) {
    throw new Error(`the schema of "${name}" ${(error as Error).message}`);
  }
  return {
    name,
    description: text,
    inputSchema: schema,
    // Whatever isn't one of the two lower ones is the highest
    tier: tier === "read" || tier === "write" ? tier : "control",
    timeoutMs: typeof timeoutMs === "number" && timeoutMs >= 1 ? Math.min(MAX_CALL_MS, timeoutMs) : MAX_CALL_MS,
  };
}

/** Never throws: what is no good is left out, and said to be */
export function readManifest(raw: unknown): PageManifest {
  const namespaces = new Map<string, PageNamespace>();
  const problems: string[] = [];
  const list = Array.isArray(raw) ? (raw as unknown[]) : [];
  if (list.length > MAX_NAMESPACES) return { namespaces, problems: [`more than ${MAX_NAMESPACES} namespaces: none was taken`] };
  for (const entry of list) {
    const { namespace, version, label, permission, tools } = isRecord(entry) ? entry : {};
    if (typeof namespace !== "string" || !NAMESPACE.test(namespace) || RESERVED.includes(namespace) || namespaces.has(namespace)) {
      problems.push(`${cleanLine(namespace, 40) || "a namespace"}: not a name that can be taken`);
      continue;
    }
    if (!Array.isArray(tools) || tools.length > MAX_TOOLS) {
      problems.push(`${namespace}: more than ${MAX_TOOLS} tools, or no list of them`);
      continue;
    }
    const byName = new Map<string, PageTool>();
    for (const one of tools as unknown[]) {
      try {
        const tool = toolOf(one);
        if (byName.has(tool.name)) throw new Error(`"${tool.name}" is there twice`);
        byName.set(tool.name, tool);
      } catch (error) {
        problems.push(`${namespace}: ${(error as Error).message}`);
      }
    }
    namespaces.set(namespace, {
      namespace,
      version: cleanLine(version, 32),
      label: cleanLine(label, 64),
      permission: TIERS.includes(permission as Grant) ? (permission as Grant) : "off",
      tools: byName,
    });
  }
  // As many as there may be tools, and each short: they too are read by a model
  return { namespaces, problems: problems.slice(0, 8) };
}
