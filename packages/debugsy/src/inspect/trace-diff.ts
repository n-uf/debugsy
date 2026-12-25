/**
 * What differs between two stretches of the log: two runs, two trace files, or two marks. Reads stored events only.
 *
 * The log is a ring, so events get lost, and a window that lost its errors looks like one without any. Whenever that
 * may be so the result says `incompleteWindow: true`: no regression found there means nothing.
 */
import type { ChangeVerdict, DebugEvent, DebugsyTrace, MarkStamp, RuntimeSnapshot } from "../kernel/types";
import { commitsIn } from "./commits";
import { isError } from "./shared";
import { type IncompleteReason, isWhole, type SnapshotWindow, windowOf } from "./window";

export interface CountDelta {
  readonly before: number;
  readonly after: number;
  readonly delta: number;
}

export interface PointDelta extends CountDelta {
  readonly point: string;
  readonly kind: DebugEvent["kind"];
}

export interface ErrorDelta extends CountDelta {
  readonly source: string;
  readonly message: string;
  /** `new`: not seen before. `resolved`: not seen after. `changed`: seen in both, more or less often */
  readonly change: "new" | "resolved" | "changed";
}

export interface RenderDelta {
  readonly component: string;
  readonly commits: CountDelta;
  /** Commits where every changed value was only made anew */
  readonly avoidable: CountDelta;
}

/** Changes of one kind, in the renders of a component or in a store */
export interface ChurnDelta extends CountDelta {
  readonly in: "render" | "store";
  readonly name: string;
  readonly verdict: ChangeVerdict;
}

export interface SpanStats {
  readonly count: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
}

export interface SpanDelta {
  readonly point: string;
  readonly name: string;
  /** In ms; null where there was no such span */
  readonly before: SpanStats | null;
  readonly after: SpanStats | null;
  /** How much longer the slow ones take, in ms; null where a side has none */
  readonly p95Delta: number | null;
}

/** Only what differs is listed, the biggest difference first. The same two windows always give the same lists. */
export interface WindowDiff {
  /** Events of either window are missing, or may be: what isn't listed here may still have changed */
  readonly incompleteWindow: boolean;
  readonly incomplete: { readonly before: readonly IncompleteReason[]; readonly after: readonly IncompleteReason[] };
  readonly totals: { readonly events: CountDelta; readonly errors: CountDelta; readonly commits: CountDelta };
  readonly points: readonly PointDelta[];
  readonly errors: readonly ErrorDelta[];
  readonly renders: readonly RenderDelta[];
  readonly churn: readonly ChurnDelta[];
  readonly spans: readonly SpanDelta[];
}

/** Where a window is known to start and end, by `seq`: a loss at its edges can't be told from the events alone */
export interface WindowBounds {
  /** The `seq` before its first event */
  readonly afterSeq?: number;
  /** The `seq` of its last event */
  readonly untilSeq?: number;
}

export interface EventWindowsOptions {
  readonly before?: WindowBounds;
  readonly after?: WindowBounds;
}

export interface TraceDiffOptions {
  /** The part of each trace to compare; default all of it, from the page's load */
  readonly before?: SnapshotWindow;
  readonly after?: SnapshotWindow;
}

const deltaOf = (before = 0, after = 0): CountDelta => ({ before, after, delta: after - before });

/** What is counted under each name, which is a list so that no text in it can pass for another name */
type Tally = Map<string, number>;

