/** `dsy`, module handles and spans */
import { guard, now, randomHex } from "./env";
import { currentStore, saveSettings } from "./page";
import { shapeOf, snapshot } from "./snapshot";
import { clear, emit, isEnabled, LEVELS, MAX_OPEN_SPANS, runtimeSnapshot, setEnabled, stop, touch } from "./store";
import type {
  DebugsyGlobal,
  DebugsyInstance,
  DebugsyStore,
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

/** A span that never ends is given up after this long */
const SPAN_TTL_MS = 300_000;

/** `[data]`, `[data, opts]` or `[]`: how many there are tells an explicit `undefined` from no data */
type Rest = [data?: unknown, opts?: LogOptions];

/** The copy of the data there is, or nothing: `emit` leaves an undefined field out */
const dataOf = (s: DebugsyStore, rest: Rest): DebugValue | undefined =>
  rest.length ? snapshot(rest[0], s.config) : undefined;

/** One logging method per level */
const lines = <T>(write: (level: LogLevel) => T): Record<LogLevel, T> =>
  Object.fromEntries(LEVELS.map((level) => [level, write(level)])) as Record<LogLevel, T>;

/** Also for messages that aren't strings, whatever the types say */
export const asText = (message: unknown): string => (typeof message === "string" ? message : shapeOf(message));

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
    data: dataOf(s, rest),
    cause: dataOf(s, cause === undefined ? [] : [cause]),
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
        data: dataOf(s, rest),
        result: dataOf(s, "data" in result ? [result.data] : []),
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
    ...lines<PointHandle["info"]>((level) => (message, ...more: Rest) => log(s, point, level, message, more, open)),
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
  try {
    const result = fn(span);
    if (result instanceof Promise) {
      return result.then((value: unknown) => {
        span.end();
        return value;
      }, fail) as T;
    }
    span.end();
    return result;
  } catch (error) {
    return fail(error);
  }
}

export function defineModuleIn<const TPoints extends Record<string, PointDef>>(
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
      s.modules.set(id, JSON.parse(JSON.stringify(def, ["label", "description", "tags", "points", ...names])) as ModuleDef);
      touch(s);
    }
    return s;
  };
  at(true);

  const points = Object.fromEntries(
    names.map((name): [string, PointHandle] => {
      const point: PointId = `${id}:${name}`;
      const span = (spanName: string, ...rest: [data?: unknown]): DebugSpan => startSpan(at, point, spanName, rest);
      // None of them needs `this`: an app takes them apart, spreads them, and hands them on as callbacks
      const handle: PointHandle = {
        id: point,
        isEnabled: () => isEnabled(at(), point),
        ...lines<PointHandle["info"]>((level) => (message, ...rest: Rest) => log(at(), point, level, message, rest)),
        lazy(level, build) {
          if (!isEnabled(at(), point)) return;
          void guard(() => {
            const built = build();
            log(at(), point, level, built.message, "data" in built || built.opts ? [built.data, built.opts] : []);
          });
        },
        span,
        trace: (spanName, fn, ...rest) => trace(span(spanName, ...rest), fn),
      };
      return [name, handle];
    }),
  );
  return { ...points, id, points } as unknown as ModuleHandle<TPoints>;
}

/** Every method works on the store `get` names at that moment */
export function createGlobal(get: () => DebugsyStore): DebugsyGlobal {
  return {
    log: (point, level, message, ...rest: Rest) => log(get(), point, level, message, rest),
    mark(label, ...rest: [data?: unknown]) {
      const s = get();
      const markId = `mark-${s.nextSeq}`;
      emit(s, { kind: "mark", point: "system:marks", level: "info", message: asText(label), markId, data: dataOf(s, rest) });
      // Its own `seq`; when stopped the last one, still a position to read from
      return { markId, seq: s.nextSeq - 1 };
    },
    enable: (pattern) => saveSettings(setEnabled(get(), pattern, true)),
    disable: (pattern) => saveSettings(setEnabled(get(), pattern, false)),
    isEnabled: (point) => isEnabled(get(), point),
    clear: () => clear(get()),
    setConsole(on) {
      const s = get();
      s.config = { ...s.config, console: on };
      touch(s);
      saveSettings(s);
    },
    emergencyStop: (on) => stop(get(), on),
    getSnapshot: (sinceSeq) => runtimeSnapshot(get(), sinceSeq),
    subscribe(listener) {
      const { subscribers } = get();
      subscribers.add(listener);
      return () => void subscribers.delete(listener);
    },
  };
}

/** Works on the page's log, or on the request's in a server scope */
export const dsy: DebugsyGlobal = /*#__PURE__*/ createGlobal(currentStore);

/** Registers a module and its points, and returns typed handles to log through */
export const defineModule: DebugsyInstance["defineModule"] = (id, def) => defineModuleIn(currentStore, id, def);
