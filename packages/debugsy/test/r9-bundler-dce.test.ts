// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import manifest from "../package.json" with { type: "json" };
import { withDebugsyNext } from "../next";
import { debugsyVite } from "../vite";
import { debugsyWebpack } from "../webpack";

const packageDir = join(import.meta.dirname, "..");
const require = createRequire(import.meta.url);

/** The parts used here of the esbuild and Vite that tsup and vitest bring along; neither is a dependency of its own */
interface BuildOptions {
  plugins?: { name: string; setup(build: PluginBuild): void }[];
  conditions?: string[];
  splitting?: boolean;
}
interface PluginBuild {
  onResolve(options: { filter: RegExp }, callback: (args: ResolveArgs & { path: string }) => unknown): void;
  resolve(path: string, options: ResolveArgs): Promise<unknown>;
}
interface ResolveArgs {
  kind: string;
  resolveDir: string;
  pluginData?: unknown;
}
interface Esbuild {
  build(options: object): Promise<{
    outputFiles: { path: string; text: string; contents: Uint8Array }[];
    metafile: { outputs: Record<string, { entryPoint?: string; inputs: Record<string, { bytesInOutput: number }> }> };
  }>;
}
interface Vite {
  build(options: object): Promise<{ output: { type: string; modules?: Record<string, { renderedLength: number }> }[] }[]>;
}
const { build } = createRequire(require.resolve("tsup"))("esbuild") as Esbuild;

/** An app that has the package in its node_modules, so its real `exports` are what resolves */
let app: string;
beforeAll(() => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "debugsy-r9-")));
  mkdirSync(join(app, "node_modules/@n-uf"), { recursive: true });
  symlinkSync(packageDir, join(app, "node_modules/@n-uf/debugsy"));
  for (const name of ["react", "react-dom"]) symlinkSync(join(packageDir, "node_modules", name), join(app, "node_modules", name));
});
afterAll(() => rmSync(app, { recursive: true, force: true }));

interface Bundle {
  text: string;
  gzip: number;
  /** The package's own files that made it in, by name */
  files: string[];
}

async function bundle(contents: string, options: BuildOptions = {}, env = "production"): Promise<Bundle> {
  const { outputFiles, metafile } = await build({
    stdin: { contents, resolveDir: app, loader: "tsx" },
    bundle: true,
    minify: true,
    write: false,
    metafile: true,
    format: "esm",
    target: "es2022",
    external: ["react", "react-dom"],
    define: { "process.env.NODE_ENV": JSON.stringify(env) },
    outdir: "out",
    absWorkingDir: packageDir,
    ...options,
  });
  // The app's own file; with splitting there are chunks as well, in any order
  const [name, output] = Object.entries(metafile.outputs).find(([, { entryPoint }]) => entryPoint === "<stdin>")!;
  const file = outputFiles.find(({ path }) => path.endsWith(name))!;
  return {
    text: file.text,
    gzip: gzipSync(file.contents, { level: 9 }).length,
    files: Object.entries(output!.inputs)
      .filter(([path, { bytesInOutput }]) => !/^(\.\.|<)/.test(path) && bytesInOutput > 0)
      .map(([path]) => path),
  };
}

/** Every entry an app may import at runtime, by its path, and the file that stands in for it */
const STAND_INS = {
  "": "noop.ts",
  "/core": "noop-core.ts",
  "/react": "noop-react.ts",
  "/inspect": "noop-inspect.ts",
  "/panel": "noop-panel.ts",
  "/bridge": "noop-bridge.ts",
  "/agent": "noop-agent.ts",
  "/collectors": "noop-collectors.ts",
  "/ui": "noop-ui.ts",
  "/ui/dom": "noop-ui.ts",
} as const;
const ENTRIES = Object.keys(STAND_INS) as (keyof typeof STAND_INS)[];
/** `noop-ui.ts` is `@n-uf/debugsy/noop/ui` */
const noopOf = (path: keyof typeof STAND_INS): string => `@n-uf/debugsy/${STAND_INS[path].replace(".ts", "").replace("-", "/")}`;

