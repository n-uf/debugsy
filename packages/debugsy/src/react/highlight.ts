/**
 * The render flash: an outline on an element, drawn in one fixed, click-through layer that is no part of the app's
 * tree. Flashes are gathered for one frame, and every box is measured before any is drawn.
 *
 * Where `useWhyRendered` runs under the same name, the label also says what changed:
 * `Card ×7 · items (same value), onClick`. The name is all the two hooks share, so instances that commit in the same
 * frame share what is said, and a value counts as the same only when it was in each of them.
 */
import { guard } from "../kernel/env";
import { cleanText } from "../kernel/snapshot";
import type { ChangeVerdict } from "../kernel/types";
import { HIGHLIGHT_KEY, putBounded, reactStore, type ReactStore, usesStorage } from "./state";

const LAYER = "data-debugsy-highlight";
const FADE_MS = 900;
const LABEL_HEIGHT = 16;
const COLOR = "#c62a2f";
/** More at once says no more than this many do */
const MAX_BOXES = 100;
/** Changed values named in a label before the rest are counted (`+2`) */
const MAX_KEYS = 4;

export interface HighlightRuntime {
  /** How many mounted instances flash under each component name */
  readonly names: Map<string, number>;
  /** This frame's changes by component: each value, and whether it was equal every time. Empty: none changed */
  readonly reasons: Map<string, Map<string, boolean>>;
  /** The component behind an element that is to flash */
  readonly components: WeakMap<Element, string>;
  /** A frame is on its way */
  waiting: boolean;
  readonly listeners: Set<(on: boolean) => void>;
}

const labelsOf = (s: ReactStore): HighlightRuntime =>
  (s.labels ??= { names: new Map(), reasons: new Map(), components: new WeakMap(), waiting: false, listeners: new Set() });

function schedule(s: ReactStore): void {
  const labels = labelsOf(s);
  if (labels.waiting) return;
  labels.waiting = true;
  requestAnimationFrame(() => draw(s));
}

const canDraw = (s: ReactStore): boolean => s.highlight && typeof requestAnimationFrame === "function";

/**
 * Queues a flash for the next frame: the last one asked for an element wins. With `component`, the label goes on
 * with what `useWhyRendered` found under that name.
 */
export function flash(s: ReactStore, node: Element, label: string, component?: string): void {
  if (!canDraw(s)) return;
  const { components } = labelsOf(s);
  if (component === undefined) components.delete(node);
  else components.set(node, component);
  // Bounded: a tab in the background gets no frame that would clear it
  putBounded(s.flashes, node, label, MAX_BOXES);
  schedule(s);
}

/** An instance that flashes under `name` mounted. Returns the call for when it's gone. */
export function trackLabel(s: ReactStore, name: string): () => void {
  const { names } = labelsOf(s);
  names.set(name, (names.get(name) ?? 0) + 1);
  return () => {
    const left = (names.get(name) ?? 1) - 1;
    if (left > 0) names.set(name, left);
    else names.delete(name);
  };
}

/** What changed in a commit, for this frame's labels. Kept only for a name that something flashes under. */
export function noteReasons(s: ReactStore, component: string, changes: Iterable<[string, { verdict: ChangeVerdict }]>): void {
  if (!canDraw(s) || !s.labels?.names.has(component)) return;
  const { reasons } = s.labels;
  const known = reasons.get(component) ?? new Map<string, boolean>();
  reasons.set(component, known);
  for (const [key, { verdict }] of changes) known.set(key, verdict === "equal-recreated" && known.get(key) !== false);
  // Also without a flash to come, so that what is noted now never ends up in a later frame's label
  schedule(s);
}

function withReasons(label: string, changes: ReadonlyMap<string, boolean> | undefined): string {
  if (!changes) return label;
  if (changes.size === 0) return `${label} · own state, context or parent`;
  const named = [...changes].slice(0, MAX_KEYS).map(([key, same]) => (same ? `${key} (same value)` : key));
  const more = changes.size > MAX_KEYS ? ` +${changes.size - MAX_KEYS}` : "";
  return `${label} · ${named.join(", ")}${more}`;
}

