/**
 * The home page demo's debug points and sample log: the Auth module from the page's own example, so
 * what the panel shows matches the code the page shows. `@n-uf/debugsy` has the System and Performance
 * modules itself.
 *
 * The sample is logged here, when the browser loads this module, before any panel mounts.
 */

import { configureDebugsy, defineModule, dsy, exposeConsole } from "@n-uf/debugsy";

const auth = defineModule("auth", {
  label: "Auth",
  description: "session · refresh",
  points: {
    session: { label: "Session", description: "token state" },
    refresh: { label: "Refresh", description: "token renewal" },
  },
});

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

if (typeof window !== "undefined") {
  // Every visit starts with the same demo
  configureDebugsy({ persistKey: false });
  // The site is the demo: its pages show `window.debugsy…` in the console, which production builds leave off
  exposeConsole(true);
  dsy.enable("auth:*");
  dsy.enable("perf:renders");
  for (const log of SEED_LOGS) log();
}
