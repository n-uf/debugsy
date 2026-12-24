/**
 * Commands for the browser's console, such as `debugsy.status.summary()`. They print a line or a table and return
 * what they printed, for a script. All of it comes out of the log, so it is redacted already.
 *
 * `/collectors` can't import `/react`, so what sets the level and filter of `useWhyRendered` is handed in.
 */
import { revealsValues } from "../core/env";
import { api } from "../core/global";
import type { DebugEvent, DebugsyGlobal } from "../core/types";
import { captureHealthSnapshot, type HealthSnapshot } from "./health";

const RENDERS = "perf:renders";

interface DepsSettings {
  readonly level: "silent" | "quiet" | "normal" | "verbose";
  readonly filter: "all" | "functions-only" | "objects-only" | "unstable-only" | "loop-risks";
}

export interface DebugsyCliOptions {
  /** `{ configureDeps, getDepsControl }` from `@n-uf/debugsy/react`: without them `deps` only turns tracking on and off */
  readonly deps?: {
    configureDeps(settings: Partial<DepsSettings>): void;
    getDepsControl(): DepsSettings;
  };
  /** Where the commands print. Default `console.log` */
  readonly print?: (...line: unknown[]) => void;
}

export interface StatusSummary {
  readonly stopped: boolean;
  readonly console: boolean;
  readonly points: readonly string[];
  readonly events: number;
  readonly evicted: number;
}

export interface DebugsyCli {
  /** Prints the commands */
  help(): void;
  readonly status: {
    summary(): StatusSummary;
    /** The points that are on */
    points(): readonly string[];
    /** The last events, 10 unless told otherwise */
    logs(count?: number): readonly DebugEvent[];
  };
  /** What `useWhyRendered` logs. Every command but `off` turns it on */
  readonly deps: Readonly<
    Record<"on" | "off" | "quiet" | "normal" | "verbose" | "all" | "functionsOnly" | "objectsOnly" | "unstableOnly" | "reset", () => void>
  >;
  health(): HealthSnapshot;
  /** Nothing is logged until `resume()` */
  stop(): void;
  resume(): void;
}

const HELP = `debugsy commands

debugsy.status.summary()      what is on, and how much is in the log
debugsy.status.points()       the points that are on
debugsy.status.logs(10)       the last 10 events

debugsy.deps.on()             log why components render (useWhyRendered)
debugsy.deps.off()            stop logging it
debugsy.deps.quiet()          warnings and values that keep changing, once the page has started up
debugsy.deps.normal()         every commit, those close together on one line
debugsy.deps.verbose()        every commit on its own line
debugsy.deps.all()            every kind of change
debugsy.deps.functionsOnly()  functions
debugsy.deps.objectsOnly()    objects, arrays, Maps and Sets
debugsy.deps.unstableOnly()   values that keep changing
debugsy.deps.reset()          back to normal and all

debugsy.health()              log and return a health snapshot
debugsy.stop()                log nothing at all until resume()
debugsy.resume()              log again
debugsy.help()                this list

debugsy.enable("auth:*")      turn points on; disable() turns them off
debugsy.getSnapshot()         the whole log; clear() empties it`;

const defaultPrint = (...line: unknown[]): void => console.log(...line);

