/**
 * Debug Deps - React Hook Dependency Tracking
 *
 * MIGRATED: Now uses unified debugsy logging system as core logger
 * REFACTORED: Split into focused responsibility modules + extracted utilities
 *
 * ARCHITECTURE: Deps as Debugsy Extension
 * - Core debugsy handles all logging, state management, and UI integration
 * - Deps module focuses only on React-specific tracking logic
 * - Clean separation of concerns with unified interface
 *
 * MODULES:
 * - deps-logger.ts: Unified logging system
 * - deps-state.ts: State access and management
 * - change-tracking.ts: Frequency detection and initialization tracking
 * - deps-filters.ts: Filtering logic for what to log
 * - deps-utilities.ts: Utility functions for change analysis and logging
 * - debug-deps.ts (this file): React hooks orchestration
 *
 * Provides enhanced dependency tracking for React hooks to debug:
 * - Circular re-rendering
 * - Ineffective memoization
 * - Render loops
 * - Unstable prop changes
 */

import { useCallback, useEffect, useRef } from "react";
import {
  isHighlightOn,
  isHighlightTracked,
  queueFlash,
  recordChangedKeys,
  releaseNode,
  trackHighlightName,
} from "../debugsy-highlight/highlight-overlay";
import {
  enterRenderPhase,
  exitRenderPhase,
} from "../debugsy-logs/hooks/debugsy-notifications";
import { setDebugDisplayContent } from "../shared/debug-display-state";
import { isDevelopment } from "../shared/dev-mode";
import {
  DEPS_CONFIG_DEFAULTS,
  getMountRateSeverity,
  getRenderRateSeverity,
  type DepsConfigThresholds,
} from "./deps-config";
import { logWarnToDebugSystem } from "./deps-logger";
import { getDepsSettings } from "./deps-settings";
import { analyzeChanges, logDependencyChanges } from "./logic/change-utils";

// Global state for render rate notifications
const renderRateNotifier = {
  lastNotification: 0,
  notificationCooldown: DEPS_CONFIG_DEFAULTS.renderRateNotificationCooldown,
  displayDuration: DEPS_CONFIG_DEFAULTS.renderRateDisplayDuration,

  // Allow configuration updates
  updateConfig(config: DepsConfigThresholds) {
    this.notificationCooldown = config.renderRateNotificationCooldown;
    this.displayDuration = config.renderRateDisplayDuration;
  },
};

// Global state for mount rate notifications
const mountRateNotifier = {
  lastNotification: 0,
  notificationCooldown: DEPS_CONFIG_DEFAULTS.mountRateNotificationCooldown,
  displayDuration: DEPS_CONFIG_DEFAULTS.mountRateDisplayDuration,

  // Allow configuration updates
  updateConfig(config: DepsConfigThresholds) {
    this.notificationCooldown = config.mountRateNotificationCooldown;
    this.displayDuration = config.mountRateDisplayDuration;
  },
};

/**
 * Notify about high render rates with UI feedback and configurable thresholds
 */
function notifyHighRenderRate(
  componentName: string,
  renderCount: number,
  timeElapsed: number,
  renderRate: number,
  threshold: number,
  config: DepsConfigThresholds = DEPS_CONFIG_DEFAULTS
): void {
  // Early exit for zero overhead when disabled
  const depsState = getDepsSettings();
  if (!depsState.enabled) {
    return;
  }

  const now = Date.now();

  // Respect cooldown period
  if (
    now - renderRateNotifier.lastNotification <
    renderRateNotifier.notificationCooldown
  ) {
    return;
  }

  renderRateNotifier.lastNotification = now;

  // Get severity from centralized config
  const severity = getRenderRateSeverity(renderRate, threshold, config);

  try {
    // 🎨 UI Notification (V1 system only - V2 uses component callbacks)
    const singleLineMessage = `⚠️ High Render Rate Component: ${componentName} Rate: ${renderRate.toFixed(1)} renders/sec Threshold: ${threshold} renders`;

    setDebugDisplayContent({
      message: singleLineMessage,
      type: severity,
      duration: renderRateNotifier.displayDuration,
    });

    // NOTE: V2 (Harbuz) notifications should be handled via onExcessiveRenders callback
    // to use scoped display context instead of global state
  } catch (error) {
    // Fallback to unified logging if UI system unavailable
    logWarnToDebugSystem(
      `🚨 RENDER RATE NOTIFIER: ${componentName} - ${renderRate.toFixed(1)} renders/sec`,
      {
        component: componentName,
        renderRate,
        error: error instanceof Error ? error.message : "Unknown error",
        fallback: true,
      },
      ["render-warn"]
    );
  }

  logWarnToDebugSystem(
    `🚨 HIGH RENDER RATE: ${componentName} - ${renderRate.toFixed(1)} renders/sec (${renderCount} in ${timeElapsed}ms)`,
    {
      component: componentName,
      renderCount,
      timeElapsed,
      renderRate,
      threshold,
      notificationType: "render-rate-notification",
    },
    ["render-warn"]
  );
}

