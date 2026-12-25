/** The tags to choose from. The panel keeps what was found and chosen in its own state, past the view that shows it. */
import { useCallback, useMemo, useState } from "react";
import type { DebugEvent } from "../kernel/types";

/** Whether an event needs every chosen tag or any one of them */
export type TagMode = "and" | "or";

export interface TagState {
  readonly known: readonly string[];
  readonly active: ReadonlySet<string>;
  readonly mode: TagMode;
  /** The log they are of, for whoever shows more than one */
  readonly source?: unknown;
}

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
}

const NONE: readonly string[] = [];

/** An app that puts ids into its tags would grow the list without end */
const MAX_TAGS = 200;

/** `known` itself when the events bring nothing new, or it is full */
export function withTagsOf(known: readonly string[], events: readonly DebugEvent[]): readonly string[] {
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

/** `update` changes the state it is given last. Both go together: without them the hook keeps its own. */
export function useDiscoveredTags(
  events: readonly DebugEvent[],
  state?: TagState,
  update?: (change: (old: TagState) => Partial<TagState>) => void,
): DiscoveredTags {
  const [own, setOwn] = useState<TagState>({ known: NONE, active: new Set(), mode: "and" });
  const { known, active, mode } = state ?? own;
  const change = useCallback(
    (next: (old: TagState) => Partial<TagState>): void => (update ? update(next) : setOwn((old) => ({ ...old, ...next(old) }))),
    [update],
  );
  const tags = useMemo(() => withTagsOf(known, events), [known, events]);
  if (tags !== known && !state) setOwn({ ...own, known: tags });

  return {
    tags,
    activeTags: active,
    mode,
    toggleTag: useCallback(
      (tag) =>
        change(({ active: old }) => {
          const next = new Set(old);
          if (!next.delete(tag)) next.add(tag);
          return { active: next };
        }),
      [change],
    ),
    setMode: (next) => change(() => ({ mode: next })),
    clearTags: () => change(() => ({ active: new Set() })),
    refresh: () => change(() => ({ known: withTagsOf(NONE, events) })),
    visibleTags(searchQuery = "") {
      const needle = searchQuery.trim().toLowerCase();
      // A chosen tag that a refresh dropped is still in force
      return [...new Set([...tags, ...active])].filter((tag) => active.has(tag) || tag.toLowerCase().includes(needle));
    },
  };
}
