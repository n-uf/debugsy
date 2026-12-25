/** What extensions build on: state of their own, more secrets to redact, and events of their own kinds */
import { asText, defineModule, dsy } from "./api";
import { guard } from "./env";
import { type Additions, currentStore, dropEmptyDefaults, serverDefaults, STORE_KEY } from "./page";
import { own } from "./read";
import { cleanText, snapshot } from "./snapshot";
import { each, emit, fit, isEnabled, LEVELS, touch, type EventInput } from "./store";
import type { DebugsyInstance, DebugsyKernel, DebugsyStore, LogLevel, SliceDef, SliceHandle, StoredSlice } from "./types";

/** The store behind an instance, or the one `dsy` works on */
const storeOf = (debugsy?: DebugsyInstance): DebugsyStore =>
  (debugsy as { [STORE_KEY]?: () => DebugsyStore } | undefined)?.[STORE_KEY]?.() ?? currentStore();

/**
 * Adds an entry to the current store. The call it returns takes out that one only, not one that has replaced it since.
 * On a server outside any request the store has the defaults' own map, which every later request starts from.
 */
function register(field: keyof Additions, key: string, value: unknown): () => void {
  const s = currentStore();
  const map = (((s.stateless ? serverDefaults() : s)[field] as unknown) ??= new Map()) as Map<string, never>;
  map.set(key, value as never);
  s[field] = map;
  // Whoever redacts goes by the settings
  s.config = { ...s.config, customRedactors: s.customRedactors };
  return () => {
    if (map.get(key) === value) map.delete(key);
    if (s.stateless) dropEmptyDefaults();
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
      slice = { state: def.init(), maxBytes, onClear, onEmergencyStop };
      slices.set(id, slice);
      fit(s);
      touch(s);
    }
    return slice;
  };
  return {
    get: (debugsy) => at(debugsy).state as T,
    reset(debugsy) {
      // Made anew, so that `init` runs once whether or not there was one
      storeOf(debugsy).slices?.delete(id);
      at(debugsy);
    },
  };
}

export const addRedactor: DebugsyKernel["addRedactor"] = (redactor) => register("customRedactors", redactor.id, redactor);

/** Whatever the types say: this runs as the app starts, where a throw would stop it */
const isExtKind = (kind: unknown): boolean => typeof kind === "string" && kind.length > 4 && kind.startsWith("ext:");

/** Of another name than `ext:…` it is none of an extension's business, and nothing happens */
export const registerEventKind: DebugsyKernel["registerEventKind"] = (schema) =>
  isExtKind(schema.kind) ? register("customEventSchemas", schema.kind, schema) : () => {};

const MAX_TAGS = 64;

/** What every event has beside its `data`, and what would reach a prototype: no field of an extension's own */
export const RESERVED = /^(kind|seq|ts|monoMs|point|level|message|tags|traceId|spanId|__proto__|constructor|prototype)$/;

export const emitCustomEvent: DebugsyKernel["emitCustomEvent"] = (kind, payload) =>
  void guard(() => {
    const s = currentStore();
    /** Text, whatever was passed: a value may leave only as a snapshot. Read without running a getter. */
    const text = (key: string): string | undefined => {
      const value = own(payload, key);
      return value === undefined ? value : asText(value);
    };
    const point = own(payload, "point");
    const level = own(payload, "level");
    const tags = own(payload, "tags");
    if (!isExtKind(kind) || typeof point !== "string" || !isEnabled(s, point)) return;
    const event: Record<string, unknown> = {};
    for (const key of Object.keys(payload)) {
      if (!RESERVED.test(key)) event[cleanText(key, s.config)] = snapshot(own(payload, key), s.config, key);
    }
    emit(s, {
      ...event,
      kind,
      point,
      level: LEVELS.includes(level as LogLevel) ? level : "info",
      message: text("message") ?? kind,
      traceId: text("traceId"),
      spanId: text("spanId"),
      tags: Array.isArray(tags)
        ? Array.from({ length: Math.min(MAX_TAGS, own(tags, "length") as number) }, (_, i) => asText(own(tags, String(i))))
        : undefined,
    } as unknown as EventInput);
  });

const use: DebugsyKernel["use"] = (plugin) => {
  /** The last first: a plugin's own cleanup may still log, and what it has added to redact by must hold until then */
  const undo: (void | (() => void))[] = [];
  const tracked =
    <A extends unknown[]>(add: (...args: A) => () => void) =>
    (...args: A): (() => void) => {
      const remove = add(...args);
      undo.unshift(remove);
      return remove;
    };
  void guard(() =>
    undo.unshift(
      plugin.setup({
        ...getKernel(),
        dsy: { ...dsy, subscribe: tracked(dsy.subscribe) },
        addRedactor: tracked(addRedactor),
        registerEventKind: tracked(registerEventKind),
        use: tracked(use),
      }),
    ),
  );
  return () => each(undo.splice(0), (remove) => remove?.());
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