/**
 * Notify about high mount rates with UI feedback and configurable thresholds
 */
function notifyHighMountRate(
  componentName: string,
  mountCount: number,
  timeElapsed: number,
  mountRate: number,
  threshold: number,
  config: DepsConfigThresholds = DEPS_CONFIG_DEFAULTS
): void {
  // Early exit for zero overhead when disabled
  const depsState = getDepsSettings();
  if (!depsState.enabled) {
    return;
  }

  const now = Date.now();

  // Respect cooldown period
  if (
    now - mountRateNotifier.lastNotification <
    mountRateNotifier.notificationCooldown
  ) {
    return;
  }

  mountRateNotifier.lastNotification = now;

  // Get severity from centralized config
  const severity = getMountRateSeverity(mountRate, threshold, config);

  try {
    // 🎨 UI Notification (V1 system only - V2 uses component callbacks)
    const singleLineMessage = `🔄 High Mount Rate Component: ${componentName} Rate: ${mountRate.toFixed(1)} mounts/sec Threshold: ${threshold} mounts`;

    setDebugDisplayContent({
      message: singleLineMessage,
      type: severity,
      duration: mountRateNotifier.displayDuration,
    });

    // NOTE: V2 (Harbuz) notifications should be handled via onExcessiveMounts callback
    // to use scoped display context instead of global state
  } catch (error) {
    // Fallback to unified logging if UI system unavailable
    logWarnToDebugSystem(
      `🚨 MOUNT RATE NOTIFIER: ${componentName} - ${mountRate.toFixed(1)} mounts/sec`,
      {
        component: componentName,
        mountRate,
        error: error instanceof Error ? error.message : "Unknown error",
        fallback: true,
      },
      ["mount-warn"]
    );
  }

  logWarnToDebugSystem(
    `🚨 HIGH MOUNT RATE: ${componentName} - ${mountRate.toFixed(1)} mounts/sec (${mountCount} in ${timeElapsed}ms)`,
    {
      component: componentName,
      mountCount,
      timeElapsed,
      mountRate,
      threshold,
      notificationType: "mount-rate-notification",
    },
    ["mount-warn"]
  );
}

// Interface for dependency change information
export interface DependencyChangeInfo {
  changesCount: number;
  hasFrequentChanges: boolean;
  changeTypes: Array<"function" | "object" | "primitive">;
  frequentChangeTypes: Array<"function" | "object" | "primitive">;
}

// Interface for render rate information
export interface RenderRateInfo {
  renderCount: number;
  timeElapsed: number;
  renderRate: number;
  threshold: number;
  isExcessive: boolean;
  alertsTriggered: number;
}

// Interface for mount rate information
export interface MountRateInfo {
  /** Remounts of this component name since the last warning */
  mountCount: number;
  timeElapsed: number;
  mountRate: number;
  threshold: number;
  isExcessive: boolean;
  alertsTriggered: number;
}

