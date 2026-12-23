/**
 * The render flash: an outline on an element, drawn in one fixed, click-through layer that is no part of the app's
 * tree. Flashes are gathered for one frame, and every box is measured before any is drawn.
 */
import { reactStore, type ReactStore } from "./state";

const LAYER = "data-debugsy-highlight";
const FADE_MS = 900;
const LABEL_HEIGHT = 16;
const COLOR = "#c62a2f";
/** More at once says no more than this many do */
const MAX_BOXES = 100;

/** Queues a flash for the next frame: the last one asked for an element wins */
export function flash(s: ReactStore, node: Element, label: string): void {
  if (!s.highlight || typeof requestAnimationFrame !== "function") return;
  if (s.flashes.size === 0) requestAnimationFrame(() => draw(s));
  s.flashes.set(node, label);
}

function draw(s: ReactStore): void {
  const flashes = [...s.flashes].slice(-MAX_BOXES).map(([node, label]) => ({
    label,
    rect: node.isConnected ? node.getBoundingClientRect() : null,
  }));
  s.flashes.clear();
  if (!s.highlight) return;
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

function setHighlight(on: boolean): void {
  const s = reactStore();
  s.highlight = on;
  if (!on && typeof document !== "undefined") findLayer()?.remove();
}

/** Turns the flashes of every `useRenderTracker(name, { highlight: true })` on (the default) or off. Development only. */
export const highlightRenders: typeof setHighlight = process.env.NODE_ENV === "production" ? () => {} : setHighlight;
