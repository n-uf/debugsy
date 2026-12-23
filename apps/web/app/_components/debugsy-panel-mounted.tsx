"use client";

// The live entry: the plain one is nothing in a production build, and here the panel is what's shown.
import { DebugsyPanel } from "@n-uf/debugsy/panel/live";
import type React from "react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
// Registers the demo's Auth module and logs the sample before any panel mounts.
import "../_lib/register-demo-modules";
import { isPanelOpen, OPEN_PANEL_EVENT } from "./open-panel-button";

const DESKTOP_VIEWPORT_QUERY = "(min-width: 1024px)";
/** Scrolled this far, the panel folds to its tray; back above UNFOLD_AT it opens again. */
const FOLD_AT = 200;
const UNFOLD_AT = 80;
/** At most one fold or unfold this often. */
const SWAP_GAP_MS = 1500;

/**
 * Desktop: the panel opens under the hero, folds to its tray once the reader scrolls on, and opens
 * again back at the top. The moment the reader uses the panel, its keys or a demo, it stays as they
 * leave it. A demo opens it again if it's folded or closed (`reopened` counts how often).
 *
 * Folding mounts `<DebugsyPanel />` anew with other defaults. There is one panel on a page, which takes
 * them over: it slides out and comes back as its tray, a new element and not a resized one, so the
 * browser doesn't count it as a layout shift.
 */
function useFoldOnScroll(enabled: boolean): { readonly folded: boolean; readonly reopened: number } {
  // This component only mounts in the browser, after hydration: a reload mid-page starts folded.
  const [folded, setFolded] = useState(() => enabled && window.scrollY > FOLD_AT);
  const [reopened, setReopened] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let touched = false;
    let current = window.scrollY > FOLD_AT;
    let lastSwap = performance.now();
    let pending = 0;

    const onScroll = (): void => {
      if (touched) return;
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
      setFolded(want);
    };
    const onKey = (e: KeyboardEvent): void => {
      if ((e.code === "KeyD" && e.altKey && e.shiftKey) || e.key === "Escape") touched = true;
    };
    // Mouse, touch or keyboard focus on the panel or its keys: the reader is using it.
    const onUse = (e: Event): void => {
      if (e.target instanceof Element && e.target.closest("debugsy-host, .g-keys")) touched = true;
    };
    // A demo writes to the panel: show it in full, and stop folding it while the reader tries things.
    const onOpen = (): void => {
      touched = true;
      if (isPanelOpen()) return;
      current = false;
      setFolded(false);
      setReopened((n) => n + 1);
    };

    window.addEventListener(OPEN_PANEL_EVENT, onOpen);
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onUse, true);
    document.addEventListener("focusin", onUse, true);
    return () => {
      window.clearTimeout(pending);
      window.removeEventListener(OPEN_PANEL_EVENT, onOpen);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onUse, true);
      document.removeEventListener("focusin", onUse, true);
    };
  }, [enabled]);

  return { folded, reopened };
}

function subscribeDesktop(onChange: () => void): () => void {
  const mql = window.matchMedia(DESKTOP_VIEWPORT_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}

function FoldingPanel({ foldOnScroll }: { readonly foldOnScroll: boolean }): React.ReactElement {
  const { folded, reopened } = useFoldOnScroll(foldOnScroll);
  return (
    <DebugsyPanel
      key={`${folded ? "tray" : "open"}-${reopened}`}
      defaultVisible
      defaultDock={folded ? "pill" : "bottom"}
    />
  );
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
  const [openCount, setOpenCount] = useState(0);
  const listening = useRef(false);

  useEffect(() => {
    if (listening.current) return;
    listening.current = true;
    const open = (): void => {
      if (!isPanelOpen()) setOpenCount((n) => n + 1);
    };
    window.addEventListener(OPEN_PANEL_EVENT, open);
    return () => {
      listening.current = false;
      window.removeEventListener(OPEN_PANEL_EVENT, open);
    };
  }, []);

  if (isDesktop) return <FoldingPanel foldOnScroll />;
  // A fresh mount per request, so the panel opens again after the reader closed it.
  if (openCount > 0) return <FoldingPanel key={openCount} foldOnScroll={false} />;
  return null;
}
