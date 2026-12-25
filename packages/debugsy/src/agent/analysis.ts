/** What the log says, summed up. Reads stored events only, so everything here is redacted already. */
import { FILTERED_TAG } from "../inspect/shared";
import type { ChangeRecord, ChangeVerdict, DebugEvent, DebugsyStore, ErrorEvent, RenderEvent } from "../kernel/types";
import { plain } from "./json";

/** Ticks in which three or more components rendered together, as the panel's Renders view tells of them */
export { type Fanout, fanoutsIn } from "../inspect/fanout";

/** On render events that a watch recorded, to tell them from a hook's own in the same component */
export const WATCH_TAG = "agent-watch";
const SLOW_COMMIT_MS = 16;
const BREADCRUMBS = 5;

export const headOf = (s: DebugsyStore): number => s.nextSeq - 1;

/** The events after one `seq`, up to and with another */
export function eventsBetween(s: DebugsyStore, after = 0, until = Infinity): DebugEvent[] {
  const events: DebugEvent[] = [];
  for (let seq = Math.max(s.oldestSeq, after + 1); seq <= Math.min(headOf(s), until); seq++) {
    const event = s.events.get(seq);
    if (event) events.push(event);
  }
  return events;
}

/** Whatever `system:errors` and `system:react` hold, and what the app logged as an error */
export const isProblem = (event: DebugEvent): boolean =>
  event.kind === "error" || event.level === "error" || event.level === "critical";

export interface Problem {
  /** Of the first and the last occurrence looked at */
  readonly seq: number;
  lastSeq: number;
  ts: number;
  readonly point: string;
  readonly level: string;
  readonly source?: string;
  readonly message: string;
  /** Occurrences among the events looked at */
  seen: number;
  /** Occurrences since the page loaded, as far as they're known */
  count: number;
  componentStack?: string;
  ownerStack?: string;
  breadcrumbs?: ErrorEvent["breadcrumbs"];
  data?: unknown;
}

const groupOf = (event: DebugEvent): string =>
  JSON.stringify([event.kind === "error" ? event.source : event.point, event.message]);

/** One entry per different error or warning, the one seen last at the end */
export function problemsIn(s: DebugsyStore, events: readonly DebugEvent[]): Problem[] {
  const groups = new Map<string, Problem>();
  for (const event of events) {
    if (!isProblem(event)) continue;
    const group = groupOf(event);
    const { seq, ts, point, level, message, data } = event;
    const problem: Problem = groups.get(group) ?? {
      seq,
      lastSeq: seq,
      ts,
      point,
      level,
      source: event.kind === "error" ? event.source : undefined,
      message,
      seen: 0,
      count: 0,
    };
    problem.lastSeq = seq;
    problem.ts = ts;
    problem.seen++;
    problem.count = Math.max(problem.seen, event.kind === "error" ? event.count : 0);
    if (event.kind === "error") {
      problem.componentStack = event.componentStack ?? problem.componentStack;
      problem.ownerStack = event.ownerStack ?? problem.ownerStack;
    }
    problem.breadcrumbs =
      (event.kind === "error" && event.breadcrumbs) || s.breadcrumbs?.filter((crumb) => crumb.ts <= ts).slice(-BREADCRUMBS);
    if (data !== undefined) problem.data = plain(data);
    // Set again, so that the map's order is that of the last occurrences
    groups.delete(group);
    groups.set(group, problem);
  }
  return [...groups.values()];
}

/** Whether the same error or warning is among these events */
export function groupsOf(events: readonly DebugEvent[]): (problem: Problem) => boolean {
  const known = new Set(events.filter(isProblem).map(groupOf));
  return ({ source, point, message }) => known.has(JSON.stringify([source ?? point, message]));
}

export interface RenderStats {
  readonly component: string;
  commits: number;
  /** Commits where no passed value changed, or was only made anew */
  avoidable: number;
  mounts: number;
  /** Reports of too many commits or mounts */
  alerts: number;
  /** The slowest commit, where a `DebugsyProfiler` measured it */
  maxMs?: number;
  /** What changed, by prop, and how often */
  readonly changes: Record<string, string>;
}

interface Tally extends RenderStats {
  watched: number;
  hooks: number;
  verdicts: Map<string, Map<ChangeVerdict, number>>;
}

const isRecreated = ({ verdict }: ChangeRecord): boolean => verdict === "equal-recreated" || verdict === "fn-recreated";

