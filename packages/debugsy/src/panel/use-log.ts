/**
 * The log as the panel shows it: live, paused by hand, or frozen where the reader scrolled away from the newest line,
 * and what the filters leave of it. The tray and the full view share one.
 */
import { createContext, type RefObject, useCallback, useContext, useEffect, useMemo, useRef } from "react";
import type { queryEvents } from "../inspect/query";
import type { DebugEvent, RuntimeSnapshot } from "../kernel/types";
import { type ScrollFollowing, useScrollFollowing, useSmartClear } from "../ui-react/log-hooks";
import { useModel, useView } from "./hooks";
import { clearLog, readLog } from "./log";
import type { PanelPluginContext } from "./types";
import type { TagState } from "./use-discovered-tags";

export interface LogState {
  /** What the full panel shows: the live log, or the snapshot that is held */
  readonly shown: RuntimeSnapshot;
  /** What the filters leave of it, oldest first */
  readonly events: readonly DebugEvent[];
  /** What they leave of the live log: the tray tells what comes in, also while the full log is held */
  readonly liveEvents: readonly DebugEvent[];
  /** Why a pattern in the filter is left out */
  readonly error: string | null;
  readonly isPaused: boolean;
  readonly scroll: ScrollFollowing<RuntimeSnapshot>;
  readonly scrollerRef: RefObject<HTMLDivElement | null>;
  /** The next press on Clear drops the snapshot too */
  readonly confirming: boolean;
  /** Any filter is set */
  readonly isFiltered: boolean;
  /** Lets go of every snapshot and follows the log */
  resume(): void;
  clear(): void;
  clearFilters(): void;
}

export const LogContext = createContext<LogState | null>(null);

export function useLogState(): LogState {
  const log = useContext(LogContext);
  if (!log) throw new Error("Outside the debugsy panel");
  return log;
}

/** What every plugin is given */
export function usePluginContext(): PanelPluginContext {
  const model = useModel();
  const { mode, edge, tab, query } = useView();
  const { shown } = useLogState();
  return useMemo(
    () => ({
      snapshot: shown, mode, edge, query,
      activeTab: tab,
      setTab: (id) => model.set({ tab: id }),
      setQuery: (q) => model.set({ query: q }),
      setMode: model.setMode,
      openPalette: () => model.set({ palette: true }),
      announce: (message, tone) => model.note(message, { tone: tone === "error" ? "caution" : tone }),
    }),
    [model, shown, mode, edge, tab, query],
  );
}

/** Fields, quotes, patterns and what is ruled out: `level:error`, `"a b"`, `/x/`, `-noise` */
const isAdvanced = (query: string, regex: boolean): boolean => regex || /[:"/]|(^|\s)-\S/.test(query);

/**
 * Plain words, each of them anywhere in the point, the message or the tags. It works at once. The query language of
 * `../inspect/query`, which reads the logged data too, comes with the full view and then takes over.
 */
export function quickFilter(events: readonly DebugEvent[], query: string): readonly DebugEvent[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return events;
  return events.filter(({ kind, point, message, tags = [] }) => {
    const text = [point, message, ...tags].join(" ").toLowerCase();
    // Marks say what came before and after, so they stay, as in the whole language
    return kind === "mark" || words.every((word) => text.includes(word));
  });
}

/** With none chosen everything matches; else an event has to have all of them, or any */
export function matchesTags({ tags: own = [] }: Pick<DebugEvent, "tags">, { active, mode }: Pick<TagState, "active" | "mode">): boolean {
  const has = (tag: string): boolean => own.includes(tag);
  return !active.size || (mode === "and" ? [...active].every(has) : [...active].some(has));
}

/** What the full view brings along beside its views */
export interface FullView {
  readonly search?: typeof queryEvents;
}

export function useLog(): LogState {
  const model = useModel();
  const { live, frozen, replay, query, regex, tags, loaded } = useView();
  const isPaused = frozen !== null;
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scroll = useScrollFollowing({
    // A trace file holds still by itself: scrolling it takes no snapshot of the app's log
    containerRef: scrollerRef, live, newestFirst: true, isPaused: isPaused || !!replay,
  });
  const { returnToFollowing } = scroll;
  const shown = replay?.trace ?? frozen ?? scroll.snapshot ?? live;

  // Into a trace file, or back out of it: from the newest line
  const source = useRef(replay);
  useEffect(() => {
    if (source.current !== replay) returnToFollowing();
    source.current = replay;
  }, [replay, returnToFollowing]);

  const { search } = (loaded.log ?? {}) as FullView;
  const wantsSearch = !search && isAdvanced(query, regex);
  useEffect(() => {
    if (wantsSearch) model.load("log").catch(() => model.note("The filter couldn't be loaded", { tone: "warn" }));
  }, [model, wantsSearch]);

  const { active, mode } = tags;
  const filter = useCallback(
    (events: readonly DebugEvent[]): ReturnType<typeof queryEvents> => {
      const tagged = active.size ? events.filter((event) => event.kind === "mark" || matchesTags(event, { active, mode })) : events;
      if (search) return search(tagged, query, regex);
      return { events: isAdvanced(query, regex) ? tagged : quickFilter(tagged, query), error: null };
    },
    [active, mode, query, regex, search],
  );
  const { events, error } = useMemo(() => filter(shown.events), [filter, shown]);
  const liveEvents = useMemo(() => (shown === live ? events : filter(live.events).events), [filter, shown, live, events]);

  const resume = useCallback((): void => {
    model.set({ frozen: null, live: readLog() });
    returnToFollowing();
  }, [model, returnToFollowing]);
  const onClearStorage = useCallback((): void => {
    clearLog();
    model.refresh();
  }, [model]);
  const { handleClear, confirming } = useSmartClear({ isPaused, isFollowing: scroll.isFollowing, onClearStorage, onResume: resume });

  return {
    shown, events, liveEvents, error, isPaused, scroll, scrollerRef, resume,
    confirming: confirming && !replay,
    isFiltered: !!query.trim() || active.size > 0,
    clear() {
      // What is on screen is a file: the app's log is not to be emptied from here
      if (replay) return model.note("Exit replay to clear the log", { tone: "warn" });
      const step = handleClear();
      if (step === "kept-snapshot") model.note("Storage cleared. Press Clear again to drop the snapshot.", { tone: "warn" });
      else model.note(step === "cleared" ? "Log cleared" : "Snapshot cleared, following the log", { tone: "ok" });
    },
    clearFilters: () => model.set({ query: "", tags: { ...model.get().tags, active: new Set() } }),
  };
}
