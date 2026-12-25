/** How a page and its log are doing. It counts and measures only: nothing is logged, and the page is handed in. */
import { now } from "../kernel/env";
import { currentStore } from "../kernel/page";
import { createStore, isEnabled } from "../kernel/store";
import type { DebugsyStore, RuntimeSnapshot } from "../kernel/types";
import { isError } from "./shared";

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

/** What is read of a page. A browser's `window` is one. Chromium alone has all of it. */
export interface HealthPage {
  readonly performance?: {
    now(): number;
    readonly memory?: { readonly usedJSHeapSize: number; readonly totalJSHeapSize: number; readonly jsHeapSizeLimit: number };
  };
  readonly navigator?: {
    readonly hardwareConcurrency?: number;
    readonly deviceMemory?: number;
    readonly connection?: { readonly effectiveType?: string };
  };
  readonly document?: { readonly visibilityState?: string; getElementsByTagName(name: string): { readonly length: number } };
  readonly innerWidth?: number;
  readonly innerHeight?: number;
  readonly devicePixelRatio?: number;
}

export interface HealthSource {
  /** Default the log `dsy` works on */
  readonly log?: RuntimeSnapshot;
  /** Usually `window`. Without one only the log is measured */
  readonly page?: HealthPage;
}

/**
 * A snapshot, or a trace file's, as a store again, so that one rule says which points are on. Made as a server's is,
 * with nothing random in it, and then one that keeps events: a server's own points are off while nobody collects them.
 */
const storeOf = ({ modules, activation, events, evictedCount, stopped }: RuntimeSnapshot): DebugsyStore =>
  Object.assign(createStore(undefined, true), {
    stateless: false,
    modules: new Map(Object.entries(modules ?? {})),
    activation: { mode: activation?.mode, patterns: new Set(activation?.patterns), excluded: new Set(activation?.excluded) },
    events: new Map(events.map((event) => [event.seq, event])),
    // An older file may not say
    evictedCount: evictedCount ?? 0,
    stopped,
  });

function logHealth(s: DebugsyStore): HealthSnapshot["debugsy"] {
  let activePoints = 0;
  for (const [id, { points }] of s.modules) {
    for (const name of Object.keys(points ?? {})) if (isEnabled(s, `${id}:${name}`)) activePoints++;
  }
  let errorCount = 0;
  let renderCount = 0;
  for (const event of s.events.values()) {
    if (isError(event)) errorCount++;
    // A warning about too many commits repeats what the lines before it said
    if (event.kind === "render" && event.level !== "warn") renderCount += event.commits ?? 1;
  }
  const { evictedCount, events, stopped = false } = s;
  return { activePoints, eventCount: events.size, evictedCount, errorCount, renderCount, stopped };
}

function pageHealth({ performance, navigator, document, innerWidth, innerHeight, devicePixelRatio }: HealthPage): object {
  const memory = performance?.memory;
  return {
    memory: memory && { usedBytes: memory.usedJSHeapSize, totalBytes: memory.totalJSHeapSize, limitBytes: memory.jsHeapSizeLimit },
    ...(document && {
      hardwareConcurrency: navigator?.hardwareConcurrency,
      deviceMemory: navigator?.deviceMemory,
      connectionType: navigator?.connection?.effectiveType,
      viewport: { width: innerWidth, height: innerHeight },
      dpr: devicePixelRatio,
      visibilityState: document.visibilityState,
      domElements: document.getElementsByTagName("*").length,
    }),
  };
}

/** For whoever has the store itself */
export function healthOf(s: DebugsyStore, page: HealthPage = {}): HealthSnapshot {
  // The page's own clock: it may be another's than the one this runs in
  const uptimeMs = Math.round(page.performance?.now() ?? now());
  const health = { timestamp: new Date().toISOString(), uptimeMs, ...pageHealth(page), debugsy: logHealth(s) };
  // Without the fields that are undefined, so that it is the same after a trip through JSON
  return JSON.parse(JSON.stringify(health)) as HealthSnapshot;
}

/** The vital signs of a page and of its log, as plain JSON. Nothing is logged. */
export const readHealthMetrics = ({ log, page }: HealthSource = {}): HealthSnapshot =>
  healthOf(log ? storeOf(log) : currentStore(), page);