/** The commands by themselves, for a page that puts them somewhere of its own */
export function createDebugsyCli({ deps, print = defaultPrint }: DebugsyCliOptions = {}): DebugsyCli {
  const say = (text: string): void => print(`[debugsy] ${text}`);

  const pointsOn = (): string[] => {
    // `isEnabled` says no to all of them during a stop; they are on again after it
    const { modules, activation, stopped } = api.getSnapshot();
    const ids = Object.entries(modules).flatMap(([id, { points }]) => Object.keys(points).map((name) => `${id}:${name}` as const));
    if (!stopped) return ids.filter((id) => api.isEnabled(id));
    return activation.mode === "all" ? ["*"] : [...activation.patterns];
  };

  const sayDeps = (): void => {
    const settings = deps?.getDepsControl();
    const how = settings ? ` · level ${settings.level} · filter ${settings.filter}` : "";
    const { stopped } = api.getSnapshot();
    say(`Render tracking ${stopped ? "stopped: resume() starts it again" : api.isEnabled(RENDERS) ? "on" : "off"}${how}`);
  };
  const track = (on: boolean): void => (on ? api.enable(RENDERS) : api.disable(RENDERS));
  const set = (settings: Partial<DepsSettings>) => (): void => {
    if (!deps) {
      say("No level or filter here: pass { deps: { configureDeps, getDepsControl } } from @n-uf/debugsy/react to installDebugsyCli");
      return;
    }
    track(true);
    deps.configureDeps(settings);
    sayDeps();
  };
  const toggle = (on: boolean) => (): void => {
    track(on);
    sayDeps();
  };
  const halt = (on: boolean) => (): void => {
    api.emergencyStop(on);
    say(on ? "Stopped: nothing is logged until debugsy.resume()" : "Logging again");
  };

  return {
    help: () => print(HELP),
    status: {
      summary() {
        const { stopped = false, console = false, events, evictedCount: evicted } = api.getSnapshot();
        const summary: StatusSummary = { stopped, console, points: pointsOn(), events: events.length, evicted };
        say(
          `${stopped ? "Stopped" : "Running"} · ${summary.points.length} points on · ${summary.events} events, ${evicted} evicted · console echo ${console ? "on" : "off"}`,
        );
        return summary;
      },
      points() {
        const points = pointsOn();
        say(points.length ? `Points on: ${points.join(", ")}` : "No point is on");
        return points;
      },
      logs(count = 10) {
        const { events } = api.getSnapshot();
        const last = count > 0 ? events.slice(-count) : [];
        say(`${last.length} of ${events.length} events`);
        for (const { ts, level, point, message, data } of last) {
          const line = `${new Date(ts).toISOString().slice(11, 23)} ${level} [${point}] ${message}`;
          print(...(data === undefined ? [line] : [line, data]));
        }
        return last;
      },
    },
    deps: {
      on: toggle(true),
      off: toggle(false),
      quiet: set({ level: "quiet" }),
      normal: set({ level: "normal" }),
      verbose: set({ level: "verbose" }),
      all: set({ filter: "all" }),
      functionsOnly: set({ filter: "functions-only" }),
      objectsOnly: set({ filter: "objects-only" }),
      unstableOnly: set({ filter: "unstable-only" }),
      reset: set({ level: "normal", filter: "all" }),
    },
    health() {
      const health = captureHealthSnapshot();
      const { usedBytes } = health.memory ?? {};
      const heap = usedBytes === undefined ? "" : `${Math.round(usedBytes / 2 ** 20)} MB heap · `;
      const { eventCount, errorCount, renderCount } = health.debugsy;
      say(`${heap}${health.domElements ?? 0} elements · ${eventCount} events, ${errorCount} errors, ${renderCount} renders`);
      return health;
    },
    stop: halt(true),
    resume: halt(false),
  };
}

type Target = { debugsy?: object };

/**
 * Puts `debugsy` on the page's console with these commands next to those of `dsy`; whatever else is on it stays.
 * Without a target that is `window`, in development and test only: a live site shouldn't offer its log to every
 * visitor. Returns what it put there. `exposeConsole(false)` takes it off again.
 */
export function installDebugsyCli(target?: object, options?: DebugsyCliOptions): DebugsyCli & DebugsyGlobal {
  const at = (target ?? (typeof window !== "undefined" && revealsValues() ? window : undefined)) as Target | undefined;
  const installed = { ...api, ...at?.debugsy, ...createDebugsyCli(options) };
  if (at) at.debugsy = installed;
  return installed;
}
