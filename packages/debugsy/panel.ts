"use client";

/**
 * `@n-uf/debugsy/panel`. The types are final; the panel itself isn't here yet, and until it is `<DebugsyPanel />`
 * renders nothing.
 */
import type { FC } from "react";
import type { DebugsyPanelProps } from "./src/panel/types";

export type { DebugsyDock, DebugsyPanelProps, DebugsyTheme, ShortcutSpec } from "./src/panel/types";

export const DebugsyPanel: FC<DebugsyPanelProps> = () => null;

/** Mounts the panel in a React root of its own. Returns the call that takes it down. */
export const mountDebugsyPanel = (_props?: DebugsyPanelProps): (() => void) => () => {};
