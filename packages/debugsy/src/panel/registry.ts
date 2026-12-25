/**
 * What the panel is made of. Its own parts and an app's come the same way: a few words that are there from the start,
 * and the rest behind `load()`, fetched when it is first needed. `./part` shows them.
 */
import type { DebugsyPanelPlugin, DebugsyPanelPluginMeta, LoadedPanelPlugin } from "./types";

export const definePlugin = (meta: DebugsyPanelPluginMeta, load: () => Promise<LoadedPanelPlugin>): DebugsyPanelPlugin => ({ ...meta, load });

// =============================================================================
// Those for every panel
// =============================================================================

export const registered = /* @__PURE__ */ new Map<string, DebugsyPanelPlugin>();
const listeners = /* @__PURE__ */ new Set<() => void>();
const tell = (): void => listeners.forEach((listener) => listener());

export function onRegister(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The same `id` again takes the place of the first. Returns the call that takes this one out. */
export function addPlugin(plugin: DebugsyPanelPlugin): () => void {
  registered.set(plugin.id, plugin);
  tell();
  return () => {
    if (registered.get(plugin.id) === plugin && registered.delete(plugin.id)) tell();
  };
}

// =============================================================================
// Fetching
// =============================================================================

interface Fetched {
  readonly promise: Promise<LoadedPanelPlugin>;
  loaded?: LoadedPanelPlugin;
}

/** By the plugin itself, for as long as the page lives: a panel that is mounted again has everything at once */
const fetched = /* @__PURE__ */ new WeakMap<DebugsyPanelPlugin, Fetched>();

export const loadedPlugin = (plugin: DebugsyPanelPlugin): LoadedPanelPlugin | undefined => fetched.get(plugin)?.loaded;

/** One request however many ask. After a failure the next call tries again. */
export function fetchPlugin(plugin: DebugsyPanelPlugin): Promise<LoadedPanelPlugin> {
  let entry = fetched.get(plugin);
  if (!entry) {
    // A `load` that throws at once fails like one that rejects
    const made: Fetched = { promise: new Promise((resolve) => resolve(plugin.load())) };
    made.promise.then(
      (loaded) => (made.loaded = loaded),
      () => fetched.delete(plugin),
    );
    fetched.set(plugin, (entry = made));
  }
  return entry.promise;
}
