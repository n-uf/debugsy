/**
 * The element picker. While it's on, the page's next click chooses an element and does nothing else: the app never
 * hears of it. The outline is drawn in the panel's own shadow root, so the app's tree stays as it is.
 */
import { type FiberInspection, inspectFiberComponent } from "../react/fiber";

export interface PickedElement {
  /** `button#save.primary` */
  readonly label: string;
  readonly inspection: FiberInspection | null;
}

export function describeElement(element: Element): string {
  const classes = [...element.classList].slice(0, 3).map((name) => `.${name}`);
  return `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${classes.join("")}`;
}

/** The component an element belongs to. One put there by `innerHTML` has none of its own, so its parents are asked. */
export function inspectElement(element: Element): PickedElement {
  let inspection: FiberInspection | null = null;
  for (let at: Element | null = element; at && !inspection; at = at.parentElement) inspection = inspectFiberComponent(at);
  return { label: describeElement(element), inspection };
}

export interface PickerActions {
  readonly host: HTMLElement;
  readonly shadow: ShadowRoot;
  onPick(element: Element): void;
}

/** Everything a mouse press sets off before its click, which the app shouldn't see either */
const SWALLOWED = ["pointerdown", "pointerup", "mousedown", "mouseup"] as const;

/** A finger that moved further than this scrolls */
const TAP_SLOP_PX = 8;
/** Long enough for the click a browser may still make of a tap */
const LATE_CLICK_MS = 500;

/** Keeps from the app the click that follows a tap, where the browser makes one all the same */
function swallowLateClick(element: Element): void {
  const stop = (): void => {
    clearTimeout(timer);
    window.removeEventListener("click", swallow, true);
  };
  const swallow = (event: Event): void => {
    if (!event.composedPath().includes(element)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    stop();
  };
  const timer = setTimeout(stop, LATE_CLICK_MS);
  window.addEventListener("click", swallow, true);
}

/** Returns the call that turns it off */
export function startPicker({ host, shadow, onPick }: PickerActions): () => void {
  const outline = document.createElement("div");
  outline.className = "dbg-outline";
  outline.setAttribute("data-debugsy-picker", "");
  outline.hidden = true;
  const label = outline.appendChild(document.createElement("span"));
  shadow.append(outline);

  /** What's under the pointer, unless it is debugsy */
  const elementOf = (event: Event): Element | null => {
    const path = event.composedPath();
    return path.includes(host) ? null : (path.find((target): target is Element => target instanceof Element) ?? null);
  };
  const onMove = (event: Event): void => {
    const element = elementOf(event);
    outline.hidden = !element;
    if (!element) return;
    const { left, top, width, height } = element.getBoundingClientRect();
    outline.style.transform = `translate(${left}px, ${top}px)`;
    outline.style.width = `${width}px`;
    outline.style.height = `${height}px`;
    outline.classList.toggle("dbg-outline-low", top < 20);
    label.textContent = describeElement(element);
  };
  const swallow = (event: Event): Element | null => {
    const element = elementOf(event);
    if (element) {
      if (event.cancelable) event.preventDefault();
      event.stopImmediatePropagation();
    }
    return element;
  };
  const onClick = (event: Event): void => {
    const element = swallow(event);
    if (element) onPick(element);
  };

  // A finger picks by a tap. Its `touchstart` is left alone, or the browser would neither scroll nor tap; the app
  // still hears none of it.
  let tap: { readonly element: Element; readonly x: number; readonly y: number } | null = null;
  const movedTooFar = ({ changedTouches: [touch] }: TouchEvent): boolean =>
    !!tap && !!touch && Math.hypot(touch.clientX - tap.x, touch.clientY - tap.y) > TAP_SLOP_PX;
  const onTouchStart = (event: TouchEvent): void => {
    const element = elementOf(event);
    const [touch, second] = event.touches;
    tap = element && touch && !second ? { element, x: touch.clientX, y: touch.clientY } : null;
    if (element) event.stopImmediatePropagation();
  };
  const onTouchMove = (event: TouchEvent): void => {
    if (movedTooFar(event)) tap = null;
  };
  const onTouchEnd = (event: TouchEvent): void => {
    if (!elementOf(event)) return;
    event.stopImmediatePropagation();
    const picked = tap && !movedTooFar(event) && event.type === "touchend" ? tap.element : null;
    tap = null;
    if (!picked) return;
    // No mouse events and no click come of this touch
    if (event.cancelable) event.preventDefault();
    swallowLateClick(picked);
    onPick(picked);
  };

  const options = { capture: true, passive: false };
  window.addEventListener("pointermove", onMove, options);
  window.addEventListener("click", onClick, options);
  window.addEventListener("touchstart", onTouchStart, options);
  window.addEventListener("touchmove", onTouchMove, options);
  window.addEventListener("touchend", onTouchEnd, options);
  window.addEventListener("touchcancel", onTouchEnd, options);
  for (const type of SWALLOWED) window.addEventListener(type, swallow, options);
  return () => {
    window.removeEventListener("pointermove", onMove, options);
    window.removeEventListener("click", onClick, options);
    window.removeEventListener("touchstart", onTouchStart, options);
    window.removeEventListener("touchmove", onTouchMove, options);
    window.removeEventListener("touchend", onTouchEnd, options);
    window.removeEventListener("touchcancel", onTouchEnd, options);
    for (const type of SWALLOWED) window.removeEventListener(type, swallow, options);
    outline.remove();
  };
}
