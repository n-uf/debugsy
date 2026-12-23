/** `@n-uf/debugsy/noop/panel`: the names of `@n-uf/debugsy/panel` with nothing behind them. */
import type * as real from "./panel";

export const DebugsyPanel: typeof real.DebugsyPanel = () => null;
export const mountDebugsyPanel: typeof real.mountDebugsyPanel = () => () => {};