/** Per component, the busiest first. With `all`, commits that hooks counted without logging them count too. */
export function rendersIn(s: DebugsyStore, events: readonly DebugEvent[], all = false): RenderStats[] {
  const tallies = new Map<string, Tally>();
  const tally = (component: string): Tally => {
    let found = tallies.get(component);
    if (!found) {
      found = { component, commits: 0, avoidable: 0, mounts: 0, alerts: 0, changes: {}, watched: 0, hooks: 0, verdicts: new Map() };
      tallies.set(component, found);
    }
    return found;
  };
  const count = (event: RenderEvent): void => {
    const it = tally(event.component);
    if (event.level === "warn") {
      it.alerts++;
      return;
    }
    const commits = event.commits ?? 1;
    const watched = event.tags?.includes(WATCH_TAG);
    if (watched) it.watched += commits;
    else it.hooks += commits;
    if (event.phase === "mount") it.mounts += commits;
    if (event.actualMs !== undefined) it.maxMs = Math.max(it.maxMs ?? 0, round(event.actualMs));
    // With changes left out by a filter, those that are there don't prove it
    const isWhole = event.phase !== "mount" && !event.tags?.includes(FILTERED_TAG);
    if (isWhole && event.changes?.every(isRecreated)) it.avoidable += commits;
    for (const { key, verdict } of event.changes ?? []) {
      const verdicts = it.verdicts.get(key) ?? new Map<ChangeVerdict, number>();
      it.verdicts.set(key, verdicts.set(verdict, (verdicts.get(verdict) ?? 0) + 1));
    }
  };
  for (const event of events) if (event.kind === "render") count(event);
  if (all) {
    const counted = new Map<string, number>();
    for (const { component, commits } of s.componentTrackers?.values() ?? []) {
      counted.set(component, (counted.get(component) ?? 0) + commits);
    }
    for (const [component, commits] of counted) tally(component).hooks = Math.max(tally(component).hooks, commits);
  }
  return [...tallies.values()]
    .map(({ watched, hooks, verdicts, ...stats }) => ({
      ...stats,
      // A watch and a hook in one component see the same commits
      commits: Math.max(watched, hooks),
      avoidable: Math.min(stats.avoidable, Math.max(watched, hooks)),
      changes: Object.fromEntries(
        [...verdicts].map(([key, counts]) => [key, [...counts].map(([verdict, n]) => (n > 1 ? `${verdict} ×${n}` : verdict)).join(", ")]),
      ),
    }))
    .sort((a, b) => b.commits + b.avoidable - (a.commits + a.avoidable) || (b.maxMs ?? 0) - (a.maxMs ?? 0));
}

export const round = (ms: number): number => Math.round(ms * 10) / 10;

/** Commits a `DebugsyProfiler` measured at over 16 ms, slowest first */
export function slowCommitsIn(events: readonly DebugEvent[]): { component: string; phase?: string; ms: number; seq: number }[] {
  return events
    .filter((event): event is RenderEvent => event.kind === "render" && (event.actualMs ?? 0) > SLOW_COMMIT_MS)
    .map(({ component, phase, actualMs, seq }) => ({ component, phase, ms: round(actualMs!), seq }))
    .sort((a, b) => b.ms - a.ms);
}

/** Per store, each field's value before the first of these events and after the last */
export function storeChangesIn(events: readonly DebugEvent[]): object[] {
  const stores = new Map<string, Map<string, { key: string; times: number; from?: unknown; to?: unknown }>>();
  for (const event of events) {
    if (event.kind !== "store") continue;
    const fields = stores.get(event.store) ?? new Map<string, { key: string; times: number; from?: unknown; to?: unknown }>();
    stores.set(event.store, fields);
    for (const { key, from, to } of event.changes) {
      const field = fields.get(key) ?? { key, times: 0, ...(from !== undefined && { from: plain(from) }) };
      field.times++;
      if (to === undefined) delete field.to;
      else field.to = plain(to);
      fields.set(key, field);
    }
  }
  return [...stores].map(([store, fields]) => ({ store, changes: [...fields.values()] }));
}

export const changeOf = ({ key, verdict, from, to }: ChangeRecord): object => ({
  key,
  verdict,
  ...(from !== undefined && { from: plain(from) }),
  ...(to !== undefined && { to: plain(to) }),
});

/** An event for an agent to read. The stacks and user actions of an error are in `debugsy_errors`. */
export function entryOf(event: DebugEvent): Record<string, unknown> {
  const { data, ...rest } = event;
  const entry: Record<string, unknown> = { ...rest };
  for (const key of ["monoMs", "componentStack", "ownerStack", "breadcrumbs"]) delete entry[key];
  if (data !== undefined) entry.data = plain(data);
  if (event.kind === "log" && event.cause !== undefined) entry.cause = plain(event.cause);
  if (event.kind === "span") {
    entry.durationMs = round(event.durationMs);
    if (event.annotations) entry.annotations = event.annotations.map(plain);
    if (event.result !== undefined) entry.result = plain(event.result);
  }
  if ((event.kind === "render" || event.kind === "store") && event.changes) entry.changes = event.changes.map(changeOf);
  return entry;
}
