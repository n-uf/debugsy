import { bridgeDefine, type DebugsyBundlerOptions, STRIPPED } from "./shared";

type Alias = Record<string, unknown> | { name: string; alias: unknown; onlyModule?: boolean }[];

interface Compiler {
  webpack: { DefinePlugin: new (definitions: Record<string, string>) => { apply(compiler: Compiler): void } };
}

/** The parts of a webpack configuration this touches */
export interface WebpackConfigLike {
  mode?: string;
  resolve?: { alias?: unknown };
  plugins?: unknown[];
}

/** A copy of the configuration, with the stand-ins in production and the bridge in development */
export function extendWebpack<T extends WebpackConfigLike>(config: T, production: boolean, options: DebugsyBundlerOptions): T {
  if (production) return options.prodMode === "strip" ? { ...config, resolve: { ...config.resolve, alias: strip(config) } } : config;
  const definitions = bridgeDefine(options);
  if (Object.keys(definitions).length === 0) return config;
  const plugin = {
    apply(compiler: Compiler): void {
      new compiler.webpack.DefinePlugin(definitions).apply(compiler);
    },
  };
  return { ...config, plugins: [...(config.plugins ?? []), plugin] };
}

function strip({ resolve }: WebpackConfigLike): Alias {
  const alias = resolve?.alias as Alias | undefined;
  if (Array.isArray(alias)) {
    // First match wins in a list
    return [...STRIPPED.map(([name, to]) => ({ name, alias: to, onlyModule: true })), ...alias];
  }
  // `$`: this import exactly, not what starts with it
  return { ...alias, ...Object.fromEntries(STRIPPED.map(([name, to]) => [`${name}$`, to])) };
}
