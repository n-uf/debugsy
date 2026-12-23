"use client";

import type React from "react";

/** The event DebugsyPanelMounted listens for: show the full live panel, whatever state it is in. */
export const OPEN_PANEL_EVENT = "debugsy-site:open-panel";

/** Whether the full panel shows. `data-dock` is `pill` when it's folded and `hidden` when it's closed. */
export function isPanelOpen(): boolean {
  const dock = document.querySelector<HTMLElement>("debugsy-host")?.dataset.dock;
  return dock === "bottom" || dock === "right";
}

/**
 * Shows the full panel for a demo: mounts it on a phone or tablet, unfolds or reopens it on a desktop,
 * and leaves it alone where it's open already. Says whether it had to.
 */
export function ensureDemoPanelOpen(): boolean {
  const opens = !isPanelOpen();
  window.dispatchEvent(new Event(OPEN_PANEL_EVENT));
  return opens;
}

/** Shows the live panel (on a phone or tablet it isn't part of the page until asked). */
export function OpenPanelButton({
  className,
  children,
}: {
  readonly className: string;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <button
      type="button"
      className={className}
      onClick={() => ensureDemoPanelOpen()}
    >
      {children}
    </button>
  );
}
