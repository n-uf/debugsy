/**
 * The reader's choices about the panel's own shape, kept in localStorage beside the points: in development only, and
 * not where the app has turned persistence off.
 */
import { revealsValues } from "../core/env";
import { currentStore } from "../core/store";
import type { DebugsyModuleNavStyle, DebugsyPanelEdge } from "./types";

export const MODULE_NAV_STYLES: readonly DebugsyModuleNavStyle[] = ["capsule", "popover", "strip"];
export const PANEL_EDGES: readonly DebugsyPanelEdge[] = ["bottom", "right", "left", "top"];

export interface PanelPrefs {
  readonly moduleNav?: DebugsyModuleNavStyle;
  readonly edge?: DebugsyPanelEdge;
}

/** Null where nothing may be kept */
function storageKey(): string | null {
  const { persistKey } = currentStore().config;
  return revealsValues() && persistKey !== false ? `${persistKey || "debugsy:v2"}:panel` : null;
}

const oneOf = <T>(value: unknown, allowed: readonly T[]): T | undefined => allowed.find((option) => option === value);

export function readPrefs(): PanelPrefs {
  const key = storageKey();
  if (!key) return {};
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Record<string, unknown> | null;
    return { moduleNav: oneOf(saved?.moduleNav, MODULE_NAV_STYLES), edge: oneOf(saved?.edge, PANEL_EDGES) };
  } catch {
    return {}; // no storage, or something else's text under this key
  }
}

/** Adds to what's kept: a choice never made stays the app's default */
export function writePrefs(patch: PanelPrefs): void {
  const key = storageKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify({ ...readPrefs(), ...patch }));
  } catch {
    // full or forbidden: the choice lasts as long as the panel
  }
}