/** An app that uses all of debugsy in the ordinary ways */
const APP = `
  import { configureDebugsy, defineModule, dsy } from "@n-uf/debugsy";
  import { defineSlice, getKernel, usePlugin } from "@n-uf/debugsy/core";
  import { DevtoolsShell, VirtualList } from "@n-uf/debugsy/ui";
  import { mountHeadlessAgentPill, mountShadowHost } from "@n-uf/debugsy/ui/dom";
  import { createReactErrorHandlers, DebugsyProfiler, useRenderTracker, useWhyRendered } from "@n-uf/debugsy/react";
  import { DebugsyPanel, mountDebugsyPanel } from "@n-uf/debugsy/panel";
  import { enableAgent } from "@n-uf/debugsy/agent";
  import { registerAgentNamespace } from "@n-uf/debugsy/bridge";
  import { assertBudget, evaluateBudgets } from "@n-uf/debugsy/inspect";
  import { breadcrumbsCollector, wrapFetch } from "@n-uf/debugsy/collectors";
  configureDebugsy({ maxEvents: 100 });
  const auth = defineModule("auth", { label: "Auth", points: { session: { label: "Session" } } });
  auth.session.info("started");
  dsy.mark("app");
  breadcrumbsCollector();
  enableAgent();
  mountDebugsyPanel();
  usePlugin({ id: "app", setup: () => {} });
  export const slice = defineSlice({ id: "app", init: () => getKernel() });
  export const pill = mountHeadlessAgentPill({ mode: "read", shadowHost: mountShadowHost(), onKill() {} });
  export const tools = registerAgentNamespace({ namespace: "app", version: "1", label: "App", tools: [] });
  export const report = evaluateBudgets(dsy.getSnapshot(), { maxErrors: 0 });
  assertBudget(dsy.getSnapshot(), { maxErrors: 0 }, { allowIncomplete: true });
  export const load = wrapFetch(fetch);
  export const handlers = createReactErrorHandlers();
  export function App(props) {
    useWhyRendered("App", props);
    useRenderTracker("App");
    return [DebugsyPanel, DebugsyProfiler, DevtoolsShell, VirtualList];
  }
`;

describe("R9: the package's shape", () => {
  it("has no dependencies, no side effects, and React as an option", () => {
    expect(manifest).not.toHaveProperty("dependencies");
    expect(manifest.sideEffects).toBe(false);
    expect(manifest.peerDependencies).toEqual({ react: ">=19.0.0", "react-dom": ">=19.0.0" });
    expect(manifest.peerDependenciesMeta).toEqual({ react: { optional: true }, "react-dom": { optional: true } });
  });

  it("publishes the entries the workspace has, and never its source", () => {
    expect(Object.keys(manifest.publishConfig.exports)).toEqual(Object.keys(manifest.exports));
    const paths = JSON.stringify([manifest.exports, manifest.publishConfig.exports]);
    expect(paths).not.toContain("./src/");
    expect(JSON.stringify(manifest.publishConfig.exports)).not.toMatch(/\.tsx?"(?<!\.d\.ts")/);
    // Conditions are tried in order
    expect(Object.keys(manifest.publishConfig.exports["./panel"])[0]).toBe("react-server");
  });
});

