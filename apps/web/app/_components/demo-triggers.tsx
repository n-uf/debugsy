"use client";

import type React from "react";
import { type DemoId, fireDemo, type RunTarget } from "../_lib/register-demo-modules";
import { scrollBehavior } from "./demo-parts";
import { ensureDemoPanelOpen } from "./open-panel-button";

const HERO_TRIGGERS: readonly { readonly id: DemoId; readonly label: string }[] = [
  { id: "avoidable", label: "Avoidable render" },
  { id: "storm", label: "Render storm" },
  { id: "redact", label: "Redact secret" },
  { id: "error", label: "Capture error" },
];

/** To the cards, gliding. Without JavaScript, or with a modifier key, it is a plain link. */
function glideToDemo(e: React.MouseEvent<HTMLAnchorElement>): void {
  const heading = document.getElementById("demo-h");
  if (!heading || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  window.history.pushState(window.history.state, "", "#demo");
  heading.focus({ preventScroll: true });
  document.getElementById("demo")?.scrollIntoView({ block: "start", behavior: scrollBehavior() });
}

/** The hero's row of triggers: each fires its card's scenario into the panel below. */
export function HeroTriggers(): React.ReactElement {
  return (
    <div className="g-try" role="group" aria-labelledby="try-h">
      <span id="try-h" className="g-try-lbl">
        Try a trigger
      </span>
      {HERO_TRIGGERS.map(({ id, label }) => (
        <button key={id} type="button" id={`try-${id}`} className="g-btn" onClick={() => fireDemo(id)}>
          {label}
        </button>
      ))}
      <a className="g-try-all" href="#demo" onClick={glideToDemo}>
        All 6 demos <span aria-hidden="true">↓</span>
      </a>
    </div>
  );
}

/** The strip under a code block: where the demo shows, and the button that runs it. */
export function RunStrip({
  id,
  target,
  label,
  note,
}: {
  readonly id: string;
  readonly target: RunTarget;
  /** What it runs, for a screen reader: the button only says "Run" */
  readonly label: string;
  readonly note: string;
}): React.ReactElement {
  return (
    <div className="g-run">
      <span>{note}</span>
      <button
        type="button"
        id={id}
        aria-label={`Run: ${label}`}
        onClick={() => {
          ensureDemoPanelOpen();
          fireDemo(target);
        }}
      >
        Run <span aria-hidden="true">▶</span>
      </button>
    </div>
  );
}
