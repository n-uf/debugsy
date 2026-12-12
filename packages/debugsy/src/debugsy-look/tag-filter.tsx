"use client";

import { Word } from "../ui";
import React, { useCallback, useMemo, useRef, useState } from "react";

import type { DebugLogEntry } from "../debugsy-space";

export type TagFilterMode = "and" | "or";

export interface TagFilterProps {
  activeTags: Set<string>;
  knownTags: string[];
  onToggleTag: (tag: string) => void;
  onClearAll: () => void;
  /**
   * The panel's find text: it narrows the offered tags to those containing it
   * (ignoring case). Chosen tags always stay, so they can be unchosen.
   */
  searchQuery?: string;
  mode?: TagFilterMode;
  onModeChange?: (mode: TagFilterMode) => void;
  onRefresh?: () => void;
}

/**
 * Maintains an ordered set of tags discovered from log entries.
 * New tags are appended to the tail as they first appear in arriving records.
 * Never shrinks — tags persist for the lifetime of the session.
 */
export function useDiscoveredTags(logs: DebugLogEntry[]): {
  tags: string[];
  refresh: () => void;
} {
  const seenRef = useRef(new Set<string>());
  const orderedRef = useRef<string[]>([]);
  const [rev, setRev] = useState(0);

  const tags = useMemo(() => {
    const pending: string[] = [];
    for (const log of logs) {
      if (!log.tags) continue;
      for (const tag of log.tags) {
        if (!seenRef.current.has(tag)) {
          seenRef.current.add(tag);
          pending.push(tag);
        }
      }
    }
    if (pending.length > 0) {
      orderedRef.current = [...orderedRef.current, ...pending];
    }
    return orderedRef.current;
  }, [logs, rev]);

  const refresh = useCallback(() => {
    seenRef.current = new Set<string>();
    orderedRef.current = [];
    setRev((r) => r + 1);
  }, []);

  return { tags, refresh };
}

export const TagFilter: React.FC<TagFilterProps> = ({
  activeTags,
  knownTags,
  onToggleTag,
  onClearAll,
  searchQuery = "",
  mode = "and",
  onModeChange,
  onRefresh,
}) => {
  // Stay visible while a filter is active, so it can always be cleared
  if (knownTags.length === 0 && activeTags.size === 0) return null;

  const hasActiveFilter = activeTags.size > 0;
  const needle = searchQuery.toLowerCase();
  const offeredTags = needle
    ? knownTags.filter(
        (tag) => activeTags.has(tag) || tag.toLowerCase().includes(needle),
      )
    : knownTags;

  return (
    <div>
      <div className="dbg-tag-bar">
        <Word
          size="sm"
          tone={hasActiveFilter ? "caution" : "led"}
          onClick={onClearAll}
          title={hasActiveFilter ? "Clear tag filter" : "Showing all tags"}
          ariaLabel={hasActiveFilter ? "Clear tag filter" : "Showing all tags"}
        >
          {hasActiveFilter ? "Clr" : "All"}
        </Word>
        {onModeChange && (
          <Word
            size="sm"
            tone={mode === "and" ? "led" : "warn"}
            onClick={() => onModeChange(mode === "and" ? "or" : "and")}
            title={
              mode === "and"
                ? "AND: all selected tags must match"
                : "OR: any selected tag matches"
            }
            ariaLabel={
              mode === "and"
                ? "Tag match: all selected tags (switch to any)"
                : "Tag match: any selected tag (switch to all)"
            }
          >
            {mode}
          </Word>
        )}
        {onRefresh && (
          <Word
            size="sm"
            tone="caution"
            onClick={onRefresh}
            title="Rebuild tags from current logs"
            ariaLabel="Rebuild tags from current logs"
          >
            Rst
          </Word>
        )}
      </div>
      <div className="dbg-tags">
        {offeredTags.map((tag) => {
          const active = activeTags.has(tag);
          return (
            <button
              key={tag}
              type="button"
              className="dbg-chip"
              data-active={active ? "true" : undefined}
              aria-pressed={active}
              onClick={() => onToggleTag(tag)}
              title={tag}
            >
              {tag}
            </button>
          );
        })}
      </div>
    </div>
  );
};

TagFilter.displayName = "TagFilter";
