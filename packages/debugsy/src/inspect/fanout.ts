/**
 * One state or context change that re-renders many components at once shows as their lines landing together. They
 * are grouped here by the monotonic clock. Reads stored events only.
 */
import type { DebugEvent, RenderEvent } from "../kernel/types";

/** Lines this close to the first of them belong to one tick */
export const FANOUT_WINDOW_MS = 2;
/** Fewer components than this are no fan-out */
export const FANOUT_MIN_COMPONENTS = 3;
const MAX_KEYS = 5;

export interface Fanout {
  /** Of its first and last line */
  readonly seq: number;
  readonly lastSeq: number;
  readonly components: readonly string[];
  /** Passed values (props, context) that changed in two or more of them, the most shared first */
  readonly sharedKeys: readonly string[];
}

function fanoutOf(tick: readonly RenderEvent[]): Fanout | null {
  const components = [...new Set(tick.map(({ component }) => component))];
  if (components.length < FANOUT_MIN_COMPONENTS) return null;
  const owners = new Map<string, Set<string>>();
  for (const { component, changes = [] } of tick) {
    for (const { key } of changes) {
      if (key) owners.set(key, (owners.get(key) ?? new Set()).add(component));
    }
  }
  const sharedKeys = [...owners]
    .filter(([, sharing]) => sharing.size > 1)
    .sort(([, a], [, b]) => b.size - a.size)
    .slice(0, MAX_KEYS)
    .map(([key]) => key);
  return { seq: tick[0]!.seq, lastSeq: tick[tick.length - 1]!.seq, components, sharedKeys };
}

/**
 * Oldest first. A warning about too many commits is no commit, and a mount is no re-render. The clock of a replayed
 * trace can step back, from one page load to the next: what stands before the first line of a tick is another tick.
 */
export function fanoutsIn(events: readonly DebugEvent[]): Fanout[] {
  const found: Fanout[] = [];
  let tick: RenderEvent[] = [];
  const close = (): void => {
    const fanout = tick.length > 0 ? fanoutOf(tick) : null;
    if (fanout) found.push(fanout);
    tick = [];
  };
  for (const event of events) {
    if (event.kind !== "render" || event.level === "warn" || event.phase === "mount") continue;
    if (tick.length > 0 && (event.monoMs < tick[0]!.monoMs || event.monoMs - tick[0]!.monoMs > FANOUT_WINDOW_MS)) close();
    tick.push(event);
  }
  close();
  return found;
}
