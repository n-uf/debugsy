import { useCallback, useMemo, useState } from "react";
import type { DebugEvent } from "../core/types";

/** Whether an event needs every chosen tag or any one of them */
export type TagMode = "and" | "or";

export interface DiscoveredTags {
  /** The first 200 tags seen, in the order they turned up. Evicting or clearing events takes none away; `refresh` does. */
  readonly tags: readonly string[];
  readonly activeTags: ReadonlySet<string>;
  readonly mode: TagMode;
  toggleTag(tag: string): void;
  setMode(mode: TagMode): void;
  /** Chooses none, so everything matches */
  clearTags(): void;
  /** Starts over with the tags of the events there are now. Chosen ones stay chosen. */
  refresh(): void;
  /** The tags to offer: those containing the text, in any case, and always the chosen ones, so they can be let go */
  visibleTags(searchQuery?: string): readonly string[];
  matchesTags(event: Pick<DebugEvent, "tags">): boolean;
}

const NONE: readonly string[] = [];
const NONE_ACTIVE: ReadonlySet<string> = new Set();

/** An app that puts ids into its tags would grow the list without end */
const MAX_TAGS = 200;

/** `known` itself when the events bring nothing new, or it is full */
function withTagsOf(known: readonly string[], events: readonly DebugEvent[]): readonly string[] {
  if (known.length >= MAX_TAGS) return known;
  const all = new Set(known);
  for (const event of events) {
    for (const tag of event.tags ?? []) {
      all.add(tag);
      if (all.size >= MAX_TAGS) break;
    }
    if (all.size >= MAX_TAGS) break;
  }
  return all.size === known.length ? known : [...all];
}

export function useDiscoveredTags(events: readonly DebugEvent[]): DiscoveredTags {
  const [known, setKnown] = useState(NONE);
  const [activeTags, setActiveTags] = useState(NONE_ACTIVE);
  const [mode, setMode] = useState<TagMode>("and");
  const tags = useMemo(() => withTagsOf(known, events), [known, events]);
  if (tags !== known) setKnown(tags);

  const toggleTag = useCallback((tag: string): void => {
    setActiveTags((old) => {
      const next = new Set(old);
      if (!next.delete(tag)) next.add(tag);
      return next;
    });
  }, []);
  const clearTags = useCallback(() => setActiveTags(NONE_ACTIVE), []);
  const refresh = useCallback(() => setKnown(withTagsOf(NONE, events)), [events]);

  const visibleTags = useCallback(
    (searchQuery = ""): readonly string[] => {
      const needle = searchQuery.trim().toLowerCase();
      // A chosen tag that a refresh dropped is still in force
      const all = [...new Set([...tags, ...activeTags])];
      return all.filter((tag) => activeTags.has(tag) || tag.toLowerCase().includes(needle));
    },
    [tags, activeTags],
  );
  const matchesTags = useCallback(
    (event: Pick<DebugEvent, "tags">): boolean => {
      if (activeTags.size === 0) return true;
      const has = (tag: string): boolean => event.tags?.includes(tag) ?? false;
      return mode === "and" ? [...activeTags].every(has) : [...activeTags].some(has);
    },
    [activeTags, mode],
  );

  return { tags, activeTags, mode, toggleTag, setMode, clearTags, refresh, visibleTags, matchesTags };
}
