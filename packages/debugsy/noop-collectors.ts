/** `@n-uf/debugsy/noop/collectors`: the names of `@n-uf/debugsy/collectors` with nothing behind them. */
import type * as real from "./collectors";

const nothing = (): void => {};
const stop = () => nothing;
const adapter = { name: "", subscribe: stop, getSnapshot: nothing };

export const breadcrumbsCollector: typeof real.breadcrumbsCollector = stop;
export const longTasksCollector: typeof real.longTasksCollector = stop;
export const resourceTimingCollector: typeof real.resourceTimingCollector = stop;
/** The app's own `fetch`, as it came */
export const wrapFetch: typeof real.wrapFetch = (fetchFn) => fetchFn;
export const zustandAdapter = (() => adapter) as unknown as typeof real.zustandAdapter;
export const tanStackQueryAdapter = (() => adapter) as unknown as typeof real.tanStackQueryAdapter;
