/** `@n-uf/debugsy/noop/react`: the names of `@n-uf/debugsy/react` with nothing behind them. */
import type * as real from "./react";
import type { DebugsyGlobal } from "./src/core/types";

const nothing = (): void => {};
const nil = (): null => null;
const tracker = { highlightRef: nothing };
/** Written out here too: this file loads no other */
const silent: DebugsyGlobal = {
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
  subscribe: () => nothing,
};

export const useWhyRendered: typeof real.useWhyRendered = nothing;
export const useRenderTracker: typeof real.useRenderTracker = () => tracker;
export const useDebugsy: typeof real.useDebugsy = () => silent;
/** Its children, which is all a component without an element of its own has to return */
export const DebugsyProfiler = (({ children }) => children) as typeof real.DebugsyProfiler;
/** Without a handler of the app's, the option stays undefined and React does what it does by itself */
export const createReactErrorHandlers = ((delegate) => ({ ...delegate })) as typeof real.createReactErrorHandlers;
export const captureBoundaryError: typeof real.captureBoundaryError = nothing;
export const captureReactWarnings: typeof real.captureReactWarnings = nothing;
export const highlightRenders: typeof real.highlightRenders = nothing;
export const installEarlyReactHook: typeof real.installEarlyReactHook = () => false;
export const inspectFiberComponent: typeof real.inspectFiberComponent = nil;
export const discoverReactRoots: typeof real.discoverReactRoots = () => [];
