/**
 * The last thing that happens to every answer, whoever made it: secrets out, and cut to size. A library that is
 * careless with what it returns can't leak through here, since there is no other way to an agent.
 */
import { isSecretKey, redactText } from "../kernel/redact";
import type { StoreConfig } from "../kernel/types";
import { fits, MAX_BYTES, shrink, squeeze } from "./json";

const REDACTED = "‹redacted›";
/** More than fit into the longest answer */
const MAX_NODES = 20_000;
const MAX_LEVELS = 32;

/** Scrubbed first and cut after, or half a secret could stay unrecognised at the end of a long text */
function scrub(text: string, config: StoreConfig): string {
  const near = text.slice(0, MAX_BYTES * 2);
  const out = redactText(near, config);
  return near === text ? out : `${out.slice(0, -99)}…`;
}

/** Any value as plain JSON with no secret in it. May throw: the value's own code (`toJSON`, a getter) runs. */
export function redacted(value: unknown, config: StoreConfig): unknown {
  let nodes = 0;
  const above = new Set<object>();

  const entry = (key: string, item: unknown): unknown => (isSecretKey(key, config) ? REDACTED : walk(item, key));

  const each = <T, R>(items: Iterable<T>, read: (item: T) => R): R[] => {
    const all: R[] = [];
    for (const item of items) {
      if (nodes > MAX_NODES) break;
      all.push(read(item));
    }
    return all;
  };

  const walk = (raw: unknown, key = ""): unknown => {
    if (++nodes > MAX_NODES) return "…";
    let v = raw;
    if (typeof v === "object" && v !== null && "toJSON" in v && typeof v.toJSON === "function") v = v.toJSON(key) as unknown;
    if (typeof v === "string") return scrub(v, config);
    if (typeof v === "bigint") return String(v);
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v !== "object" || v === null) return typeof v === "boolean" || v === null ? v : undefined;
    if (above.has(v)) return "‹cycle›";
    if (above.size >= MAX_LEVELS) return "{…}";
    above.add(v);
    try {
      if (v instanceof Error) return { error: scrub(`${v.name}: ${v.message}`, config) };
      if (v instanceof Map) {
        return each(v as Map<unknown, unknown>, ([name, item]) => [walk(name) ?? null, (typeof name === "string" ? entry(name, item) : walk(item)) ?? null]);
      }
      // As in JSON, a list has no holes
      if (Array.isArray(v) || v instanceof Set) return each(v as Iterable<unknown>, (item) => walk(item) ?? null);
      return Object.fromEntries(each(Object.entries(v), ([name, item]) => [scrub(name, config), entry(name, item)]));
    } finally {
      above.delete(v);
    }
  };
  return walk(value);
}

/** Redacted and within `cap`, in one line of JSON */
export function seal(value: unknown, cap: number, config: StoreConfig): string {
  const safe = redacted(value, config) ?? null;
  if (typeof safe === "object" && safe && !Array.isArray(safe)) return squeeze(safe, cap);
  const text = JSON.stringify(safe);
  if (fits(text, cap)) return text;
  return shrink({ truncated: true, value: safe }, cap) ?? squeeze({ truncated: true }, cap);
}

/**
 * The same for debugsy's log, whose values were redacted by the app's own settings as they were logged. Doing that
 * twice would spoil points such as `auth:token:refresh` and what `redactAllowKeys` lets through, so here goes only what
 * is a secret by its looks, which no setting ever allows.
 */
export function sealLogged(json: string, cap: number): string {
  const safe = JSON.parse(json, (_key, value: unknown) => (typeof value === "string" ? redactText(value, {}, true) : value)) as object;
  return squeeze(safe, cap);
}
