"use client";

import { Word } from "../ui";
import React from "react";
import type { LogLevelFilter } from "./log-filter";

export interface LogSearchProps {
  text: string;
  onTextChange: (text: string) => void;
  level: LogLevelFilter;
  onLevelChange: (level: LogLevelFilter) => void;
}

const LEVELS: ReadonlyArray<{ value: LogLevelFilter; label: string; title: string }> = [
  { value: "all", label: "All", title: "Show lines of every level" },
  { value: "warnings", label: "Warnings", title: "Show warnings, errors and critical lines" },
  { value: "errors", label: "Errors", title: "Show errors and critical lines only" },
];

/**
 * The panel's find controls: one field that filters the log by text (message,
 * point name or tag), and the level words All, Warnings and Errors.
 *
 * Typing is the field's own: every key stops here, so neither the panel's
 * shortcuts (⌘+D, ⌘+K, Esc) nor the app's own hear it. Escape clears the text
 * first; only an empty field lets Escape through to close the panel.
 */
export const LogSearch: React.FC<LogSearchProps> = ({ text, onTextChange, level, onLevelChange }) => {
  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === "Escape") {
      // An empty field: today's Escape, the panel's own handler closes it
      if (text === "") return;
      if (!event.nativeEvent.isComposing) {
        event.preventDefault();
        onTextChange("");
      }
    }
    event.stopPropagation();
  };

  return (
    <>
      <input
        type="text"
        className="dbg-field dbg-find"
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        onKeyDown={handleKeyDown}
        onKeyUp={(event) => event.stopPropagation()}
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
