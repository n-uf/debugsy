/**
 * The three tools an agent gets: read-only questions to the page's log. Each answers with plain data, never with an
 * exception: a bad input gets a message.
 *
 * The descriptions are what an agent reads to choose a tool, so they say when to use it and what it can't see.
 */
import { AVOIDABLE_TAG, CHANGE_TAG, isChangeRecord, NO_CHANGE_TAG, type ChangeRecord } from "../debugsy-deps/logic/change-record";
import { matchesLogText } from "../debugsy-look/log-filter";
import { isCapturingReactWarnings } from "../debugsy-react/react-capture";
import type { DebugLogEntry, LogLevel } from "../debugsy-space/debugsy-constants";
import { answerWithin, BadInput, withNotes, type AgentAnswer } from "./agent-answer";
import {
  enabledPoints,
  fullLogNote,
  knownPoints,
  offNote,
  readEntries,
  renderGaps,
  RENDERS_POINT,
  renderSettings,
  stoppedNote,
} from "./log-state";
import { clipText, itemReader, type ReadValue } from "./plain-value";
import { whySentence } from "./why-sentence";

/** A tool as Chrome DevTools MCP takes it (its docs/third-party-developer-tools.md) */
export interface AgentTool {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, { type: "string" | "number"; description: string }>;
    required?: string[];
  };
  execute: (args?: unknown) => AgentAnswer;
}

/** Characters of values one record or entry may hold, so that the newest always fits in an answer */
const ITEM_CHARS = 12_000;
/** The most for one value before or after a change */
const VALUE_CHARS = 1_500;
/** Changed keys shown of one record */
const MAX_KEYS = 40;
const MESSAGE_CHARS = 1_000;
/** Component names offered for an unknown one */
const MAX_NAMES = 100;

/** Severities, least first. `info` and `success` rank the same. */
const LEVEL_RANK: Record<LogLevel, number> = { info: 0, success: 0, warn: 1, error: 2, critical: 3 };

// =============================================================================
// Input
// =============================================================================

type Input = Record<string, unknown>;

function inputOf(args: unknown, fields: string[]): Input {
  if (args === undefined) return {};
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    throw new BadInput(`The input must be an object. Its fields: ${fields.join(", ")}.`);
  }
  const unknown = Object.keys(args).find((key) => !fields.includes(key));
  if (unknown !== undefined) {
    throw new BadInput(`There is no field ${quoted(unknown)}. The fields: ${fields.join(", ")}.`);
  }
  return args as Input;
}

function limitOf(input: Input, byDefault: number, most: number): number {
  const { limit } = input;
  if (limit === undefined) return byDefault;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1) {
    throw new BadInput(`"limit" must be a whole number of at least 1 (more than ${most} counts as ${most}).`);
  }
  return Math.min(limit, most);
}

function oneOf<T extends string>(input: Input, field: string, valid: readonly T[]): T | undefined {
  const value = input[field];
  if (value === undefined) return undefined;
  if (!valid.includes(value as T)) {
    const given = typeof value === "string" ? `, not ${quoted(value)}` : "";
    throw new BadInput(`"${field}" must be one of these, exactly${given}: ${valid.join(", ")}.`);
  }
  return value as T;
}

function quoted(text: string): string {
  return JSON.stringify(clipText(text, 100));
}

function timeOf(entry: DebugLogEntry): string {
  return new Date(entry.timestamp).toISOString();
}

// =============================================================================
// debugsy_why_rendered
// =============================================================================

interface FoundRecord {
  entry: DebugLogEntry;
  record: ChangeRecord;
  avoidable: boolean;
}

/** The records in the log, newest first */
function readRecords(): FoundRecord[] {
  const entries = readEntries();
  const found: FoundRecord[] = [];
  // An avoidable line comes after the record it's about, in the same batch: going back, it's met first
  let avoidable: DebugLogEntry | undefined;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!;
    if (entry.point !== RENDERS_POINT) continue;
    if (entry.tags?.includes(AVOIDABLE_TAG)) avoidable = entry;
    if (!entry.tags?.includes(CHANGE_TAG) && !entry.tags?.includes(NO_CHANGE_TAG)) continue;
    const record: unknown = entry.data;
    if (isChangeRecord(record)) {
      const isAvoidable =
        entry.tags.includes(CHANGE_TAG) && avoidable?.message.includes(`[${record.component}]`) === true;
      found.push({ entry, record, avoidable: isAvoidable });
    }
    avoidable = undefined;
  }
  return found;
}

