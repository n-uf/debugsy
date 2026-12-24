/** `<debugsy-host>`: the one element debugsy adds to the page, and the shadow root the panel lives in. */
import { isVertical } from "./model";
import { PANEL_CSS } from "./styles";
import type { DebugsyPanelEdge } from "./types";

const HOST_TAG = "debugsy-host";
const HEIGHT = "--debugsy-panel-h";
const WIDTH = "--debugsy-panel-w";

export interface PanelHost {
  readonly element: HTMLElement;
  readonly shadow: ShadowRoot;
  /** Where the panel's React root goes */
  readonly container: HTMLElement;
  /** Puts it (back) on the page, above everything there now */
  raise(): void;
  setStayInteractive(on: boolean): void;
  /**
   * The room the panel takes from the page: its height on `bottom` and `top`, its width on `right` and `left`. Only
   * one of the two properties is ever set. Null when it takes none.
   */
  publishRoom(px: number | null, edge: DebugsyPanelEdge): void;
  remove(): void;
}

/** A constructed sheet needs no permission from the page's CSP; a `<style>` needs the nonce */
export function installStyles(shadow: ShadowRoot, nonce?: string): void {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(PANEL_CSS);
    shadow.adoptedStyleSheets = [sheet];
    if (shadow.adoptedStyleSheets.length === 1) return;
  } catch {
    // an older browser
  }
  const style = document.createElement("style");
  if (nonce) {
    style.setAttribute("nonce", nonce);
    style.nonce = nonce;
  }
  style.textContent = PANEL_CSS;
  shadow.prepend(style);
}

export function createHost(nonce?: string): PanelHost {
  const element = document.createElement(HOST_TAG);
  const shadow = element.attachShadow({ mode: "open" });
  installStyles(shadow, nonce);
  const container = shadow.appendChild(document.createElement("div"));

  const raise = (): void => {
    if (!element.isConnected) document.body.append(element);
    // In the top layer the latest one shown is on top
    if (typeof element.showPopover !== "function") return;
    try {
      element.popover = "manual";
      if (element.matches(":popover-open")) element.hidePopover();
      element.showPopover();
    } catch {
      // its z-index has to do
    }
  };

  /** Dialog libraries hide everything beside the dialog, the panel included */
  const strip = (): void => {
    for (const name of ["inert", "aria-hidden"]) if (element.hasAttribute(name)) element.removeAttribute(name);
  };
  const observer = new MutationObserver(strip);
  let interactive = false;

  /**
   * They also listen on the document for a focus or a press outside the dialog, to pull the focus back or close it.
   * And the app's own keys must not fire on what is typed into the panel.
   */
  const contain = (event: Event): void => {
    if (event instanceof KeyboardEvent ? !(event.ctrlKey || event.metaKey) : interactive) event.stopPropagation();
  };
  const contained = ["focusin", "focusout", "pointerdown", "mousedown", "touchstart", "keydown", "keyup", "keypress"];
  for (const type of contained) element.addEventListener(type, contain);

  const root = (): CSSStyleDeclaration => document.documentElement.style;
  let removed = false;
  return {
    element,
    shadow,
    container,
    raise,
    setStayInteractive(on) {
      interactive = on;
      observer.disconnect();
      if (!on) return;
      strip();
      observer.observe(element, { attributes: true, attributeFilter: ["inert", "aria-hidden"] });
    },
    publishRoom(px, edge) {
      // The panel's root is unmounted later, when the room may be the next panel's
      if (removed) return;
      const [set, cleared] = isVertical(edge) ? [WIDTH, HEIGHT] : [HEIGHT, WIDTH];
      root().removeProperty(cleared);
      if (px === null) root().removeProperty(set);
      else root().setProperty(set, `${Math.round(px)}px`);
    },
    remove() {
      removed = true;
      observer.disconnect();
      root().removeProperty(HEIGHT);
      root().removeProperty(WIDTH);
      element.remove();
    },
  };
}
