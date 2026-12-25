import type { ChangeRecord, DebugEvent } from "../kernel/types";
import { WATCH_TAG, FILTERED_TAG } from "./shared";

export interface CommitCount {
  /** Commits React made; a render it threw away or ran twice in Strict Mode is none */
  readonly commits: number;
  /** Those that say what changed in them */
  readonly explained: number;
  /** Of these, the ones where every changed value was only made anew */
  readonly avoidable: number;
}

const NONE: CommitCount = { commits: 0, explained: 0, avoidable: 0 };

const isRecreated = ({ verdict }: ChangeRecord): boolean => verdict === "equal-recreated" || verdict === "fn-recreated";

/**
 * Commits by component. A hook, a profiler and an agent's watch may each have seen the same ones, so the one that saw
 * the most counts and they aren't added up. A warning about too many commits is about commits counted already.
 */
export function commitsIn(events: readonly DebugEvent[]): Map<string, CommitCount> {
  const seen = new Map<string, Record<"hook" | "watch" | "profiler", CommitCount>>();
  for (const event of events) {
    if (event.kind !== "render" || event.level === "warn") continue;
    const { component, changes, tags } = event;
    const by = event.actualMs !== undefined ? "profiler" : tags?.includes(WATCH_TAG) ? "watch" : "hook";
    const counts = seen.get(component) ?? { hook: NONE, watch: NONE, profiler: NONE };
    const commits = Math.max(1, event.commits ?? 1);
    // A change that a filter left out may be why it rendered
    const isAvoidable = !!changes?.length && !tags?.includes(FILTERED_TAG) && changes.every(isRecreated);
    counts[by] = {
      commits: counts[by].commits + commits,
      explained: counts[by].explained + (changes ? commits : 0),
      avoidable: counts[by].avoidable + (isAvoidable ? commits : 0),
    };
    seen.set(component, counts);
  }
  return new Map(
    [...seen].map(([component, { hook, watch, profiler }]) => {
      const { explained, avoidable } = watch.commits > hook.commits ? watch : hook;
      return [component, { commits: Math.max(hook.commits, watch.commits, profiler.commits), explained, avoidable }];
    }),
  );
}