function recordItem({ entry, record, avoidable }: FoundRecord, read: ReadValue): unknown {
  const keys = Object.keys(record.changes);
  const valueChars = Math.min(VALUE_CHARS, Math.floor(ITEM_CHARS / 2 / Math.min(keys.length, MAX_KEYS)));
  const changes: Record<string, unknown> = {};
  for (const key of keys.slice(0, MAX_KEYS)) {
    const { from, to, verdict, tracking } = record.changes[key]!;
    changes[clipText(key, 80)] = {
      from: read(from, valueChars),
      to: read(to, valueChars),
      verdict,
      timesChanged: tracking?.count,
      ...(tracking?.isFrequent ? { changesOften: true } : {}),
    };
  }
  if (keys.length > MAX_KEYS) changes["…"] = `${keys.length - MAX_KEYS} more`;
  return { time: timeOf(entry), why: whySentence(record, avoidable), renders: record.renders, changes };
}

function whyRendered(args: unknown): AgentAnswer {
  const input = inputOf(args, ["component", "limit"]);
  const { component } = input;
  if (typeof component !== "string" || component === "") {
    throw new BadInput(`"component" must be the name the code passes to useWhyDidYouUpdate, like "Card".`);
  }
  const limit = limitOf(input, 20, 100);

  const records = readRecords();
  const found = records.filter(({ record }) => record.component === component);
  const gaps = renderGaps(component, found[0]?.entry.timestamp);
  if (found.length === 0) {
    const names = [...new Set(records.map(({ record }) => record.component))];
    const others = names.length > 0 ? ` "components" lists the names that have one.` : "";
    const howSeen =
      `A component is recorded once it calls useWhyDidYouUpdate(${quoted(component)}, { …its props }) ` +
      `and renders twice with the "${RENDERS_POINT}" point on: the first render is what the second is compared with.`;
    return {
      message: `No render of ${quoted(component)} is recorded.${others} ${[...gaps, howSeen].join(" ")}`,
      components: names.slice(0, MAX_NAMES).map((name) => clipText(name, 200)),
      ...(names.length > MAX_NAMES ? { notes: [`${names.length - MAX_NAMES} more names not shown.`] } : {}),
    };
  }

  if (renderSettings().level === "normal" && found.some(({ record }) => Object.keys(record.changes).length === 0)) {
    gaps.push(`At the render tracking level "normal", only the first of a run of renders with no passed value changed is recorded.`);
  }
  const reader = itemReader(recordItem);
  return answerWithin({
    found,
    limit,
    words: ["record", "records"],
    item: reader.item,
    answer: (items, notes) => withNotes({ component, records: items }, [...notes, ...reader.notes(items), ...gaps]),
  });
}

// =============================================================================
// debugsy_read_log
// =============================================================================

function entryItem(entry: DebugLogEntry, read: ReadValue): unknown {
  return {
    time: timeOf(entry),
    point: entry.point,
    level: entry.level,
    message: isText(entry.message) ? clipText(entry.message, MESSAGE_CHARS) : read(entry.message, MESSAGE_CHARS),
    ...(entry.tags && entry.tags.length > 0 ? { tags: [...entry.tags] } : {}),
    ...(entry.data === undefined || entry.data === null ? {} : { data: read(entry.data, ITEM_CHARS / 2) }),
  };
}

/** A log call typed as any in JavaScript can pass something else for its message */
function isText(message: unknown): message is string {
  return typeof message === "string";
}

function matchesText(entry: DebugLogEntry, text: string): boolean {
  return text === "" || matchesLogText(isText(entry.message) ? entry : { ...entry, message: "" }, text);
}

function readLog(args: unknown): AgentAnswer {
  const input = inputOf(args, ["point", "level", "text", "limit"]);
  const point = oneOf(input, "point", knownPoints());
  const level = oneOf(input, "level", Object.keys(LEVEL_RANK) as LogLevel[]);
  const { text = "" } = input;
  if (typeof text !== "string") throw new BadInput(`"text" must be a string.`);
  const limit = limitOf(input, 50, 200);

  const entries = readEntries();
  const least = level ? LEVEL_RANK[level] : 0;
  const found = entries
    .filter(
      (entry) =>
        (point === undefined || entry.point === point) && LEVEL_RANK[entry.level] >= least && matchesText(entry, text)
    )
    .reverse();

  const gaps = logGaps(point, found[0]?.timestamp);
  if (found.length === 0) {
    const held = `the log holds ${entries.length} ${entries.length === 1 ? "entry" : "entries"}`;
    const none = entries.length === 0 ? "The log is empty." : `No entry matches; ${held}.`;
    return { message: [none, ...gaps].join(" ") };
  }
  const reader = itemReader(entryItem);
  return answerWithin({
    found,
    limit,
    words: ["entry", "entries"],
    item: reader.item,
    answer: (items, notes) => withNotes({ entries: items }, [...notes, ...reader.notes(items), ...gaps]),
  });
}

