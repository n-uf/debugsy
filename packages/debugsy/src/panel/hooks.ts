import { createContext, useContext, useSyncExternalStore } from "react";
import type { PanelModel, PanelView } from "./model";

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
