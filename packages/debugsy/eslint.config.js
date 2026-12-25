import { config } from "@workspace/eslint-config/react-internal";

/**
 * What the files of a layer may import: names that start as one of `allowed` does, with no `..` anywhere after that,
 * which would lead back out.
 */
const layer = (files, allowed, message) => ({
  files,
  rules: { "no-restricted-imports": ["error", { patterns: [{ regex: `^(?!(?:${allowed})(?!.*\\.\\.))`, message }] }] },
});

/**
 * Type-only layer rule for noop*.ts (L4): restricts allowed targets (including type imports/exports) and forbids all
 * runtime imports/exports. Uses ESLint 9's core `no-restricted-imports` because it evaluates `allowTypeImports` per
 * pattern (unlike deprecated `@typescript-eslint/no-restricted-imports`, where a wildcard `allowTypeImports: true`
 * pattern short-circuits the path-restriction pattern for all type imports).
 */
const noop = (file, allowed, message) => ({
  files: [file],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          { regex: `^(?!(?:${allowed})(?!.*\\.\\.))`, message },
          { regex: "^", allowTypeImports: true, message: "noop*.ts (L4) may use type-only imports/exports only; no runtime imports." },
        ],
      },
    ],
  },
});

/** The layers under the panel (L3). Not among them: the collectors and the agent's tools, which stand beside it */
const PANEL_MAY = "kernel|core-ext|inspect|ui-dom|ui-react|bridge|react";
const PANEL_SAYS = "src/panel (L3) imports react, react-dom, its own files and the layers below only: no collectors, no agent tools.";

