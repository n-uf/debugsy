/**
 * Dependency Utilities
 *
 * RESPONSIBILITY: Utility functions for dependency change analysis and logging
 * - Change type detection (function, object, primitive)
 * - Change analysis and filtering
 * - Log message formatting with indicators
 * - Structured change logging with severity detection
 */

import { DEPS_CONFIG_DEFAULTS } from "../deps-config";
import {
  shouldLogChangeType,
  shouldLogLevel,
  shouldTrackHook,
} from "../deps-filters";
import { logToDebugSystem, logWarnToDebugSystem } from "../deps-logger";
import { getDepsSettings } from "../deps-settings";
import {
  initializationPhase,
  trackDependencyChange,
  type ChangeTrackingInfo,
} from "./change-tracking";
import {
  AVOIDABLE_TAG,
  CHANGE_TAG,
  NO_CHANGE_TAG,
  type ChangeRecord,
  type RecordedChange,
} from "./change-record";
import { shownValue } from "./hide-value";
import { joinVerdicts, type ValueVerdict } from "./value-verdict";

/**
 * Change information for a single prop, over one commit or several joined ones
 */
export interface PropChange {
  key: string;
  change: { from: any; to: any };
  type: "function" | "object" | "primitive";
  isStable: boolean;
  /** As it was at the (last) change */
  trackingInfo: ChangeTrackingInfo;
  /** Whether the values are equal by content; left out when no line will say it */
  verdict?: ValueVerdict;
  /** The commits that changed the key */
  renders: number;
}

/**
 * Determine the type of change based on from/to values
 */
export function detectChangeType(
  from: any,
  to: any
): "function" | "object" | "primitive" {
  const fromType = typeof from;
  const toType = typeof to;

  if (fromType === "function" || toType === "function") {
    return "function";
  } else if (fromType === "object" || toType === "object") {
    return "object";
  } else {
    return "primitive";
  }
}

/**
 * The keys whose value changed the way React sees it (`Object.is`). A key
 * that one side doesn't have counts as undefined there.
 */
export function changedKeys(
  previousProps: Record<string, any>,
  currentProps: Record<string, any>
): string[] {
  const allKeys = new Set([
    ...Object.keys(previousProps),
    ...Object.keys(currentProps),
  ]);
  return [...allKeys].filter(
    (key) => !Object.is(previousProps[key], currentProps[key])
  );
}

/**
 * Count each changed key and determine which changes should be logged.
 * verdictOf is asked only for the changes a line will say it of.
 */
export function analyzeChanges(
  name: string,
  previousProps: Record<string, any>,
  currentProps: Record<string, any>,
  keys: readonly string[],
  verdictOf: (key: string) => ValueVerdict,
  config = DEPS_CONFIG_DEFAULTS
): PropChange[] {
  const changesToLog: PropChange[] = [];

  keys.forEach((key) => {
    const from = previousProps[key];
    const to = currentProps[key];
    const changeType = detectChangeType(from, to);

    // A copy: the tracked one goes on counting while a change is held
    const trackingInfo = {
      ...trackDependencyChange(name, key, changeType, config),
    };
    const isStable = !trackingInfo.isFrequent;

    // Apply filtering logic
    const changeTypeString = isStable ? changeType : "unstable";

    if (shouldTrackHook(name) && shouldLogChangeType(changeTypeString)) {
      const { shouldWarn } = getChangeIndicators(isStable, trackingInfo);
      changesToLog.push({
        key,
        change: { from, to },
        type: changeType,
        isStable,
        trackingInfo,
        verdict: shouldLogLevel(shouldWarn ? "warn" : "info")
          ? verdictOf(key)
          : undefined,
        renders: 1,
      });
    }
  });

  return changesToLog;
}

/**
 * One key's change joined with a later one: the value before the first, the
 * value after the last, and the verdict of both.
 */
export function joinChange(earlier: PropChange, later: PropChange): PropChange {
  const types = [earlier.type, later.type];
  return {
    ...later,
    change: { from: earlier.change.from, to: later.change.to },
    type: types.includes("function")
      ? "function"
      : types.includes("object")
        ? "object"
        : "primitive",
    verdict: joinVerdicts(earlier.verdict ?? "unknown", later.verdict ?? "unknown"),
    renders: earlier.renders + later.renders,
  };
}

/** ` in 3 renders`, when a line stands for more than one */
function inRenders(renders: number): string {
  return renders > 1 ? ` in ${renders} renders` : "";
}

/**
 * Generate severity and indicator information for a change
 */