/** Why something may have happened and not be in the log */
function logGaps(point: string | undefined, newest: number | undefined): string[] {
  if (point === RENDERS_POINT) return renderGaps(undefined, newest);
  return [point ? offNote(point) : nothingOnNote(), fullLogNote()].filter((note) => note !== undefined);
}

function nothingOnNote(): string | undefined {
  const stopped = stoppedNote();
  if (stopped) return stopped;
  if (enabledPoints().length > 0) return undefined;
  return (
    `No debug point is on, so nothing is logged. Turn one on with dsy.enable("<point>"): ` +
    `"${RENDERS_POINT}" for renders, or one of the app's own, which debugsy_status lists.`
  );
}

// =============================================================================
// debugsy_status
// =============================================================================

function status(): AgentAnswer {
  const points = knownPoints();
  const on = new Set(enabledPoints());
  const { enabled, level, filter, throttleMs, allowedHooks, excludedHooks } = renderSettings();
  return withNotes(
    {
      pointsOn: points.filter((point) => on.has(point)),
      pointsOff: points.filter((point) => !on.has(point)),
      renderTracking: {
        on: enabled,
        level,
        filter,
        throttleMs,
        allowedHooks: allowedHooks && [...allowedHooks],
        excludedHooks: [...excludedHooks],
      },
      capturesReactWarnings: isCapturingReactWarnings(),
      entries: readEntries().length,
    },
    renderGaps()
  );
}

// =============================================================================
// The tools
// =============================================================================

/**
 * Made when the app exposes them, not when the module loads: bundlers drop an unused function, but may keep a list
 * whose texts are put together from variables, and everything it refers to. The same goes for the other files here:
 * nothing at their top level calls anything. `scripts/check-dist.mjs` checks a production bundle for it.
 */
export const agentTools = (): AgentTool[] => [
  {
    name: "debugsy_why_rendered",
    description:
      "Why a React component re-rendered. Use it when a component renders too often or when you don't expect it to. " +
      "Returns its recorded renders, newest first: a sentence for each, and every passed value that changed, with the value " +
      "before (from) and after (to) and a verdict: same (a new reference, equal by value), different, or unknown (not fully " +
      "compared). timesChanged counts that value's changes so far under this component name, and changesOften: true means it " +
      "keeps changing within seconds. A record can stand for several renders; from is then the value before the first and to " +
      "the one after the last. " +
      'A component is visible only if its code calls useWhyDidYouUpdate("Card", { …its props }) from @n-uf/debugsy, and only ' +
      `from its second render with debugsy's "${RENDERS_POINT}" point on. debugsy sees only the values passed to ` +
      "that hook, not the component's state, context or parent, and components that pass the same name are recorded together. " +
      "For a name with no record, the answer lists the names that have one.",
    inputSchema: {
      type: "object",
      properties: {
        component: {
          type: "string",
          description: 'The name the code passes to useWhyDidYouUpdate, exactly, like "Card".',
        },
        limit: { type: "number", description: "How many records to return, the newest. Default 20, at most 100." },
      },
      required: ["component"],
    },
    execute: whyRendered,
  },
  {
    name: "debugsy_read_log",
    description:
      "The page's debugsy log, newest first. Use it to see what the app did around a problem: the lines its code logs with " +
      `dsy.log, changes between renders (point "${RENDERS_POINT}"), React's render warnings (point "react"), and errors ` +
      '(point "errors": those the app logs there itself, and uncaught ones). A point logs only while it is on. React\'s ' +
      "warnings and uncaught errors are logged only while the app captures them: debugsy_status says what is on. Without any " +
      "field it returns the newest entries of every point; the fields apply together.",
    inputSchema: {
      type: "object",
      properties: {
        point: {
          type: "string",
          description: `Only entries of this debug point, by its exact name, like "${RENDERS_POINT}". debugsy_status lists the names.`,
        },
        level: {
          type: "string",
          description:
            "The least severe level to include: info, success, warn, error or critical. info and success rank the same, below warn.",
        },
        text: {
          type: "string",
          description: "Only entries whose message, point or a tag contains this text, in any case. Entry data is not searched.",
        },
        limit: { type: "number", description: "How many entries to return, the newest. Default 50, at most 200." },
      },
    },
    execute: readLog,
  },
  {
    name: "debugsy_status",
    description:
      "What debugsy records in this page: which debug points are on and off, how render tracking is set (level, filter, " +
      "throttle, component names let in or left out), " +
      "whether React's warnings are captured, and how many entries the log holds. Use it first, and when another debugsy tool " +
      "finds nothing.",
    inputSchema: { type: "object", properties: {} },
    execute: status,
  },
];