// Options for configuring render tracker behavior
export interface RenderTrackerOptions {
  /**
   * Renders of this component instance before a warning
   * (default: 10, `DEPS_CONFIG_DEFAULTS.renderRateDefaultThreshold`)
   */
  renderThreshold?: number;
  /**
   * Remounts of components with this name, each within 5 seconds of the
   * last, before a warning (default: 3). A remount is a new instance mounting
   * within 5 seconds after one with the same name unmounted, as when its
   * `key` changes or its parent re-creates it. The count is shared by every
   * component that passes the same name, and starts again after 5 seconds
   * without a remount (`DEPS_CONFIG_DEFAULTS.mountRateResetMs`). Instances on
   * screen together (rows of a list), Strict Mode's extra mount and an
   * `<Activity>` shown again don't count. Rows that other rows replace (paging,
   * filtering, a virtualised list) do: give each row its own name, or pass
   * `trackMounts: false`.
   */
  mountThreshold?: number;
  /** Enable render tracking (default: true) */
  trackRenders?: boolean;
  /** Enable mount tracking (default: true) */
  trackMounts?: boolean;
  /** Callback for excessive render events */
  onExcessiveRenders?: (info: RenderRateInfo) => void;
  /** Callback for excessive mount events */
  onExcessiveMounts?: (info: MountRateInfo) => void;
  /**
   * Flash an outline on this component's node at each committed render, labelled with the instance's render
   * count and, when `useWhyDidYouUpdate` with the same name found changes in that commit, the keys that changed
   * (`Card ×7 · onClick, items`). Changes are matched by name, in either hook order: instances sharing a name
   * that flash in the same frame share the list, so give a list's rows their own names to tell them apart.
   * Put the returned `highlightRef` on the node. Development only; all highlights
   * follow `highlightRenders(on)` (on by default) and the panel's Flash word. Default: false.
   */
  highlight?: boolean;
}

/** A callback ref: put it on the element whose box the highlight outlines */
export type HighlightRef = (node: Element | null) => void;

// Combined lifecycle information returned by useRenderTracker
export interface ComponentLifecycleInfo {
  render: RenderRateInfo;
  mount: MountRateInfo;
  /**
   * The ref for `highlight: true`: `<div ref={highlightRef}>`. Stable for the instance's lifetime. Does nothing
   * without `highlight: true` or in a production build.
   */
  highlightRef: HighlightRef;
}

/** highlightRef where nothing is highlighted */
const NO_HIGHLIGHT: HighlightRef = () => {};

/** The keys whose values differ between two prop objects */
function changedKeys(
  previous: Record<string, any>,
  current: Record<string, any>
): string[] {
  const keys: string[] = [];
  for (const key of Object.keys({ ...previous, ...current })) {
    if (previous[key] !== current[key]) keys.push(key);
  }
  return keys;
}

/**
 * Remount counts per component name. A remount creates a new component
 * instance, so a count kept in a ref would start again at 0 every time.
 */
interface MountCounter {
  /** Remounts in the current run (since a quiet gap or the last warning) */
  count: number;
  /** When the current run started (ms) */
  startTime: number;
  /** When the last remount was counted (ms) */
  lastRemountTime: number;
  /** Warnings raised for this name */
  alertsTriggered: number;
  /** Unmounts that no later mount of the same name has taken up yet */
  pendingUnmounts: number;
  /** When the last of those unmounts happened (ms) */
  lastUnmountTime: number;
}

const mountCounters = new Map<string, MountCounter>();

function getMountCounter(componentName: string): MountCounter {
  let counter = mountCounters.get(componentName);
  if (!counter) {
    counter = {
      count: 0,
      startTime: 0,
      lastRemountTime: 0,
      alertsTriggered: 0,
      pendingUnmounts: 0,
      lastUnmountTime: 0,
    };
    mountCounters.set(componentName, counter);
  }
  return counter;
}

/**
 * Enhanced deps tracking that respects unified debug controls
 * REFACTORED: Extracted complex utility logic for better maintainability
 * FIXED: Rules of Hooks violation - all hooks now called unconditionally
 * ENHANCED: Returns dependency change information and accepts callback
 *
 * Features:
 * - Smart frequency detection with initialization-aware logic
 * - Progressive filtering based on app lifecycle phase
 * - Detailed change analysis with type discrimination
 * - Performance-conscious throttling
 * - Clean separation between React logic and analysis utilities
 * - Returns change information for caller to handle
 */
