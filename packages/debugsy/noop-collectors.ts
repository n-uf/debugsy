/** `@n-uf/debugsy/noop/collectors`: the names of `@n-uf/debugsy/collectors` with nothing behind them. */
import type * as real from "./collectors";

const nothing = (): void => {};
const stop = () => nothing;
const adapter = { name: "", subscribe: stop, getSnapshot: nothing };

export const breadcrumbsCollector: typeof real.breadcrumbsCollector = stop;
export const longTasksCollector: typeof real.longTasksCollector = stop;
export const resourceTimingCollector: typeof real.resourceTimingCollector = stop;
export const hydrationCollector: typeof real.hydrationCollector = stop;
export const createBatchSink: typeof real.createBatchSink = () => ({ flush: () => Promise.resolve(), dispose: nothing });
/** The app's own `fetch`, as it came */
export const wrapFetch: typeof real.wrapFetch = (fetchFn) => fetchFn;
export const captureHealthSnapshot: typeof real.captureHealthSnapshot = () => ({
  timestamp: "",
  uptimeMs: 0,
  debugsy: { activePoints: 0, eventCount: 0, evictedCount: 0, errorCount: 0, renderCount: 0, stopped: false },
});
export const createDebugsyCli: typeof real.createDebugsyCli = () => ({
  help: nothing,
  status: {
    summary: () => ({ stopped: false, console: false, points: [], events: 0, evicted: 0 }),
    points: () => [],
    logs: () => [],
  },
  deps: {
    on: nothing,
    off: nothing,
    quiet: nothing,
    normal: nothing,
    verbose: nothing,
    all: nothing,
    functionsOnly: nothing,
    objectsOnly: nothing,
    unstableOnly: nothing,
    reset: nothing,
  },
  health: () => captureHealthSnapshot(),
  stop: nothing,
  resume: nothing,
});
/** Nothing is put on the page. The methods of `dsy` are written out here too: this file loads no other */
export const installDebugsyCli: typeof real.installDebugsyCli = () => ({
  ...createDebugsyCli(),
  log: nothing,
  mark: () => ({ markId: "", seq: 0 }),
  enable: nothing,
  disable: nothing,
  isEnabled: () => false,
  clear: nothing,
  setConsole: nothing,
  emergencyStop: nothing,
  getSnapshot: () => ({
    schemaVersion: 2,
    bootEpoch: "",
    tabId: "",
    revision: 0,
    nextSeq: 1,
    oldestSeq: 1,
    evictedCount: 0,
    clearedBeforeSeq: 0,
    droppedCount: 0,
    events: [],
    modules: {},
    activation: { mode: "selective", patterns: [], excluded: [] },
  }),
  subscribe: stop,
});
export const zustandAdapter = (() => adapter) as unknown as typeof real.zustandAdapter;
export const tanStackQueryAdapter = (() => adapter) as unknown as typeof real.tanStackQueryAdapter;
