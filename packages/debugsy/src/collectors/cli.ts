/**
 * Commands for the browser's console, such as `debugsy.status.summary()`. They print a line or a table and return
 * what they printed, for a script. All of it comes out of the log, so it is redacted already.
 *
 * What sets the level and filter of `useWhyRendered` is handed in, so that a page without it doesn't carry it. The
 * commands work on the store itself and not on `dsy`, which would bring logging and spans that none of them uses.
 */
import type { DepsControlState } from "../inspect/deps-control";
import { dsy } from "../kernel/api";
import { revealsValues } from "../kernel/env";
import { currentStore, saveSettings } from "../kernel/page";
import { isEnabled, setEnabled, stop } from "../kernel/store";
import type { DebugEvent, DebugsyGlobal } from "../kernel/types";
import { captureHealthSnapshot, type HealthSnapshot } from "./health";

const RENDERS = "perf:renders";

type DepsSettings = Pick<DepsControlState, "level" | "filter">;

export interface DebugsyCliOptions {
  /**
   * `{ configureDeps, getDepsControl }` from `@n-uf/debugsy/react`, or from `@n-uf/debugsy/inspect`, which has them on
   * a live site too. Without them `deps` only turns tracking on and off
   */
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

/** All of it in development. A live site's bundle has the names only, and the site has to have put them on a page. */
function helpFor(cli: DebugsyCli): string {
  try {
    if (process.env.NODE_ENV !== "production") return HELP;
  } catch {
    // no `process`: a live site
  }
  return Object.entries(cli)
    .map(([name, command]) => (typeof command === "function" ? name : `${name}: ${Object.keys(command as object).join(" ")}`))
    .join("\n");
}

const defaultPrint = (...line: unknown[]): void => console.log(...line);

/** The commands by themselves, for a page that puts them somewhere of its own */
export function createDebugsyCli({ deps, print = defaultPrint }: DebugsyCliOptions = {}): DebugsyCli {
  const say = (text: string): void => print(`[debugsy] ${text}`);

  const pointsOn = (): string[] => {
    // `isEnabled` says no to all of them during a stop; they are on again after it
    const s = currentStore();
    if (s.stopped) return s.activation.mode === "all" ? ["*"] : [...s.activation.patterns];
    return [...s.modules].flatMap(([id, { points }]) => Object.keys(points).map((name) => `${id}:${name}`)).filter((id) => isEnabled(s, id));
  };

  const sayDeps = (): void => {
    const settings = deps?.getDepsControl();
    const how = settings ? ` · level ${settings.level} · filter ${settings.filter}` : "";
    const s = currentStore();
    say(`Render tracking ${s.stopped ? "stopped: resume() starts it again" : isEnabled(s, RENDERS) ? "on" : "off"}${how}`);
  };
  const track = (on: boolean): void => saveSettings(setEnabled(currentStore(), RENDERS, on));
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
    stop(currentStore(), on);
    say(on ? "Stopped: nothing is logged until debugsy.resume()" : "Logging again");
  };

  const cli: DebugsyCli = {
    help: () => print(helpFor(cli)),
    status: {
      summary() {
        const { stopped = false, config, events, evictedCount: evicted } = currentStore();
        const { console = false } = config;
        const summary: StatusSummary = { stopped, console, points: pointsOn(), events: events.size, evicted };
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
        const events = [...currentStore().events.values()];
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
  return cli;
}

type Target = { debugsy?: object };

/**
 * Puts `debugsy` on the page's console with these commands next to those of `dsy`; whatever else is on it stays.
 * Without a target that is `window`, in development and test only: a live site shouldn't offer its log to every
 * visitor. Returns what it put there. `exposeConsole(false)` takes it off again.
 */
export function installDebugsyCli(target?: object, options?: DebugsyCliOptions): DebugsyCli & DebugsyGlobal {
  const at = (target ?? (typeof window !== "undefined" && revealsValues() ? window : undefined)) as Target | undefined;
  const installed = { ...dsy, ...at?.debugsy, ...createDebugsyCli(options) };
  if (at) at.debugsy = installed;
  return installed;
}
