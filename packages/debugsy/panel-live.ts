"use client";

/**
 * `@n-uf/debugsy/panel/live`: the panel in every build, for a staging site, an internal tool or a demo. Whoever opens
 * the page can open it. In production the values it shows are hidden, as they are everywhere.
 */
export type {
  DebugsyDock,
  DebugsyExtraAction,
  DebugsyModuleNavStyle,
  DebugsyPanelLayout,
  DebugsyPanelMode,
  DebugsyPanelProps,
  DebugsyTheme,
  ShortcutSpec,
} from "./src/panel/types";
export { LivePanel as DebugsyPanel, mountPanel as mountDebugsyPanel } from "./src/panel/mount";
