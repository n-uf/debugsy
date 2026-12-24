/**
 * What leaves the panel: copied events, packets for an agent, trace files. Events were redacted as they came in; every
 * string goes through the redactor once more here, by the settings of now, which may name more keys than then.
 */
import { isSecretKey, redactText } from "../core/redact";
import { currentStore } from "../core/store";
import type { ChangeRecord, DebugEvent, DebugsyConfig, DebugValue } from "../core/types";
import type { FiberInspection } from "../react/fiber";
import { isTagged, labelOf } from "./format";
import type { ErrorGroup, RenderGroup } from "./groups";

const config = (): DebugsyConfig => currentStore().config;
const clean = (text: string): string => redactText(text, config());

/** A value as ordinary JSON, down to a depth; what JSON has no word for is a short text */
export function plainOf(value: DebugValue, depth = 6): unknown {
  if (typeof value === "string") return clean(value);
  if (!isTagged(value)) return value;
  const more = (shown: number, size: number): string[] => (size > shown ? [`… ${size - shown} more`] : []);
  const under = (key: string, item: DebugValue): unknown =>
    isSecretKey(key, config()) ? "‹redacted›" : plainOf(item, depth - 1);
  switch (value.$t) {
    case "string":
      return clean(value.v);
    case "error":
      return {
        name: clean(value.name),
        message: clean(value.message),
        ...(value.stack && { stack: clean(value.stack) }),
        ...(value.cause !== undefined && { cause: depth > 0 ? plainOf(value.cause, depth - 1) : "…" }),
      };
    case "array":
    case "set": {
      if (depth <= 0) return labelOf(value);
      const items = [...value.items.map((item) => plainOf(item, depth - 1)), ...more(value.items.length, value.size)];
      return value.$t === "set" ? { "‹Set›": items } : items;
    }
    case "map":
      if (depth <= 0) return labelOf(value);
      return {
        "‹Map›": [
          ...value.entries.map(([key, item]) => [plainOf(key, depth - 1), typeof key === "string" ? under(key, item) : plainOf(item, depth - 1)]),
          ...more(value.entries.length, value.size),
        ],
      };
    case "object":
      if (depth <= 0) return labelOf(value);
      return Object.fromEntries([
        ...(value.name ? [["‹class›", clean(value.name)]] : []),
        ...value.entries.map(([key, item]) => [clean(key), under(key, item)]),
        ...more(value.entries.length, value.size).map((text) => ["…", text]),
      ]);
    default:
      return clean(labelOf(value));
  }
}

/** One node of a value as JSON, all of it. `path`: the names it is under; a secret one hides everything below it. */
export const nodeText = (value: DebugValue, path: readonly string[]): string =>
  JSON.stringify(path.some((name) => isSecretKey(name, config())) ? "‹redacted›" : plainOf(value, Infinity), null, 2);

const plainChange = ({ key, verdict, from, to }: ChangeRecord, depth = 3): object => ({
  key: clean(key),
  verdict,
  ...(from !== undefined && { from: isSecretKey(key, config()) ? "‹redacted›" : plainOf(from, depth) }),
  ...(to !== undefined && { to: isSecretKey(key, config()) ? "‹redacted›" : plainOf(to, depth) }),
});

/** The fields that hold snapshots; the others are debugsy's own words, numbers and texts */
const VALUES = new Set(["data", "cause", "result"]);
/** Ids and points: a secret by its shape goes, but `auth:token` is only a name */
const NAMES = /^(point|kind|level|status|phase|source)$|Id$/;

/** Without a `depth`, one that keeps a line readable */
export function plainEvent(event: DebugEvent, depth?: number): Record<string, unknown> {
  const plain: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(event) as [string, unknown][]) {
    if (key === "ts") plain.time = new Date(event.ts).toISOString();
    else if (VALUES.has(key)) plain[key] = plainOf(value as DebugValue, depth);
    else if (key === "annotations") plain[key] = (value as DebugValue[]).map((note) => plainOf(note, depth));
    else if (key === "changes") plain[key] = (value as ChangeRecord[]).map((change) => plainChange(change, depth));
    else if (typeof value === "string") plain[key] = NAMES.test(key) ? redactText(value, config(), true) : clean(value);
    else if (key === "tags") plain[key] = (value as string[]).map(clean);
    else if (key === "breadcrumbs") plain[key] = (value as ErrorGroup["breadcrumbs"]).map(plainCrumb);
    else plain[key] = value;
  }
  return plain;
}

