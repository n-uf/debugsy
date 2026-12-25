import { config } from "@workspace/eslint-config/react-internal";

/**
 * What the files of a layer may import: names that start as one of `allowed` does, with no `..` anywhere after that,
 * which would lead back out.
 */
const layer = (files, allowed, message) => ({
  files,
  rules: { "no-restricted-imports": ["error", { patterns: [{ regex: `^(?!(?:${allowed})(?!.*\\.\\.))`, message }] }] },
});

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
  // The layers, bottom up. scripts/check-dist.mjs follows the same imports once more, dynamic ones too.
  layer(["src/kernel/**/*.{ts,tsx}"], "\\./", "src/kernel (L0) imports its own files only: no React, no package, no other layer."),
  layer(["core.ts"], "\\./src/kernel/", "core.ts exports src/kernel (L0) and nothing else."),
  layer(["src/core-ext/**/*.{ts,tsx}"], "\\./|\\.\\./kernel/", "src/core-ext (L1) imports src/kernel and its own files only."),
  layer(["index.ts"], "\\./src/(?:kernel|core-ext)/", "index.ts exports src/kernel and src/core-ext only."),
  layer(["src/inspect/**/*.{ts,tsx}"], "\\./|\\.\\./kernel/", "src/inspect (L1) imports src/kernel and its own files only: no React, no DOM."),
  layer(["inspect.ts"], "\\./src/inspect/", "inspect.ts exports src/inspect and nothing else."),
  layer(["src/bridge/**/*.{ts,tsx}"], "\\./|\\.\\./(?:kernel|ui-dom)/", "src/bridge imports src/kernel, src/ui-dom and its own files only: no React, no agent tools."),
  layer(["bridge.ts"], "\\./src/bridge/", "bridge.ts exports src/bridge and nothing else."),
  layer(["src/ui-dom/**/*.{ts,tsx}"], "\\./", "src/ui-dom imports its own files only: no React, no package, nothing of debugsy's log."),
  layer(["src/ui-react/**/*.{ts,tsx}"], "\\./|\\.\\./ui-dom(?:/|$)|react(?:-dom)?(?:/|$)", "src/ui-react imports react, react-dom, src/ui-dom and its own files only."),
];
