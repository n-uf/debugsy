/**
 * What even the smallest host needs: a place above dialogs, and staying usable beside them. `mountShadowHost` is made
 * with these; the headless pill takes them alone, and so brings neither the kit's stylesheet nor its keys.
 */

/**
 * `axisOf(side) === "x"`. Asked here by the host and the shell, which so don't bring all of `./rect` along with them: only
 * what floats has to be placed.
 */
export const isUpright = (side: "top" | "right" | "bottom" | "left"): boolean => side === "left" || side === "right";

/** On the page if it isn't, and in front of everything there now */
export function putOnTop(element: HTMLElement): void {
  // A script in the head runs before there is a body
  if (!element.isConnected) (document.body ?? document.documentElement).append(element);
  try {
    // In the top layer the latest one shown is on top. Without one, its z-index has to do.
    element.popover = "manual";
    element.showPopover();
  } catch {
    // an older browser, or not a page that can show it now
  }
}

const HIDERS = ["inert", "aria-hidden"];

/** Takes off what dialog libraries put on everything beside their dialog, now and until the observer is disconnected */
export function undoHiding(element: HTMLElement): MutationObserver {
  const strip = (): void => HIDERS.forEach((name) => element.removeAttribute(name));
  strip();
  const observer = new MutationObserver(strip);
  observer.observe(element, { attributes: true, attributeFilter: HIDERS });
  return observer;
}

const CONTAINED = ["focusin", "focusout", "pointerdown", "mousedown", "touchstart", "keydown", "keyup", "keypress"];

/** Keeps clicks, focus and plain keys inside the host so they don't dismiss a modal or trigger the page */
export function containEvents(element: HTMLElement, active: () => boolean, extra: readonly string[] = []): void {
  const contain = (event: Event): void => {
    if (event instanceof KeyboardEvent ? !(event.ctrlKey || event.metaKey) : active()) event.stopPropagation();
  };
  for (const type of [...CONTAINED, ...extra]) element.addEventListener(type, contain);
}
