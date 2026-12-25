/** `@n-uf/debugsy/noop/panel`: the names of `@n-uf/debugsy/panel` with nothing behind them. */
import type * as real from "./panel";

export const DebugsyPanel: typeof real.DebugsyPanel = () => null;

/**
 * One function for three: it returns itself, which can be called where the panel or a plugin is taken out, and is a
 * plugin to whoever hands it on. All four names have to fit into 100 bytes gzip, and 79 of those are the names.
 */
const nothing: typeof real.mountDebugsyPanel & typeof real.registerPanelPlugin & typeof real.lazyPanelPlugin = () => nothing as never;

export { nothing as lazyPanelPlugin, nothing as mountDebugsyPanel, nothing as registerPanelPlugin };
