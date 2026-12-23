import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { PanelModel, PanelView } from "./model";
import type { ConcreteTheme } from "./themes";
import type { DebugsyTheme } from "./types";

export const ModelContext = createContext<PanelModel | null>(null);

export function useModel(): PanelModel {
  const model = useContext(ModelContext);
  if (!model) throw new Error("Outside the debugsy panel");
  return model;
}

export function useView(): PanelView {
  const model = useModel();
  return useSyncExternalStore(model.subscribe, model.get);
}

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
  );
}

export function useConcreteTheme(theme: DebugsyTheme): ConcreteTheme {
  const dark = useMedia("(prefers-color-scheme: dark)");
  return theme === "system" ? (dark ? "dark" : "light") : theme;
}

/**
 * Holds on to what is going away until its animation is over. Returns what to show and whether it is leaving;
 * `empty` has nothing to leave.
 */
export function usePresence<T>(value: T, empty: T, ms: number): readonly [shown: T, leaving: boolean] {
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const [shown, setShown] = useState(value);
  if (shown === empty && value !== empty) setShown(value);
  useEffect(() => {
    if (shown === value) return;
    const timer = setTimeout(() => setShown(value), still ? 0 : ms);
    return () => clearTimeout(timer);
  }, [shown, value, still, ms]);
  return [shown, shown !== value];
}
