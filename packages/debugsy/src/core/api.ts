import { guard, now, randomHex } from "./env";
import { kindOf, shapeOf, snapshot } from "./snapshot";
import {
  clear,
  configure,
  deliver,
  emit,
  isEnabled,
  LEVELS,
  MAX_OPEN_SPANS,
  runtimeSnapshot,
  saveSettings,
  setEnabled,
  touch,
} from "./store";
import type {
  DebugsyInstance,
  DebugsyStore,
  DebugsyTrace,
  DebugSpan,
  DebugValue,
  LogLevel,
  LogOptions,
  ModuleDef,
  ModuleHandle,
  OpenSpan,
  PointDef,
  PointHandle,
  PointId,
  SpanEvent,
} from "./types";
import { diffRecords } from "./verdict";

/** A span that never ends is given up after this long */
const SPAN_TTL_MS = 5 * 60_000;

/** `[data]`, `[data, opts]` or `[]`: how many there are tells an explicit `undefined` from no data */
type Rest = [data?: unknown, opts?: LogOptions];

/** The copy of the data there is, or nothing */
const dataOf = (s: DebugsyStore, rest: Rest): { data?: DebugValue } =>
  rest.length ? { data: snapshot(rest[0], s.config) } : {};

/** One logging method per level */
const lines = (write: (level: LogLevel) => PointHandle["info"]): Record<LogLevel, PointHandle["info"]> =>
  Object.fromEntries(LEVELS.map((level) => [level, write(level)])) as Record<LogLevel, PointHandle["info"]>;

/** Also for messages that aren't strings, whatever the types say */
const asText = (message: unknown): string => (typeof message === "string" ? message : shapeOf(message));

function log(
  s: DebugsyStore,
  point: PointId,
  level: LogLevel,
  message: string,
  rest: Rest,
  span?: OpenSpan,
): void {
  if (!isEnabled(s, point)) return;
  const { tags, traceId = span?.traceId, spanId = span?.spanId, cause } = rest[1] ?? {};
  emit(s, {
    kind: "log",
    point,
    level,
    message: asText(message),
    tags,
    traceId,
    spanId,
    ...dataOf(s, rest),
    ...(cause !== undefined && { cause: snapshot(cause, s.config) }),
  });
}

export function startSpan(
  get: () => DebugsyStore,
  point: PointId,
  name: string,
  rest: [data?: unknown],
  parent?: DebugSpan,
): DebugSpan {
  const s = get();
  const { openSpans } = s;
  let live = isEnabled(s, point);
  const spanId = live ? randomHex(8) : "";
  const traceId = live ? parent?.traceId || randomHex(16) : "";
  const open: OpenSpan = { spanId, point, message: asText(name), traceId, parentSpanId: parent?.spanId, startMs: now() };
  const notes: DebugValue[] = [];

  if (live && !s.stateless) {
    for (const [id, old] of openSpans) {
      // Oldest first: the first one that may stay ends the search
      if (openSpans.size < MAX_OPEN_SPANS && open.startMs - old.startMs < SPAN_TTL_MS) break;
      openSpans.delete(id);
      emitSpan(s, old, "expired");
    }
    openSpans.set(spanId, open);
  }

  const end: DebugSpan["end"] = (result = {}) => {
    // Off the list already: it expired, and that was recorded
    if (live && (s.stateless || openSpans.delete(spanId))) {
      emitSpan(s, open, result.status ?? "ok", {
        annotations: notes.length ? notes : undefined,
        ...dataOf(s, rest),
        ...("data" in result && { result: snapshot(result.data, s.config) }),
      });
    }
    live = false;
  };
  const span: DebugSpan = {
    traceId,
    spanId,
    point,
    name,
    annotate(data) {
      if (live && notes.length < 50) notes.push(snapshot(data, s.config));
    },
    ...lines((level) => (message, ...more: Rest) => log(s, point, level, message, more, open)),
    child: (childName, ...more) => startSpan(get, point, childName, more, span),
    end,
    // Engines without it get a harmless string key
    [Symbol.dispose]: end,
  };
  return span;
}

function emitSpan(
  s: DebugsyStore,
  { startMs, ...span }: OpenSpan,
  status: SpanEvent["status"],
  values?: Pick<SpanEvent, "annotations" | "data" | "result">,
): void {
  const level = status === "ok" ? "info" : status === "error" ? status : "warn";
  emit(s, { ...span, ...values, kind: "span", level, status, durationMs: now() - startMs });
}

function trace<T>(span: DebugSpan, fn: (span: DebugSpan) => T): T {
  const fail = (error: unknown): never => {
    span.end({ status: "error", data: error });
    throw error;
  };
  let result: T;
  try {
    result = fn(span);
  } catch (error) {
    return fail(error);
  }
  if (result instanceof Promise) {
    return result.then((value: unknown) => {
      span.end();
      return value;
    }, fail) as T;
  }
  span.end();
  return result;
}

