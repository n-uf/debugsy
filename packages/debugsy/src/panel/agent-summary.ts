/** The whole log in one packet for an agent. Every value in it comes through `./copy`, which redacts. */
import type { DebugEvent } from "../core/types";
import { errorPacket, eventsText, renderPacket } from "./copy";
import { errorGroups, renderGroups } from "./groups";
import { eventsLabel } from "./model";

const MAX_GROUPS = 3;
const MAX_LINES = 20;

/** `events` is the log, `shown` what the filters leave of it, oldest first: the last lines are taken from there */
export function agentSummary(events: readonly DebugEvent[], shown: readonly DebugEvent[]): string {
  const errors = errorGroups(events);
  const renders = renderGroups(events);
  const last = shown.slice(-MAX_LINES);
  // A text in it may hold backticks of its own
  const lines = eventsText(last, "ndjson");
  const fence = "`".repeat(Math.max(2, ...(lines.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  return [
    "# debugsy log",
    `${eventsLabel(events)}, ${errors.length} kinds of errors and warnings, renders of ${renders.length} components.`,
    ...errors.slice(0, MAX_GROUPS).map(errorPacket),
    ...renders.slice(0, MAX_GROUPS).map(renderPacket),
    `## Last ${eventsLabel(last)}`,
    `${fence}json\n${lines}\n${fence}`,
  ].join("\n\n");
}
