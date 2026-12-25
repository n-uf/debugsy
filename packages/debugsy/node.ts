/**
 * `@n-uf/debugsy/node`: a log of its own for one request.
 *
 * Outside a scope a server keeps no events, because the log would be shared by every request. Inside one, `dsy`, the
 * module handles and everything else in `@n-uf/debugsy` work on the scope's log, across `await` too.
 *
 * What `addRedactor` and `registerEventKind` add as the server starts, outside any scope, holds in every scope that
 * begins after it. Added inside a scope it holds in that one alone.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createApi } from "./src/core-ext/instance";
import { inheritDefaults, scopeHook } from "./src/kernel/page";
import { createStore } from "./src/kernel/store";
import type { DebugsyConfig, DebugsyInstance, DebugsyStore } from "./src/kernel/types";

/** Runs `fn` with a log of its own, every point on, and returns what it returns */
export function runWithDebugsyScope<T>(fn: (debugsy: DebugsyInstance) => T, config?: DebugsyConfig): T {
  const store = createStore(config);
  inheritDefaults(store);
  // The kernel asks the hook for its store before it falls back on the server's own
  const scopes = scopeHook(() => new AsyncLocalStorage<DebugsyStore>());
  return scopes.run(store, () => fn(createApi(() => store)));
}
