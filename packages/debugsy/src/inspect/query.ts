/**
 * The filter field: `point:auth:* level:error -tag:noise kind:render`, free text, `"quoted text"` and `/regex/`.
 * Terms under one key are alternatives (as are `level:warn,error`), different keys all have to hold, and so does each
 * piece of text. A `-` in front turns a term around.
 */
import { now } from "../kernel/env";
import { matches } from "../kernel/glob";
import type { DebugEvent } from "../kernel/types";
import { textOf } from "./text";

type Test = (event: DebugEvent) => boolean;

export interface Query {
  readonly test: Test;
  /** Why a pattern in it is left out */
  readonly error: string | null;
}

const TERM = /-?(?:\w+:)?(?:"[^"]*"|\/(?:\\.|[^/\\])+\/[a-z]*(?=\s|$)|\S+)/g;

const KEYS: Readonly<Record<string, (event: DebugEvent, value: string) => boolean>> = {
  point: (event, value) => matches(value, event.point),
  level: (event, value) => event.level === value,
  kind: (event, value) => event.kind === value,
  tag: (event, value) => event.tags?.some((tag) => tag.toLowerCase() === value) ?? false,
  trace: (event, value) => event.traceId?.startsWith(value) ?? false,
};

/** A pattern sees this much of an event */
const MAX_SUBJECT = 256;
const MAX_REPEATS = 3;
/** Ways to go through the optional parts and the choices of a pattern: as many as eight `?` make */
const MAX_WAYS = 256;
const MAX_SOURCE = 256;
/** And all events together get this long */
const MAX_MS = 100;

/**
 * By how many times a repeat may differ from itself: 0 for `{3}`, 2 for `{1,3}`, no end for `+`. As in the bridge's
 * schemas (`src/bridge/schema.ts`), which this layer can't import.
 */
function spanOf(repeat: string): number {
  const [, least, most = least] = /^\{(\d+)(?:,(\d*))?\}$/.exec(repeat) ?? [];
  return most ? Number(most) - Number(least) : Infinity;
}

/**
 * A pattern can't be stopped once it runs, so one that could take exponential time never starts: a repeated group
 * that itself repeats or offers a choice (`(a+)+`, `(a|a)*`, `(a?a?)+`), or more than a few repeats that may differ by
 * over 16 (`a*a*a*a*`, `a{1,99}a{1,99}…`), or too many ways through its short repeats (`\d{1,3}`), optional parts
 * (`a?a?a?…`) and choices (`(a|a)(a|a)…`) together.
 */
function risk(source: string): string | null {
  if (source.length > MAX_SOURCE) return `over ${MAX_SOURCE} characters`;
  /** The groups around this place: whether each may match in several ways, and how many forms it offers */
  const groups: { varies: boolean; forms: number }[] = [];
  const vary = (): void => groups.forEach((group) => (group.varies = true));
  let repeats = 0;
  let ways = 1;
  let closed = false;
  for (let i = 0; i < source.length; i++) {
    const rest = source.slice(i);
    const wasClosed: boolean = closed;
    closed = false;
    if (rest[0] === "\\") i++;
    else if (rest[0] === "[") i += (/^\[(?:\\.|[^\]\\])*\]/.exec(rest)?.[0].length ?? 1) - 1;
    else if (rest[0] === "(") {
      groups.push({ varies: false, forms: 1 });
      // The `?` of `(?:` and its like says what kind of group it is; any other makes something optional
      if (rest[1] === "?") i++;
    } else if (rest[0] === ")") {
      const group = groups.pop();
      closed = group?.varies ?? false;
      ways *= group?.forms ?? 1;
    } else if (rest[0] === "|") {
      vary();
      const group = groups.at(-1);
      if (group) group.forms++;
    } else if (rest[0] === "?") {
      vary();
      ways *= 2;
    } else {
      const [repeat] = /^(?:[*+]|\{\d+,?\d*\})/.exec(rest) ?? [];
      if (repeat) {
        if (wasClosed) return "a repeated group repeats inside";
        const span = spanOf(repeat);
        if (span <= 16) ways *= span + 1;
        else if (++repeats > MAX_REPEATS) return `more than ${MAX_REPEATS} repeats of varying length`;
        vary();
      }
    }
    if (ways > MAX_WAYS) return "too many optional parts or choices";
  }
  return null;
}

export function safeRegExp(source: string, flags = "i"): RegExp | { readonly error: string } {
  const problem = risk(source);
  if (problem) return { error: `Pattern too slow: ${problem}` };
  try {
    return new RegExp(source, flags.replace(/[gy]/g, ""));
  } catch {
    return { error: "Not a valid pattern" };
  }
}

/** With `regex` every piece of free text is a pattern */
export function parseQuery(input: string, regex = false): Query {
  const wanted = new Map<string, Test[]>();
  const rest: Test[] = [];
  let error: string | null = null;

  for (const term of input.match(TERM) ?? []) {
    const not = term.length > 1 && term.startsWith("-");
    const body = not ? term.slice(1) : term;
    const [, key = "", value = ""] = /^(\w+):(.+)$/s.exec(body) ?? [];
    const holds = Object.hasOwn(KEYS, key) ? KEYS[key] : undefined;
    let test: Test;
    if (holds) {
      const values = value.replaceAll('"', "").split(",").filter(Boolean).map((one) => (key === "point" ? one : one.toLowerCase()));
      test = (event) => values.some((one) => holds(event, one));
      if (!not) {
        wanted.set(key, [...(wanted.get(key) ?? []), test]);
        continue;
      }
    } else {
      const literal = /^\/(.+)\/([a-z]*)$/s.exec(body);
      const text = body.replace(/^"([^"]*)"$/, "$1");
      if (literal || regex) {
        const pattern = safeRegExp(literal?.[1] ?? text, literal ? literal[2] || "i" : "i");
        if ("error" in pattern) {
          error = pattern.error;
          continue;
        }
        test = (event) => pattern.test(textOf(event).slice(0, MAX_SUBJECT));
      } else {
        const needle = text.toLowerCase();
        test = (event) => textOf(event).toLowerCase().includes(needle);
      }
    }
    rest.push(not ? (event) => !test(event) : test);
  }
  const groups = [...wanted.values()];
  return {
    test: (event) => groups.every((tests) => tests.some((test) => test(event))) && rest.every((test) => test(event)),
    error,
  };
}

/** Marks stay in whatever is filtered, because they say what came before and after. Asking for a kind leaves them out. */
export function queryEvents(
  events: readonly DebugEvent[],
  input: string,
  regex = false,
): { readonly events: readonly DebugEvent[]; readonly error: string | null } {
  if (!input.trim()) return { events, error: null };
  const { test, error } = parseQuery(input, regex);
  const keepMarks = !/(?:^|\s)-?kind:/.test(input);
  const deadline = now() + MAX_MS;
  const kept: DebugEvent[] = [];
  // Newest first, so that running out of time costs the oldest
  for (let i = events.length - 1; i >= 0; i--) {
    if (now() > deadline) return { events: kept.reverse(), error: "Filter too slow: older events left out" };
    const event = events[i]!;
    if ((keepMarks && event.kind === "mark") || test(event)) kept.push(event);
  }
  return { events: kept.reverse(), error };
}
