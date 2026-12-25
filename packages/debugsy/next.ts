/** `@n-uf/debugsy/next`: `export default withDebugsyNext(nextConfig, { prodMode: "strip" })`, for Turbopack and webpack. */
import { bridgeDefine, type DebugsyBundlerOptions, isProduction, STRIPPED } from "./src/bundler/shared";
import { extendWebpack, type WebpackConfigLike } from "./src/bundler/webpack-config";

export type { DebugsyBundlerOptions, DebugsyDevBridge } from "./src/bundler/shared";

/** The parts of a Next.js configuration this touches */
interface NextConfigLike {
  turbopack?: { resolveAlias?: Record<string, unknown> };
  webpack?: unknown;
  compiler?: { define?: Record<string, unknown> };
}

type WebpackHook = (config: WebpackConfigLike, context: { dev?: boolean }) => WebpackConfigLike;

function extend<T extends NextConfigLike>(config: T, options: DebugsyBundlerOptions): T {
  const define = bridgeDefine(options);
  // Next.js sets NODE_ENV before it reads its configuration
  if (!isProduction(process.env.NODE_ENV)) {
    if (Object.keys(define).length === 0) return config;
    return { ...config, compiler: { ...config.compiler, define: { ...config.compiler?.define, ...define } } };
  }
  if (options.prodMode !== "strip") return config;
  const hook = config.webpack as WebpackHook | null | undefined;
  return {
    ...config,
    turbopack: {
      ...config.turbopack,
      resolveAlias: { ...config.turbopack?.resolveAlias, ...Object.fromEntries(STRIPPED) },
    },
    webpack: ((webpackConfig, context) =>
      extendWebpack(hook ? hook(webpackConfig, context) : webpackConfig, !context.dev, options)) satisfies WebpackHook,
  };
}

/** Takes a configuration, or the function form of one, and returns the same kind */
export function withDebugsyNext<T extends object>(nextConfig: T, options: DebugsyBundlerOptions = {}): T {
  if (typeof nextConfig !== "function") return extend(nextConfig as NextConfigLike, options) as T;
  const load = nextConfig as unknown as (...args: unknown[]) => NextConfigLike | Promise<NextConfigLike>;
  return ((...args: unknown[]) => {
    const loaded = load(...args);
    return loaded instanceof Promise ? loaded.then((config) => extend(config, options)) : extend(loaded, options);
  }) as unknown as T;
}
