/** What the tools say about the state of the log: what isn't recorded, why, and how to change that */
import { getDebugsy } from "../debugsy-space/debugsy-space";
import { getAllPointKeys } from "../config";
import type { DebugLogEntry, DepsFilter, DepsLogLevel } from "../debugsy-space/debugsy-constants";
import { ERRORS_POINT, isCapturingReactWarnings, REACT_POINT } from "../debugsy-react/react-capture";

/** The point `useWhyDidYouUpdate` logs to */
export const RENDERS_POINT = "dependencies";

/** The log, oldest first */
export function readEntries(): readonly DebugLogEntry[] {
  return getDebugsy().getLogs();
}

export function enabledPoints(): string[] {
  return [...(getDebugsy().getDebugState() as { enabled: Iterable<string> }).enabled];
}

/** Every point an entry can have: the registered ones, and others that are on or were logged to */
export function knownPoints(): string[] {
  return [...new Set([...getAllPointKeys(), ...enabledPoints(), ...readEntries().map((entry) => entry.point)])];
}

export function renderTracking(): { on: boolean; level: DepsLogLevel; filter: DepsFilter } {
  const { enabled, level, filter } = getDebugsy().getDepsSettings() as {
    enabled: boolean;
    level: DepsLogLevel;
    filter: DepsFilter;
  };
  return { on: enabled, level, filter };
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

/** Why no render is recorded right now, and how to change it; undefined when renders are recorded */
export function rendersOffNote(): string | undefined {
  const off = offNote(RENDERS_POINT);
  if (off) return off;
  const { level } = renderTracking();
  if (level !== "quiet" && level !== "silent") return undefined;
  return `The render tracking level is "${level}", so no render is recorded now. Change it with ${howTo("deps.normal()")}.`;
}
