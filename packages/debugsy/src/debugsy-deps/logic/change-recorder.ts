/**
 * What one component instance's `useWhyDidYouUpdate` compares, holds and writes.
 *
 * Every commit is compared with the one right before it. `throttleMs` only limits how often lines are written: a
 * change inside the window of the last written batch is held, joined with the others, and written by a timer when
 * the window ends, whether or not the component renders again. The render highlight's label is told about every
 * commit, held or not.
 */
import {
  isHighlightOn,
  isHighlightTracked,
  recordChangedKeys,
  recordNoChange,
} from "../../debugsy-highlight/highlight-overlay";
import { subscribeToDebugChanges } from "../../debugsy-logs/hooks/debugsy-notifications";
import { shouldLogLevel, shouldTrackHook } from "../deps-filters";
import { getDepsSettings } from "../deps-settings";
import {
  analyzeChanges,
  changedKeys,
  joinChange,
  logDependencyChanges,
  logNoChange,
  type PropChange,
} from "./change-utils";
import { valueVerdict, type ValueVerdict } from "./value-verdict";

type Props = Record<string, unknown>;

/** Commits waiting to be written together */
interface Batch {
  /** The changed keys, each with its joined changes */
  changes: Map<string, PropChange>;
  /** Commits that changed a key */
  changed: number;
  /** Commits that came with no key changed */
  unchanged: number;
}

let offs = 0;
let listening = false;

/**
 * Grows whenever the dependencies point is seen switched off, so what was held before is dropped even when the
 * point is on again by the time the window ends.
 */
function timesSwitchedOff(): number {
  if (!listening) {
    listening = true;
    subscribeToDebugChanges(() => {
      if (!getDepsSettings().enabled) offs++;
    });
  }
  return offs;
}

export class ChangeRecorder {
  private name = "";
  /** Props at the last commit, kept only while the label or the log is on */
  private previous: Props | undefined;
  /** Whether the label / the log was on at the last commit: the first commit after switching on is a baseline */
  private labelled = false;
  private logged = false;
  /** timesSwitchedOff() at the last commit */
  private offs = 0;
  /** The commits before this one came with no key changed */
  private inRun = false;

  private held: Batch | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastWrite = -Infinity;

  /** One commit of the instance. Returns the changes the log's filters let through (none when the log is off). */
  commit(name: string, props: Props): PropChange[] {
    const settings = getDepsSettings();
    const usable = typeof props === "object" && props !== null;
    const label = usable && isHighlightOn();
    const log = usable && settings.enabled;

    if (name !== this.name) {
      this.write(); // under the name it was held for
      this.name = name;
    }
    if (!label && !log) {
      this.drop();
      this.previous = undefined;
      this.labelled = this.logged = this.inRun = false;
      return [];
    }
    const switchedOff = timesSwitchedOff() !== this.offs;
    if (!log || switchedOff) this.drop();

    const previous = this.previous;
    const forLabel = label && this.labelled && isHighlightTracked(name);
    const forLog = log && this.logged && !switchedOff;
    this.previous = props;
    this.labelled = label;
    this.logged = log;
    this.offs = timesSwitchedOff();
    if (!forLog) this.inRun = false;
    if (!previous || (!forLabel && !forLog)) return [];

    const keys = changedKeys(previous, props);
    if (keys.length === 0) {
      if (Object.keys(props).length === 0) return [];
      if (forLabel) recordNoChange(name);
      if (forLog) this.noChange(settings);
      return [];
    }

    // One verdict per key and commit, whoever asks for it first
    const known = new Map<string, ValueVerdict>();
    const verdictOf = (key: string): ValueVerdict => {
      let verdict = known.get(key);
      if (!verdict) known.set(key, (verdict = valueVerdict(previous[key], props[key])));
      return verdict;
    };
    if (forLabel) recordChangedKeys(name, keys, verdictOf);
    if (!forLog) return [];

    this.inRun = false;
    const changes = analyzeChanges(name, previous, props, keys, verdictOf);
    if (changes.length > 0 && settings.level !== "silent") {
      this.take(settings.throttleMs, (batch) => {
        batch.changed++;
        for (const change of changes) {
          const earlier = batch.changes.get(change.key);
          batch.changes.set(change.key, earlier ? joinChange(earlier, change) : change);
        }
      });
    }
    return changes;
  }

  /** The instance's effects were cleaned up (an unmount, a hidden `<Activity>`, Fast Refresh) */
  close(): void {
    this.write();
  }

  /** A commit with at least one key and none changed */
  private noChange(settings: { level: string; filter: string; throttleMs: number }): void {
    const first = !this.inRun;
    this.inRun = true;
    if (settings.filter !== "all" || !shouldTrackHook(this.name) || !shouldLogLevel("info")) return;
    const every = settings.level === "verbose" || settings.level === "debug";
    if (first || every) this.take(settings.throttleMs, (batch) => void batch.unchanged++);
  }

  /** Adds a commit to what is held; writes it now, unless the last write's window is still open */
  private take(throttleMs: number, add: (batch: Batch) => void): void {
    if (throttleMs <= 0) this.write(); // each commit on its own
    const sinceWrite = Date.now() - this.lastWrite;
    // The window's end is still inside it. A clock set back (sinceWrite < 0) doesn't keep it open.
    const inWindow = throttleMs > 0 && sinceWrite >= 0 && sinceWrite <= throttleMs;
    this.held ??= { changes: new Map(), changed: 0, unchanged: 0 };
    add(this.held);
    if (!inWindow) this.write();
    else this.timer ??= setTimeout(() => this.write(), throttleMs - sinceWrite);
  }

  /** Writes what is held, unless the point was switched off since */
  private write(): void {
    const batch = this.held;
    this.drop();
    if (!batch || timesSwitchedOff() !== this.offs || !getDepsSettings().enabled) return;
    this.lastWrite = Date.now();
    if (batch.changes.size > 0) logDependencyChanges(this.name, [...batch.changes.values()], batch.changed);
    if (batch.unchanged > 0) logNoChange(this.name, batch.unchanged);
  }

  private drop(): void {
    this.held = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
