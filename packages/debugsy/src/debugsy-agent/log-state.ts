/** What the tools say about the state of the log: what isn't recorded, why, and how to change that */
import { getDebugsy } from "../debugsy-space/debugsy-space";
import { getAllPointKeys } from "../config";
import { MAX_STORED_LOGS, type DebugLogEntry, type DepsSettings } from "../debugsy-space/debugsy-constants";
import { ERRORS_POINT, isCapturingReactWarnings, REACT_POINT } from "../debugsy-react/react-capture";
import { clipText } from "./plain-value";

/** The point `useWhyDidYouUpdate` logs to */
export const RENDERS_POINT = "dependencies";

/** The log, oldest first. `tags` is a list of texts or missing, whatever JavaScript code passed for it. */
export function readEntries(): readonly DebugLogEntry[] {
  return getDebugsy().getLogs().map(withTextTags);
}

function withTextTags(entry: DebugLogEntry): DebugLogEntry {
  const tags: unknown = entry.tags;
  if (tags === undefined || (Array.isArray(tags) && tags.every(isText))) return entry;
  return { ...entry, tags: Array.isArray(tags) ? tags.filter(isText) : undefined };
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

export function enabledPoints(): string[] {
  return [...(getDebugsy().getDebugState() as { enabled: Iterable<string> }).enabled];
}

/** Every point an entry can have: the registered ones, and others that are on or were logged to */
export function knownPoints(): string[] {
  return [...new Set([...getAllPointKeys(), ...enabledPoints(), ...readEntries().map((entry) => entry.point)])];
}

export function renderSettings(): DepsSettings {
  return getDebugsy().getDepsSettings() as DepsSettings;
}

/** `dsy.enable("x") in the app's code or debugsy.enable("x") in the page's console`, the latter only where it exists */
function howTo(call: string): string {
  const inCode = `dsy.${call} in the app's code`;
  return globalThis.debugsy ? `debugsy.${call} in the page's console or ${inCode}` : inCode;
}

/** Why nothing at all is logged right now */
export function stoppedNote(): string | undefined {
  if (!globalThis.__DEBUGSY_EMERGENCY_STOP?.active) return undefined;
  return `debugsy's emergency stop is on, so nothing is logged. Lift it with ${howTo("emergency.deactivate()")}.`;
}

/** Why nothing new is logged to `point` right now, and how to change it; undefined when it's on */
export function offNote(point: string): string | undefined {
  const stopped = stoppedNote();
  if (stopped) return stopped;
  const captured = point === REACT_POINT || point === ERRORS_POINT;
  if (!getDebugsy().isEnabled(point)) {
    const turnOn = `The "${point}" point is off, so nothing is logged to it now. Turn it on with ${howTo(`enable("${point}")`)}`;
    return captured && !isCapturingReactWarnings() ? `${turnOn}. ${notCaptured(point)}` : `${turnOn}.`;
  }
  return captured && !isCapturingReactWarnings() ? notCaptured(point) : undefined;
}

function notCaptured(point: string): string {
  const what = point === REACT_POINT ? "React's warnings are" : "Uncaught errors are";
  return `${what} logged only while the app has called captureReactWarnings(true).`;
}

/** What a full log has let go */
export function fullLogNote(): string | undefined {
  if (readEntries().length < MAX_STORED_LOGS) return undefined;
  return `The log is full: it keeps only its newest ${MAX_STORED_LOGS.toLocaleString("en-US")} entries, so older ones are gone.`;
}

/**
 * Every reason why a render may have happened and not be in the log, with how to change it. The same list goes
 * beside the records that were found and into the answer that found none.
 *
 * `component`: the name asked for, if any. `newest`: when the newest record found was written, if one was.
 */
export function renderGaps(component?: string, newest?: number): string[] {
  const { level, filter, throttleMs, allowedHooks, excludedHooks } = renderSettings();
  const gaps: string[] = [];

  const off = offNote(RENDERS_POINT);
  if (off) gaps.push(off);
  const hidden = level === "quiet" || level === "silent";
  if (hidden) {
    gaps.push(`The render tracking level is "${level}", so no render is recorded now. Change it with ${howTo("deps.normal()")}.`);
  }
  if (filter !== "all") {
    gaps.push(
      `The render tracking filter is "${filter}": changes it leaves out, and renders with no passed value changed, are not ` +
        `recorded. Change it with ${howTo("deps.all()")}.`
    );
  }
  let leftOut = false;
  if (component !== undefined) {
    const name = JSON.stringify(clipText(component, 100));
    if (allowedHooks && !allowedHooks.includes(component)) {
      leftOut = true;
      gaps.push(`${name} is not in debugsy's allowedHooks, so its renders are not recorded.`);
    }
    if (excludedHooks.includes(component)) {
      leftOut = true;
      gaps.push(`${name} is in debugsy's excludedHooks, so its renders are not recorded.`);
    }
  }
  // A component's first change is written at once. Later ones are held back while its last record is younger than
  // throttleMs, so with no record there is nothing to wait for.
  const mayBeHeld = newest !== undefined && Date.now() - newest <= throttleMs;
  if (mayBeHeld && throttleMs > 0 && !off && !hidden && !leftOut) {
    gaps.push(`Renders of the last ${throttleMs} ms may not be written yet: ask again to see them.`);
  }
  const full = fullLogNote();
  if (full) gaps.push(full);
  return gaps;
}
