"use client";

/**
 * `@n-uf/debugsy/ui`: a UI kit for devtools in React, in a shadow root of its own. It knows nothing of debugsy's log.
 * `@n-uf/debugsy/ui/dom` is the part of it that needs no React; its names are here too.
 */
// One by one: Next.js takes no `export *` in a client entry
export {
  axisOf,
  clampToViewport,
  CommandPalette,
  computePlacement,
  createShortcutController,
  DEFAULT_TOGGLE,
  DevtoolsShell,
  filterCommands,
  HOST_CSS,
  isEditable,
  Lamp,
  matchesShortcut,
  mountHeadlessAgentPill,
  mountShadowHost,
  PALETTE_SHORTCUT,
  Popover,
  shortcutLabel,
  TabStrip,
  THEME_NAMES,
  TrayBar,
  UI_CSS,
  useClickOutside,
  useCopyProgression,
  useEscape,
  useLogsSelection,
  useLongPress,
  usePresence,
  useReadout,
  useScrollFollowing,
  useShortcut,
  useSmartClear,
  VirtualList,
  Word,
} from "./src/ui-react";
export type * from "./src/ui-react";
