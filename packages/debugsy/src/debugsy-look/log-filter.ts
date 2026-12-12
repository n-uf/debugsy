import type { DebugLogEntry, LogLevel } from "../debugsy-space/debugsy-constants";

/**
 * The panel's two log filters: a text, and a least level. Plain functions, no
 * React, so anything that reads the log can apply the same rules (the agent
 * tools share `matchesLogText` with the panel's search field). Library
 * internal: not exported from the package root.
 */

/** The level control: all lines, warnings and worse, or errors only */
export type LogLevelFilter = "all" | "warnings" | "errors";

/** What `matchesLogText` reads from an entry */
export type SearchableLogEntry = Pick<DebugLogEntry, "message" | "point"> & {
  tags?: readonly string[];
};

/**
 * The text rule of the search field: an entry matches when its message, its
 * point's name or one of its tags contains the text, ignoring case. Plain
 * text, no patterns; spaces count. The entry's data is not searched. Empty
 * text matches everything.
 */
export function matchesLogText(entry: SearchableLogEntry, text: string): boolean {
  if (text === "") return true;
  const needle = text.toLowerCase();
  if (entry.message.toLowerCase().includes(needle)) return true;
  if (entry.point.toLowerCase().includes(needle)) return true;
  return entry.tags?.some((tag) => tag.toLowerCase().includes(needle)) ?? false;
}

/** Warnings keeps warn, error and critical; Errors keeps error and critical */
export function matchesLogLevel(level: LogLevel, filter: LogLevelFilter): boolean {
  if (filter === "all") return true;
  if (filter === "errors") return level === "error" || level === "critical";
  return level === "warn" || level === "error" || level === "critical";
}

/** Entries that pass both the text and the level; the same array when neither is set */
export function filterLogsByTextAndLevel<T extends SearchableLogEntry & { level: LogLevel }>(
  logs: T[],
  text: string,
  level: LogLevelFilter,
): T[] {
  if (text === "" && level === "all") return logs;
  return logs.filter((log) => matchesLogLevel(log.level, level) && matchesLogText(log, text));
}

/** How the chosen tags combine: every one (and) or any one (or) */
export type TagMatchMode = "and" | "or";

/** Entries that carry the chosen tags; the same array when none is chosen */
export function filterLogsByTags<T extends { tags?: readonly string[] }>(
  logs: T[],
  tags: ReadonlySet<string>,
  mode: TagMatchMode,
): T[] {
  if (tags.size === 0) return logs;
  if (mode === "or") {
    return logs.filter((log) => log.tags?.some((tag) => tags.has(tag)) ?? false);
  }
  const required = [...tags];
  return logs.filter((log) => required.every((tag) => log.tags?.includes(tag) ?? false));
}
