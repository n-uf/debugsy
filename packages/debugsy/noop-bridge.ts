/** `@n-uf/debugsy/noop/bridge`: the names of `@n-uf/debugsy/bridge` with nothing behind them. */
import type * as real from "./bridge";

export type * from "./bridge";

export const registerAgentNamespace: typeof real.registerAgentNamespace = () => ({ update() {}, unregister() {} });
export const getPageAgentBridge: typeof real.getPageAgentBridge = () => null;
