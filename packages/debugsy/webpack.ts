/** `@n-uf/debugsy/webpack`: `module.exports = debugsyWebpack(config, { prodMode: "strip" })`. */
import { type DebugsyBundlerOptions, isProduction } from "./src/bundler/shared";
import { extendWebpack, type WebpackConfigLike } from "./src/bundler/webpack-config";

export type { DebugsyBundlerOptions, DebugsyDevBridge } from "./src/bundler/shared";

/** Returns a copy of the configuration. Its `mode` decides what is production, or NODE_ENV where it has none. */
export function debugsyWebpack<T extends object>(config: T, options: DebugsyBundlerOptions = {}): T {
  const { mode } = config as WebpackConfigLike;
  return extendWebpack(config as WebpackConfigLike, isProduction(mode ?? process.env.NODE_ENV), options) as T;
}
