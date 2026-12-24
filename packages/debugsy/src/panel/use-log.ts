/**
 * The log as the panel shows it: live, paused by hand, or frozen where the reader scrolled away from the newest line;
 * what the filters leave of it; and what is done with it. The rail, the sidebar, the tray and the list share one.
 */
import { createContext, type RefObject, useCallback, useContext, useEffect, useMemo, useRef } from "react";
import { captureHealthSnapshot } from "../collectors/health";
import { api } from "../core/global";
import type { DebugEvent, RuntimeSnapshot } from "../core/types";
import {
  type CopyProgression,
  type DiscoveredTags,
  formatEventForCopy,
  type ScrollFollowing,
  useCopyProgression,
  useDiscoveredTags,
  useScrollFollowing,
  useSmartClear,
} from "../panel-ux";
import { pruneEvent } from "../panel-ux/depth-prune";
import { eventsText } from "./copy";
import { useModel, useView } from "./hooks";
import { filterEvents } from "./query";
import { ROW_HEIGHT } from "./row-layout";

const SCROLL_AWAY_PX = 3 * ROW_HEIGHT;

export interface LogControls {
  /** What the full panel shows: the live log, or the snapshot that is held */
  readonly shown: RuntimeSnapshot;
  /** What the filters leave of it, oldest first */
  readonly events: readonly DebugEvent[];
  /** What they leave of the live log: the tray tells what comes in, also while the full log is held */
  readonly liveEvents: readonly DebugEvent[];
  /** Why a pattern in the filter is left out */
  readonly error: string | null;
  /** Lines the log had no more room for, since it was last cleared */
  readonly evicted: number;
  /** Logged since the snapshot, or since a clear behind it */
  readonly queued: number;
  readonly isPaused: boolean;
  readonly tags: DiscoveredTags;
  readonly scroll: ScrollFollowing;
  readonly scrollerRef: RefObject<HTMLDivElement | null>;
  readonly progression: CopyProgression;
  /** The next press on Clear drops the snapshot too */
  readonly confirming: boolean;
  /** Any filter is set */
  readonly isFiltered: boolean;
  pause(): void;
  /** Lets go of every snapshot and follows the log */
  resume(): void;
  clear(): void;
  clearAll(): void;
  clearFilters(): void;
  copyNext(): void;
  copyAll(): void;
  /** Whether the browser let it */
  copyEvent(event: DebugEvent): Promise<boolean>;
  captureHealth(): void;
}

const logs = (count: number): string => `${count} ${count === 1 ? "log" : "logs"}`;

/** `12`, or `3 of 12` where a filter leaves some out */
export const countLabel = (shown: number, total: number): string => (shown === total ? String(total) : `${shown} of ${total}`);

/** The core counts evictions over the page's whole life; what a clear took is no loss to tell of */
const evictedIn = ({ evictedCount, oldestSeq, clearedBeforeSeq }: RuntimeSnapshot): number =>
  clearedBeforeSeq > 0 ? Math.min(evictedCount, Math.max(0, oldestSeq - clearedBeforeSeq)) : evictedCount;

