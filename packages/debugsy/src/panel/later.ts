import type { PanelModel } from "./model";

/** Runs something that has to be fetched first, and says so in the tray where it can't be */
export const later = <T,>(model: PanelModel, load: () => Promise<T>, run: (loaded: T) => unknown): void =>
  void load().then(run, () => model.note("That part of the panel couldn't be loaded", { tone: "warn" }));