function draw(s: ReactStore): void {
  const labels = labelsOf(s);
  const flashes = [...s.flashes].map(([node, label]) => ({
    label: cleanText(withReasons(label, labels.reasons.get(labels.components.get(node) ?? "")), s.config),
    rect: node.isConnected ? node.getBoundingClientRect() : null,
  }));
  s.flashes.clear();
  labels.reasons.clear();
  labels.waiting = false;
  if (!s.highlight || flashes.length === 0) return;
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const layer = findLayer() ?? makeLayer();
  while (layer.childElementCount > MAX_BOXES) layer.firstElementChild?.remove();
  for (const { label, rect } of flashes) {
    if (!rect || (rect.width === 0 && rect.height === 0)) continue;
    const box = makeBox(rect, label);
    layer.appendChild(box);
    setTimeout(() => box.remove(), FADE_MS);
    if (!still && typeof box.animate === "function") {
      box.animate([{ opacity: 1 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }], {
        duration: FADE_MS,
        easing: "ease-out",
        fill: "forwards",
      });
    }
  }
}

const findLayer = (): Element | null => document.querySelector(`[${LAYER}]`);

function makeLayer(): Element {
  const layer = document.createElement("div");
  layer.setAttribute(LAYER, "");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646;overflow:hidden;contain:strict";
  return document.body.appendChild(layer);
}

function makeBox(rect: DOMRect, text: string): HTMLElement {
  const box = document.createElement("div");
  box.style.cssText = `position:absolute;left:0;top:0;box-sizing:border-box;border:2px solid ${COLOR};border-radius:3px`;
  box.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
  box.style.width = `${rect.width}px`;
  box.style.height = `${rect.height}px`;
  const label = document.createElement("span");
  label.textContent = text;
  label.style.cssText = `position:absolute;left:-2px;padding:0 4px;height:${LABEL_HEIGHT}px;font:600 11px/${LABEL_HEIGHT}px ui-monospace,Menlo,Consolas,monospace;background:${COLOR};color:#fff;white-space:nowrap;border-radius:2px`;
  // Above the element where there is room, else inside its top edge
  label.style.top = rect.top >= LABEL_HEIGHT ? `${-LABEL_HEIGHT}px` : "0";
  box.appendChild(label);
  return box;
}

/** Turns the flashes on or off until the page reloads: for an agent, whose changes aren't kept */
export function showHighlight(on: boolean): void {
  const s = reactStore();
  s.highlight = on;
  if (!on && typeof document !== "undefined") findLayer()?.remove();
  for (const listener of [...labelsOf(s).listeners]) void guard(() => listener(on));
}

function setHighlight(on: boolean): void {
  const s = reactStore();
  try {
    if (usesStorage(s)) localStorage.setItem(HIGHLIGHT_KEY, on ? "1" : "0");
  } catch {
    // storage blocked: it holds for this page
  }
  showHighlight(on);
}

function onHighlight(listener: (on: boolean) => void): () => void {
  const { listeners } = labelsOf(reactStore());
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Turns the flashes of every `useRenderTracker(name, { highlight: true })` on (the default) or off, and keeps the
 * choice in `localStorage`. Development only.
 */
export const highlightRenders: typeof setHighlight = process.env.NODE_ENV === "production" ? () => {} : setHighlight;

/** Whether renders flash. Never in production. */
export const isHighlightOn: () => boolean =
  process.env.NODE_ENV === "production" ? () => false : () => reactStore().highlight;

/** Calls `listener` when the flashes are turned on or off. Returns the call that ends it. Development only. */
export const subscribeHighlight: typeof onHighlight = process.env.NODE_ENV === "production" ? () => () => {} : onHighlight;
