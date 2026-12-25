/**
 * What leaves the panel: copied events, and packets for an agent. Events were redacted as they came in; every string
 * goes through the redactor once more here, by the settings of now, which may name more keys than then.
 */
import type { ErrorGroup, RenderGroup } from "../inspect/groups";
import { summarizeOverview } from "../inspect/groups";
import { plainOf } from "../inspect/text";
import { currentStore } from "../kernel/page";
import { isSecretKey, redactText } from "../kernel/redact";
import type { ChangeRecord, DebugEvent, DebugsyConfig, DebugValue } from "../kernel/types";
import type { FiberInspection } from "../react/fiber";
import { counted } from "./format";

const config = (): DebugsyConfig => currentStore().config;
const clean = (text: string): string => redactText(text, config());

/** One node of a value as JSON, all of it. `path`: the names it is under; a secret one hides everything below it. */
export const nodeText = (value: DebugValue, path: readonly string[]): string =>
  JSON.stringify(path.some((name) => isSecretKey(name, config())) ? "‹redacted›" : plainOf(value, Infinity), null, 2);

function plainChange({ key, verdict, from, to }: ChangeRecord, depth = 3): object {
  const side = (value: DebugValue): unknown => (isSecretKey(key, config()) ? "‹redacted›" : plainOf(value, depth));
  return { key: clean(key), verdict, ...(from !== undefined && { from: side(from) }), ...(to !== undefined && { to: side(to) }) };
}

/** The fields that hold snapshots; the others are debugsy's own words, numbers and texts */
const VALUES = new Set(["data", "cause", "result"]);
/** Ids and points: a secret by its shape goes, but `auth:token` is only a name */
const NAMES = /^(point|kind|level|status|phase|source)$|Id$/;

const plainCrumb = ({ ts, type, target }: ErrorGroup["breadcrumbs"][number]): string =>
  `${new Date(ts).toISOString()} ${type} ${clean(target)}`;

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
    // An extension's own fields are snapshots
    else plain[key] = event.kind.startsWith("ext:") && typeof value === "object" ? plainOf(value as DebugValue, depth) : value;
  }
  return plain;
}

export const eventsText = (events: readonly DebugEvent[], format: string, depth?: number): string =>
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

/** The whole log in one packet. `shown` is what the filters leave of it, oldest first: the last lines are taken from there */
export function agentSummary(events: readonly DebugEvent[], shown: readonly DebugEvent[]): string {
  const { eventCount, errorKinds, componentCount, errors, renders, last } = summarizeOverview(events, { shown });
  return [
    "# debugsy log",
    `${counted(eventCount, "event")}, ${errorKinds} kinds of errors and warnings, renders of ${componentCount} components.`,
    ...errors.map(errorPacket),
    ...renders.map(renderPacket),
    `## Last ${counted(last.length, "event")}`,
    fenced(eventsText(last, "ndjson"), "json"),
  ].join("\n\n");
}

/** False where the browser won't: no permission, no focus, or a page that isn't secure */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
