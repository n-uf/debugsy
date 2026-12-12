import type { DebugLogEntry } from "./debugsy-constants";

/**
 * A stable id for a log entry, for whatever must follow one entry through a list that changes (the panel's
 * expanded rows). No UI here: the core entry uses it too.
 *
 * Entries are objects the log hands around as they are, so the object is the key. An entry that is replaced by
 * a changed copy (a repeated warning raises its count) keeps its id through `carryEntryId`.
 */
const ids = new WeakMap<DebugLogEntry, string>();
let counter = 0;

export function entryId(entry: DebugLogEntry): string {
  let id = ids.get(entry);
  if (id === undefined) {
    id = `entry-${counter++}`;
    ids.set(entry, id);
  }
  return id;
}

/** The entry `to` stands in for `from` (same line, changed): it gets `from`'s id, when `from` had one */
export function carryEntryId(from: DebugLogEntry, to: DebugLogEntry): void {
  const id = ids.get(from);
  if (id !== undefined) ids.set(to, id);
}
