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

/** Everything a press sets off before its click, which the app shouldn't see either */
const SWALLOWED = ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend"] as const;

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

  const options = { capture: true, passive: false };
  window.addEventListener("pointermove", onMove, options);
  window.addEventListener("click", onClick, options);
  for (const type of SWALLOWED) window.addEventListener(type, swallow, options);
  return () => {
    window.removeEventListener("pointermove", onMove, options);
    window.removeEventListener("click", onClick, options);
    for (const type of SWALLOWED) window.removeEventListener(type, swallow, options);
    outline.remove();
  };
}
