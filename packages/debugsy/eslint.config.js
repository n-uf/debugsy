import { config } from "@workspace/eslint-config/react-internal";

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
  {
    files: ["src/kernel/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ regex: "^(?!\\./(?!\\.\\.))", message: "src/kernel (L0) imports its own files only: no React, no package, no other layer." }] },
      ],
    },
  },
  {
    files: ["src/core-ext/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ regex: "^(?!\\./(?!\\.\\.)|\\.\\./kernel/(?!\\.\\.))", message: "src/core-ext (L1) imports src/kernel and its own files only." }] },
      ],
    },
  },
];
