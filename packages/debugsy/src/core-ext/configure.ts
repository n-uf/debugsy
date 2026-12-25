import { currentStore, isPageStore, loadPage } from "../kernel/page";
import { fit, touch } from "../kernel/store";
import type { DebugsyConfig, DebugsyInstance, DebugsyStore } from "../kernel/types";

export { loadPage } from "../kernel/page";

/** Changes the given settings of a store. The ring is fitted to its new limits. */
export function configure(s: DebugsyStore, config: DebugsyConfig): void {
  s.config = { ...s.config, ...config };
  fit(s);
  // Both name a place to read from
  if ((config.allowUrlActivationInProduction || config.persistKey) && isPageStore(s)) loadPage(s, config);
  touch(s);
}

/** Changes the given settings and leaves the others */
export const configureDebugsy: DebugsyInstance["configure"] = (config) => configure(currentStore(), config);
