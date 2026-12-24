/**
 * What happened since a `dsy.mark`, first as data and then as the short Markdown a coding agent could read. Built
 * from the events as they are stored, so it is redacted, and in production holds shapes, like the panel.
 */

import type { DebugEvent, DebugValue } from "@n-uf/debugsy";
import { valueText } from "./register-demo-modules";

export interface MarkDiff {
  readonly mark: string;
  readonly events: number;
  readonly levels: Readonly<Record<string, number>>;
  /** One per store field: the value before the first change and after the last */
  readonly changes: readonly { readonly field: string; readonly from: string; readonly to: string }[];
  readonly lines: readonly { readonly level: string; readonly point: string; readonly message: string }[];
  readonly errors: number;
}

/** A logged payload's fields on one line, or its one label where the values are hidden */
function dataText(data: DebugValue | undefined): string {
  if (typeof data === "object" && data !== null && data.$t === "object") {
    return data.entries.map(([key, value]) => `${key}=${valueText(value)}`).join(" ");
  }
  return valueText(data);
}

export function diffSince(mark: string, events: readonly DebugEvent[]): MarkDiff {
  const levels: Record<string, number> = {};
  const changes = new Map<string, { field: string; from: string; to: string }>();
  const lines: MarkDiff["lines"][number][] = [];
  let errors = 0;

  for (const event of events) {
    levels[event.level] = (levels[event.level] ?? 0) + 1;
    if (event.level === "error" || event.level === "critical") errors++;
    if (event.kind === "store") {
      for (const change of event.changes) {
        const field = `${event.store}.${change.key}`;
        const from = changes.get(field)?.from ?? valueText(change.from);
        changes.set(field, { field, from, to: valueText(change.to) });
      }
    } else {
      const data = dataText(event.data);
      lines.push({ level: event.level, point: event.point, message: data ? `${event.message} ${data}` : event.message });
    }
  }
  return { mark, events: events.length, levels, changes: [...changes.values()], lines, errors };
}

export function briefOf({ mark, events, levels, changes, lines, errors }: MarkDiff): string {
  const counts = Object.entries(levels)
    .map(([level, n]) => `${n} ${level}`)
    .join(", ");
  return [
    `## Since mark \`${mark}\``,
    `${events} ${events === 1 ? "event" : "events"}${counts ? ` · ${counts}` : ""}`,
    "",
    "### State changes",
    ...(changes.length ? changes.map((c) => `- \`${c.field}\`: ${c.from} → ${c.to}`) : ["- none"]),
    "",
    "### Log",
    ...(lines.length ? lines.map((l) => `- ${l.level} \`${l.point}\` ${l.message}`) : ["- none"]),
    "",
    errors ? `**${errors} error(s) since the mark.**` : "No errors since the mark.",
  ].join("\n");
}
