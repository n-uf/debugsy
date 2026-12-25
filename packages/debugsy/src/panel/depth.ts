/** How deep a copy goes, in the words and LEDs of the rail, and one event as text down to that depth. */
import { type DepthSetting, pruneDebugValue } from "../inspect/depth-prune";
import { isTagged, plainOf } from "../inspect/text";
import { currentStore } from "../kernel/page";
import { isSecretKey, redactText } from "../kernel/redact";
import type { ChangeRecord, DebugEvent, DebugValue } from "../kernel/types";
import { clockOf, msOf } from "./format";

/** From the least to the most */
export const DEPTH_SETTINGS: readonly DepthSetting[] = ["str", "1", "3", "5", "10", "all"];

export const getDepthDescription = (depth: DepthSetting): string =>
  depth === "str" ? "String format (1000 chars)" : depth === "all" ? "Full depth (no limits)" : depth === "1" ? "1 level only" : `${depth} levels deep`;

/** Which of the five LEDs are lit: none for `str`, all for `all` */
export function getDepthSegments(depth: DepthSetting): readonly boolean[] {
  const level = DEPTH_SETTINGS.indexOf(depth);
  return [1, 2, 3, 4, 5].map((segment) => segment <= level);
}

/** An event with all it holds pruned to a depth, for a copy as JSON */
export function pruneEvent(event: DebugEvent, depth: DepthSetting): DebugEvent {
  if (depth === "all") return event;
  const prune = (value: DebugValue): DebugValue => pruneDebugValue(value, depth);
  const pruned: Record<string, unknown> = { ...event };
  for (const key of ["data", "cause", "result"]) if (pruned[key] !== undefined) pruned[key] = prune(pruned[key] as DebugValue);
  if ("annotations" in event && event.annotations) pruned.annotations = event.annotations.map(prune);
  if ("changes" in event && event.changes) {
    pruned.changes = event.changes.map(({ from, to, ...change }) => ({
      ...change,
      ...(from !== undefined && { from: prune(from) }),
      ...(to !== undefined && { to: prune(to) }),
    }));
  }
  return pruned as unknown as DebugEvent;
}

/** All of a value as JSON, redacted once more by the settings of now. What JSON has no word for is bare text; a cut string is a string. */
function jsonOf(value: DebugValue, indent?: number): string {
  const plain = plainOf(value, Infinity);
  return typeof plain === "string" && isTagged(value) && value.$t !== "string" ? plain : JSON.stringify(plain, null, indent);
}

const factsOf = (event: DebugEvent): string => {
  if (event.kind === "span") return ` (${event.status}, ${msOf(event.durationMs)})`;
  return event.kind === "error" && event.count > 1 ? ` (${event.count}×)` : "";
};

/**
 * One event as text: `[12:00:01.123] WARN auth:session: message #tag | data`, then a line for each other value it
 * holds. An error's stacks are left to its packet (`errorPacket`).
 */
export function formatEventForCopy(event: DebugEvent, depth: DepthSetting): string {
  const { config } = currentStore();
  const clean = (text: string): string => redactText(text, config);
  const show = (value: DebugValue): string => {
    if (depth !== "str") return jsonOf(pruneDebugValue(value, depth), 2);
    const text = jsonOf(value);
    // Never through the middle of a surrogate pair
    return text.length > 1000 ? `${text.slice(0, 999).replace(/[\uD800-\uDBFF]$/, "")}…` : text;
  };
  const side = (key: string, value: DebugValue | undefined): string =>
    value === undefined ? "–" : isSecretKey(key, config) ? "‹redacted›" : show(value);
  const change = ({ key, verdict, from, to }: ChangeRecord): string =>
    `${clean(key) || "value"} (${verdict}): ${side(key, from)} → ${side(key, to)}`;

  const level = (event.kind === "mark" ? "mark" : event.level).toUpperCase();
  const tags = (event.tags ?? []).map((tag) => ` #${clean(tag)}`).join("");
  const data = event.data === undefined ? "" : ` | ${show(event.data)}`;
  const lines = [
    `[${clockOf(event.ts)}] ${level} ${redactText(event.point, config, true)}: ${clean(event.message)}${factsOf(event)}${tags}${data}`,
  ];
  if ("cause" in event && event.cause !== undefined) lines.push(`cause: ${show(event.cause)}`);
  if (event.kind === "span") {
    for (const note of event.annotations ?? []) lines.push(`note: ${show(note)}`);
    if (event.result !== undefined) lines.push(`result: ${show(event.result)}`);
  }
  if ("changes" in event) lines.push(...(event.changes ?? []).map(change));
  return lines.join("\n");
}
