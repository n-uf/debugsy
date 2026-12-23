/** `@n-uf/debugsy/vite`: `plugins: [debugsyVite({ prodMode: "strip" })]`. Rewrites no source. */
import { bridgeDefine, type DebugsyBundlerOptions, isProduction, STRIPPED } from "./src/bundler/shared";

export type { DebugsyBundlerOptions, DebugsyDevBridge } from "./src/bundler/shared";

export interface DebugsyViteOptions extends DebugsyBundlerOptions {
  /** Called with Vite's development server, for whoever adds the agent bridge to it */
  readonly onDevServer?: (server: unknown) => void;
}

interface ViteConfigPatch {
  resolve?: { alias: { find: RegExp; replacement: string }[] };
  define?: Record<string, string>;
}

/** Vite's plugin shape, as far as this one goes */
export interface DebugsyVitePlugin {
  name: string;
  enforce: "pre";
  config(config: unknown, env: { command: "build" | "serve"; mode: string }): ViteConfigPatch;
  configureServer(server: unknown): void;
}

export function debugsyVite(options: DebugsyViteOptions = {}): DebugsyVitePlugin {
  return {
    name: "debugsy",
    enforce: "pre",
    config(_config, { command, mode }) {
      if (command === "serve") return { define: bridgeDefine(options) };
      // A mode of your own (`--mode staging`) still builds for production unless NODE_ENV says otherwise
      const production = isProduction(mode) || isProduction(process.env.NODE_ENV);
      if (!production || options.prodMode !== "strip") return {};
      return {
        resolve: { alias: STRIPPED.map(([from, to]) => ({ find: new RegExp(`^${from}$`), replacement: to })) },
      };
    },
    configureServer(server) {
      options.onDevServer?.(server);
    },
  };
}
