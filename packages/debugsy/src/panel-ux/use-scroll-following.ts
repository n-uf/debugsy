import { type RefObject, type UIEvent, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { RuntimeSnapshot } from "../core/types";

export interface ScrollFollowingOptions {
  /** The element that scrolls */
  readonly containerRef: RefObject<HTMLElement | null>;
  readonly live: RuntimeSnapshot;
  /** Whether the newest event is at the top */
  readonly newestFirst: boolean;
  /** Paused by hand: the panel holds a snapshot of its own, and scrolling changes nothing */
  readonly isPaused?: boolean;
  readonly itemHeight: number;
  /** How far from the newest event still counts as following. Default three rows */
  readonly thresholdPx?: number;
}

export interface ScrollFollowing {
  readonly isFollowing: boolean;
  /** The log as it was when the user scrolled away; null while following */
  readonly snapshot: RuntimeSnapshot | null;
  onScroll(event: Pick<UIEvent<HTMLElement>, "currentTarget">): void;
  /** Drops the snapshot and goes to the newest event */
  returnToFollowing(): void;
  /** The reader is reading here: the list isn't kept at its newest end, and freezes once the log has grown past them */
  unpin(): void;
}

/**
 * Scrolling away from the newest events freezes the log for reading; scrolling back lets it run. While it follows, the
 * list is kept at its newest end, except after a small scroll within the threshold: a busy log would otherwise pull
 * the user back at every event, before they could get away.
 */
export function useScrollFollowing(options: ScrollFollowingOptions): ScrollFollowing {
  const { containerRef, live, newestFirst, isPaused = false, itemHeight, thresholdPx = itemHeight * 3 } = options;
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null);
  const pinned = useRef(true);

  const distance = useCallback(
    (list: HTMLElement): number => (newestFirst ? list.scrollTop : list.scrollHeight - list.clientHeight - list.scrollTop),
    [newestFirst],
  );
  const toNewest = useCallback((): void => {
    const list = containerRef.current;
    if (!list) return;
    const before = list.scrollTop;
    // A smooth scroll would pass through places that count as scrolled away
    list.scrollTo({ top: newestFirst ? 0 : list.scrollHeight, behavior: "instant" });
    // The browser's own event comes a frame later, and a list that makes only the rows in sight would be empty for it
    if (list.scrollTop !== before) list.dispatchEvent(new Event("scroll"));
  }, [containerRef, newestFirst]);

  // Before the browser paints, so new events never show at the wrong place first
  useLayoutEffect(() => {
    const list = containerRef.current;
    if (!list || isPaused) return;
    if (snapshot) return;
    if (pinned.current) toNewest();
    // Not scrolled any further, but the log has grown away from here
    else if (distance(list) > thresholdPx) setSnapshot(live);
  }, [containerRef, live, isPaused, snapshot, toNewest, distance, thresholdPx]);

  const onScroll = useCallback<ScrollFollowing["onScroll"]>(
    ({ currentTarget }) => {
      if (isPaused) return;
      const from = distance(currentTarget);
      const away = from > thresholdPx;
      pinned.current = from <= 1 || (snapshot !== null && !away);
      setSnapshot((old) => (away ? (old ?? live) : null));
    },
    [isPaused, distance, thresholdPx, snapshot, live],
  );

  const returnToFollowing = useCallback((): void => {
    pinned.current = true;
    setSnapshot(null);
    toNewest();
  }, [toNewest]);
  const unpin = useCallback((): void => {
    pinned.current = false;
  }, []);

  return { isFollowing: snapshot === null, snapshot, onScroll, returnToFollowing, unpin };
}
