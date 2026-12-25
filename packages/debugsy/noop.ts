/**
 * `@n-uf/debugsy/noop`: the core's names with nothing behind them. The bundler plugins put it in the core's place in
 * a production build with `prodMode: "strip"`. The app's own code still runs: `trace` calls its function.
 */
import type {
  DebugsyGlobal,
  DebugsyInstance,
  DebugSpan,
  DebugsyTrace,
  ModuleDef,
  ModuleHandle,
  PointDef,
  PointHandle,
  PointId,
  SliceDef,
  SliceHandle,
} from "./src/kernel/types";

const nothing = (): void => {};
const off = (): boolean => false;
const stop = () => nothing;

const empty: DebugsyTrace = {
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
};

const logs = { debug: nothing, info: nothing, success: nothing, warn: nothing, error: nothing, critical: nothing };

const makeSpan = (point: PointId, name: string): DebugSpan => {
  const span: DebugSpan = {
    ...logs,
    traceId: "",
    spanId: "",
    point,
    name,
    annotate: nothing,
    child: (childName) => makeSpan(point, childName),
    end: nothing,
    [Symbol.dispose]: nothing,
  };
  return span;
};

const makeHandle = (id: PointId): PointHandle => ({
  ...logs,
  id,
  isEnabled: off,
  lazy: nothing,
  span: (name) => makeSpan(id, name),
  trace: (name, fn) => fn(makeSpan(id, name)),
});

export const defineModule = /*#__PURE__*/ (<const TPoints extends Record<string, PointDef>>(
  id: string,
  def: ModuleDef<TPoints>,
): ModuleHandle<TPoints> => {
  const points = Object.fromEntries(
    Object.keys(def.points).map((name): [string, PointHandle] => [name, makeHandle(`${id}:${name}`)]),
  );
  return { ...points, id, points } as unknown as ModuleHandle<TPoints>;
}) satisfies DebugsyInstance["defineModule"];

export const dsy: DebugsyGlobal = {
  log: nothing,
  mark: () => ({ markId: "", seq: 0 }),
  enable: nothing,
  disable: nothing,
  isEnabled: off,
  clear: nothing,
  setConsole: nothing,
  emergencyStop: nothing,
  getSnapshot: () => empty,
  subscribe: stop,
};

export const configureDebugsy: typeof import("./index").configureDebugsy = nothing;
export const addCollector: typeof import("./index").addCollector = stop;
export const attachStore: typeof import("./index").attachStore = stop;
export const exposeConsole: typeof import("./index").exposeConsole = nothing;
export const exportTrace: typeof import("./index").exportTrace = () => "";
export const parseTrace: typeof import("./index").parseTrace = () => empty;
export const computeChangeVerdict: typeof import("./index").computeChangeVerdict = () => null;
export const snapshotValue: typeof import("./index").snapshotValue = () => null;
/** Nothing here can tell a secret, so nothing passes */
export const redactString: typeof import("./index").redactString = () => "[REDACTED]";

export const createDebugsy: typeof import("./index").createDebugsy = () => ({
  ...dsy,
  configure: nothing,
  defineModule,
  addCollector: stop,
  attachStore: stop,
  exportTrace,
});

/** A slice still has its state, one per instance: the extension that defined it reads it */
export const defineSlice: typeof import("./index").defineSlice = <T>(def: SliceDef<T>): SliceHandle<T> => {
  const states = new WeakMap<object, { state: T }>();
  return {
    get(debugsy = dsy as DebugsyInstance) {
      const made = states.get(debugsy) ?? { state: def.init() };
      states.set(debugsy, made);
      return made.state;
    },
    reset: (debugsy = dsy as DebugsyInstance) => void states.delete(debugsy),
  };
};
export const addRedactor: typeof import("./index").addRedactor = stop;
export const registerEventKind: typeof import("./index").registerEventKind = stop;
export const emitCustomEvent: typeof import("./index").emitCustomEvent = nothing;
/** A plugin isn't set up at all */
export const usePlugin: typeof import("./index").usePlugin = stop;
export const getKernel: typeof import("./index").getKernel = () => ({
  schemaVersion: 2,
  dsy,
  defineModule,
  defineSlice,
  addRedactor,
  registerEventKind,
  emitCustomEvent,
  use: stop,
});
