import { now } from "../core/env";
import { snapshot } from "../core/snapshot";
import { currentStore, emit, isEnabled, touch } from "../core/store";
import type { DebugsyStore } from "../core/types";

/** How the page and its log are doing, as plain JSON. A field is missing where the browser doesn't tell. */
export interface HealthSnapshot {
  /** ISO 8601 */
  readonly timestamp: string;
  /** Since the page was opened, or the server's process started */
  readonly uptimeMs: number;
  /** The JavaScript heap, in Chromium only */
  readonly memory?: { readonly usedBytes: number; readonly totalBytes: number; readonly limitBytes: number };
  /** CPU cores the browser admits to */
  readonly hardwareConcurrency?: number;
  /** In GB, rounded by the browser */
  readonly deviceMemory?: number;
  /** `4g`, `3g`, …: how fast the connection is, not what it is */
  readonly connectionType?: string;
  readonly viewport?: { readonly width: number; readonly height: number };
  readonly dpr?: number;
  readonly visibilityState?: string;
  readonly domElements?: number;
  readonly debugsy: {
    /** Points known to debugsy that are on */
    readonly activePoints: number;
    /** Events in the log now; the errors and renders below are counted in these */
    readonly eventCount: number;
    /** Events the log had no more room for */
    readonly evictedCount: number;
    /** What was logged as an error, and React's warnings */
    readonly errorCount: number;
    /** Commits of tracked components */
    readonly renderCount: number;
    readonly stopped: boolean;
  };
}

/** What some browsers have and TypeScript's libraries don't */
interface ChromiumPerformance {
  readonly memory?: { readonly usedJSHeapSize: number; readonly totalJSHeapSize: number; readonly jsHeapSizeLimit: number };
}
interface ChromiumNavigator {
  readonly deviceMemory?: number;
  readonly connection?: { readonly effectiveType?: string };
}

function logHealth(s: DebugsyStore): HealthSnapshot["debugsy"] {
  let activePoints = 0;
  for (const [id, { points }] of s.modules) {
    for (const name of Object.keys(points)) if (isEnabled(s, `${id}:${name}`)) activePoints++;
  }
  let errorCount = 0;
  let renderCount = 0;
  for (const event of s.events.values()) {
    if (event.kind === "error" || event.level === "error" || event.level === "critical") errorCount++;
    // A warning about too many commits repeats what the lines before it said
    if (event.kind === "render" && event.level !== "warn") renderCount += event.commits ?? 1;
  }
  const { evictedCount, events, stopped = false } = s;
  return { activePoints, eventCount: events.size, evictedCount, errorCount, renderCount, stopped };
}

function pageHealth(): Partial<HealthSnapshot> {
  if (typeof window === "undefined" || typeof document === "undefined") return {};
  const { deviceMemory, connection } = navigator as ChromiumNavigator;
  return {
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory,
    connectionType: connection?.effectiveType,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    dpr: window.devicePixelRatio,
    visibilityState: document.visibilityState,
    domElements: document.getElementsByTagName("*").length,
  };
}

/** The built-in `system` module has no `health` point; this adds it, once there is something to log in it */
function addPoint(s: DebugsyStore): void {
  const system = s.modules.get("system");
  if (!system || system.points.health) return;
  s.modules.set("system", { ...system, points: { ...system.points, health: { label: "health" } } });
  touch(s);
}

/**
 * Takes the page's vital signs and logs them in `system:health`, tagged `health`. `log: false` only returns them.
 * Nothing is watched in between: call it when something seems off, or from a timer of your own.
 */
export function captureHealthSnapshot({ log = true }: { readonly log?: boolean } = {}): HealthSnapshot {
  const s = currentStore();
  if (log) addPoint(s);
  const { memory } = performance as ChromiumPerformance;
  const health: HealthSnapshot = {
    timestamp: new Date().toISOString(),
    uptimeMs: Math.round(now()),
    memory: memory && {
      usedBytes: memory.usedJSHeapSize,
      totalBytes: memory.totalJSHeapSize,
      limitBytes: memory.jsHeapSizeLimit,
    },
    ...pageHealth(),
    debugsy: logHealth(s),
  };
  // Without the fields that are undefined, so that it is the same after a trip through JSON
  const plain = JSON.parse(JSON.stringify(health)) as HealthSnapshot;
  const point = "system:health";
  if (log && isEnabled(s, point)) {
    // The counts are in the message too: in production the data shows as its type only
    const { eventCount, errorCount: errors, renderCount, activePoints } = plain.debugsy;
    const heap = plain.memory ? `, ${Math.round(plain.memory.usedBytes / 1048576)} MB heap` : "";
    const message = `Health snapshot · ${eventCount} events, ${errors} errors, ${renderCount} renders, ${activePoints} points${heap}`;
    emit(s, { kind: "log", point, level: "info", message, tags: ["health"], data: snapshot(plain, s.config) });
  }
  return plain;
}
