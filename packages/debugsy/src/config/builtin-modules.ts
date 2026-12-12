/**
 * Builtin Debug Modules
 *
 * Modules that ship with debugsy itself — always registered,
 * independent of any consuming application.
 *
 * - system: debugsy self-diagnostics, errors, React's warnings, health
 * - perf:   performance monitoring and React dependency tracking
 */

import type { DebugModuleDef } from "./types";
import { registerModule } from "./registry";

// =============================================================================
// System module
// =============================================================================

const SYSTEM_MODULE: DebugModuleDef = {
  label: "DeBugsy",
  emoji: "⚙️",
  description: "Debugsy internals and system diagnostics",
  points: {
    debugsy: {
      emoji: "🔧",
      label: "Self",
      description: "Debugsy self-diagnostics and internal logging",
    },
    errors: {
      emoji: "💥",
      label: "Errors",
      description:
        'Uncaught errors and unhandled rejections while captureReactWarnings(true) is on, and errors your app logs here: dsy.error("errors", …)',
      tags: {
        uncaught: {
          icon: "💥",
          description: "An uncaught error (a window error event)",
        },
        "unhandled-rejection": {
          icon: "⏳",
          description: "A promise rejected with no handler",
        },
      },
    },
    react: {
      emoji: "⚛️",
      label: "React",
      description:
        "React's own render warnings and errors while captureReactWarnings(true) is on: setState while rendering another component, too many re-renders, maximum update depth",
      tags: {
        "update-while-rendering": {
          icon: "✍️",
          description:
            "Cannot update a component while rendering a different component: setState during render",
        },
        "too-many-re-renders": {
          icon: "🔁",
          description: "Too many re-renders: setState during render on every render",
        },
        "max-update-depth": {
          icon: "♾️",
          description:
            "Maximum update depth exceeded: setState in an effect or componentDidUpdate on every update",
        },
      },
    },
    health: {
      emoji: "🏥",
      label: "Health",
      description: "System health snapshots and metrics",
    },
  },
};

// =============================================================================
// Performance module
// =============================================================================

const PERF_MODULE: DebugModuleDef = {
  label: "Perf",
  emoji: "⚡",
  description: "Performance monitoring and optimization",
  points: {
    performance: {
      emoji: "⚡",
      label: "Throughput",
      description: "Event throughput, timing, and efficiency",
    },
    dependencies: {
      emoji: "🧠",
      label: "Deps",
      description: "React hook dependency tracking and optimization",
      tags: {
        "dep-change": {
          icon: "🔄",
          description: "Dependencies changed in a component",
        },
        "fn-recreation": {
          icon: "📝",
          description: "Function reference changed",
        },
        "obj-recreation": {
          icon: "📦",
          description: "Object reference changed",
        },
        "prim-change": {
          icon: "🔧",
          description: "Primitive value changed",
        },
        avoidable: {
          icon: "♻️",
          description: "Every changed value is equal by value",
        },
        "no-prop-change": {
          icon: "🔁",
          description: "Rendered with no passed value changed",
        },
        "render-warn": {
          icon: "⚠️",
          description: "High render count detected",
        },
        "mount-warn": {
          icon: "🔄",
          description: "High mount/unmount cycle count detected",
        },
        "circuit-break": {
          icon: "🚨",
          description: "Circuit breaker activated",
        },
        "emergency-stop": {
          icon: "🛑",
          description: "Emergency stop activated",
        },
        "hook-exec": {
          icon: "🪝",
          description: "Hook execution tracking",
        },
      },
    },
  },
};

// =============================================================================
// Auto-register on import
// =============================================================================

registerModule("system", SYSTEM_MODULE, { builtin: true });
registerModule("perf", PERF_MODULE, { builtin: true });
