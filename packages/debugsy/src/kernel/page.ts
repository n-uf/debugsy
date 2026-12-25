/** Which store there is to work on, and the settings a page's store starts from */
import { guard, pointsFromEnv, revealsValues } from "./env";
import { createStore, setEnabled } from "./store";
import type { DebugsyConfig, DebugsyStore, RuntimeSnapshot } from "./types";

export const STORE_KEY = Symbol.for("@n-uf/debugsy.store.v2");
/** Where `@n-uf/debugsy/node` puts its hook, the first time it runs a scope */
const SCOPE_KEY = Symbol.for("@n-uf/debugsy.scope.v2");

/** Says which log the code running now belongs to. An `AsyncLocalStorage` is one. */
export interface ScopeHook {
  getStore(): DebugsyStore | undefined;
}

type Globals = Record<symbol, unknown> & {
  [STORE_KEY]?: DebugsyStore;
  [SCOPE_KEY]?: ScopeHook;
};
const globals = globalThis as unknown as Globals;

/**
 * The hook that finds a request's log, made on first use. On `globalThis`, because bundlers give a server several
 * copies of a module. It holds no event: each log is reachable from its own scope only.
 */
export const scopeHook = <T extends ScopeHook>(make: () => T): T => (globals[SCOPE_KEY] ??= make()) as T;

const resolveScope = (): DebugsyStore | undefined => globals[SCOPE_KEY]?.getStore();

export const isPageStore = (s: DebugsyStore): boolean => s === globals[STORE_KEY];

/** The page's one store, made on first use, never on import. Browsers only. */
export function getOrCreateStore(): DebugsyStore {
  let s = globals[STORE_KEY];
  if (!s) {
    s = globals[STORE_KEY] = createStore();
    // On a page only the built-in points start on; the rest waits for `enable` or `?debug=`
    s.activation.mode = "selective";
    s.activation.patterns.add("system:*");
    s.tabId = s.bootEpoch;
    try {
      // A live site starts from nothing: there, only `configureDebugsy` can ask for the address to be read
      if (process.env.NODE_ENV !== "production") loadPage(s);
    } catch {
      // no `process`, and no bundler that replaced it: a live site as well
    }
  }
  return s;
}

/**
 * What a server's code gets outside `runWithDebugsyScope`: settings, modules and collectors, and never an event,
 * so one request can't see another's. It stays in this module, off `globalThis`.
 */
let serverStore: DebugsyStore | undefined;

export function currentStore(): DebugsyStore {
  return (
    resolveScope() ??
    (typeof window === "undefined" ? (serverStore ??= createStore({}, true)) : getOrCreateStore())
  );
}

// =============================================================================
// Saved settings, the build's environment and the address
// =============================================================================

const TAB_KEY = "debugsy:tab";

/** The agent's side of things */
function readTab(s: DebugsyStore): void {
  s.agent ??= { permission: "off", killed: false };
  if (!revealsValues()) return;
  s.agent.killed = !!sessionStorage.getItem("debugsy:agent-killed");
  s.tabId = sessionStorage.getItem(TAB_KEY) ?? s.tabId;
  sessionStorage.setItem(TAB_KEY, s.tabId);
}

const storageKey = (s: DebugsyStore): string => s.config.persistKey || "debugsy:v2";
const usesStorage = (s: DebugsyStore): boolean => revealsValues() && s.config.persistKey !== false;

/** The page's store only (an instance of your own never touches storage), and never on a live site */
export function saveSettings(s: DebugsyStore): void {
  // Put so that a production bundle drops all of it. First whether values show: that also asks if `process` is there
  if (/*#__PURE__*/ usesStorage(s) && process.env.NODE_ENV !== "production" && isPageStore(s)) {
    void guard(() => {
      const { mode, patterns, excluded } = s.activation;
      const settings = { mode, patterns: [...patterns], excluded: [...excluded], console: s.config.console };
      localStorage.setItem(storageKey(s), JSON.stringify(settings));
    });
  }
}

function readSettings(s: DebugsyStore, config?: DebugsyConfig): void {
  const saved = JSON.parse(localStorage.getItem(storageKey(s)) ?? "null") as
    | (RuntimeSnapshot["activation"] & { console: boolean })
    | null;
  if (!usesStorage(s) || !saved) return;
  s.activation = { mode: saved.mode, patterns: new Set(saved.patterns), excluded: new Set(saved.excluded) };
  s.config = { ...s.config, console: saved.console, ...config };
  s.enabledCache.clear();
}

function enableAll(s: DebugsyStore, patterns: string): void {
  patterns.match(/[^,\s]+/g)?.forEach((pattern) => setEnabled(s, pattern, true));
}

/**
 * Where the page's store starts from: storage, the build's environment, then the address. Each may be blocked. What
 * the app has just set in `config` stands over what was saved.
 */
export function loadPage(s: DebugsyStore, config?: DebugsyConfig): void {
  void guard(() => {
    try {
      if (process.env.NODE_ENV !== "production") {
        void guard(() => readSettings(s, config));
        void guard(() => readTab(s));
        enableAll(s, pointsFromEnv());
      }
    } catch {
      // no `process`: the address still counts
    }
    // Anyone can type an address: a live site listens to it only when told to
    if (revealsValues() || s.config.allowUrlActivationInProduction) {
      enableAll(s, new URLSearchParams(location.search).get("debug") ?? "");
    }
  });
}
