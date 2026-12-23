import { defineConfig } from "tsup";

/** ES modules for Node 22. The two commands in `bin/` load `mcp` and `cli`; the rest is what `exports` names. */
export default defineConfig({
  entry: { index: "index.ts", playwright: "playwright.ts", "next-route": "next-route.ts", mcp: "src/mcp/main.ts", cli: "src/cli/main.ts" },
  format: ["esm"],
  splitting: true,
  dts: { entry: { index: "index.ts", playwright: "playwright.ts", "next-route": "next-route.ts" } },
  sourcemap: true,
  clean: true,
  target: "node22",
  platform: "node",
  removeNodeProtocol: false,
});
