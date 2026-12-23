/**
 * Static, server-side data for the home page: the features it lists.
 *
 * The live debugsy panel itself is the real `<DebugsyPanel>` component — see
 * `app/_components/debugsy-panel-mounted.tsx`.
 */

// =============================================================================
// Capabilities — major features advertised on the homepage, shown in its
// "What the panel shows" section.
// =============================================================================

export interface Capability {
  readonly num: string;
  readonly title: string;
  readonly summary: string;
}

export const CAPABILITIES: readonly Capability[] = [
  {
    num: "01",
    title: "One log inside your app",
    summary:
      "Your debug messages, spans, changed values, errors and render-count warnings in one ordered, virtualised log, in the page you're debugging.",
  },
  {
    num: "02",
    title: "Which value changed",
    summary:
      "With the perf:renders point on, useWhyRendered compares the values you pass with the previous commit and logs each key that changed, with its old and new value. A new object that equals the old one is marked equal-recreated.",
  },
  {
    num: "03",
    title: "A log your coding agent can read",
    summary:
      "With enableAgent() in development, Claude Code, Codex or Cursor can read the log, the errors and why a component rendered, through @n-uf/debugsy-mcp. Reading is the default, and a KILL button on the page cuts the agent off.",
  },
  {
    num: "04",
    title: "Render count warnings",
    summary:
      "With perf:renders on, useRenderTracker warns when a component renders or mounts too often in a short time, and it calls your callback. It doesn't stop renders.",
  },
  {
    num: "05",
    title: "Debug points by module",
    summary:
      "defineModule groups named debug points, like session and refresh under Auth, and gives you a typed handle to log through for each, so the log reads by area.",
  },
  {
    num: "06",
    title: "No telemetry",
    summary:
      "debugsy sends no telemetry, and its settings stay in localStorage. A coding agent on your own machine can read the log only once your app calls enableAgent(), in development.",
  },
];
