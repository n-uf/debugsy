/** Events gathered by component, and by source and message, and the whole log in short. */
import type { ChangeRecord, DebugEvent, DebugValue, ErrorEvent, RenderEvent } from "../kernel/types";
import { FILTERED_TAG } from "./shared";

/** A commit slower than one frame */
export const SLOW_MS = 16;

export interface RenderGroup {
  readonly component: string;
  commits: number;
  /**
   * Values that were made anew and came out equal: a `useMemo` would have saved them. None are counted in a commit
   * from which the level or the filter left changes out: one of those may be why it rendered.
   */
  avoidable: number;
  /** Warnings of `useWhyRendered` and `useRenderTracker`: too many, too fast */
  alerts: number;
  slow: number;
  worst: { readonly actualMs: number; readonly baseMs: number } | null;
  /** Of the last commit that had any */
  changes: readonly ChangeRecord[];
  /** The event to explain: that commit's, else the last one */
  last: RenderEvent;
  lastMessage: string;
  lastSeq: number;
}

/** Most commits first */
function groupRenders(events: readonly DebugEvent[]): RenderGroup[] {
  const groups = new Map<string, RenderGroup & { hooked: number; profiled: number; warnCommits: number }>();
  for (const event of events) {
    if (event.kind !== "render") continue;
    let group = groups.get(event.component);
    if (!group) {
      group = {
        component: event.component, commits: 0, hooked: 0, profiled: 0, warnCommits: 0, avoidable: 0, alerts: 0,
        slow: 0, worst: null, changes: [], last: event, lastMessage: "", lastSeq: 0,
      };
      groups.set(event.component, group);
    }
    if (event.changes?.length || !group.changes.length) group.last = event;
    group.lastSeq = event.seq;
    group.lastMessage = event.message;
    if (event.actualMs !== undefined) {
      group.profiled++;
      if (event.actualMs > SLOW_MS) group.slow++;
      if (event.actualMs > (group.worst?.actualMs ?? -1)) group.worst = { actualMs: event.actualMs, baseMs: event.baseMs ?? 0 };
    } else if (event.level === "warn") {
      group.alerts++;
      // Not added up: the next alert counts the same commits again. `useRenderTracker` tells of no others.
      group.warnCommits = Math.max(group.warnCommits, event.commits ?? 0);
    } else {
      group.hooked += event.commits ?? 1;
      if (event.changes?.length) group.changes = event.changes;
      if (!event.tags?.includes(FILTERED_TAG)) {
        group.avoidable += event.changes?.filter(({ verdict }) => verdict === "equal-recreated").length ?? 0;
      }
    }
    // A component may be measured in several ways, and those are the same commits again
    group.commits = Math.max(group.hooked, group.profiled, group.warnCommits);
  }
  return [...groups.values()].sort((a, b) => b.commits - a.commits || b.lastSeq - a.lastSeq);
}

export interface ErrorGroup {
  readonly key: string;
  readonly source: string;
  readonly message: string;
  readonly level: DebugEvent["level"];
  readonly count: number;
  readonly lastSeq: number;
  readonly lastTs: number;
  readonly point: string;
  readonly componentStack?: string;
  readonly ownerStack?: string;
  readonly breadcrumbs: NonNullable<ErrorEvent["breadcrumbs"]>;
  readonly data?: DebugValue;
}

const PROBLEMS = new Set<DebugEvent["level"]>(["warn", "error", "critical"]);

const isProblem = (event: DebugEvent): boolean =>
  event.kind === "error" || (event.kind !== "render" && PROBLEMS.has(event.level));

/** Latest first. What the app logged as a warning or worse counts too, with its point as the source. */
export function dedupErrors(events: readonly DebugEvent[]): ErrorGroup[] {
  const groups = new Map<string, ErrorGroup>();
  for (const event of events) {
    if (!isProblem(event)) continue;
    const error = event.kind === "error" ? event : undefined;
    const source = error?.source ?? event.point;
    const key = `${source}|${event.message}`;
    const before = groups.get(key);
    groups.set(key, {
      key,
      source,
      message: event.message,
      level: event.level,
      // React's reports carry their own running count, which outlives eviction
      count: error?.count ?? (before?.count ?? 0) + 1,
      lastSeq: event.seq,
      lastTs: event.ts,
      point: event.point,
      componentStack: error?.componentStack ?? before?.componentStack,
      ownerStack: error?.ownerStack ?? before?.ownerStack,
      breadcrumbs: (error?.breadcrumbs ?? before?.breadcrumbs ?? []).slice(-5),
      data: event.data ?? before?.data,
    });
  }
  return [...groups.values()].sort((a, b) => b.lastSeq - a.lastSeq);
}

export interface EventGroups {
  /** By component, most commits first */
  readonly renders: readonly RenderGroup[];
  /** By source and message, latest first */
  readonly errors: readonly ErrorGroup[];
}

/** The renders and the problems among these events, gathered */
export const groupEvents = (events: readonly DebugEvent[]): EventGroups => ({
  renders: groupRenders(events),
  errors: dedupErrors(events),
});

export interface OverviewOptions {
  /** What a filter leaves of the events: the last lines are taken from there. Default all of them */
  readonly shown?: readonly DebugEvent[];
  /** Groups of each kind; default 3 */
  readonly maxGroups?: number;
  /** Last lines; default 20 */
  readonly maxEvents?: number;
}

export interface Overview extends EventGroups {
  readonly eventCount: number;
  /** Different errors and warnings, of which `errors` has the latest */
  readonly errorKinds: number;
  /** Components that rendered, of which `renders` has the busiest */
  readonly componentCount: number;
  /** Oldest first */
  readonly last: readonly DebugEvent[];
}

/** The whole log in one small object: how much there is, the groups that matter most, and the last lines */
export function summarizeOverview(
  events: readonly DebugEvent[],
  { shown = events, maxGroups = 3, maxEvents = 20 }: OverviewOptions = {},
): Overview {
  const { renders, errors } = groupEvents(events);
  return {
    eventCount: events.length,
    errorKinds: errors.length,
    componentCount: renders.length,
    renders: renders.slice(0, maxGroups),
    errors: errors.slice(0, maxGroups),
    // `slice(-0)` would be all of them
    last: shown.slice(Math.max(0, shown.length - maxEvents)),
  };
}
