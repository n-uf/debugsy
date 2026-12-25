/** Logs of their own */
import { createGlobal, defineModuleIn } from "../kernel/api";
import { currentStore, STORE_KEY } from "../kernel/page";
import { createStore, runtimeSnapshot } from "../kernel/store";
import type { DebugsyConfig, DebugsyInstance, DebugsyStore } from "../kernel/types";
import { follow } from "./attach-store";
import { collect } from "./collectors";
import { configure } from "./configure";

/** Every method works on the store `get` names at that moment */
export const createApi = (get: () => DebugsyStore): DebugsyInstance =>
  ({
    ...createGlobal(get),
    configure: (config) => configure(get(), config),
    defineModule: (id, def) => defineModuleIn(get, id, def),
    addCollector: (collector) => collect(get(), collector),
    attachStore: (adapter) => follow(get, adapter),
    exportTrace: () => JSON.stringify(runtimeSnapshot(get())),
    /** Where a slice looks for the store it belongs to */
    [STORE_KEY]: get,
  }) as DebugsyInstance;

/** Works on the page's store, or on the request's in a server scope */
export const api: DebugsyInstance = /*#__PURE__*/ createApi(currentStore);

/** An instance with a log of its own and every point on, for a test or one server request */
export function createDebugsy(config?: DebugsyConfig): DebugsyInstance {
  const store = createStore(config);
  return createApi(() => store);
}
