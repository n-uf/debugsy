/**
 * `@n-uf/debugsy/noop/ui`: the names of `@n-uf/debugsy/ui` with nothing behind them. A shadow host is made but never
 * put on the page, so that a React root in its container, or a portal, still has somewhere to be.
 */
import type * as real from "./ui";

export type * from "./ui";

const nothing = (): void => {};
const stop = () => nothing;
const nil = (): null => null;
const no = (): boolean => false;

const keys: real.ShortcutController = { bind: stop, setToggle: nothing, pushEscape: stop, dispose: nothing };

export const HOST_CSS: typeof real.HOST_CSS = "";
export const UI_CSS: typeof real.UI_CSS = "";
export const THEME_NAMES: typeof real.THEME_NAMES = ["dark", "light", "system", "surface", "paper", "contrast"];
export const DEFAULT_TOGGLE: typeof real.DEFAULT_TOGGLE = { code: "" };
export const PALETTE_SHORTCUT: typeof real.PALETTE_SHORTCUT = DEFAULT_TOGGLE;

export const mountShadowHost: typeof real.mountShadowHost = () => {
  const element = document.createElement("div");
  const shadowRoot = element.attachShadow({ mode: "open" });
  return {
    element,
    shadowRoot,
    container: shadowRoot.appendChild(document.createElement("div")),
    portalRoot: shadowRoot.appendChild(document.createElement("div")),
    shortcuts: keys,
    setBaseCss: nothing,
    addSheet: nothing,
    removeSheet: nothing,
    setTheme: nothing,
    setStayInteractive: nothing,
    raise: nothing,
    publishRoom: nothing,
    remove: nothing,
  };
};
export const mountHeadlessAgentPill: typeof real.mountHeadlessAgentPill = () => ({ element: null, update: nothing, remove: nothing });
export const createShortcutController: typeof real.createShortcutController = () => keys;
export const matchesShortcut: typeof real.matchesShortcut = no;
export const isEditable: typeof real.isEditable = no;
export const shortcutLabel: typeof real.shortcutLabel = () => "";
export const axisOf: typeof real.axisOf = () => "y";
export const clampToViewport: typeof real.clampToViewport = (rect) => rect;
export const computePlacement: typeof real.computePlacement = ({ anchor, size, side }) => ({
  rect: { x: anchor.x, y: anchor.y, width: size.width, height: size.height },
  side,
  flipped: false,
  slid: false,
  resized: false,
});

export const DevtoolsShell: typeof real.DevtoolsShell = nil;
export const Popover: typeof real.Popover = nil;
export const CommandPalette: typeof real.CommandPalette = nil;
export const filterCommands: typeof real.filterCommands = () => [];
// Their signatures promise an element; React takes null as well
const blank = nil as unknown as () => never;
export const TrayBar: typeof real.TrayBar = blank;
export const TabStrip: typeof real.TabStrip = blank;
export const VirtualList: typeof real.VirtualList = blank;
export const Word: typeof real.Word = blank;
export const Lamp: typeof real.Lamp = blank;

export const useClickOutside: typeof real.useClickOutside = nothing;
export const useEscape: typeof real.useEscape = nothing;
export const useShortcut: typeof real.useShortcut = nothing;
export const useLogsSelection: typeof real.useLogsSelection = nothing;
export const usePresence: typeof real.usePresence = (value) => [value, false];
export const useLongPress: typeof real.useLongPress = () => ({
  onPointerDown: nothing,
  onPointerMove: nothing,
  onPointerUp: nothing,
  onPointerCancel: nothing,
  onPointerLeave: nothing,
  onClickCapture: nothing,
  onKeyDown: nothing,
});
export const useCopyProgression: typeof real.useCopyProgression = () => ({
  state: 0,
  progress: 0,
  nextLabel: "",
  hoverText: () => "",
  selectItems: () => [],
  advance: nothing,
  reset: nothing,
});
export const useReadout: typeof real.useReadout = () => ({
  readout: { kind: "live", items: [] },
  hover: nothing,
  hoverProps: () => ({ onPointerEnter: nothing, onPointerLeave: nothing, onFocus: nothing, onBlur: nothing }),
  notify: nothing,
  dismiss: nothing,
});
export const useScrollFollowing: typeof real.useScrollFollowing = () => ({
  isFollowing: true,
  snapshot: null,
  onScroll: nothing,
  returnToFollowing: nothing,
  unpin: nothing,
});
export const useSmartClear: typeof real.useSmartClear = () => ({ handleClear: () => "cleared", confirming: false });
