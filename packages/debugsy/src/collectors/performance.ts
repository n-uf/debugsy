import { currentStore } from "../kernel/page";
import { snapshot } from "../kernel/snapshot";
import { emit, isEnabled } from "../kernel/store";
import type { LogLevel, PointId } from "../kernel/types";

/** Logs entries of one type as finished spans. The browser hands them over; nothing is wrapped. */
function observe<T extends PerformanceEntry>(
  type: string,
  point: PointId,
  describe: (entry: T) => { message: string; level: LogLevel; data: Record<string, unknown> },
): () => void {
  if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes(type)) {
    return () => {};
  }
  const observer = new PerformanceObserver((list) => {
    const s = currentStore();
    if (!isEnabled(s, point)) return;
    for (const entry of list.getEntries() as T[]) {
      const { message, level, data } = describe(entry);
      emit(s, {
        kind: "span",
        point,
        level,
        message,
        status: "ok",
        durationMs: entry.duration,
        data: snapshot({ startTime: entry.startTime, ...data }, s.config),
      });
    }
  });
  observer.observe({ type, buffered: true });
  return () => observer.disconnect();
}

/** Logs tasks that held the main thread for over 50 ms, in `perf:longtasks`. Returns the call that ends it. */
export const longTasksCollector = (): (() => void) =>
  observe("longtask", "perf:longtasks", () => ({ message: "long task", level: "warn", data: {} }));

/** Logs what the page loads, in `perf:resources`. Returns the call that ends it. */
export const resourceTimingCollector = (): (() => void) =>
  observe<PerformanceResourceTiming>("resource", "perf:resources", (entry) => ({
    message: entry.initiatorType || "resource",
    level: "debug",
    data: { url: entry.name, status: entry.responseStatus, transferSize: entry.transferSize },
  }));
