/**
 * Step 2: a value as a bounded, redacted, plain-JSON copy (`DebugValue`). It is made once, when the value comes in,
 * so no log holds on to the app's objects and nothing downstream has to redact again.
 */
import { revealsValues } from "./env";
import { collectionOf, sizeOf } from "./read";
import { isSecretKey, redactText } from "./redact";
import type { DebugValue, SnapshotOptions, StoreConfig } from "./types";
import { openValue } from "./value";

/** Redaction settings and limits in one */
export type SnapshotConfig = StoreConfig & SnapshotOptions;

/** The type and size of a value, and nothing of what's in it */
export function shapeOf(value: unknown): string {
  try {
    if (value === null) return "null";
    if (typeof value === "string") return `string(${value.length})`;
    if (typeof value !== "object") return typeof value;
    if (value instanceof Error) return "error";
    if (Array.isArray(value)) return `array(${value.length})`;
    const type = collectionOf(value);
    return type ? `${type.name}(${sizeOf(type, value)})` : `object(${Object.keys(value).length})`;
  } catch {
    return "object"; // a Proxy that threw
  }
}

/** The type alone, `null`, `array`, `Map` and `Set` told apart */
export const kindOf = (value: unknown): string => shapeOf(value).replace(/\(.*/, "");

const MAX_TEXT = 2048;

/** Scrubs a string, then cuts it, ending in `…` when it did: a cut first could leave a secret unrecognised */
export function cleanText(value: string, config: StoreConfig): string {
  const near = value.slice(0, MAX_TEXT * 4);
  let out = redactText(near, config);
  // Of a huge string only the start is scrubbed, and its last bit may hold half a secret
  if (near !== value) out = `${out.slice(0, -99)}…`;
  return out.length > MAX_TEXT + 1 ? `${out.slice(0, MAX_TEXT)}…` : out;
}

export const hidesValues = (config: SnapshotConfig): boolean => config.valueMode === "types-only" || !revealsValues();

export function snapshot(value: unknown, config: SnapshotConfig, key = ""): DebugValue {
  if (isSecretKey(key, config)) return { $t: "redacted", reason: "key" };
  try {
    // The first half is part of the second, put so that a bundler can answer it and drop the whole branch
    if (process.env.NODE_ENV !== "production" && !hidesValues(config)) return openValue(value, config, key || undefined);
  } catch {
    // no `process`, and no bundler that replaced it: a live site
  }
  return { $t: "hidden", shape: shapeOf(value) };
}
