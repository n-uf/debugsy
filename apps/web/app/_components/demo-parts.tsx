"use client";

import type React from "react";
import { type RefObject, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { type DemoId, onDemoTrigger } from "../_lib/register-demo-modules";
import { ensureDemoPanelOpen } from "./open-panel-button";

/** A production build: the library's React hooks and profiler do nothing there, and logged values are hidden. */
export const IS_PROD = process.env.NODE_ENV === "production";

/** Longer than the panel takes to slide in */
const PANEL_IN_MS = 260;

const reducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Smooth, unless the reader prefers less motion */
export const scrollBehavior = (): ScrollBehavior => (reducedMotion() ? "auto" : "smooth");

/** `setTimeout` that ends with the component. */
export function useTimers(): (run: () => void, ms: number) => void {
  const ids = useRef<Set<number> | null>(null);
  useEffect(
    () => () => {
      for (const id of ids.current ?? []) window.clearTimeout(id);
      ids.current = null;
    },
    [],
  );
  return useCallback((run, ms) => {
    const open = (ids.current ??= new Set());
    const id = window.setTimeout(() => {
      open.delete(id);
      run();
    }, ms);
    open.add(id);
  }, []);
}

/**
 * Counts the commits of the component that calls it, and writes the count into the element with the
 * returned ref. Not state: showing it must not cause another render.
 */
export function useCommitCount(): RefObject<HTMLElement | null> {
  const out = useRef<HTMLElement>(null);
  const seen = useRef<{ commit: object | null; count: number }>({ commit: null, count: 0 });
  // One per render: Strict Mode runs an effect twice with the same one, and that is no second commit
  const commit = {};
  useEffect(() => {
    if (seen.current.commit !== commit) seen.current = { commit, count: seen.current.count + 1 };
    if (out.current) out.current.textContent = String(seen.current.count);
  });
  return out;
}

/** A moment of cyan around the card that has just run, so a reader who fired it from elsewhere finds it. */
function pulse(card: HTMLElement | null): void {
  if (!card || reducedMotion()) return;
  card.animate(
    [{ boxShadow: "inset 0 0 0 2px var(--g-dot)" }, { boxShadow: "inset 0 0 0 2px transparent" }],
    { duration: 900, easing: "ease-out" },
  );
}

const EDGE = 16;

/** Scrolls the card into the room the docked panel leaves; its top, where the buttons are, when it's taller. */
function revealAbovePanel(card: HTMLElement | null): void {
  if (!card) return;
  // The panel publishes its height for the page
  const panel = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--debugsy-panel-h")) || 0;
  const room = window.innerHeight - panel;
  const { top, bottom, height } = card.getBoundingClientRect();
  if (top >= 0 && bottom <= room) return;
  const toTop = top - EDGE;
  const fits = height + 2 * EDGE <= room;
  window.scrollBy({ top: fits && top >= 0 ? bottom + EDGE - room : toTop, behavior: scrollBehavior() });
}

/**
 * One demo's card: how often it ran, and `start`, which opens the panel if needed and runs a scenario.
 * `run` is the one the hero's and the code blocks' buttons fire.
 */
export function useDemo(
  id: DemoId,
  run: () => void,
): {
  readonly cardRef: RefObject<HTMLElement | null>;
  readonly runs: number;
  readonly start: (scenario: () => void) => void;
} {
  const cardRef = useRef<HTMLElement>(null);
  const [runs, setRuns] = useState(0);
  const later = useTimers();

  const start = (scenario: () => void, fromCard = true): void => {
    const opens = ensureDemoPanelOpen();
    setRuns((n) => n + 1);
    scenario();
    pulse(cardRef.current);
    // The panel may have just come in over this card: bring the card back into the room above it
    if (opens && fromCard) {
      later(() => revealAbovePanel(cardRef.current), PANEL_IN_MS);
    }
  };
  const onTrigger = useEffectEvent(() => start(run, false));
  useEffect(() => onDemoTrigger(id, () => onTrigger()), [id]);

  return { cardRef, runs, start: (scenario) => start(scenario) };
}

/** The card's frame: number, title, the panel tab to look at, what it does, its buttons, its readout. */
export function DemoCard({
  id,
  num,
  title,
  target,
  cardRef,
  runs,
  about,
  actions,
  children,
}: {
  readonly id: DemoId;
  readonly num: string;
  readonly title: string;
  /** Where in the panel it shows */
  readonly target: string;
  readonly cardRef: RefObject<HTMLElement | null>;
  readonly runs: number;
  readonly about: React.ReactNode;
  readonly actions: React.ReactNode;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <article ref={cardRef} id={`demo-${id}`} className="g-demo-card" aria-labelledby={`demo-${id}-h`}>
      <header className="g-demo-h">
        <span className="g-demo-num" aria-hidden="true">
          {num}
        </span>
        <h3 id={`demo-${id}-h`}>{title}</h3>
        <span className="g-demo-tab" title="Where to look in the panel">
          <span aria-hidden="true">→</span> {target}
        </span>
      </header>
      <p className="g-demo-about">{about}</p>
      <div className="g-demo-actions">
        {actions}
        <span className="g-demo-runs">
          runs <b>{runs}</b>
        </span>
      </div>
      <div className="g-demo-out">{children}</div>
    </article>
  );
}

/**
 * On a production build, such as the public site: says why the Renders tab stays quiet for a demo of a
 * development-only hook, and what still logs. Nothing in development.
 */
export function ProdBadge({ children }: { readonly children: React.ReactNode }): React.ReactElement | null {
  if (!IS_PROD) return null;
  return (
    <p className="g-demo-badge">
      <b>Dev-only React hook · live verdict below</b>
      <span>{children}</span>
    </p>
  );
}

/** One of a card's buttons. Its id is what the breadcrumbs of a later error call it. */
export function DemoButton({
  id,
  primary = false,
  disabled,
  onClick,
  children,
}: {
  readonly id: string;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <button type="button" id={id} className={`g-btn${primary ? " is-primary" : ""}`} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** What just happened, in a sentence; it keeps its room while there is nothing to say. */
export function DemoStatus({
  tone = "calm",
  children,
}: {
  readonly tone?: "calm" | "warn" | "error";
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <p className={`g-demo-status is-${tone}`} role="status">
      {children}
    </p>
  );
}
