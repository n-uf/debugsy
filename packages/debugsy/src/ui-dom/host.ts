/**
 * One element on the page and an open shadow root in it, for a devtools UI: its styles, its place above dialogs, and
 * the room it takes from the page.
 */
import { putOnTop, undoHiding } from "./bare-host";
import { axisOf, type Side } from "./rect";
import { createShortcutController, type ShortcutController } from "./shortcuts";
import { HOST_CSS, UI_CSS } from "./styles";
import type { UiTheme } from "./themes";

export interface ShadowHostOptions {
  /** A custom element's name. Default `devtools-host` */
  readonly tagName?: string;
  /** Default `system` */
  readonly theme?: UiTheme;
  /** For a `<style>`, where the browser has no constructed stylesheets. Those need no permission from the page's CSP. */
  readonly cspNonce?: string;
  /**
   * Usable while one of the page's dialogs is open: takes off the `inert` and `aria-hidden` that dialog libraries put
   * on everything beside them, and keeps a focus or a press here from their "outside" handlers. Default true
   */
  readonly stayInteractiveOverModals?: boolean;
  /** On the page's root element: the room taken by a panel at the bottom or top. Default `--debugsy-panel-h` */
  readonly heightVar?: string;
  /** The same for one at the right or left. Default `--debugsy-panel-w` */
  readonly widthVar?: string;
}

export interface ShadowHost {
  readonly element: HTMLElement;
  readonly shadowRoot: ShadowRoot;
  /** Where the UI goes: a React root, or plain elements */
  readonly container: HTMLElement;
  /**
   * Where what floats goes. Beside the container, never in it: under a `transform` or `backdrop-filter`, such as a
   * drawer's, `position: fixed` would go by the drawer and not by the window.
   */
  readonly portalRoot: HTMLElement;
  /** The keys of whatever is in here */
  readonly shortcuts: ShortcutController;
  /** In place of the kit's own stylesheet */
  setBaseCss(css: string): void;
  /** In force on return, so what is rendered next is never seen without it. The same id again replaces the sheet. */
  addSheet(id: string, css: string): void;
  removeSheet(id: string): void;
  setTheme(theme: UiTheme): void;
  setStayInteractive(on: boolean): void;
  /** Puts it (back) on the page, above everything there now */
  raise(): void;
  /** What the page is to leave free along that edge, in px; null for nothing. Only one of the two properties is set. */
  publishRoom(px: number | null, edge: Side): void;
  remove(): void;
}

interface Sheets {
  set(id: string, css: string): void;
  delete(id: string): void;
}

/** In the order they first came in. All constructed sheets, or all `<style>`s ahead of `before`. */
function createSheets(shadowRoot: ShadowRoot, before: Element, nonce: string | undefined): Sheets {
  const sheets = new Map<string, CSSStyleSheet | HTMLStyleElement>();
  /** Null in an older browser. One with the constructor and no way to fill the sheet has nothing adopted either. */
  const adoptSheet = (css: string): CSSStyleSheet | null => {
    try {
      const sheet = new CSSStyleSheet();
      if (typeof sheet.replaceSync !== "function") return null;
      sheet.replaceSync(css);
      shadowRoot.adoptedStyleSheets = [...shadowRoot.adoptedStyleSheets, sheet];
      return shadowRoot.adoptedStyleSheets.includes(sheet) ? sheet : null;
    } catch {
      return null;
    }
  };
  const addStyle = (css: string): HTMLStyleElement => {
    const style = document.createElement("style");
    if (nonce) {
      style.setAttribute("nonce", nonce);
      style.nonce = nonce;
    }
    style.textContent = css;
    before.before(style);
    return style;
  };
  return {
    set(id, css) {
      const sheet = sheets.get(id);
      if (!sheet) sheets.set(id, adoptSheet(css) ?? addStyle(css));
      else if ("replaceSync" in sheet) sheet.replaceSync(css);
      else sheet.textContent = css;
    },
    delete(id) {
      const sheet = sheets.get(id);
      if (!sheet) return;
      sheets.delete(id);
      if ("replaceSync" in sheet) shadowRoot.adoptedStyleSheets = shadowRoot.adoptedStyleSheets.filter((each) => each !== sheet);
      else sheet.remove();
    },
  };
}

const CONTAINED = ["focusin", "focusout", "pointerdown", "mousedown", "touchstart", "keydown", "keyup", "keypress"];

/** On the page on return, in front of everything. In a browser only. */
export function mountShadowHost(options: ShadowHostOptions = {}): ShadowHost {
  const { tagName = "devtools-host", cspNonce, heightVar = "--debugsy-panel-h", widthVar = "--debugsy-panel-w" } = options;
  const element = document.createElement(tagName);
  const shadowRoot = element.attachShadow({ mode: "open" });
  const container = shadowRoot.appendChild(document.createElement("div"));
  const portalRoot = shadowRoot.appendChild(document.createElement("div"));
  portalRoot.setAttribute("data-portal-root", "");

  const sheets = createSheets(shadowRoot, container, cspNonce);
  sheets.set("host", HOST_CSS);
  sheets.set("base", UI_CSS);
  element.dataset.theme = options.theme ?? "system";

  /** There while the host stays usable beside a dialog */
  let shield: MutationObserver | undefined;
  const setStayInteractive = (on: boolean): void => {
    shield?.disconnect();
    shield = on ? undoHiding(element) : undefined;
  };
  setStayInteractive(options.stayInteractiveOverModals ?? true);

  /** What is typed here must not fire the page's keys, nor a press here close its dialog */
  const contain = (event: Event): void => {
    if (event instanceof KeyboardEvent ? !(event.ctrlKey || event.metaKey) : shield) event.stopPropagation();
  };
  for (const type of CONTAINED) element.addEventListener(type, contain);

  const shortcuts = createShortcutController(shadowRoot);
  const page = document.documentElement.style;
  let removed = false;

  const raise = (): void => {
    if (removed) return;
    // Moving it takes the focus away
    const focused = shadowRoot.activeElement;
    try {
      // One that is shown keeps its place in the top layer
      if (element.matches(":popover-open")) element.hidePopover();
    } catch {
      // an older browser, which has neither
    }
    putOnTop(element);
    if (focused instanceof HTMLElement && shadowRoot.activeElement !== focused) focused.focus({ preventScroll: true });
  };
  raise();

  return {
    element,
    shadowRoot,
    container,
    portalRoot,
    shortcuts,
    // Prefixed, so that no plugin's id is one of the two above
    setBaseCss: (css) => sheets.set("base", css),
    addSheet: (id, css) => sheets.set(`+${id}`, css),
    removeSheet: (id) => sheets.delete(`+${id}`),
    setTheme(theme) {
      element.dataset.theme = theme;
    },
    setStayInteractive,
    raise,
    publishRoom(px, edge) {
      // A UI unmounted after its host is gone: the room may be the next one's by then
      if (removed) return;
      const [name, other] = axisOf(edge) === "x" ? [widthVar, heightVar] : [heightVar, widthVar];
      page.removeProperty(other);
      if (px === null) page.removeProperty(name);
      else page.setProperty(name, `${Math.round(px)}px`);
    },
    remove() {
      if (removed) return;
      removed = true;
      setStayInteractive(false);
      shortcuts.dispose();
      page.removeProperty(heightVar);
      page.removeProperty(widthVar);
      element.remove();
    },
  };
}
