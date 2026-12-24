"use client";

// The live entry: the plain one is nothing in a production build, and here the panel is what's shown.
import { DebugsyPanel, type DebugsyPanelMode } from "@n-uf/debugsy/panel/live";
import type React from "react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
// Registers the demo's Auth module and logs the sample before any panel mounts.
import "../_lib/register-demo-modules";
import { OPEN_PANEL_EVENT } from "./open-panel-button";

const DESKTOP_VIEWPORT_QUERY = "(min-width: 1024px)";
/** Scrolled this far, the panel folds to its tray; back above UNFOLD_AT it opens again. */
const FOLD_AT = 200;
const UNFOLD_AT = 80;
/** At most one fold or unfold this often. */
const SWAP_GAP_MS = 1500;
/** The log's height: low enough that the full panel sits under the hero. */
const LOG_HEIGHT = 270;

/**
 * The panel's mode, held by the page. Desktop: it opens full under the hero, folds to its tray once the
 * reader scrolls on, and opens again back at the top. The moment the reader uses the panel, its keys or a
 * demo, it stays as they leave it. A demo always asks for the full panel. Without `foldOnScroll` (a phone
 * or tablet, where the panel was asked for) it starts full and stays as the reader leaves it.
 *
 * The panel is one element throughout: a new mode slides its log down behind the tray, or back up.
 */
function useFoldingMode(foldOnScroll: boolean): readonly [DebugsyPanelMode, (next: DebugsyPanelMode) => void] {
  // This component only mounts in the browser, after hydration: a reload mid-page starts folded.
  const [mode, setMode] = useState<DebugsyPanelMode>(() => (foldOnScroll && window.scrollY > FOLD_AT ? "tray" : "full"));
  const touched = useRef(!foldOnScroll);

  /** A choice made on purpose: by a key or a word of the panel, or by a demo */
  const choose = useCallback((next: DebugsyPanelMode): void => {
    touched.current = true;
    setMode(next);
  }, []);

  useEffect(() => {
    // A demo writes to the panel: show it in full, and stop folding it while the reader tries things.
    const onOpen = (): void => choose("full");
    window.addEventListener(OPEN_PANEL_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PANEL_EVENT, onOpen);
  }, [choose]);

  useEffect(() => {
    if (!foldOnScroll) return;
    let current = window.scrollY > FOLD_AT;
    let lastSwap = performance.now();
    let pending = 0;

    const onScroll = (): void => {
      if (touched.current) return;
      const want = window.scrollY > FOLD_AT ? true : window.scrollY < UNFOLD_AT ? false : current;
      if (want === current) return;
      const wait = SWAP_GAP_MS - (performance.now() - lastSwap);
      if (wait > 0) {
        // Too soon after the last swap: look again when the gap has passed.
        if (!pending) pending = window.setTimeout(() => ((pending = 0), onScroll()), wait);
        return;
      }
      current = want;
      lastSwap = performance.now();
      setMode(want ? "tray" : "full");
    };
    const onKey = (e: KeyboardEvent): void => {
      if ((e.code === "KeyD" && e.altKey && e.shiftKey) || e.key === "Escape") touched.current = true;
    };
    // Mouse, touch or keyboard focus on the panel or its keys: the reader is using it.
    const onUse = (e: Event): void => {
      if (e.target instanceof Element && e.target.closest("debugsy-host, .g-keys")) touched.current = true;
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onUse, true);
    document.addEventListener("focusin", onUse, true);
    return () => {
      window.clearTimeout(pending);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onUse, true);
      document.removeEventListener("focusin", onUse, true);
    };
  }, [foldOnScroll]);

  return [mode, choose];
}

function subscribeDesktop(onChange: () => void): () => void {
  const mql = window.matchMedia(DESKTOP_VIEWPORT_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

function FoldingPanel({ foldOnScroll }: { readonly foldOnScroll: boolean }): React.ReactElement {
  const [mode, onModeChange] = useFoldingMode(foldOnScroll);
  return <DebugsyPanel mode={mode} onModeChange={onModeChange} defaultHeight={LOG_HEIGHT} />;
}

/**
 * The live panel. On desktops it is part of the page from the start; on phones and tablets it mounts
 * only when the reader asks (the "Open the live panel" button or a demo), so it isn't there otherwise.
 * The server renders nothing here, so the first paint is the same for everyone.
 */
export function DebugsyPanelMounted(): React.ReactElement | null {
  const isDesktop = useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_VIEWPORT_QUERY).matches,
    () => false,
  );
  const [asked, setAsked] = useState(false);

  useEffect(() => {
    const ask = (): void => setAsked(true);
    window.addEventListener(OPEN_PANEL_EVENT, ask);
    return () => window.removeEventListener(OPEN_PANEL_EVENT, ask);
  }, []);

  // Once it's there it stays: a panel the reader has closed opens again without mounting anew.
  return isDesktop || asked ? <FoldingPanel foldOnScroll={isDesktop} /> : null;
}