export function useWhyDidYouUpdate(
  name: string,
  props: Record<string, any>,
  onFrequentChanges?: (info: DependencyChangeInfo) => void
): DependencyChangeInfo {
  // ✅ Mark render phase to prevent state updates during render
  enterRenderPhase();

  // ✅ ALWAYS call ALL hooks first - never conditionally skip them
  const previousProps = useRef<Record<string, any> | undefined>(undefined);
  const lastLogTime = useRef(0);
  const changeInfo = useRef<DependencyChangeInfo>({
    changesCount: 0,
    hasFrequentChanges: false,
    changeTypes: [],
    frequentChangeTypes: [],
  });
  // Props at the last commit, for the render highlight's label (kept apart
  // from previousProps: it follows every commit, not the deps throttle)
  const highlightProps = useRef<Record<string, any> | undefined>(undefined);

  // ✅ RULES OF HOOKS FIX: useEffect MUST always be called - move conditions inside
  useEffect(() => {
    // The render highlight names what changed, whether or not the
    // dependencies point logs it
    // (props are kept while highlights are on, so the first commit after a
    // tracker of this name mounts can already name its changes)
    if (props && typeof props === "object" && isHighlightOn()) {
      if (highlightProps.current !== undefined && isHighlightTracked(name)) {
        recordChangedKeys(name, changedKeys(highlightProps.current, props));
      }
      highlightProps.current = props;
    } else {
      highlightProps.current = undefined;
    }

    // Get current deps state inside effect
    const depsState = getDepsSettings();

    // Early return if deps tracking disabled - but INSIDE the effect
    if (
      !depsState.enabled ||
      !props ||
      typeof props !== "object" ||
      Object.keys(props).length === 0
    ) {
      return;
    }

    // Throttling check using current state
    const now = Date.now();
    const currentDepsState = getDepsSettings();

    // Respect throttling settings from current state
    if (now - lastLogTime.current < currentDepsState.throttleMs) {
      return;
    }

    // Skip on first render (no previous props to compare)
    if (previousProps.current === undefined) {
      previousProps.current = props;
      return;
    }

    // Use extracted utility for change analysis and logging
    const changes = analyzeChanges(name, previousProps.current, props);

    if (changes.length > 0) {
      logDependencyChanges(name, changes);

      // Update change information
      const changeTypes = changes.map((change) => change.type);
      const frequentChanges = changes.filter((change) => !change.isStable);
      const frequentChangeTypes = frequentChanges.map((change) => change.type);
      const hasFrequentChanges = frequentChanges.length > 0;

      changeInfo.current = {
        changesCount: changes.length,
        hasFrequentChanges,
        changeTypes,
        frequentChangeTypes,
      };

      // Call callback if frequent changes detected
      if (hasFrequentChanges && onFrequentChanges) {
        onFrequentChanges(changeInfo.current);
      }
    }

    // Update for next render
    previousProps.current = props;
    lastLogTime.current = now;
  }); // Note: No dependency array to run on every render

  // ✅ Exit render phase before returning
  exitRenderPhase();

  return changeInfo.current;
}

/**
 * Enhanced render and mount tracking hook with UI notifications and callback support
 * Tracks both render frequency and mount/unmount lifecycle events
 * Renders are counted per instance; remounts per component name, so a
 * component that keeps remounting reaches mountThreshold.
 * ENHANCED: Added mount tracking and separate configuration options
 * FIXED: Rules of Hooks violation - all hooks now called unconditionally
 */
