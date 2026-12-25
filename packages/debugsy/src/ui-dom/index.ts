/** The kit without React: a shadow root with its styles and keys, where floating boxes go, and the agent's pill. */
export {
  type AgentPill,
  type AgentPillMode,
  type AgentPillOptions,
  type AgentPillState,
  mountHeadlessAgentPill,
} from "./agent-pill";
export { mountShadowHost, type ShadowHost, type ShadowHostOptions } from "./host";
export {
  type Align,
  type Axis,
  axisOf,
  clampToViewport,
  computePlacement,
  type PlacementInput,
  type PlacementResult,
  type Rect,
  type Side,
  type Size,
} from "./rect";
export {
  createShortcutController,
  DEFAULT_TOGGLE,
  isEditable,
  matchesShortcut,
  PALETTE_SHORTCUT,
  type ShortcutController,
  shortcutLabel,
  type ShortcutSpec,
} from "./shortcuts";
export { HOST_CSS, UI_CSS } from "./styles";
export { THEME_NAMES, type UiTheme } from "./themes";