/** @type {import("eslint").Linter.Config} */
export default [
  ...config,
  {
    // tsup bundles its config into a temporary file next to it while it
    // builds; turbo runs lint and build in parallel, so never read it
    ignores: ["tsup.config.bundled_*"],
  },
  {
    // Release and check scripts run in Node
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: { process: "readonly", console: "readonly" } },
    // Kept identical to hypr-tiling's calendar-version-bump.mjs
    rules: { "turbo/no-undeclared-env-vars": "off", "no-useless-escape": "off" },
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      // An underscore marks a parameter the signature needs and the body doesn't
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "prefer-const": "error",
      // These variables are the app's: its bundler fills them in, and turbo never sees that build
      "turbo/no-undeclared-env-vars": "off",
    },
  },
  // The layers, bottom up (L0–L4). scripts/check-dist.mjs follows the same imports once more, dynamic ones too.
  layer(["src/kernel/**/*.{ts,tsx}"], "\\./", "src/kernel (L0) imports its own files only: no React, no package, no other layer."),
  layer(["core.ts"], "\\./src/kernel/", "core.ts exports src/kernel (L0) and nothing else."),
  layer(["src/ui-dom/**/*.{ts,tsx}"], "\\./", "src/ui-dom imports its own files only: no React, no package, nothing of debugsy's log."),
  layer(["ui-dom.ts"], "\\./src/ui-dom(?:/|$)", "ui-dom.ts exports src/ui-dom (L0) and nothing else."),
  layer(["src/core-ext/**/*.{ts,tsx}"], "\\./|\\.\\./kernel/", "src/core-ext (L1) imports src/kernel and its own files only."),
  layer(["index.ts"], "\\./src/(?:kernel|core-ext)/", "index.ts exports src/kernel and src/core-ext only."),
  layer(["src/inspect/**/*.{ts,tsx}"], "\\./|\\.\\./kernel/", "src/inspect (L1) imports src/kernel and its own files only: no React, no DOM."),
  layer(["inspect.ts"], "\\./src/inspect/", "inspect.ts exports src/inspect and nothing else."),
  layer(["src/bridge/**/*.{ts,tsx}"], "\\./|\\.\\./(?:kernel|ui-dom)/", "src/bridge imports src/kernel, src/ui-dom and its own files only: no React, no agent tools."),
  layer(["bridge.ts"], "\\./src/bridge/", "bridge.ts exports src/bridge and nothing else."),
  layer(["src/ui-react/**/*.{ts,tsx}"], "\\./|\\.\\./ui-dom(?:/|$)|react(?:-dom)?(?:/|$)", "src/ui-react imports react, react-dom, src/ui-dom and its own files only."),
  layer(["ui.ts"], "\\./src/ui-react(?:/|$)", "ui.ts exports src/ui-react (L1) and nothing else."),
  layer(
    ["src/react/**/*.{ts,tsx}"],
    "\\./|\\.\\./(?:kernel|core-ext|inspect)/|react(?:-dom)?(?:/|$)",
    "src/react (L2) imports react, react-dom, its own files, kernel, core-ext and inspect only: no ui, bridge, collectors, panel, agent or bundler.",
  ),
  layer(["react.ts"], "\\./src/(?:react|inspect)/", "react.ts (L2) exports src/react and src/inspect only."),
  layer(
    ["src/collectors/**/*.{ts,tsx}"],
    "\\./|\\.\\./(?:kernel|core-ext|inspect)/",
    "src/collectors (L2) imports its own files, kernel, core-ext and inspect only: no React, no ui, no bridge, no react, no panel, no agent.",
  ),
  layer(["collectors.ts"], "\\./src/collectors/", "collectors.ts (L2) exports src/collectors only."),
  layer(["node.ts"], "\\./src/(?:kernel|core-ext)/|node:async_hooks$", "node.ts (L2) imports node:async_hooks, src/kernel and src/core-ext only."),
  layer(
    ["src/agent/**/*.{ts,tsx}"],
    "\\./|\\.\\./(?:kernel|core-ext|inspect|bridge|react)/",
    "src/agent (L3) imports its own files, kernel, core-ext, inspect, bridge and react only: no ui-dom, ui-react, collectors, panel or React package.",
  ),
  layer(["agent.ts"], "\\./src/agent/", "agent.ts (L3) exports src/agent only."),
  // Fail-closed catch-all for any future subfolder under src/panel/; known depths override it below
  layer(["src/panel/**/*.{ts,tsx}"], "\\./", PANEL_SAYS),
  // Of the panel's own folders each: what leads out of src/panel is one step up here, and two from its plugins
  layer(["src/panel/*.{ts,tsx}"], `\\./|\\.\\./(?:${PANEL_MAY})/|react(?:-dom)?(?:/|$)`, PANEL_SAYS),
  layer(["src/panel/plugins/*.{ts,tsx}"], `\\./|\\.\\./[\\w-]+$|\\.\\./\\.\\./(?:${PANEL_MAY})/|react(?:-dom)?(?:/|$)`, PANEL_SAYS),
  layer(["panel-live.ts"], "\\./src/panel/", "panel-live.ts (L3) exports src/panel only."),
  layer(["panel.ts"], "\\./src/panel/|react$", "panel.ts (L3) imports src/panel and react only."),
  layer(["panel-server.ts"], "\\./src/panel/|\\./panel$|react$", "panel-server.ts (L3) imports src/panel, ./panel and react only."),
  layer(["src/bundler/**/*.{ts,tsx}"], "\\./|node:", "src/bundler (L4) imports its own files and node:* built-ins only."),
  layer(["vite.ts"], "\\./src/bundler/|node:", "vite.ts (L4) imports src/bundler and node:* built-ins only."),
  layer(["next.ts", "webpack.ts"], "\\./src/bundler/", "next.ts and webpack.ts (L4) import src/bundler only."),
  noop("noop.ts", "\\./index$|\\./src/kernel/types$", "noop.ts (L4) imports types from ./index and ./src/kernel/types only."),
  noop("noop-core.ts", "\\./core$|\\./src/kernel/types$", "noop-core.ts (L4) imports types from ./core and ./src/kernel/types only."),
  noop("noop-react.ts", "\\./react$|\\./src/kernel/types$", "noop-react.ts (L4) imports types from ./react and ./src/kernel/types only."),
  noop("noop-inspect.ts", "\\./inspect$", "noop-inspect.ts (L4) imports types from ./inspect only."),
  noop("noop-panel.ts", "\\./panel$", "noop-panel.ts (L4) imports types from ./panel only."),
  noop("noop-bridge.ts", "\\./bridge$", "noop-bridge.ts (L4) imports types from ./bridge only."),
  noop("noop-agent.ts", "\\./agent$", "noop-agent.ts (L4) imports types from ./agent only."),
  noop("noop-collectors.ts", "\\./collectors$", "noop-collectors.ts (L4) imports types from ./collectors only."),
  noop("noop-ui.ts", "\\./ui$", "noop-ui.ts (L4) imports types from ./ui only."),
];
