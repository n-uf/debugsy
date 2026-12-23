/** `@n-uf/debugsy/noop/agent`: the names of `@n-uf/debugsy/agent` with nothing behind them. */
import type * as real from "./agent";

export const enableAgent: typeof real.enableAgent = () => () => {};
export const disableAgent: typeof real.disableAgent = () => {};
export const getAgentKernel: typeof real.getAgentKernel = () => null;
