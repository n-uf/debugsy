/**
 * One plain sentence for a `ChangeRecord`.
 *
 * It says what debugsy saw, which is the values passed to `useWhyDidYouUpdate` at two commits. That a value changed
 * doesn't prove the change caused the render, so no sentence says "because"; and a render with nothing changed has
 * three possible causes that debugsy can't tell apart.
 */
import type { ChangeRecord, RecordedChange } from "../debugsy-deps/logic/change-record";
import { clipText } from "./plain-value";

/** Changed values named in one sentence before the rest are counted */
const MAX_NAMED = 8;

/** `avoidable`: the log says every changed value was equal by value (a filter may hide one, so it isn't worked out here) */
export function whySentence(record: ChangeRecord, avoidable: boolean): string {
  const name = clipText(record.component, 80);
  const changes = Object.entries(record.changes);
  const times = record.renders > 1 ? ` ${record.renders} times` : "";
  if (changes.length === 0) {
    return `${name} rendered${times} with no passed value changed: its own state, a context or its parent. debugsy can't tell which.`;
  }
  const count = times ? "" : `${changes.length} `;
  const values = changes.length === 1 && !times ? "value" : "values";
  const named = changes.slice(0, MAX_NAMED).map(([key, change]) => `${clipText(key, 80)} (${howItChanged(change)})`);
  const more = changes.length > MAX_NAMED ? ` and ${changes.length - MAX_NAMED} more` : "";
  const sentence = `${name} rendered${times} with ${count}passed ${values} changed: ${named.join(", ")}${more}.`;
  return avoidable
    ? `${sentence} Avoidable unless its own state or context changed: every changed value is equal by value.`
    : sentence;
}

function howItChanged({ from, to, verdict }: RecordedChange): string {
  // Only in a record that joins several renders
  if (Object.is(from, to)) return `changed and came back to ${isPrimitive(to) ? inShort(to) : "the same reference"}`;
  if (typeof from === "function" && typeof to === "function") return "new function";
  const kind = kindOf(to);
  if (isPrimitive(from) || isPrimitive(to) || kindOf(from) !== kind) return `${inShort(from)} → ${inShort(to)}`;
  if (verdict === "same") return `new ${kind}, equal by value`;
  return verdict === "different" ? `new ${kind}, content changed` : `new ${kind}, not fully compared`;
}

function isPrimitive(value: unknown): boolean {
  return value === null || (typeof value !== "object" && typeof value !== "function");
}

function kindOf(value: unknown): string {
  if (typeof value === "function") return "function";
  try {
    return Array.isArray(value) ? "array" : "object";
  } catch {
    return "object"; // a revoked proxy
  }
}

function inShort(value: unknown): string {
  if (typeof value === "string") return value.length > 30 ? `${JSON.stringify(value.slice(0, 30))}…` : JSON.stringify(value);
  if (Object.is(value, -0)) return "-0";
  if (typeof value === "bigint") return `${clipText(String(value), 30)}n`;
  if (isPrimitive(value)) return String(value);
  const kind = kindOf(value);
  return `${kind === "function" ? "a" : "an"} ${kind}`;
}