export function getChangeIndicators(
  isStable: boolean,
  trackingInfo: ChangeTrackingInfo
): {
  shouldWarn: boolean;
  phaseIndicator: string;
  stabilityIndicator: string;
  counterIndicator: string;
} {
  const currentPhase = initializationPhase.getPhase();
  const shouldWarn = !isStable && currentPhase === "runtime";

  const phaseIndicator = currentPhase === "initialization" ? " 🚀" : "";
  const stabilityIndicator = shouldWarn
    ? " ⚠️ FREQUENT"
    : !isStable && currentPhase === "initialization"
      ? " 📋 INIT"
      : "";
  const counterIndicator = ` (#${trackingInfo.count})`;

  return {
    shouldWarn,
    phaseIndicator,
    stabilityIndicator,
    counterIndicator,
  };
}

/**
 * Log a single prop change with appropriate formatting and severity.
 * Functions and objects log as warnings when they change often at runtime
 * (shouldWarn), as info otherwise; the logger drops info at Quiet
 * (shouldLogLevel). Verbose and Debug add primitive changes; Debug adds the
 * object values. An object equal by content says ", same value".
 */
export function logPropChange(name: string, propChange: PropChange): void {
  const { key, change, type, isStable, trackingInfo } = propChange;
  const { from, to } = change;
  const fromType = typeof from;
  const toType = typeof to;

  const indicators = getChangeIndicators(isStable, trackingInfo);
  const { shouldWarn, phaseIndicator, stabilityIndicator } = indicators;
  const counterIndicator =
    indicators.counterIndicator + inRenders(propChange.renders);
  const valueIndicator = propChange.verdict === "same" ? ", same value" : "";

  const dependencyState = getDepsSettings();

  if (type === "function") {
    const message = `📝 [${name}] ${key}: function changed${counterIndicator} (function → function)${phaseIndicator}${stabilityIndicator}`;

    if (shouldWarn) {
      logWarnToDebugSystem(message, undefined, ["fn-recreation"]);
    } else {
      logToDebugSystem(message, undefined, ["fn-recreation"]);
    }
  } else if (type === "object") {
    const message = `📦 [${name}] ${key}: object changed${counterIndicator}${valueIndicator}${phaseIndicator}${stabilityIndicator}`;
    const logFn = shouldWarn ? logWarnToDebugSystem : logToDebugSystem;

    if (dependencyState.level === "debug") {
      logFn(message, { from: shownValue(from), to: shownValue(to) }, ["obj-recreation"]);
    } else {
      logFn(message, undefined, ["obj-recreation"]);
    }
  } else {
    if (
      dependencyState.level === "verbose" ||
      dependencyState.level === "debug"
    ) {
      logToDebugSystem(
        `🔧 [${name}] ${key}: ${fromType} → ${toType}${counterIndicator}${phaseIndicator}`,
        { from: shownValue(from), to: shownValue(to) },
        ["prim-change"]
      );
    }
  }
}

/**
 * Log all dependency changes with summary and detailed logs. The summary is
 * info, so Quiet leaves it out (shouldLogLevel).
 * renders: the commits these changes come from.
 */
export function logDependencyChanges(
  name: string,
  changes: PropChange[],
  renders: number
): void {
  if (changes.length === 0) return;

  const record: ChangeRecord = {
    component: name,
    renders,
    changes: Object.fromEntries(
      changes.map((c): [string, RecordedChange] => [
        c.key,
        {
          // A copy for the log: in a production build the values are labels (the hook's callers get the raw ones)
          from: shownValue(c.change.from),
          to: shownValue(c.change.to),
          verdict: c.verdict ?? "unknown",
          // Include tracking information for frequency-based coloring
          tracking: {
            count: c.trackingInfo.count,
            isFrequent: c.trackingInfo.isFrequent,
            isStable: c.isStable,
            changeType: c.type,
          },
        },
      ])
    ),
  };

  logToDebugSystem(`🔄 [${name}] Dependencies changed:`, record, [CHANGE_TAG]);

  // Detailed logs for each change
  changes.forEach((change) => {
    logPropChange(name, change);
  });

  // With another filter some changed keys may be missing from the list
  if (
    getDepsSettings().filter === "all" &&
    changes.every((change) => change.verdict === "same")
  ) {
    logToDebugSystem(
      `♻️ [${name}] Avoidable unless its own state or context changed: every changed value is equal by value`,
      undefined,
      [AVOIDABLE_TAG]
    );
  }
}

/**
 * Log that renders came with none of the passed values changed. React doesn't
 * say which of the three reasons it was, so neither does the line.
 */
export function logNoChange(name: string, renders: number): void {
  const record: ChangeRecord = { component: name, renders, changes: {} };
  logToDebugSystem(
    `🔁 [${name}] Rendered with no passed value changed: own state, context or its parent${inRenders(renders)}`,
    record,
    [NO_CHANGE_TAG]
  );
}