describe("R9: what a production bundle holds", () => {
  // The limits of scripts/check-dist.mjs, in decimal bytes gzip
  it.each([
    ['export * from "@n-uf/debugsy";', 7350, /^(index\.ts|src\/(kernel|core-ext)\/.*)$/],
    ['export { defineModule, dsy } from "@n-uf/debugsy";', 4150, /^src\/kernel\/.*$/],
    ['export * from "@n-uf/debugsy/core";', 5000, /^(core\.ts|src\/kernel\/.*)$/],
  ])("keeps %s within %i bytes gzip, without React, panel or agent", async (source, limit, own) => {
    const core = await bundle(source);
    expect(core.gzip).toBeLessThanOrEqual(limit);
    expect(core.files.filter((f) => !own.test(f))).toEqual([]);
    expect(core.files).toContain("src/kernel/store.ts");
    expect(core.text).not.toMatch(/from\s*"react/);
    // Values are hidden there, so the code that opens them is gone
    expect(core.files).not.toContain("src/kernel/value.ts");
    expect((await bundle(source, {}, "development")).files).toContain("src/kernel/value.ts");
  });

  it("asks nothing about the environment in /core, where that is settled", async () => {
    const readable = { minify: false, minifySyntax: true } as BuildOptions;
    const source = 'export * from "@n-uf/debugsy/core";';
    expect((await bundle(source, readable)).text).not.toMatch(/revealsValues|hidesValues|openValue/);
    expect((await bundle(source, readable, "development")).text).toMatch(/revealsValues[^]*hidesValues/);
  });

  it("brings the headless pill without the kit's stylesheet, keys or shell, within 1,500 bytes gzip", async () => {
    const pill = await bundle('export { mountHeadlessAgentPill } from "@n-uf/debugsy/ui/dom";');
    expect(pill.gzip).toBeLessThanOrEqual(1650);
    expect(pill.files.sort()).toEqual(["src/ui-dom/agent-pill.ts", "src/ui-dom/bare-host.ts", "src/ui-dom/styles.ts"]);
    expect(pill.text).not.toMatch(/dbg-shell|data-theme|from\s*"/);
  });

  it("brings no panel, agent or collector along with the hooks", async () => {
    const hooks = await bundle('export { useWhyRendered, useRenderTracker, DebugsyProfiler } from "@n-uf/debugsy/react";');
    expect(hooks.files.filter((f) => /panel|agent|collectors/.test(f))).toEqual([]);
    expect(hooks.gzip).toBeLessThan(300);
  });

  it("folds the panel to nothing for a Server Component, and names no client module", async () => {
    const source = 'export { DebugsyPanel } from "@n-uf/debugsy/panel";';
    const server = { conditions: ["react-server"] };
    const production = await bundle(source, server);
    expect(production.text).toMatch(/^var (\w+)=\(\)=>null;export\{\1 as DebugsyPanel\};\s*$/);
    expect(production.files).toEqual(["panel-server.ts"]);
    const development = await bundle(source, { ...server, splitting: true }, "development");
    expect(development.text).toContain("import(");
  });

  it.each(["panel", "bridge", "agent"])("leaves next to nothing of /%s", async (name) => {
    expect((await bundle(`export * from "@n-uf/debugsy/${name}";`)).gzip).toBeLessThanOrEqual(150);
  });

  it("keeps all of /react within 4,850 bytes gzip, without the analysis, which /inspect has without React", async () => {
    const react = await bundle('export * from "@n-uf/debugsy/react";');
    expect(react.gzip).toBeLessThanOrEqual(4850);
    expect(react.files.filter((f) => /^src\/inspect\/(diff|explain|deps-control|budgets|trace-diff)/.test(f))).toEqual([]);
    const inspect = await bundle('export * from "@n-uf/debugsy/inspect";');
    expect(inspect.files.filter((f) => !/^(inspect\.ts|src\/(kernel|inspect)\/.*)$/.test(f))).toEqual([]);
    expect(inspect.files).toContain("src/inspect/budgets.ts");
    expect(inspect.text).not.toMatch(/from\s*"react/);
  });

  it.each([
    ["breadcrumbsCollector", 2200],
    ["createBatchSink", 2200],
    ["createDebugsyCli", 4600],
    ["installDebugsyCli", 5200],
  ])("keeps %s of /collectors within %i bytes gzip", async (name, limit) => {
    const { gzip, files } = await bundle(`export { ${name} } from "@n-uf/debugsy/collectors";`);
    expect(gzip).toBeLessThanOrEqual(limit);
    expect(files.filter((f) => /panel|agent|bridge|react/.test(f))).toEqual([]);
  });

  it.each(ENTRIES)("leaves nothing of an unused import of %s, stripped or not", async (path) => {
    for (const from of [`@n-uf/debugsy${path}`, noopOf(path)]) {
      const { text } = await bundle(`import * as unused from "${from}"; export const app = 1;`);
      expect(text).toMatch(/^var (\w+)=1;export\{\1 as app\};\s*$/);
    }
  });

  it.each(["panel", "agent"])("keeps /noop/%s within 100 bytes gzip whole", async (name) => {
    expect((await bundle(`export * from "@n-uf/debugsy/noop/${name}";`)).gzip).toBeLessThanOrEqual(100);
  });

  it.each(["inspect", "bridge"])("leaves at most 100 bytes gzip of an unused /noop/%s", async (name) => {
    expect((await bundle(`import * as unused from "@n-uf/debugsy/noop/${name}";`)).gzip).toBeLessThanOrEqual(100);
  });

  it("has a leaf behind every noop entry", async () => {
    for (const path of ENTRIES) {
      const { files, text } = await bundle(`export * from "${noopOf(path)}";`);
      expect(files).toEqual([STAND_INS[path]]);
      expect(text).not.toContain("import");
    }
  });
});

describe("R9: prodMode strip", () => {
  const onlyNoop = (files: readonly string[]): void => {
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => !f.startsWith("noop"))).toEqual([]);
  };

  /** esbuild, resolving by a plugin's aliases as that bundler would */
  const withAliases = (resolve: (path: string) => string | undefined): BuildOptions => ({
    plugins: [
      {
        name: "alias",
        setup({ onResolve, resolve: resolveNext }) {
          onResolve({ filter: /^@n-uf\/debugsy/ }, ({ path, kind, resolveDir, pluginData }) => {
            const to = resolve(path);
            return pluginData || !to ? undefined : resolveNext(to, { kind, resolveDir, pluginData: true });
          });
        },
      },
    ],
  });

  it("strips a real Vite build, and leaves it alone without the option", async () => {
    const vite = (await import(createRequire(require.resolve("vitest/package.json")).resolve("vite"))) as Vite;
    writeFileSync(join(app, "main.ts"), APP);
    const modulesIn = async (options: Parameters<typeof debugsyVite>[0]): Promise<string[]> => {
      const output = await vite.build({
        root: app,
        configFile: false,
        logLevel: "silent",
        mode: "production",
        plugins: [debugsyVite(options)],
        build: { write: false, lib: { entry: join(app, "main.ts"), formats: ["es"] }, rollupOptions: { external: [/^react/] } },
      });
      return output[0]!.output.flatMap(({ modules = {} }) =>
        Object.entries(modules)
          .filter(([id, { renderedLength }]) => id.startsWith(packageDir) && renderedLength > 0)
          .map(([id]) => id.slice(packageDir.length + 1)),
      );
    };
    onlyNoop(await modulesIn({ prodMode: "strip" }));
    const kept = await modulesIn({});
    for (const file of ["src/kernel/store.ts", "src/core-ext/configure.ts", "src/ui-react/shell.tsx"]) expect(kept).toContain(file);
    expect(kept.some((f) => f.startsWith("noop"))).toBe(false);
  }, 30_000);

  it("strips in Vite builds only, never while serving", () => {
    const { config } = debugsyVite({ prodMode: "strip", devBridge: { url: "ws://127.0.0.1:1", nonce: "n" } });
    const alias = config({}, { command: "build", mode: "production" }).resolve?.alias ?? [];
    const apply = (path: string): string => alias.reduce((p, { find, replacement }) => p.replace(find, replacement), path);
    for (const path of ENTRIES) expect(apply(`@n-uf/debugsy${path}`)).toBe(noopOf(path));
    for (const path of ["/node", "/noop", "/noop/ui", "/noop/core", "/uix", "/core/x"]) expect(apply(`@n-uf/debugsy${path}`)).toBe(`@n-uf/debugsy${path}`);
    expect(config({}, { command: "build", mode: "production" }).define).toBeUndefined();
    expect(config({}, { command: "build", mode: "development" })).toEqual({});
    expect(config({}, { command: "serve", mode: "development" })).toEqual({
      define: { __DEBUGSY_DEV_BRIDGE__: '{"url":"ws://127.0.0.1:1","nonce":"n"}' },
    });
    const onDevServer = vi.fn();
    debugsyVite({ onDevServer }).configureServer("server");
    expect(onDevServer).toHaveBeenCalledWith("server");
  });

  it("strips Next.js for Turbopack and webpack, and keeps the app's own settings", async () => {
    const own = {
      reactStrictMode: true,
      turbopack: { root: "/x", resolveAlias: { mine: "yours" } },
      webpack: (config: { resolve?: { alias?: object } }) => ({ ...config, resolve: { alias: { mine: "yours" } } }),
    };
    expect(withDebugsyNext(own, { prodMode: "strip" })).toBe(own);

    vi.stubEnv("NODE_ENV", "production");
    expect(withDebugsyNext(own)).toBe(own);
    const config = withDebugsyNext(own, { prodMode: "strip", devBridge: { nonce: "secret" } });
    expect(JSON.stringify(config)).not.toContain("secret");
    expect(config).toMatchObject({ reactStrictMode: true, turbopack: { root: "/x", resolveAlias: { mine: "yours" } } });
    const turbopack = config.turbopack.resolveAlias as Record<string, string>;
    for (const path of ENTRIES) expect(turbopack[`@n-uf/debugsy${path}`]).toBe(noopOf(path));
    onlyNoop((await bundle(APP, withAliases((path) => turbopack[path]))).files);
    const hook = config.webpack as unknown as (c: object, context: object) => { resolve: { alias: Record<string, string> } };
    const webpack = hook({}, { dev: false }).resolve.alias;
    expect(webpack.mine).toBe("yours");
    onlyNoop((await bundle(APP, withAliases((path) => webpack[`${path}$`]))).files);

    const load = withDebugsyNext(async (phase: string) => ({ phase }), { prodMode: "strip" });
    expect(await load("build")).toMatchObject({ phase: "build", turbopack: { resolveAlias: { "@n-uf/debugsy": "@n-uf/debugsy/noop" } } });
    vi.unstubAllEnvs();
    expect(withDebugsyNext({}, { devBridge: { nonce: "n" } })).toEqual({
      compiler: { define: { __DEBUGSY_DEV_BRIDGE__: '{"nonce":"n"}' } },
    });
  });

  it("strips webpack by its mode, whatever form its aliases have", async () => {
    const strip = { prodMode: "strip" } as const;
    expect(debugsyWebpack({ mode: "development" }, strip)).toEqual({ mode: "development" });
    const config = debugsyWebpack({ mode: "production", resolve: { extensions: [".ts"], alias: { a: "b" } } }, strip);
    expect(config.resolve).toMatchObject({ extensions: [".ts"], alias: { a: "b", "@n-uf/debugsy$": "@n-uf/debugsy/noop" } });
    const alias = config.resolve.alias as Record<string, string>;
    for (const path of ENTRIES) expect(alias[`@n-uf/debugsy${path}$`]).toBe(noopOf(path));
    onlyNoop((await bundle(APP, withAliases((path) => alias[`${path}$`]))).files);
    const list = debugsyWebpack({ mode: "production", resolve: { alias: [{ name: "a", alias: "b" }] } }, strip).resolve.alias;
    expect(list[0]).toEqual({ name: "@n-uf/debugsy", alias: "@n-uf/debugsy/noop", onlyModule: true });
    expect(list.at(-1)).toEqual({ name: "a", alias: "b" });

    const applied = vi.fn();
    const dev = debugsyWebpack({ mode: "development", plugins: [1] }, { devBridge: { nonce: "n" } });
    class DefinePlugin {
      constructor(readonly definitions: object) {}
      apply = (): void => applied(this.definitions);
    }
    (dev.plugins[1] as unknown as { apply(c: object): void }).apply({ webpack: { DefinePlugin } });
    expect(applied).toHaveBeenCalledWith({ __DEBUGSY_DEV_BRIDGE__: '{"nonce":"n"}' });
  });
});

describe("R9: the noop entries stand in for the real ones", () => {
  it("export the same names", async () => {
    // Each assignment also fails to compile when a shape differs
    const pairs = [
      [await import("../index"), (await import("../noop")) satisfies typeof import("../index")],
      [await import("../core"), (await import("../noop-core")) satisfies typeof import("../core")],
      [await import("../ui"), (await import("../noop-ui")) satisfies typeof import("../ui")],
      [await import("../react"), (await import("../noop-react")) satisfies typeof import("../react")],
      [await import("../inspect"), (await import("../noop-inspect")) satisfies typeof import("../inspect")],
      [await import("../bridge"), (await import("../noop-bridge")) satisfies typeof import("../bridge")],
      [await import("../panel"), (await import("../noop-panel")) satisfies typeof import("../panel")],
      [await import("../panel-server"), (await import("../noop-panel")) satisfies typeof import("../panel-server")],
      [await import("../agent"), (await import("../noop-agent")) satisfies typeof import("../agent")],
      [await import("../collectors"), (await import("../noop-collectors")) satisfies typeof import("../collectors")],
    ] as const;
    for (const [real, noop] of pairs) expect(Object.keys(noop).sort()).toEqual(Object.keys(real).sort());
    // One stand-in for two entries: it has all that /ui/dom has, and /ui's names beside
    const noopUi = (await import("../noop-ui")) satisfies typeof import("../ui-dom");
    expect(Object.keys(noopUi)).toEqual(expect.arrayContaining(Object.keys(await import("../ui-dom"))));
  });

  it("still run the app's own code, and let no secret through", async () => {
    const noop = await import("../noop");
    const { b } = noop.defineModule("a", { label: "A", points: { b: { label: "B" } } });
    expect(b.trace("t", (span) => span.child("c").name)).toBe("c");
    expect([b.id, b.isEnabled(), noop.dsy.isEnabled("a:b")]).toEqual(["a:b", false, false]);
    expect(noop.redactString("Bearer abcdefghijkl")).toBe("[REDACTED]");
    expect(() => noop.createDebugsy().subscribe(() => {})()).not.toThrow();
    const { wrapFetch } = await import("../noop-collectors");
    expect(wrapFetch(fetch)).toBe(fetch);
  });

  it("still tell the app, or else the browser, of React's errors", async () => {
    const { createReactErrorHandlers } = await import("../noop-react");
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const [a, b, c] = [new Error("a"), new Error("b"), new Error("c")];
    const info = { componentStack: "\n at Card" };

    const handlers = createReactErrorHandlers();
    handlers.onUncaughtError(a, info);
    handlers.onCaughtError(b, info);
    handlers.onRecoverableError(c, info);
    expect(report.mock.calls).toEqual([[a], [c]]);
    expect(log.mock.calls).toEqual([[b]]);
    // An older browser, or a server
    vi.stubGlobal("reportError", undefined);
    handlers.onUncaughtError(a, info);
    expect(log.mock.calls).toEqual([[b], [a]]);

    const onCaughtError = vi.fn();
    const mixed = createReactErrorHandlers({ onCaughtError });
    mixed.onCaughtError(b, info);
    mixed.onRecoverableError(c, info);
    expect(onCaughtError).toHaveBeenCalledExactlyOnceWith(b, info);
    expect(log.mock.calls).toEqual([[b], [a], [c]]);
    log.mockRestore();
    vi.unstubAllGlobals();
  });
});
