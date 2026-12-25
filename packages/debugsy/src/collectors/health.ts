import { healthOf, type HealthPage, type HealthSnapshot } from "../inspect/health-model";
import { currentStore } from "../kernel/page";
import { snapshot } from "../kernel/snapshot";
import { emit, isEnabled, touch } from "../kernel/store";
import type { DebugsyStore } from "../kernel/types";

export type { HealthSnapshot } from "../inspect/health-model";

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
  const page: HealthPage = typeof window === "undefined" ? { performance } : window;
  const health = healthOf(s, page);
  const point = "system:health";
  if (log && isEnabled(s, point)) {
    // The counts are in the message too: in production the data shows as its type only
    const { eventCount, errorCount: errors, renderCount, activePoints } = health.debugsy;
    const heap = health.memory ? `, ${Math.round(health.memory.usedBytes / 1048576)} MB heap` : "";
    const message = `Health snapshot · ${eventCount} events, ${errors} errors, ${renderCount} renders, ${activePoints} points${heap}`;
    emit(s, { kind: "log", point, level: "info", message, tags: ["health"], data: snapshot(health, s.config) });
  }
  return health;
}
