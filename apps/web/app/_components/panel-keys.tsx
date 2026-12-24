"use client";

import type React from "react";
import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * The live panel's three keys as keycaps that show their own state (approved 2026-11-07):
 * Alt+Shift+D latches like a toggle key, up while the panel is closed, down while it shows, and its
 * light is on when the full panel is open; / and Esc are the panel's own keys, momentary, and fade in
 * place when they can't act. Clicking a key sends the same keydown the panel listens for. State changes
 * only move the cap and light up (transforms and colours), so the page's layout never shifts.
 */

type PanelState = "closed" | "tray" | "open";

const HOST = "debugsy-host";
const MAC = /mac|iphone|ipad|ipod|darwin/i;

/**
 * The panel's state, from the element it lives in. `data-dock` is `bottom` for the full panel, `tray` when
 * it's folded to its tray and `hidden` when it's closed.
 */
function readPanel(): PanelState {
  const dock = document.querySelector<HTMLElement>(HOST)?.dataset.dock;
  if (!dock || dock === "hidden") return "closed";
  return dock === "tray" || dock === "pill" ? "tray" : "open";
}

function subscribePanel(onChange: () => void): () => void {
  let frame = 0;
  const later = (): void => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(onChange);
  };
  const mo = new MutationObserver(later);
  // The panel is a child of <body>, there or not; its place is an attribute
  mo.observe(document.body, { childList: true });
  mo.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ["data-dock"] });
  return () => {
    mo.disconnect();
    cancelAnimationFrame(frame);
  };
}

const noSubscribe = (): (() => void) => () => {};

function isMac(): boolean {
  const uad = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  const platform = [uad?.platform, navigator.platform, navigator.userAgent].find((p) => p && p.length > 0);
  return platform ? MAC.test(platform) : true;
}

interface KeyDef {
  readonly id: "d" | "find" | "esc";
  readonly letter: string;
  readonly front: string;
  readonly event: KeyboardEventInit;
}

const KEYS: readonly KeyDef[] = [
  { id: "d", letter: "D", front: "PANEL", event: { key: "D", code: "KeyD", altKey: true, shiftKey: true } },
  { id: "find", letter: "/", front: "FILTER", event: { key: "/", code: "Slash" } },
  { id: "esc", letter: "esc", front: "CLOSE", event: { key: "Escape", code: "Escape" } },
];

/** Send the keydown the panel listens for. All but its toggle are its own only while it has the focus. */
function press(k: KeyDef): void {
  let target: EventTarget = document;
  if (k.id !== "d") {
    const panel = document.querySelector(HOST)?.shadowRoot?.querySelector<HTMLElement>("[data-dock]");
    if (!panel) return;
    panel.focus({ preventScroll: true });
    target = panel;
  }
  target.dispatchEvent(new KeyboardEvent("keydown", { ...k.event, bubbles: true, cancelable: true, composed: true }));
}

function keyLabel(k: KeyDef, mods: string, panel: PanelState, off: boolean): string {
  if (k.id === "d") {
    const now = panel === "open" ? "the full panel is open" : panel === "tray" ? "the panel shows its tray" : "the panel is closed";
    // The panel's own round: none, tray, full, tray, …
    const next = panel === "open" ? "fold to its tray" : panel === "tray" ? "open the full panel" : "show its tray";
    return `${mods}${k.letter}: ${now}; press to ${next}`;
  }
  if (k.id === "find") return `/: filter the log${off ? " (the full panel isn't open)" : ""}`;
  return `Escape: close the panel${off ? " (already closed)" : ""}`;
}

export function PanelKeys(): React.ReactElement {
  const panel = useSyncExternalStore(subscribePanel, readPanel, () => "closed" as PanelState);
  const mac = useSyncExternalStore(noSubscribe, isMac, () => true);
  const mods = mac ? "⌥⇧" : "Alt+Shift+";

  // A real key press dips the matching cap on screen too.
  const [pressed, setPressed] = useState<KeyDef["id"] | null>(null);
  useEffect(() => {
    let t = 0;
    const onKey = (e: KeyboardEvent): void => {
      const inPanel = e.target instanceof Element && e.target.closest(HOST) !== null;
      const id = e.code === "KeyD" && e.altKey && e.shiftKey ? "d" : inPanel && e.key === "/" ? "find" : e.key === "Escape" ? "esc" : null;
      if (!id || !e.isTrusted) return;
      window.clearTimeout(t);
      setPressed(id);
      t = window.setTimeout(() => setPressed(null), 160);
    };
    // On the way down: the panel keeps what is typed in it to itself
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);

  return (
    <div className="g-keys" role="group" aria-label="the live panel's keys">
      <svg width="0" height="0" className="g-cap-defs" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="g-cap-face" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#404145" />
            <stop offset="1" stopColor="#28292c" />
          </linearGradient>
        </defs>
      </svg>
      {KEYS.map((k) => {
        const off = k.id === "esc" ? panel === "closed" : k.id === "find" ? panel !== "open" : false;
        const latched = k.id === "d" && panel !== "closed";
        const lit = k.id === "d" && panel === "open";
        const label = keyLabel(k, mods, panel, off);
        const cls = ["g-pkey", latched ? "is-latched" : "", lit ? "is-lit" : "", pressed === k.id ? "is-pressed" : ""]
          .filter(Boolean)
          .join(" ");
        return (
          <button
            key={k.id}
            type="button"
            className={cls}
            aria-disabled={off}
            aria-pressed={k.id === "d" ? latched : undefined}
            // The toggle has a fixed name, its state in aria-pressed (the full sentence stays in the tooltip)
            aria-label={k.id === "d" ? "Alt+Shift+D: switch the panel between its tray and the full view" : label}
            title={label}
            onClick={() => {
              if (!off) press(k);
            }}
          >
            <svg className="g-cap" viewBox="0 0 64 58" aria-hidden="true" focusable="false">
              <rect className="g-cap-shade" x="2" y="8" width="62" height="50" rx="9" />
              <rect className="g-cap-wall" x="1" y="4" width="62" height="50" rx="9" />
              <rect className="g-cap-front" x="1.5" y="38" width="61" height="15.5" rx="8" />
              <text className="g-cap-fleg" x="32" y="49.5">
                {k.front}
              </text>
              <g className="g-cap-top">
                <rect className="g-cap-face" x="7" y="2" width="50" height="34" rx="7" />
                {k.id === "d" ? (
                  <text className="g-cap-leg" x="32" y="14" style={{ fontSize: mac ? 9 : 7 }}>
                    {mac ? "⌥ ⇧" : "Alt+Shift"}
                  </text>
                ) : null}
                <text className="g-cap-leg" x="32" y={k.id === "d" ? 28 : 23}>
                  {k.letter}
                </text>
              </g>
              {k.id === "d" ? <circle className="g-cap-led" cx="54" cy="45.8" r="2.2" /> : null}
            </svg>
          </button>
        );
      })}
    </div>
  );
}
