"use client";

/**
 * `@n-uf/debugsy/panel/live`: the panel in every build, for a staging site, an internal tool or a demo. Whoever opens
 * the page can open it. In production the values it shows are hidden, as they are everywhere.
 *
 * What is imported here is the shell: a tray and what is needed to fetch the rest. Its parts come when they first show.
 */
export type {
  DebugsyDock,
  DebugsyExtraAction,
  DebugsyModuleNavStyle,
  DebugsyPanelEdge,
  DebugsyPanelMode,
  DebugsyPanelPlugin,
  DebugsyPanelPluginMeta,
  DebugsyPanelProps,
  DebugsyTheme,
  LoadedPanelPlugin,
  PanelCommand,
  PanelCopyFormatter,
  PanelPluginContext,
  PanelTabSpec,
  PanelTrayAction,
  ShortcutSpec,
} from "./src/panel/types";
export { LivePanel as DebugsyPanel, mountPanel as mountDebugsyPanel } from "./src/panel/mount";
export { addPlugin as registerPanelPlugin, definePlugin as lazyPanelPlugin } from "./src/panel/registry";
