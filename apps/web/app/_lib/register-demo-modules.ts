/**
 * The home page demo's debug points, sample log and trigger bus: the Auth module from the page's own
 * example, so what the panel shows matches the code the page shows, and the Checkout and Demo modules
 * the "Try it live" cards log through. `@n-uf/debugsy` has the System and Performance modules itself.
 *
 * The sample is logged here, when the browser loads this module, before any panel mounts.
 */

import {
  configureDebugsy,
  type DebugEvent,
  type DebugValue,
  defineModule,
  dsy,
  exposeConsole,
} from "@n-uf/debugsy";
import { breadcrumbsCollector } from "@n-uf/debugsy/collectors";

const auth = defineModule("auth", {
  label: "Auth",
  description: "session · refresh",
  points: {
    session: { label: "Session", description: "token state" },
    refresh: { label: "Refresh", description: "token renewal" },
  },
});

export const checkout = defineModule("checkout", {
  label: "Checkout",
  description: "cart · quote · payment",
  points: {
    cart: { label: "Cart", description: "items and validation" },
    quote: { label: "Quote", description: "price calculation" },
    payment: { label: "Payment", description: "charge requests" },
  },
});

export const demo = defineModule("demo", {
  label: "Demo",
  description: "renders",
  points: {
    renders: { label: "Renders", description: "what the React demos did, in a production build" },
  },
});

/** The points the demos write to */
const DEMO_POINTS = [
  "auth:*",
  "checkout:*",
  "demo:*",
  "perf:renders",
  "perf:profiler",
  "system:errors",
  "system:stores",
] as const;

/** The sample log, following the page's own example: the Auth module's session and refresh points. */
const SEED_LOGS: readonly (() => void)[] = [
  () => auth.session.info("synced", { userId: 42 }),
  () => auth.refresh.info("renewed", { expiresIn: 3600 }),
  () => auth.session.warn("expired", { ttl: 0 }),
  () => auth.refresh.error("5xx", { status: 503 }),
  () => auth.refresh.critical("failed"),
];

/** How many lines the sample logs: what the panel holds when the page loads (the server's view too). */
export const SAMPLE_LOG_COUNT = SEED_LOGS.length;

function enableAndSeed(): void {
  for (const point of DEMO_POINTS) dsy.enable(point);
  for (const log of SEED_LOGS) log();
}

/** Empties the log, turns the demos' points back on (the panel can turn them off) and logs the sample again. */
export function resetDemoLog(): void {
  dsy.clear();
  enableAndSeed();
}

/** The three lines of the "One log inside your app" code block, as written there. */
function logCodeSample(): void {
  auth.session.info("synced", { userId: 42 });
  auth.session.warn("expired", { ttl: 0 });
  auth.refresh.error("5xx", { status: 503 });
}

/** What `run` put into the log, as it is stored: redacted already. */
export function recordedBy(run: () => void): readonly DebugEvent[] {
  const before = dsy.getSnapshot().nextSeq - 1;
  run();
  return dsy.getSnapshot(before).events;
}

/** A stored value in a few characters: what the panel shows for it, on one line. */
export function valueText(value: DebugValue | undefined): string {
  if (value === undefined) return "";
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  if (value.$t === "redacted") return "[REDACTED]";
  if (value.$t === "hidden") return `‹${value.shape}›`;
  return `‹${value.$t}›`;
}

// =============================================================================
// The trigger bus: the hero's buttons and the code blocks' Run buttons fire the same cards
// =============================================================================

export type DemoId =
  | "avoidable"
  | "storm"
  | "redact"
  | "slow"
  | "error"
  | "agent"
  | "store"
  | "waterfall"
  | "crash";

/** Its `detail` is the `DemoId` of the card that runs. */
export const DEMO_TRIGGER_EVENT = "debugsy-site:demo-trigger";

/** What a Run button can fire: a card's demo, or the code block's own three log lines. */
export type RunTarget = DemoId | "log";

/** Runs a demo. Its card in the "Try it live" section does the work, so its readout follows. */
export function fireDemo(target: RunTarget): void {
  if (target === "log") logCodeSample();
  else window.dispatchEvent(new CustomEvent<DemoId>(DEMO_TRIGGER_EVENT, { detail: target }));
}

/** Calls `run` when this demo is fired. Returns the call that stops listening. */
export function onDemoTrigger(id: DemoId, run: () => void): () => void {
  const onTrigger = (e: Event): void => {
    if (e instanceof CustomEvent && e.detail === id) run();
  };
  window.addEventListener(DEMO_TRIGGER_EVENT, onTrigger);
  return () => window.removeEventListener(DEMO_TRIGGER_EVENT, onTrigger);
}

/** On the window: a hot reload runs this module again, and one listener is enough */
const TRAIL = Symbol.for("debugsy-site.breadcrumbs");

if (typeof window !== "undefined") {
  // Every visit starts with the same demo
  configureDebugsy({ persistKey: false });
  // The site is the demo: its pages show `window.debugsy…` in the console, which production builds leave off
  exposeConsole(true);
  const page = window as Window & { [TRAIL]?: () => void };
  page[TRAIL] ??= breadcrumbsCollector();
  enableAndSeed();
}
