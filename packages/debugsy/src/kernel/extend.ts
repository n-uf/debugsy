/** What extensions build on: state of their own, more secrets to redact, and events of their own kinds */
import { asText, defineModule, dsy } from "./api";
import { guard } from "./env";
import { currentStore, STORE_KEY } from "./page";
import { own } from "./read";
import { cleanText, snapshot } from "./snapshot";
import { emit, fit, isEnabled, LEVELS, touch, type EventInput } from "./store";
import type { DebugsyInstance, DebugsyKernel, DebugsyStore, LogLevel, SliceDef, SliceHandle, StoredSlice } from "./types";

/** The store behind an instance, or the one `dsy` works on */
const storeOf = (debugsy?: DebugsyInstance): DebugsyStore =>
  (debugsy as { [STORE_KEY]?: () => DebugsyStore } | undefined)?.[STORE_KEY]?.() ?? currentStore();

/** Adds an entry. The call it returns takes out that one only, not one that has replaced it since. */
function register<T>(map: Map<string, T>, key: string, value: T): () => void {
  map.set(key, value);
  return () => {
    if (map.get(key) === value) map.delete(key);
  };
}

/** Names a piece of state in the store. By a string id, so every copy of the extension finds the same one. */
export function defineSlice<T>(def: SliceDef<T>): SliceHandle<T> {
  const { id, maxBytes = 65_536, onClear, onEmergencyStop } = def;
  const at = (debugsy?: DebugsyInstance): StoredSlice => {
    const s = storeOf(debugsy);
    const slices = (s.slices ??= new Map());
    let slice = slices.get(id);
    if (!slice) {
      // What isn't a size (NaN, a negative) must not widen the ring's own limit
      slice = { state: def.init(), maxBytes: maxBytes > 0 ? maxBytes : 0, onClear, onEmergencyStop };
      slices.set(id, slice);
      fit(s);
      touch(s);
    }
    return slice;
  };
  return {
    get: (debugsy) => at(debugsy).state as T,
    reset: (debugsy) => void (at(debugsy).state = def.init()),
  };
}

export const addRedactor: DebugsyKernel["addRedactor"] = (redactor) => {
  const s = currentStore();
  const customRedactors = (s.customRedactors ??= new Map());
  s.config = { ...s.config, customRedactors };
  return register(customRedactors, redactor.id, redactor);
};

export const registerEventKind: DebugsyKernel["registerEventKind"] = (schema) =>
  register((currentStore().customEventSchemas ??= new Map()), schema.kind, schema);

export const emitCustomEvent: DebugsyKernel["emitCustomEvent"] = (kind, payload) =>
  void guard(() => {
    const s = currentStore();
    const point = own(payload, "point");
    if (!kind.startsWith("ext:") || typeof point !== "string" || !isEnabled(s, point)) return;
    const event: Record<string, unknown> = {};
    for (const key of Object.keys(payload)) {
      const value = own(payload, key);
      // What every event has is text, whatever was passed: a value may leave only as a snapshot. The rest of an
      // event's head isn't the caller's to say.
      if (/^(point|level|message|traceId|spanId)$/.test(key)) event[key] = asText(value);
      else if (key === "tags") event.tags = Array.isArray(value) ? value.map(asText) : undefined;
      else if (!/^(seq|ts|monoMs|kind)$/.test(key)) event[cleanText(key, s.config)] = snapshot(value, s.config, key);
    }
    if (!LEVELS.includes(event.level as LogLevel)) event.level = "info";
    emit(s, { message: kind, ...event, kind } as unknown as EventInput);
  });

const use: DebugsyKernel["use"] = (plugin) => {
  const undo: (void | (() => void))[] = [];
  const tracked =
    <A extends unknown[]>(add: (...args: A) => () => void) =>
    (...args: A): (() => void) => {
      const remove = add(...args);
      undo.push(remove);
      return remove;
    };
  void guard(() =>
    undo.push(
      plugin.setup({
        ...getKernel(),
        addRedactor: tracked(addRedactor),
        registerEventKind: tracked(registerEventKind),
        use: tracked(use),
      }),
    ),
  );
  return () => undo.splice(0).forEach((remove) => void guard(() => remove?.()));
};

export const getKernel = (): DebugsyKernel => ({
  schemaVersion: 2,
  dsy,
  defineModule,
  defineSlice,
  addRedactor,
  registerEventKind,
  emitCustomEvent,
  use,
});

/** Installs a plugin. Returns the call that removes it. */
export const usePlugin: DebugsyKernel["use"] = use;
