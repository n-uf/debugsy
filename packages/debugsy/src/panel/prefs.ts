/**
 * The reader's choices about the panel's own shape, kept in localStorage beside the points: in development only, and
 * not where the app has turned persistence off. `./actions` writes them.
 */
import { revealsValues } from "../kernel/env";
import { currentStore } from "../kernel/page";
import type { DebugsyModuleNavStyle, DebugsyPanelEdge } from "./types";

export const MODULE_NAV_STYLES: readonly DebugsyModuleNavStyle[] = ["capsule", "popover", "strip"];
export const PANEL_EDGES: readonly DebugsyPanelEdge[] = ["bottom", "right", "left", "top"];

export interface PanelPrefs {
  readonly moduleNav?: DebugsyModuleNavStyle;
  readonly edge?: DebugsyPanelEdge;
}

/** Null where nothing may be kept */
export function storageKey(): string | null {
  const { persistKey } = currentStore().config;
  return revealsValues() && persistKey !== false ? `${persistKey || "debugsy:v2"}:panel` : null;
}

const oneOf = <T>(value: unknown, allowed: readonly T[]): T | undefined => allowed.find((option) => option === value);

function read(): PanelPrefs {
  const key = storageKey();
  if (!key) return {};
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Record<string, unknown> | null;
    return { moduleNav: oneOf(saved?.moduleNav, MODULE_NAV_STYLES), edge: oneOf(saved?.edge, PANEL_EDGES) };
  } catch {
    return {}; // no storage, or something else's text under this key
  }
}

export const readPrefs: typeof read = process.env.NODE_ENV === "production" ? () => ({}) : read;