// Overloaded signatures for backward compatibility
export function useRenderTracker(
  componentName: string,
  threshold?: number,
  onExcessiveRenders?: (info: RenderRateInfo) => void
): RenderRateInfo;
export function useRenderTracker(
  componentName: string,
  options?: RenderTrackerOptions
): ComponentLifecycleInfo;
export function useRenderTracker(
  componentName: string,
  thresholdOrOptions?: number | RenderTrackerOptions,
  onExcessiveRenders?: (info: RenderRateInfo) => void
): RenderRateInfo | ComponentLifecycleInfo {
  // ✅ Mark render phase to prevent state updates during render
  enterRenderPhase();

  // Parse options from parameters (backward compatibility). Both forms track
  // renders and mounts unless the options turn one off.
  const givenOptions: RenderTrackerOptions =
    typeof thresholdOrOptions === "object" && thresholdOrOptions !== null
      ? thresholdOrOptions
      : {
          renderThreshold: thresholdOrOptions,
          onExcessiveRenders,
        };
  const options: RenderTrackerOptions = {
    ...givenOptions,
    trackRenders: givenOptions.trackRenders ?? true,
    trackMounts: givenOptions.trackMounts ?? true,
  };
  const renderThreshold =
    options.renderThreshold ?? DEPS_CONFIG_DEFAULTS.renderRateDefaultThreshold;

  // ✅ ALWAYS call ALL hooks first - never conditionally skip them
  const renderCount = useRef(0);
  const renderStartTime = useRef<number>(Date.now());
  const renderAlertsTriggered = useRef(0);

  // Whether this instance's mount effect has run before, and whether its
  // cleanup recorded an unmount that a re-run should take back. Remount
  // counts live in mountCounters, per component name.
  const instanceMounted = useRef(false);
  const unmountRecorded = useRef(false);

  const renderInfo = useRef<RenderRateInfo>({
    renderCount: 0,
    timeElapsed: 0,
    renderRate: 0,
    threshold: renderThreshold,
    isExcessive: false,
    alertsTriggered: 0,
  });

  const mountInfo = useRef<MountRateInfo>({
    mountCount: 0,
    timeElapsed: 0,
    mountRate: 0,
    threshold:
      options.mountThreshold ?? DEPS_CONFIG_DEFAULTS.mountRateDefaultThreshold,
    isExcessive: false,
    alertsTriggered: 0,
  });

  // Render highlight: the node to outline, the instance's committed renders,
  // and the render whose commit last flashed (Strict Mode runs a mount's
  // effects twice for one commit: that's one render, not two)
  const highlight = options.highlight === true && isDevelopment();
  const highlightNode = useRef<Element | null>(null);
  const highlightCommits = useRef(0);
  const flashedRender = useRef<object | null>(null);
  const thisRender = highlight ? {} : null;
  const highlightRef = useCallback<HighlightRef>((node) => {
    const previous = highlightNode.current;
    if (previous && previous !== node) releaseNode(previous);
    highlightNode.current = node;
  }, []);

  // Names under which useWhyDidYouUpdate compares props for the label
  useEffect(() => {
    if (!highlight) return;
    return trackHighlightName(componentName);
  }, [highlight, componentName]);

  // Flash at each commit
  useEffect(() => {
    if (!highlight || thisRender === null || flashedRender.current === thisRender) {
      return;
    }
    flashedRender.current = thisRender;
    highlightCommits.current += 1;
    const node = highlightNode.current;
    if (node) queueFlash(node, componentName, highlightCommits.current);
  });

  // Track remounts of this component name
  useEffect(() => {
    // Strict Mode, <Activity> and Fast Refresh run cleanup and mount again
    // on the same instance. That's not a remount: take back the unmount its
    // cleanup recorded, if it recorded one.
    const isRerun = instanceMounted.current;
    instanceMounted.current = true;
    if (isRerun && unmountRecorded.current) {
      unmountRecorded.current = false;
      const rerunCounter = mountCounters.get(componentName);
      if (rerunCounter) {
        rerunCounter.pendingUnmounts = Math.max(
          0,
          rerunCounter.pendingUnmounts - 1
        );
      }
    }

    // Early exit for zero overhead when disabled
    const depsState = getDepsSettings();
    if (!depsState.enabled || !options.trackMounts) {
      return;
    }

    const counter = getMountCounter(componentName);
    const resetMs = DEPS_CONFIG_DEFAULTS.mountRateResetMs;
    const now = Date.now();

    // Unmounts too old to pair with this mount
    if (now - counter.lastUnmountTime > resetMs) {
      counter.pendingUnmounts = 0;
    }

    if (!isRerun) {
      // A new instance that takes the place of one that unmounted: a remount.
      // New instances with no unmount before them (rows of a list) don't count.
      if (counter.pendingUnmounts > 0) {
        counter.pendingUnmounts -= 1;

        // A quiet gap ends the run: start counting again
        if (counter.count === 0 || now - counter.lastRemountTime > resetMs) {
          counter.count = 0;
          counter.startTime = counter.lastUnmountTime;
        }
        counter.count += 1;
        counter.lastRemountTime = now;

        const threshold =
          options.mountThreshold ??
          DEPS_CONFIG_DEFAULTS.mountRateDefaultThreshold;
        const timeElapsed = now - counter.startTime;
        const mountRate = counter.count / (Math.max(timeElapsed, 1) / 1000);

        // Update mount info
        mountInfo.current = {
          mountCount: counter.count,
          timeElapsed,
          mountRate,
          threshold,
          isExcessive: counter.count >= threshold,
          alertsTriggered: counter.alertsTriggered,
        };

        // Check for excessive remounts
        if (counter.count >= threshold) {
          counter.alertsTriggered += 1;
          mountInfo.current.alertsTriggered = counter.alertsTriggered;

          // Log to unified debug system instead of console
          logWarnToDebugSystem(
            `🔄 [${componentName}] Excessive mount rate detected: ${mountRate.toFixed(
              2
            )} mounts/sec (${counter.count} remounts in ${timeElapsed}ms)`,
            {
              component: componentName,
              mountCount: counter.count,
              timeElapsed,
              mountRate,
              threshold,
              type: "mount-cycle",
              severity: "warning",
            },
            ["mount-warn"]
          );

          // 🚨 UI Notification System for high mount rates
          notifyHighMountRate(
            componentName,
            counter.count,
            timeElapsed,
            mountRate,
            threshold
          );

          // 🔔 Callback support for external handling
          if (options.onExcessiveMounts) {
            options.onExcessiveMounts(mountInfo.current);
          }

          // Reset counter to prevent spam
          counter.count = 0;
        }
      }
    }

    // Cleanup: record the unmount for the next mount of this name to take up
    return () => {
      if (!getDepsSettings().enabled) {
        return;
      }
      const unmountTime = Date.now();
      if (
        unmountTime - counter.lastUnmountTime >
        DEPS_CONFIG_DEFAULTS.mountRateResetMs
      ) {
        counter.pendingUnmounts = 0; // older unmounts can't pair any more
      }
      counter.pendingUnmounts += 1;
      counter.lastUnmountTime = unmountTime;
      unmountRecorded.current = true;
    };
  }, []); // Empty dependency array to track mount/unmount only

  // Track renders
  useEffect(() => {
    // Early exit for zero overhead when disabled
    const depsState = getDepsSettings();
    if (!depsState.enabled || !options.trackRenders) {
      return;
    }

    renderCount.current += 1;
    const timeElapsed = Date.now() - renderStartTime.current;
    const renderRate = renderCount.current / (timeElapsed / 1000);

    // Update render info
    renderInfo.current = {
      renderCount: renderCount.current,
      timeElapsed,
      renderRate,
      threshold: renderThreshold,
      isExcessive: renderCount.current >= renderThreshold,
      alertsTriggered: renderAlertsTriggered.current,
    };

    // Log warning if excessive renders detected
    if (renderCount.current >= renderThreshold) {
      renderAlertsTriggered.current += 1;
      renderInfo.current.alertsTriggered = renderAlertsTriggered.current;

      // Log to unified debug system instead of console
      logWarnToDebugSystem(
        `⚠️ [${componentName}] Excessive render rate detected: ${renderRate.toFixed(
          2
        )} renders/sec (${renderCount.current} in ${timeElapsed}ms)`,
        {
          component: componentName,
          renderCount: renderCount.current,
          timeElapsed,
          renderRate,
          threshold: renderThreshold,
          type: "render-loop",
          severity: "warning",
        },
        ["render-warn"]
      );

      // 🚨 UI Notification System for high render rates
      notifyHighRenderRate(
        componentName,
        renderCount.current,
        timeElapsed,
        renderRate,
        renderThreshold
      );

      // 🔔 Callback support for external handling
      if (options.onExcessiveRenders) {
        options.onExcessiveRenders(renderInfo.current);
      }

      // Reset counter to prevent spam
      renderCount.current = 0;
      renderStartTime.current = Date.now();
    }
  }); // No dependency array to run on every render

  // ✅ Exit render phase before returning
  exitRenderPhase();

  // Return appropriate format based on input type
  if (typeof thresholdOrOptions === "object" && thresholdOrOptions !== null) {
    // New API: return full lifecycle info
    return {
      render: renderInfo.current,
      mount: mountInfo.current,
      highlightRef: highlight ? highlightRef : NO_HIGHLIGHT,
    };
  } else {
    // Backward compatibility: return just render info
    return renderInfo.current;
  }
}

/**
 * Export rate notifiers for external use
 * Allows other components to trigger rate notifications
 */
export { notifyHighMountRate, notifyHighRenderRate };