export function useLog(): LogControls {
  const model = useModel();
  const { live, frozen, replay, query, regex, copyFormat, depth } = useView();
  const isPaused = frozen !== null;
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scroll = useScrollFollowing({
    // A trace file holds still by itself: scrolling it takes no snapshot of the app's log
    containerRef: scrollerRef, live, newestFirst: true, isPaused: isPaused || replay !== null, itemHeight: ROW_HEIGHT,
    thresholdPx: SCROLL_AWAY_PX,
  });
  const { returnToFollowing } = scroll;
  const shown = replay?.trace ?? frozen ?? scroll.snapshot ?? live;

  const tags = useDiscoveredTags(replay?.trace.events ?? live.events);
  const { matchesTags, activeTags, refresh: refreshTags } = tags;
  // Into a trace file, or back out of it: from the newest line, with the tags of what is shown now
  const source = useRef(replay);
  useEffect(() => {
    if (source.current === replay) return;
    source.current = replay;
    returnToFollowing();
    refreshTags();
  }, [replay, returnToFollowing, refreshTags]);
  const filter = useCallback(
    (events: readonly DebugEvent[]) => {
      // Marks say what came before and after, so they stay, as in the query's own filter
      const tagged = activeTags.size > 0 ? events.filter((event) => event.kind === "mark" || matchesTags(event)) : events;
      return filterEvents(tagged, query, regex);
    },
    [activeTags, matchesTags, query, regex],
  );
  const { events, error } = useMemo(() => filter(shown.events), [filter, shown]);
  const liveEvents = useMemo(() => (shown === live ? events : filter(live.events).events), [filter, shown, live, events]);

  const resume = useCallback((): void => {
    model.set({ frozen: null, live: api.getSnapshot() });
    returnToFollowing();
  }, [model, returnToFollowing]);
  const onClearStorage = useCallback((): void => {
    api.clear();
    model.refresh();
  }, [model]);
  const { handleClear, confirming } = useSmartClear({ isPaused, isFollowing: scroll.isFollowing, onClearStorage, onResume: resume });

  const progression = useCopyProgression();
  /** With `then`, only once the browser has let it */
  const copy = async (selected: readonly DebugEvent[], then: () => void): Promise<void> => {
    const text = eventsText(selected.map((event) => pruneEvent(event, depth)), copyFormat, Infinity);
    if (await model.copy(text, null)) then();
  };

  return {
    shown, events, liveEvents, error, isPaused, tags, scroll, scrollerRef, progression, resume,
    confirming: confirming && !replay,
    evicted: evictedIn(shown),
    queued: replay ? 0 : Math.max(0, live.nextSeq - Math.max(shown.nextSeq, live.clearedBeforeSeq)),
    isFiltered: query.trim() !== "" || activeTags.size > 0,
    pause() {
      const now = api.getSnapshot();
      // Scrolled away, it is that snapshot which stays
      model.set({ frozen: scroll.snapshot ?? now, live: now });
    },
    clear() {
      // What is on screen is a file: the app's log is not to be emptied from here
      if (replay) return model.note("Exit replay to clear the log", { tone: "warn" });
      const step = handleClear();
      if (step === "cleared") model.note("Log cleared", { tone: "ok" });
      else if (step === "resumed") model.note("Snapshot cleared, following the log", { tone: "ok" });
      else model.note("Storage cleared. Press Clear again to drop the snapshot.", { tone: "warn" });
    },
    clearAll() {
      api.clear();
      resume();
      model.note("All logs cleared", { tone: "ok" });
    },
    clearFilters() {
      model.set({ query: "" });
      tags.clearTags();
    },
    copyNext() {
      const selected = progression.selectLogs(events);
      // Everything is copied: this press only starts over
      if (selected.length === 0) return progression.reset();
      void copy(selected, () => {
        const isAll = selected.length === events.length;
        progression.advance();
        // The first press took everything there is: no second one is left
        if (isAll && progression.state === 0) progression.advance();
        model.note(isAll ? `Copied all ${logs(events.length)}` : `Copied the ${selected.length} newest of ${events.length}. Press again for all`, {
          tone: "ok",
          progress: isAll ? 100 : 50,
        });
      });
    },
    copyAll: () => void copy(events, () => model.note(`Copied all ${logs(events.length)}`, { tone: "ok", progress: 100 })),
    copyEvent: (event) => model.copy(formatEventForCopy(event, depth), `event ${event.seq} (depth: ${depth})`),
    captureHealth() {
      const before = api.getSnapshot().nextSeq;
      captureHealthSnapshot();
      const now = api.getSnapshot();
      if (now.nextSeq === before) {
        return model.note(now.stopped ? "Nothing logged: logging is stopped" : "Nothing logged: system:health is off", {
          tone: "warn",
        });
      }
      // Whoever reads what Health does stays there
      model.set({ live: now, ...(!isPaused && model.get().tab !== "help" && { tab: "stream" }) });
      // At the newest line, where the snapshot is, and going on from there. Paused by hand, the view stays as it is.
      if (!isPaused) returnToFollowing();
      model.note(isPaused ? "Health snapshot logged. Resume to see it." : "Health snapshot logged", { tone: "ok" });
    },
  };
}

export const LogContext = createContext<LogControls | null>(null);

export function useLogControls(): LogControls {
  const log = useContext(LogContext);
  if (!log) throw new Error("Outside the debugsy panel");
  return log;
}
