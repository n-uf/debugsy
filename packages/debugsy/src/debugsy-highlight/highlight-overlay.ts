/**
 * Render highlight: an outline flashes on the DOM node of each component tracked with
 * `useRenderTracker(name, { highlight: true })` every time it commits, labelled with the instance's render count
 * and, when `useWhyDidYouUpdate` runs under the same name, why: the keys that changed in that commit, marked when
 * the new value equals the old (`Card ×7 · items (same value), onClick`), or that none did
 * (`Card ×7 · own state, context or parent`).
 *
 * One overlay layer: a single fixed, `pointer-events: none` element on `document.body`, plain DOM (not React, so
 * it never renders a tracked component). Flashes are queued and drawn in one `requestAnimationFrame`: every rect
 * is read first, then every box is written (transform and size only), so a frame forces at most one layout.
 * Boxes are pooled per node and faded with the Web Animations API. Nothing is scheduled when nothing rendered.
 *
 * Development only: in a production build nothing here creates a node, a frame or a listener.
 *
 * The switch, the queue and the layer live under a `Symbol.for` key, so every copy of debugsy on the page (both
 * entries, a duplicate bundle, an HMR reload) draws into the same layer in the same frame.
 */
import { joinVerdicts, type ValueVerdict } from "../debugsy-deps/logic/value-verdict";
import { notifySubscribers } from "../debugsy-logs/hooks/debugsy-notifications";
import { isDevelopment } from "../shared/dev-mode";
import { Z_INDEX } from "../ui/tokens/z-index";

const HIGHLIGHT_KEY = Symbol.for("@n-uf/debugsy/highlight");
/** The switch's last value, kept like the panel's other settings */
export const HIGHLIGHT_STORAGE_KEY = "debugsy-highlight-renders";
/** Marks the overlay layer, so a copy that lost its reference (HMR) finds it again */
export const HIGHLIGHT_LAYER_ATTR = "data-debugsy-highlight";

/** How long a flash takes to fade (ms) */
const FADE_MS = 900;
/** Changed keys named in a label before the rest are counted (`+2`) */
const MAX_LABEL_KEYS = 4;
const LABEL_HEIGHT = 16;
const COLOR = "#e5484d";

interface Flash {
  node: Element;
  name: string;
  count: number;
}

/** Why a name's instances rendered in the pending frame, besides the keys in `changed` */
interface Reasons {
  /** The `changed` map these go with */
  for: Map<string, string[]>;
  /** Per component name, whether each changed key is equal by value */
  verdicts: Map<string, Map<string, ValueVerdict>>;
  /** Names with a commit that came with no passed value changed */
  unchanged: Set<string>;
}

interface HighlightHolder {
  /** highlightRenders' last value this page; undefined: read storage */
  on?: boolean;
  /** Nodes to flash in the next frame (the last commit of each wins) */
  queue: Map<Element, Flash>;
  /** Keys useWhyDidYouUpdate found changed this frame, per component name */
  changed: Map<string, string[]>;
  /** Kept apart from `changed`, which an older copy of debugsy on the page may share (read with reasonsOf) */
  reasons?: Reasons;
  /** The pending frame, 0 when none */
  frame: number;
  layer: HTMLElement | null;
  boxes: WeakMap<Element, HTMLElement>;
  /** Component names tracked with `highlight: true`, with how many instances use each */
  names: Map<string, number>;
}

function holder(): HighlightHolder {
  const page = globalThis as unknown as Record<symbol, HighlightHolder | undefined>;
  let h = page[HIGHLIGHT_KEY];
  if (!h) {
    h = {
      queue: new Map(),
      changed: new Map(),
      frame: 0,
      layer: null,
      boxes: new WeakMap(),
      names: new Map(),
    };
    page[HIGHLIGHT_KEY] = h;
  }
  return h;
}

function readStoredSwitch(): boolean | undefined {
  try {
    const stored = globalThis.localStorage?.getItem(HIGHLIGHT_STORAGE_KEY);
    if (stored === "1") return true;
    if (stored === "0") return false;
  } catch {
    // storage blocked: the default holds
  }
  return undefined;
}

/**
 * Whether render highlights are drawn: in development, the last `highlightRenders` call (this page, else the one
 * stored from an earlier visit), on by default. Always false in production.
 */
export function isHighlightOn(): boolean {
  if (!isDevelopment()) return false;
  const h = holder();
  if (h.on === undefined) h.on = readStoredSwitch() ?? true;
  return h.on;
}

