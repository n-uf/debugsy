/**
 * `@n-uf/debugsy/noop/core`: the names of `@n-uf/debugsy/core` with nothing behind them. The app's own code still
 * runs: `trace` calls its function, and a slice has its state. Written out here too, although `noop.ts` has the same:
 * this file loads no other.
 */
import type * as real from "./core";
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

const makeSpan = (point: PointId, name: string): DebugSpan => ({
  ...logs,
  traceId: "",
  spanId: "",
  point,
  name,
  annotate: nothing,
  child: (childName) => makeSpan(point, childName),
  end: nothing,
  [Symbol.dispose]: nothing,
});

const makeHandle = (id: PointId): PointHandle => ({
  ...logs,
  id,
  isEnabled: off,
  lazy: nothing,
  span: (name) => makeSpan(id, name),
  trace: (name, fn) => fn(makeSpan(id, name)),
});

export const defineModule: typeof real.defineModule = <const TPoints extends Record<string, PointDef>>(
  id: string,
  def: ModuleDef<TPoints>,
): ModuleHandle<TPoints> => {
  const points = Object.fromEntries(
    Object.keys(def.points).map((name): [string, PointHandle] => [name, makeHandle(`${id}:${name}`)]),
  );
  return { ...points, id, points } as unknown as ModuleHandle<TPoints>;
};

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

/** A slice still has its state, one per instance: the extension that defined it reads it */
export const defineSlice: typeof real.defineSlice = <T>(def: SliceDef<T>): SliceHandle<T> => {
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
export const addRedactor: typeof real.addRedactor = stop;
export const registerEventKind: typeof real.registerEventKind = stop;
export const emitCustomEvent: typeof real.emitCustomEvent = nothing;
/** A plugin isn't set up at all */
export const usePlugin: typeof real.usePlugin = stop;
export const getKernel: typeof real.getKernel = () => ({
  schemaVersion: 2,
  dsy,
  defineModule,
  defineSlice,
  addRedactor,
  registerEventKind,
  emitCustomEvent,
  use: stop,
});
