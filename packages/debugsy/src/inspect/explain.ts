/**
 * One plain sentence for a render event. It says what debugsy saw, the values passed to `useWhyRendered` at two
 * commits. That a value changed doesn't prove it caused the render, so no sentence says "because"; and a render with
 * nothing changed has three possible causes that debugsy can't tell apart.
 */
import type { ChangeRecord, DebugValue, RenderEvent } from "../kernel/types";
import { analyzeChangeDelta, kindOfValue } from "./diff";
import { FILTERED_TAG } from "./shared";

/** Changed values named in one sentence before the rest are counted */
const MAX_NAMED = 8;
const MAX_NAME = 80;
const MAX_VALUE = 30;

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

/** A value that is worth reading in a sentence, or undefined */
function inShort(value: DebugValue | undefined): string | undefined {
  if (typeof value === "string") return JSON.stringify(clip(value, MAX_VALUE));
  if (value === null || typeof value === "number" || typeof value === "boolean") return String(value);
  if (value?.$t === "undefined") return "undefined";
  if (value?.$t === "string") return JSON.stringify(clip(value.v, MAX_VALUE));
  return value?.$t === "number" || value?.$t === "bigint" || value?.$t === "date" ? value.v : undefined;
}

const NAMED_KINDS = ["array", "Map", "Set", "date", "element", "error"];

function howItChanged(change: ChangeRecord): string {
  const { verdict, from, to } = change;
  switch (verdict) {
    case "fn-recreated":
      return "new function";
    case "equal-recreated": {
      const kind = kindOfValue(to ?? from);
      return `new ${NAMED_KINDS.includes(kind) ? kind : "object"}, equal by value`;
    }
    case "type-changed":
      return "type changed";
    case "added":
    case "removed":
      return verdict;
  }
  const [before, after] = [inShort(from), inShort(to)];
  // In an event that joins several commits the first and the last value can read the same
  if (before !== undefined && after !== undefined) return before === after ? "value changed" : `value changed: ${before} → ${after}`;
  const { kind, delta } = analyzeChangeDelta(change);
  return kind === "size" ? `value changed, ${delta}` : "value changed";
}

/** Why a component rendered, as far as its event in the log tells, in plain English */
export function explainRender(event: RenderEvent): string {
  const { component, commits = 1, changes, phase, actualMs, message, tags } = event;
  const name = clip(component, MAX_NAME);
  const times = commits > 1 ? ` ${commits} times` : "";
  if (!changes) {
    if (actualMs !== undefined) return `${name} rendered (${phase ?? "update"}) in ${actualMs.toFixed(1)} ms.`;
    if (phase === "mount") return `${name} mounted${times}.`;
    // A warning about too many commits or mounts, which says it itself
    return `${message.replace(/\.$/, "")}.`;
  }
  if (changes.length === 0) {
    return `${name} rendered${times} with no passed value changed: its own state, a context or its parent. debugsy can't tell which.`;
  }
  const named = changes
    .slice(0, MAX_NAMED)
    .map((change) => `${clip(change.key, MAX_NAME) || "the value"} (${howItChanged(change)}${change.frequent ? ", keeps changing" : ""})`);
  const more = changes.length > MAX_NAMED ? ` and ${changes.length - MAX_NAMED} more` : "";
  const count = times ? "" : `${changes.length} `;
  const sentence = `${name} rendered${times} with ${count}passed ${changes.length === 1 && !times ? "value" : "values"} changed: ${named.join(", ")}${more}.`;
  if (tags?.includes(FILTERED_TAG)) return `${sentence} The current level or filter left other changes out.`;
  return changes.every(({ verdict }) => verdict === "equal-recreated")
    ? `${sentence} Avoidable unless own state or context changed: every changed value is equal by value.`
    : sentence;
}
