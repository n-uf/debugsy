"use client";

import { Word } from "../ui";
import React, { useEffect, useRef } from "react";
import type { LogLevelFilter } from "./log-filter";

export interface LogSearchProps {
  text: string;
  onTextChange: (text: string) => void;
  level: LogLevelFilter;
  onLevelChange: (level: LogLevelFilter) => void;
  /** The field's element, for moving focus to it */
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

const LEVELS: ReadonlyArray<{ value: LogLevelFilter; label: string; title: string }> = [
  { value: "all", label: "All", title: "Show lines of every level" },
  { value: "warnings", label: "Warnings", title: "Show warnings, errors and critical lines" },
  { value: "errors", label: "Errors", title: "Show errors and critical lines only" },
];

/** ⌘/Ctrl+D (mode) and ⌘/Ctrl+K (clear) are the panel's commands, not typing: they work from the field as anywhere */
const isPanelCommand = (event: KeyboardEvent): boolean =>
  (event.metaKey || event.ctrlKey) && (event.key === "d" || event.key === "k");

/** An input method (IME) is composing: its Escape belongs to it */
const isComposing = (event: KeyboardEvent): boolean =>
  event.isComposing || event.keyCode === 229;

/**
 * The panel's find controls: one field that filters the log by text (message,
 * point name or tag), and the level words All, Warnings and Errors.
 *
 * Typing is the field's own: every key stops at the field, so neither the
 * panel's shortcuts nor the app's own hear it. The listeners are native, on
 * the input itself: with the React root on `document` (Next.js), React's
 * `stopPropagation` cannot stop another listener on that same node. The
 * exceptions are the panel's commands, ⌘/Ctrl+D and ⌘/Ctrl+K, which work from
 * the field as everywhere in the panel. Escape clears the text first; only an
 * empty field lets Escape through to close the panel.
 */
export const LogSearch: React.FC<LogSearchProps> = ({ text, onTextChange, level, onLevelChange, inputRef }) => {
  const ownRef = useRef<HTMLInputElement>(null);
  const fieldRef = inputRef ?? ownRef;
  // The listeners are attached once; they read the latest text and callback
  const latest = useRef({ text, onTextChange });
  latest.current = { text, onTextChange };

  useEffect(() => {
    const input = fieldRef.current;
    if (!input) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (isPanelCommand(event)) return;
      if (event.key === "Escape") {
        // An Escape that belongs to an input method is the field's, empty or not: it never reaches the panel
        if (!isComposing(event)) {
          // An empty field: today's Escape, the panel's own handler closes it
          if (latest.current.text === "") return;
          event.preventDefault();
          latest.current.onTextChange("");
        }
      }
      event.stopPropagation();
    };
    const stop = (event: KeyboardEvent): void => {
      if (!isPanelCommand(event)) event.stopPropagation();
    };
    input.addEventListener("keydown", onKeyDown);
    input.addEventListener("keyup", stop);
    input.addEventListener("keypress", stop);
    return () => {
      input.removeEventListener("keydown", onKeyDown);
      input.removeEventListener("keyup", stop);
      input.removeEventListener("keypress", stop);
    };
  }, [fieldRef]);

  return (
    <>
      <input
        ref={fieldRef}
        type="text"
        className="dbg-field dbg-find"
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        placeholder="message, point or tag"
        aria-label="Find in log"
        title="Find lines by message, point name or tag. Esc clears."
        autoComplete="off"
        spellCheck={false}
      />
      <div className="dbg-presets" role="group" aria-label="Log level">
        {LEVELS.map(({ value, label, title }) => (
          <Word
            key={value}
            size="sm"
            pill
            active={level === value}
            ariaPressed={level === value}
            onClick={() => onLevelChange(value)}
            title={title}
          >
            {label}
          </Word>
        ))}
      </div>
    </>
  );
};

LogSearch.displayName = "LogSearch";
