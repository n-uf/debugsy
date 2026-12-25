/**
 * The last thing that happens to every answer, whoever made it: secrets out, and cut to size. A library that is
 * careless with what it returns can't leak through here, since there is no other way to an agent.
 */
import { isSecretKey, redactText, transformed } from "../kernel/redact";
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
    // What an extension takes out of the log it takes out of here too, as the value is and as it would be written
    const isTaken = (one: unknown): boolean => transformed(key || undefined, one, config) !== undefined;
    if (isTaken(raw)) return REDACTED;
    let v = raw;
    if (typeof v === "object" && v !== null && "toJSON" in v && typeof v.toJSON === "function") {
      v = v.toJSON(key) as unknown;
      if (isTaken(v)) return REDACTED;
    }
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
 * debugsy's own ids and words, and lists of them: agents filter and go on by these, so no setting of the app's may
 * touch them. Each by its whole name: an app has `orderId`s of its own.
 */
const OWN_WORDS = /^(point|enabledPoints|active|inactive|kind|level|verdict|phase|source|bootEpoch|tabId|markId|traceId|spanId|parentSpanId)$/;
/** Where an answer holds the app's values. Nothing inside is debugsy's own, whatever it is called. */
const APP_VALUES = /^(data|props|hooks|contexts|from|to|cause|result|annotations)$/;
/** What every event has. On an event of an extension's kind, whatever else there is is the app's. */
const EVENT_FIELDS = /^(seq|ts|monoMs|kind|point|level|message|tags|traceId|spanId)$/;

/**
 * The same for debugsy's log, whose values were redacted by the app's own settings as they were logged. Their keys were
 * judged then, and what `redactAllowKeys` lets through stays; every text is scrubbed once more by the settings of now.
 * An id has no labelled values: the point `auth:token:refresh` is no secret.
 */
export function sealLogged(json: string, cap: number, config: StoreConfig): string {
  const walk = (value: unknown, isOwn: boolean, isApp: boolean): unknown => {
    if (typeof value === "string") return isOwn ? redactText(value, {}, true) : redactText(value, config);
    if (Array.isArray(value)) return value.map((item) => walk(item, isOwn, isApp));
    if (typeof value !== "object" || value === null) return value;
    const isExtension = !isApp && String((value as { readonly kind?: unknown }).kind).startsWith("ext:");
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        const inside = isApp || APP_VALUES.test(key) || (isExtension && !EVENT_FIELDS.test(key));
        return [key, walk(item, !inside && OWN_WORDS.test(key), inside)];
      }),
    );
  };
  return squeeze(walk(JSON.parse(json), false, false) as object, cap);
}
