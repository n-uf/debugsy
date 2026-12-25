"use client";

/**
 * `@n-uf/debugsy/panel`: the panel, for development. In a production build it renders nothing and none of its code is
 * kept; `@n-uf/debugsy/panel/live` is the one that stays.
 */
import type { FC } from "react";
import { LivePanel, mountPanel } from "./src/panel/mount";
import { addPlugin, definePlugin } from "./src/panel/registry";
import type { DebugsyPanelPlugin, DebugsyPanelPluginMeta, DebugsyPanelProps, LoadedPanelPlugin } from "./src/panel/types";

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

/** Shows the panel for as long as it's mounted, and past a crash of the app around it. Alt+Shift+D opens its tray. */
export const DebugsyPanel: FC<DebugsyPanelProps> = process.env.NODE_ENV === "production" ? () => null : LivePanel;

/** Mounts the panel in a React root of its own. Returns the call that takes it down. */
export const mountDebugsyPanel: (props?: DebugsyPanelProps) => () => void =
  process.env.NODE_ENV === "production" ? () => () => {} : mountPanel;

/**
 * A plugin for the panel: `meta` is what it shows from the start (tabs, tray words, commands), and `load` fetches the
 * rest when it is first needed, as `() => import("./my-plugin")` does. The module exports what `LoadedPanelPlugin` has.
 */
export const lazyPanelPlugin: (meta: DebugsyPanelPluginMeta, load: () => Promise<LoadedPanelPlugin>) => DebugsyPanelPlugin =
  process.env.NODE_ENV === "production" ? (meta, load) => ({ ...meta, load }) : definePlugin;

/** Adds a plugin to every panel of the page, before or after it is mounted. Returns the call that takes it out. */
export const registerPanelPlugin: (plugin: DebugsyPanelPlugin) => () => void =
  process.env.NODE_ENV === "production" ? () => () => {} : addPlugin;