function tally(events: readonly DebugEvent[], namesOf: (event: DebugEvent) => readonly (readonly string[])[]): Tally {
  const counts: Tally = new Map();
  for (const event of events) {
    for (const name of namesOf(event)) {
      const key = JSON.stringify(name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/** In an order of its own, not the events' and not the reader's language's */
const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const keysOf = (...maps: ReadonlyMap<string, unknown>[]): string[] => [...new Set(maps.flatMap((map) => [...map.keys()]))].sort(byName);

/** The names whose counts differ */
function changesOf<T>(before: Tally, after: Tally, describe: (name: string[], delta: CountDelta) => T): T[] {
  return keysOf(before, after)
    .map((key) => ({ key, delta: deltaOf(before.get(key), after.get(key)) }))
    .filter(({ delta }) => delta.delta !== 0)
    .sort((a, b) => Math.abs(b.delta.delta) - Math.abs(a.delta.delta))
    .map(({ key, delta }) => describe(JSON.parse(key) as string[], delta));
}

const pointNames = ({ point, kind }: DebugEvent) => [[point, kind]];
const errorNames = (event: DebugEvent) => (isError(event) ? [[event.kind === "error" ? event.source : event.point, event.message]] : []);
function churnNames(event: DebugEvent): string[][] {
  if (event.kind !== "render" && event.kind !== "store") return [];
  const name = event.kind === "render" ? event.component : event.store;
  return (event.changes ?? []).map(({ verdict }) => [event.kind, name, verdict]);
}

function rendersOf(before: readonly DebugEvent[], after: readonly DebugEvent[]): RenderDelta[] {
  const [was, is] = [commitsIn(before), commitsIn(after)];
  return keysOf(was, is)
    .map((component) => ({
      component,
      commits: deltaOf(was.get(component)?.commits, is.get(component)?.commits),
      avoidable: deltaOf(was.get(component)?.avoidable, is.get(component)?.avoidable),
    }))
    .filter(({ commits, avoidable }) => commits.delta !== 0 || avoidable.delta !== 0)
    .sort((a, b) => Math.abs(b.commits.delta) - Math.abs(a.commits.delta) || Math.abs(b.avoidable.delta) - Math.abs(a.avoidable.delta));
}

function spanStats(events: readonly DebugEvent[]): Map<string, SpanStats> {
  const durations = new Map<string, number[]>();
  for (const event of events) {
    if (event.kind !== "span") continue;
    const key = JSON.stringify([event.point, event.message]);
    const all = durations.get(key) ?? [];
    all.push(event.durationMs);
    durations.set(key, all);
  }
  return new Map(
    [...durations].map(([key, all]) => {
      all.sort((a, b) => a - b);
      /** The nearest rank: always one that was measured */
      const at = (share: number): number => all[Math.ceil(all.length * share) - 1]!;
      return [key, { count: all.length, p50: at(0.5), p95: at(0.95), max: at(1) }];
    }),
  );
}

function spansOf(before: readonly DebugEvent[], after: readonly DebugEvent[]): SpanDelta[] {
  const [was, is] = [spanStats(before), spanStats(after)];
  /** One that is there on one side only comes before any that got slower or faster */
  const weight = ({ p95Delta }: SpanDelta): number => (p95Delta === null ? Infinity : Math.abs(p95Delta));
  return keysOf(was, is)
    .map((key): SpanDelta => {
      const [point, name] = JSON.parse(key) as [string, string];
      const [a, b] = [was.get(key) ?? null, is.get(key) ?? null];
      return { point, name, before: a, after: b, p95Delta: a && b && b.p95 - a.p95 };
    })
    .filter(({ before: a, after: b }) => JSON.stringify(a) !== JSON.stringify(b))
    .sort((a, b) => {
      const [x, y] = [weight(a), weight(b)];
      return x === y ? 0 : y - x;
    });
}

const commitsOf = (events: readonly DebugEvent[]): number =>
  [...commitsIn(events).values()].reduce((sum, { commits }) => sum + commits, 0);

function compare(
  before: readonly DebugEvent[],
  after: readonly DebugEvent[],
  incomplete: WindowDiff["incomplete"],
): WindowDiff {
  const errorCount = (events: readonly DebugEvent[]): number => events.filter(isError).length;
  return {
    incompleteWindow: incomplete.before.length + incomplete.after.length > 0,
    incomplete,
    totals: {
      events: deltaOf(before.length, after.length),
      errors: deltaOf(errorCount(before), errorCount(after)),
      commits: deltaOf(commitsOf(before), commitsOf(after)),
    },
    points: changesOf(tally(before, pointNames), tally(after, pointNames), ([point, kind], delta) => ({
      point: point!,
      kind: kind as DebugEvent["kind"],
      ...delta,
    })),
    errors: changesOf(tally(before, errorNames), tally(after, errorNames), ([source, message], delta) => ({
      source: source!,
      message: message!,
      change: delta.before === 0 ? "new" : delta.after === 0 ? "resolved" : "changed",
      ...delta,
    })),
    renders: rendersOf(before, after),
    churn: changesOf(tally(before, churnNames), tally(after, churnNames), ([where, name, verdict], delta) => ({
      in: where as ChurnDelta["in"],
      name: name!,
      verdict: verdict as ChangeVerdict,
      ...delta,
    })),
    spans: spansOf(before, after),
  };
}

/**
 * What differs between two lists of events, each oldest first. A list with a hole in its `seq`s is incomplete, so
 * pass them unfiltered; and say in `opts` where a window starts and ends if you know it, or a loss there goes unseen.
 */
export function diffEventWindows(
  beforeEvents: readonly DebugEvent[],
  afterEvents: readonly DebugEvent[],
  opts: EventWindowsOptions = {},
): WindowDiff {
  const reasonsOf = (events: readonly DebugEvent[], bounds: WindowBounds = {}): IncompleteReason[] => {
    const { afterSeq = (events[0]?.seq ?? 1) - 1, untilSeq = events.at(-1)?.seq ?? afterSeq } = bounds;
    return isWhole(events, afterSeq, untilSeq) ? [] : ["gap"];
  };
  return compare(beforeEvents, afterEvents, {
    before: reasonsOf(beforeEvents, opts.before),
    after: reasonsOf(afterEvents, opts.after),
  });
}

/**
 * What differs between two traces, such as those of one flow before and after a change to the app. Two page loads are
 * compared as they are; each has to have all its events since the page's load, or since the mark given in `opts`.
 */
export function diffTraces(beforeTrace: DebugsyTrace, afterTrace: DebugsyTrace, opts: TraceDiffOptions = {}): WindowDiff {
  const [before, after] = [windowOf(beforeTrace, opts.before), windowOf(afterTrace, opts.after)];
  return compare(before.events, after.events, { before: before.reasons, after: after.reasons });
}

export interface MarkDiff {
  /** Events between the marks are missing, or may be: what `changes` doesn't list may still have happened */
  readonly incompleteWindow: boolean;
  readonly reasons: readonly IncompleteReason[];
  readonly from: MarkStamp | null;
  readonly to: MarkStamp | null;
  /**
   * Events between the marks, neither of them included, by the counters stamped on each: right even where the events
   * themselves are gone. `errors` and `renders` are events of these kinds. Null without two marks in order.
   */
  readonly recorded: { readonly total: number; readonly errors: number; readonly renders: number } | null;
  /** The events between the marks that are still there, compared with nothing */
  readonly changes: WindowDiff;
}

/** What happened between two marks of one page load, by the ids that `dsy.mark` returned */
export function diffMarks(
  snapshot: RuntimeSnapshot,
  fromMarkId: string,
  toMarkId: string,
  { bootEpoch }: Pick<SnapshotWindow, "bootEpoch"> = {},
): MarkDiff {
  const { events, reasons, from = null, to = null } = windowOf(snapshot, { fromMarkId, toMarkId, bootEpoch });
  const between = events.filter(({ seq }) => seq !== to?.seq);
  // A v2 copy of debugsy on the page logs without counting: then there are more events than were counted
  const recorded = (field: "errors" | "renders", kind: DebugEvent["kind"]): number =>
    Math.max(to![field] - from![field], between.filter((event) => event.kind === kind).length);
  return {
    incompleteWindow: reasons.length > 0,
    reasons,
    from,
    to,
    recorded:
      from && to && from.seq < to.seq
        ? { total: to.total - from.total - 1, errors: recorded("errors", "error"), renders: recorded("renders", "render") }
        : null,
    changes: compare([], between, { before: [], after: reasons }),
  };
}
