"use client";

/**
 * `@n-uf/debugsy/panel`: the panel, for development. In a production build it renders nothing and none of its code is
 * kept; `@n-uf/debugsy/panel/live` is the one that stays.
 */
import type { FC } from "react";
import { LivePanel, mountPanel } from "./src/panel/mount";
import type { DebugsyPanelProps } from "./src/panel/types";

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

/** Shows the panel for as long as it's mounted, and past a crash of the app around it. Alt+Shift+D opens its tray. */
export const DebugsyPanel: FC<DebugsyPanelProps> = process.env.NODE_ENV === "production" ? () => null : LivePanel;

/** Mounts the panel in a React root of its own. Returns the call that takes it down. */
export const mountDebugsyPanel: (props?: DebugsyPanelProps) => () => void =
  process.env.NODE_ENV === "production" ? () => () => {} : mountPanel;