function defineModule<const TPoints extends Record<string, PointDef>>(
  get: () => DebugsyStore,
  id: string,
  def: ModuleDef<TPoints>,
): ModuleHandle<TPoints> {
  const names = Object.keys(def.points);
  /** The current store, with this module in it: a server scope or a test may bring a new store at any call */
  const at = (redefine?: boolean): DebugsyStore => {
    const s = get();
    if (redefine || !s.modules.has(id)) {
      // The parts debugsy knows, copied: whatever else hangs on the definition is never read
      const copy = JSON.stringify(def, ["label", "description", "tags", "points", ...names]);
      s.modules.set(id, JSON.parse(copy) as ModuleDef);
      touch(s);
    }
    return s;
  };
  at(true);

  const points = Object.fromEntries(
    names.map((name): [string, PointHandle] => {
      const point: PointId = `${id}:${name}`;
      const span = (spanName: string, ...rest: [data?: unknown]): DebugSpan => startSpan(at, point, spanName, rest);
      return [
        name,
        {
          id: point,
          isEnabled: () => isEnabled(at(), point),
          ...lines((level) => (message, ...rest: Rest) => log(at(), point, level, message, rest)),
          lazy(level, build) {
            if (!isEnabled(at(), point)) return;
            void guard(() => {
              const built = build();
              log(at(), point, level, built.message, "data" in built || built.opts ? [built.data, built.opts] : []);
            });
          },
          span,
          trace: (spanName, fn, ...rest) => trace(span(spanName, ...rest), fn),
        },
      ];
    }),
  );
  return { ...points, id, points } as unknown as ModuleHandle<TPoints>;
}

/** Every method works on the store `get` names at that moment */
export function createApi(get: () => DebugsyStore): DebugsyInstance {
  const change = (pattern: string, on: boolean): void => {
    const s = get();
    setEnabled(s, pattern, on);
    saveSettings(s);
  };
  return {
    log: (point, level, message, ...rest: Rest) => log(get(), point, level, message, rest),
    mark(label, ...rest: [data?: unknown]) {
      const s = get();
      const markId = `mark-${s.nextSeq}`;
      emit(s, { kind: "mark", point: "system:marks", level: "info", message: asText(label), markId, ...dataOf(s, rest) });
      // Its own `seq`; when stopped the last one, still a position to read from
      return { markId, seq: s.nextSeq - 1 };
    },
    enable: (pattern) => change(pattern, true),
    disable: (pattern) => change(pattern, false),
    isEnabled: (point) => isEnabled(get(), point),
    clear: () => clear(get()),
    setConsole(on) {
      const s = get();
      configure(s, { console: on });
      saveSettings(s);
    },
    emergencyStop(on) {
      get().stopped = on;
      touch(get());
    },
    getSnapshot: (sinceSeq) => runtimeSnapshot(get(), sinceSeq),
    subscribe(listener) {
      const { subscribers } = get();
      subscribers.add(listener);
      return () => void subscribers.delete(listener);
    },
    configure: (config) => configure(get(), config),
    defineModule: (id, def) => defineModule(get, id, def),
    addCollector(collector) {
      const { collectors } = get();
      const runtime = { collector, queue: [] };
      const known = collectors.get(collector.id);
      if (known) deliver(known);
      collectors.set(collector.id, runtime);
      return () => {
        deliver(runtime);
        // A later collector with the same id has replaced this one
        if (collectors.get(collector.id) === runtime) collectors.delete(collector.id);
      };
    },
    attachStore(adapter) {
      const read = (): unknown => {
        const state = adapter.getSnapshot();
        return adapter.select ? adapter.select(state) : state;
      };
      let prev: unknown;
      void guard(() => void (prev = read()));
      return adapter.subscribe(() =>
        guard(() => {
          const before = prev;
          const after = (prev = read());
          const s = get();
          const point = adapter.point ?? "system:stores";
          if (!isEnabled(s, point)) return;
          const changes = diffRecords(fieldsOf(before), fieldsOf(after), s.config);
          if (!changes.length) return;
          const { name } = adapter;
          emit(s, { kind: "store", point, level: "debug", message: name, store: name, changes });
        }),
      );
    },
    exportTrace: () => JSON.stringify(runtimeSnapshot(get())),
  };
}

/** A state's named fields; one that has none is a single nameless one */
const fieldsOf = (state: unknown): object => (kindOf(state) === "object" ? (state as object) : { "": state });

/** Reads the text of a `.debugsy.json` file back. Throws when it isn't one. */
export function parseTrace(json: string): DebugsyTrace {
  const trace = JSON.parse(json) as DebugsyTrace | null;
  if (trace?.schemaVersion !== 2 || !trace.events) throw new Error("Not a debugsy v2 trace");
  return trace;
}