const plainCrumb = ({ ts, type, target }: ErrorGroup["breadcrumbs"][number]): string =>
  `${new Date(ts).toISOString()} ${type} ${clean(target)}`;

export type CopyFormat = "ndjson" | "json";

export const eventsText = (events: readonly DebugEvent[], format: CopyFormat, depth?: number): string =>
  format === "json"
    ? JSON.stringify(events.map((event) => plainEvent(event, depth)), null, 2)
    : events.map((event) => JSON.stringify(plainEvent(event, depth))).join("\n");

// =============================================================================
// Packets for an agent: Markdown a person can read too
// =============================================================================

const MAX_LINES = 12;

const oneLine = (text: string): string => clean(text).replace(/\s+/g, " ").trim();

/** A fence longer than any run of backticks inside, so a text can't close it */
function fenced(text: string, language = ""): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}\n${text}\n${fence}`;
}

function stack(title: string, text: string | undefined): string[] {
  if (!text?.trim()) return [];
  const lines = clean(text).split("\n").filter((line) => line.trim());
  const more = lines.length > MAX_LINES ? [`… ${lines.length - MAX_LINES} more lines`] : [];
  return [`### ${title}`, fenced([...lines.slice(0, MAX_LINES), ...more].join("\n"))];
}

const json = (title: string, value: unknown): string[] => [`### ${title}`, fenced(JSON.stringify(value, null, 1), "json")];

export const errorPacket = (group: ErrorGroup): string =>
  [
    `## ${group.level}: ${oneLine(group.message)}`,
    `- source: ${redactText(group.source, config(), true)}, point: ${group.point}`,
    `- seen: ${group.count}×, last at ${new Date(group.lastTs).toISOString()} (seq ${group.lastSeq})`,
    ...stack("Component stack", group.componentStack),
    ...stack("Owner stack", group.ownerStack),
    ...(group.breadcrumbs.length ? ["### Before it", ...group.breadcrumbs.map((crumb) => `- ${oneLine(plainCrumb(crumb))}`)] : []),
    ...(group.data === undefined ? [] : json("Data", plainOf(group.data, 4))),
  ].join("\n");

export const renderPacket = (group: RenderGroup): string =>
  [
    `## Renders of ${oneLine(group.component)}`,
    `- commits: ${group.commits}, values recreated equal: ${group.avoidable}, warnings: ${group.alerts}`,
    ...(group.worst ? [`- slow commits: ${group.slow}, worst ${group.worst.actualMs.toFixed(1)} ms (${group.worst.baseMs.toFixed(1)} ms without memoisation)`] : []),
    `- last (seq ${group.lastSeq}): ${oneLine(group.lastMessage)}`,
    ...(group.changes.length ? json("Last changes", group.changes.map((change) => plainChange(change))) : []),
  ].join("\n");

export const inspectionPacket = (element: string, found: FiberInspection | null): string =>
  [
    `## Picked element ${oneLine(element)}`,
    ...(found
      ? [
          `- component: ${oneLine(found.name)}${found.key === null ? "" : `, key ${oneLine(found.key)}`}`,
          `- inside: ${found.parents.map(oneLine).join(" < ") || "nothing"}`,
          ...json("Props", plainOf(found.props, 4)),
          ...(found.hooks.length ? json("Hooks", found.hooks.map((hook) => plainOf(hook, 3))) : []),
          ...(found.contexts.length
            ? json("Contexts", found.contexts.map(({ name, value }) => ({ name: clean(name), value: isSecretKey(name, config()) ? "‹redacted›" : plainOf(value, 3) })))
            : []),
        ]
      : ["- no React component found"]),
  ].join("\n");

// =============================================================================
// Out
// =============================================================================

/** False where the browser won't: no permission, no focus, or a page that isn't secure */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Hands the browser a file. Returns its name. */
export function downloadTrace(trace: string): string {
  const name = `${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.debugsy.json`;
  const url = URL.createObjectURL(new Blob([trace], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  // Some browsers follow a link only while it is in the page
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return name;
}