/**
 * Turns the render highlight on or off for every component tracked with `useRenderTracker(name, { highlight:
 * true })`. On by default in development; does nothing in production builds. The choice is saved, holds through
 * HMR and for every copy of debugsy on the page, and is what the panel's Flash word shows.
 */
export function highlightRenders(on: boolean): void {
  if (!isDevelopment()) return;
  const h = holder();
  h.on = on;
  try {
    globalThis.localStorage?.setItem(HIGHLIGHT_STORAGE_KEY, on ? "1" : "0");
  } catch {
    // storage blocked: the choice holds for this page
  }
  if (!on) clearOverlay(h);
  notifySubscribers();
}

function clearOverlay(h: HighlightHolder): void {
  if (h.frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(h.frame);
  h.frame = 0;
  h.queue.clear();
  h.changed.clear();
  h.reasons = undefined;
  h.layer?.remove();
  h.layer = null;
  h.boxes = new WeakMap();
}

/**
 * A component instance tracked with `highlight: true` mounted under `name`. Returns the call that takes it back.
 * `useWhyDidYouUpdate` only compares props for the label under names that something highlights.
 */
export function trackHighlightName(name: string): () => void {
  const h = holder();
  h.names.set(name, (h.names.get(name) ?? 0) + 1);
  return () => {
    const left = (h.names.get(name) ?? 1) - 1;
    if (left > 0) h.names.set(name, left);
    else h.names.delete(name);
  };
}

/** Whether a label could name the changes `useWhyDidYouUpdate(name, …)` finds */
export function isHighlightTracked(name: string): boolean {
  return isHighlightOn() && holder().names.has(name);
}

/**
 * The props `useWhyDidYouUpdate(name, …)` found changed in this commit, for the label of the same name.
 * `verdictOf` is asked only for the keys the label can name.
 */
export function recordChangedKeys(
  name: string,
  keys: readonly string[],
  verdictOf: (key: string) => ValueVerdict
): void {
  if (keys.length === 0 || !isHighlightOn()) return;
  const h = holder();
  const known = h.changed.get(name);
  h.changed.set(name, known ? [...new Set([...known, ...keys])] : [...keys]);
  const { verdicts } = reasonsOf(h);
  let ofName = verdicts.get(name);
  if (!ofName) verdicts.set(name, (ofName = new Map()));
  keys.forEach((key, i) => {
    // Past the limit nothing is compared. Another instance may still name the key: its "same" isn't this one's.
    const verdict = i < MAX_LABEL_KEYS ? verdictOf(key) : "unknown";
    const earlier = ofName.get(key);
    ofName.set(key, earlier ? joinVerdicts(earlier, verdict) : verdict);
  });
  scheduleDraw(h);
}

/** `useWhyDidYouUpdate(name, …)` found no passed value changed in this commit, for the label of the same name */
export function recordNoChange(name: string): void {
  if (!isHighlightOn()) return;
  const h = holder();
  reasonsOf(h).unchanged.add(name);
  scheduleDraw(h);
}

/** What goes with `changed` in this frame (starts empty when `changed` was replaced, whichever copy did it) */
function reasonsOf(h: HighlightHolder): Reasons {
  if (h.reasons?.for !== h.changed) h.reasons = { for: h.changed, verdicts: new Map(), unchanged: new Set() };
  return h.reasons;
}

/** Queues a flash on `node` for the next frame: `count` is the instance's committed renders */
export function queueFlash(node: Element, name: string, count: number): void {
  if (!isHighlightOn()) return;
  const h = holder();
  h.queue.set(node, { node, name, count });
  scheduleDraw(h);
}

/**
 * The ref let go of the node: drop its box. A flash still queued for it stays: Strict Mode detaches and
 * attaches refs again right after a mount, and the frame skips nodes no longer in the document.
 */
export function releaseNode(node: Element): void {
  const h = holder();
  const box = h.boxes.get(node);
  if (box) {
    box.remove();
    h.boxes.delete(node);
  }
}

function scheduleDraw(h: HighlightHolder): void {
  if (h.frame || typeof requestAnimationFrame !== "function") return;
  h.frame = requestAnimationFrame(() => drawFrame(h));
}

/**
 * The label for one flash: `Card ×7 · items (same value), onClick`, or `Card ×7 · own state, context or parent`
 * when a commit came with no passed value changed and no instance of the name has changed keys. A first mount
 * (count 1) never says that: the commit was another instance's.
 */
export function highlightLabel(
  name: string,
  count: number,
  changed?: readonly string[],
  verdicts?: ReadonlyMap<string, ValueVerdict>,
  unchanged = false
): string {
  const base = `${name} ×${count}`;
  if (!changed || changed.length === 0) {
    return unchanged && count > 1 ? `${base} · own state, context or parent` : base;
  }
  const shown = changed
    .slice(0, MAX_LABEL_KEYS)
    .map((key) => (verdicts?.get(key) === "same" ? `${key} (same value)` : key))
    .join(", ");
  const more = changed.length > MAX_LABEL_KEYS ? ` +${changed.length - MAX_LABEL_KEYS}` : "";
  return `${base} · ${shown}${more}`;
}

function drawFrame(h: HighlightHolder): void {
  h.frame = 0;
  const flashes = [...h.queue.values()];
  const changed = h.changed;
  const { verdicts, unchanged } = reasonsOf(h);
  h.queue.clear();
  h.changed = new Map();
  h.reasons = undefined;
  if (flashes.length === 0 || typeof document === "undefined") return;

  // Reads: every rect before any write
  const rects = flashes.map((flash) => (flash.node.isConnected ? flash.node.getBoundingClientRect() : null));

  // Writes
  const layer = ensureLayer(h);
  flashes.forEach((flash, i) => {
    const rect = rects[i];
    if (!rect || (rect.width === 0 && rect.height === 0)) return;
    const box = boxFor(h, layer, flash.node);
    box.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
    box.style.width = `${rect.width}px`;
    box.style.height = `${rect.height}px`;
    const label = box.firstChild as HTMLElement;
    label.textContent = highlightLabel(
      flash.name,
      flash.count,
      changed.get(flash.name),
      verdicts.get(flash.name),
      unchanged.has(flash.name)
    );
    // Room above the node for the label, else inside its top edge
    label.style.top = rect.top >= LABEL_HEIGHT ? `${-LABEL_HEIGHT}px` : "0px";
    fade(box);
  });
}

function ensureLayer(h: HighlightHolder): HTMLElement {
  if (h.layer?.isConnected) return h.layer;
  let layer = document.querySelector<HTMLElement>(`[${HIGHLIGHT_LAYER_ATTR}]`);
  if (!layer) {
    layer = document.createElement("div");
    layer.setAttribute(HIGHLIGHT_LAYER_ATTR, "");
    layer.setAttribute("aria-hidden", "true");
    // Self-styled: the layer sits outside .dbg-root, so the panel's sheet doesn't reach it
    layer.style.cssText = [
      "position:fixed",
      "inset:0",
      "pointer-events:none",
      `z-index:${Z_INDEX.DEBUG_OVERLAY}`,
      "overflow:hidden",
      "contain:strict",
    ].join(";");
    document.body.appendChild(layer);
  }
  h.layer = layer;
  h.boxes = new WeakMap();
  return layer;
}

function boxFor(h: HighlightHolder, layer: HTMLElement, node: Element): HTMLElement {
  const known = h.boxes.get(node);
  if (known && known.parentNode === layer) return known;
  const box = document.createElement("div");
  box.style.cssText = [
    "position:absolute",
    "left:0",
    "top:0",
    "box-sizing:border-box",
    `border:2px solid ${COLOR}`,
    "border-radius:3px",
    "opacity:0",
    "will-change:transform,opacity",
  ].join(";");
  const label = document.createElement("span");
  label.style.cssText = [
    "position:absolute",
    "left:-2px",
    `height:${LABEL_HEIGHT}px`,
    `font:600 11px/${LABEL_HEIGHT}px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace`,
    "padding:0 4px",
    `background:${COLOR}`,
    "color:#fff",
    "white-space:nowrap",
    "border-radius:2px",
  ].join(";");
  box.appendChild(label);
  layer.appendChild(box);
  h.boxes.set(node, box);
  return box;
}

function fade(box: HTMLElement): void {
  if (typeof box.animate === "function") {
    // A new flash replaces the last one; the browser drops the replaced animation by itself
    box.animate([{ opacity: 1 }, { opacity: 1, offset: 0.35 }, { opacity: 0 }], {
      duration: FADE_MS,
      easing: "ease-out",
      fill: "forwards",
    });
    return;
  }
  // No Web Animations: show it, then a CSS transition fades it
  box.style.transition = "none";
  box.style.opacity = "1";
  setTimeout(() => {
    box.style.transition = `opacity ${FADE_MS}ms ease-out`;
    box.style.opacity = "0";
  }, FADE_MS / 3);
}
