/**
 * `@n-uf/debugsy/node`: a log of its own for one request.
 *
 * Outside a scope a server keeps no events, because the log would be shared by every request. Inside one, `dsy`, the
 * module handles and everything else in `@n-uf/debugsy` work on the scope's log, across `await` too.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createApi } from "./src/core/api";
import { createStore } from "./src/core/store";
import type { DebugsyConfig, DebugsyInstance, DebugsyStore } from "./src/core/types";

/**
 * On `globalThis`, from the first scope on, because bundlers give a server several copies of a module. It holds no
 * event: each log is reachable from its own scope only.
 */
const SCOPE_KEY = Symbol.for("@n-uf/debugsy.scope.v2");
const globals = globalThis as { [SCOPE_KEY]?: AsyncLocalStorage<DebugsyStore> };

/** Runs `fn` with a log of its own, every point on, and returns what it returns */
export function runWithDebugsyScope<T>(fn: (debugsy: DebugsyInstance) => T, config?: DebugsyConfig): T {
  const store = createStore(config);
  const scopes = (globals[SCOPE_KEY] ??= new AsyncLocalStorage<DebugsyStore>());
  return scopes.run(store, () => fn(createApi(() => store)));
}
