import { readFile, writeFile } from "node:fs/promises";
import { defineConfig } from "tsup";

/**
 * The published build, ES modules with type definitions.
 *
 * 1. What an app bundles. Entries share chunks, so an app that loads several still has one copy of the core.
 *    Platform "neutral": esbuild leaves `process.env.NODE_ENV` alone (on "browser" it would bake in "development"),
 *    and the app's bundler decides.
 * 2. What runs in Node: the bundler plugins and the request scope. Each is one file on its own.
 *
 * "use client" goes on the entries for React's client side only. On the core, or a chunk it loads, it would make a
 * Server Component's import of `@n-uf/debugsy` a client module. esbuild drops directives when it bundles, so the
 * lines are put back afterwards. Dependencies and peer dependencies stay external (tsup's default).
 */

/** `DebugSpan` has a `Symbol.dispose` method, which TypeScript's default libraries don't know */
const DTS = { banner: '/// <reference lib="esnext.disposable" />' };

const CLIENT_ENTRIES = ["react", "panel", "panel-live", "agent", "ui"];

async function markClientEntries(): Promise<void> {
  for (const entry of CLIENT_ENTRIES) {
    const file = `dist/${entry}.js`;
    const code = await readFile(file, "utf8");
    if (code.startsWith('"use client"')) continue;
    await writeFile(file, `"use client";\n${code}`);
    // One line further down for everything the source map names
    const map = JSON.parse(await readFile(`${file}.map`, "utf8")) as { mappings: string };
    await writeFile(`${file}.map`, JSON.stringify({ ...map, mappings: `;${map.mappings}` }));
  }
}

export default defineConfig([
  {
    entry: [
      "index.ts",
      "core.ts",
      "react.ts",
      "inspect.ts",
      "collectors.ts",
      "panel.ts",
      "panel-live.ts",
      "panel-server.ts",
      "bridge.ts",
      "agent.ts",
      "ui.ts",
      "ui-dom.ts",
      "noop.ts",
      "noop-core.ts",
      "noop-react.ts",
      "noop-inspect.ts",
      "noop-panel.ts",
      "noop-bridge.ts",
      "noop-agent.ts",
      "noop-collectors.ts",
      "noop-ui.ts",
    ],
    format: ["esm"],
    splitting: true,
    dts: DTS,
    sourcemap: true,
    clean: true,
    target: "es2022",
    platform: "neutral",
    onSuccess: markClientEntries,
  },
  {
    entry: ["vite.ts", "next.ts", "webpack.ts", "node.ts"],
    format: ["esm"],
    splitting: false,
    dts: DTS,
    sourcemap: true,
    clean: false,
    target: "node22",
    platform: "node",
    // tsup's default writes "async_hooks", which not every bundler knows for a Node module
    removeNodeProtocol: false,
  },
]);
