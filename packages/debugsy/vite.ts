/** `@n-uf/debugsy/vite`: `plugins: [debugsyVite({ prodMode: "strip" })]`. Rewrites no source. */
import { randomBytes } from "node:crypto";
import { addRelay, RELAY_PATH } from "./src/bundler/relay";
import { BRIDGE_NAME, bridgeDefine, type DebugsyBundlerOptions, isProduction, STRIPPED } from "./src/bundler/shared";

export type { DebugsyBundlerOptions, DebugsyDevBridge } from "./src/bundler/shared";

export interface DebugsyViteOptions extends DebugsyBundlerOptions {
  /**
   * Lets a page that calls `enableAgent()` reach the `@n-uf/debugsy-mcp` broker through this development server, at
   * `/_debugsy/ws`, and tells it how. Default false. `allowOrigin` is one exact origin besides this machine's.
   */
  readonly agentBridge?: boolean | { readonly allowOrigin?: string };
  /** Called with Vite's development server, for whoever adds the agent bridge to it */
  readonly onDevServer?: (server: unknown) => void;
}

interface ViteConfigPatch {
  resolve?: { alias: { find: RegExp; replacement: string }[] };
  define?: Record<string, string>;
}

interface HtmlTag {
  tag: string;
  children: string;
  injectTo: "head-prepend";
}

/** Vite's plugin shape, as far as this one goes */
export interface DebugsyVitePlugin {
  name: string;
  enforce: "pre";
  config(config: unknown, env: { command: "build" | "serve"; mode: string }): ViteConfigPatch;
  configureServer(server: unknown): void;
  transformIndexHtml(): HtmlTag[] | undefined;
}

export function debugsyVite(options: DebugsyViteOptions = {}): DebugsyVitePlugin {
  const { agentBridge = false } = options;
  /** For the pages of this one run of the server; set while it serves */
  let nonce: string | undefined;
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
      // None in middleware mode, where the app has a server of its own
      const { httpServer } = server as { httpServer?: Parameters<typeof addRelay>[0] | null };
      if (agentBridge && httpServer) {
        nonce = randomBytes(32).toString("hex");
        addRelay(httpServer, { nonce, allowOrigin: agentBridge === true ? undefined : agentBridge.allowOrigin });
      }
      options.onDevServer?.(server);
    },
    transformIndexHtml() {
      if (!nonce) return undefined;
      const bridge = JSON.stringify({ url: RELAY_PATH, nonce });
      return [{ tag: "script", children: `globalThis.${BRIDGE_NAME}=${bridge}`, injectTo: "head-prepend" }];
    },
  };
}
