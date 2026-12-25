// Checks the built package (dist/) after `tsup`:
// 1. every module imports only react, react-dom, its own files and, for the Node entries, node:*; no CSS, no @n-uf/*;
// 2. "use client" starts react.js, panel.js, panel-live.js, agent.js and ui.js, and nothing else (a client core
//    couldn't log on a server);
// 3. process.env.NODE_ENV is left for the app's bundler;
// 4. the core, inspect.js, bridge.js and ui-dom.js, with every chunk they load, hold no React, and the core no panel or
//    agent tools; the entries import each other downward only;
// 5. all source layers L0–L4, dynamic imports and type imports included: L0 (src/kernel, core.ts, src/ui-dom, ui-dom.ts),
//    L1 (src/core-ext, index.ts, src/inspect, inspect.ts, src/bridge, bridge.ts, src/ui-react, ui.ts), L2 (src/react,
//    react.ts, src/collectors, collectors.ts, node.ts), L3 (src/agent, agent.ts, src/panel, panel.ts, panel-live.ts, panel-server.ts),
//    and L4 (src/bundler, vite.ts, next.ts, webpack.ts, noop*.ts) import strictly downward only; retired folders in GONE
//    may not return;
// 6. production bundles (made here with tsup's own esbuild, React left out, gzip -9): the budgets in LIMITS, in
//    decimal bytes; the built-in points' descriptions and the questions about the environment are gone; the panel is
//    `() => null` to a Server Component and next to nothing in the browser, as are the agent tools; `panel/live`
//    keeps its shell, a tray that is open and all it fetches later, bundled with splitting, within a budget each; hooks
//    bring none of them;
//    what `noop` leaves behind;
// 7. Node imports the entries without a window, the server's default log keeps nothing on globalThis, concurrent
//    scopes don't mix, and what a server adds to redact as it starts holds in them;
// 8. the UI kit's stylesheet, gzip -9.
// Prints the sizes, and a list of problems. Exits 1 when there is one.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
/** Bytes gzip of a production bundle, by what an app imports. test/r9-bundler-dce.test.ts has most of them too. */
const LIMITS = [
  ["core, every export", 'export * from "./core.js";', 5000],
  ["index, defineModule and dsy", 'export { defineModule, dsy } from "./index.js";', 4150],
  ["index, every export", 'export * from "./index.js";', 7350],
  ["react, every export", 'export * from "./react.js";', 4850],
  ["react, hooks", 'export { useWhyRendered, useRenderTracker, DebugsyProfiler } from "./react.js";', 300],
  ["bridge, every export", 'export * from "./bridge.js";', 150],
  ["ui-dom, mountHeadlessAgentPill", 'export { mountHeadlessAgentPill } from "./ui-dom.js";', 1650],
];
/** Each export of `/collectors` by itself: without `dsy` behind it, with it, and with all of `dsy` on the console */
const COLLECTOR_LIMITS = { breadcrumbsCollector: 2200, createBatchSink: 2200, installDebugsyCli: 5200 };
const COLLECTOR_LIMIT = 4600;
/** `HOST_CSS` and `UI_CSS`, before any plugin adds to them */
const UI_CSS_LIMIT = 2650;
/**
 * `panel/live` in an app that splits its code: what is in the page from the start, that with what an open tray fetches,
 * and all chunks fetched later, which nobody has unless they open every view
 */
const PANEL_SHELL_LIMIT = 15000;
const PANEL_TRAY_LIMIT = 31000;
const PANEL_LAZY_LIMIT = 60000;
const SHELL_LIMIT = 150;
const NOOP_LIMIT = 100;

const CLIENT = ["react.js", "panel.js", "panel-live.js", "agent.js", "ui.js"];
const NOOP = ["", "-core", "-react", "-inspect", "-panel", "-bridge", "-agent", "-collectors", "-ui"].map((name) => `noop${name}.js`);
const NODE = ["vite.js", "next.js", "webpack.js", "node.js"];
const ENTRIES = ["index.js", "core.js", "inspect.js", "collectors.js", "panel-server.js", "bridge.js", "ui-dom.js", ...CLIENT, ...NOOP, ...NODE];
/** What the files of a layer may import, by where they are: folders of the source, and packages (L0–L4) */
const LAYERS = [
  ["src/kernel/", ["./src/kernel/"]],
  ["core.ts", ["./src/kernel/"]],
  ["src/ui-dom/", ["./src/ui-dom/"]],
  ["ui-dom.ts", ["./src/ui-dom/"]],
  ["src/core-ext/", ["./src/kernel/", "./src/core-ext/"]],
  ["index.ts", ["./src/kernel/", "./src/core-ext/"]],
  ["src/inspect/", ["./src/kernel/", "./src/inspect/"]],
  ["inspect.ts", ["./src/inspect/"]],
  ["src/bridge/", ["./src/kernel/", "./src/ui-dom/", "./src/bridge/"]],
  ["bridge.ts", ["./src/bridge/"]],
  ["src/ui-react/", ["./src/ui-react/", "./src/ui-dom/", "react/", "react-dom/"]],
  ["ui.ts", ["./src/ui-react/"]],
  ["src/react/", ["./src/react/", "./src/kernel/", "./src/core-ext/", "./src/inspect/", "react/", "react-dom/"]],
  ["react.ts", ["./src/react/", "./src/inspect/"]],
  ["src/collectors/", ["./src/collectors/", "./src/kernel/", "./src/core-ext/", "./src/inspect/"]],
  ["collectors.ts", ["./src/collectors/"]],
  ["node.ts", ["./src/kernel/", "./src/core-ext/", "node:async_hooks/"]],
  ["src/agent/", ["./src/agent/", "./src/kernel/", "./src/core-ext/", "./src/inspect/", "./src/bridge/", "./src/react/"]],
  ["agent.ts", ["./src/agent/"]],
  [
    "src/panel/",
    ["./src/panel/", "./src/kernel/", "./src/core-ext/", "./src/inspect/", "./src/ui-dom/", "./src/ui-react/", "./src/bridge/", "./src/react/", "react/", "react-dom/"],
  ],
  ["panel.ts", ["./src/panel/", "react/"]],
  ["panel-live.ts", ["./src/panel/"]],
  ["panel-server.ts", ["./src/panel/", "./panel/", "react/"]],
  ["src/bundler/", ["./src/bundler/", "node:"]],
  ["vite.ts", ["./src/bundler/", "node:"]],
  ["next.ts", ["./src/bundler/"]],
  ["webpack.ts", ["./src/bundler/"]],
  ["noop.ts", ["./index/", "./src/kernel/types/"]],
  ["noop-core.ts", ["./core/", "./src/kernel/types/"]],
  ["noop-react.ts", ["./react/", "./src/kernel/types/"]],
  ["noop-inspect.ts", ["./inspect/"]],
  ["noop-panel.ts", ["./panel/"]],
  ["noop-bridge.ts", ["./bridge/"]],
  ["noop-agent.ts", ["./agent/"]],
  ["noop-collectors.ts", ["./collectors/"]],
  ["noop-ui.ts", ["./ui/"]],
];
/** Folders whose files have moved to a layer of their own, and may not come back */
const GONE = ["src/core", "src/panel-ux"];

const problems = [];
const sizes = {};
const check = (ok, problem) => {
  if (!ok) problems.push(problem);
};

/** Every module a source file names: `import`, `export … from`, `import()`, `require()`, and types' `import("…")` */
function importsOf(path) {
  const found = [];
  const visit = (node) => {
    const [first] = ts.isCallExpression(node) ? node.arguments : [];
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) found.push(node.moduleSpecifier);
    else if (ts.isExternalModuleReference(node)) found.push(node.expression);
    else if (ts.isImportTypeNode(node)) found.push(node.argument.literal);
    else if (first && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(source) === "require")) {
      found.push(first);
    }
    ts.forEachChild(node, visit);
  };
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  visit(source);
  // One that isn't a plain string can't be followed, so it counts as a way out
  return found.filter(Boolean).map((node) => (ts.isStringLiteralLike(node) ? node.text : `(${node.getText(source)})`));
}

const posix = (path) => relative(root, path).split(sep).join("/");
for (const [layer, allowed] of LAYERS) {
  const sources = layer.endsWith("/")
    ? readdirSync(join(root, layer), { recursive: true }).filter((f) => /\.[cm]?[jt]sx?$/.test(f)).map((f) => join(root, layer, f))
    : [join(root, layer)];
  let seen = 0;
  for (const path of sources) {
    for (const name of importsOf(path)) {
      seen++;
      const to = name.startsWith(".") ? `./${posix(resolve(dirname(path), name))}` : name;
      // `../ui-dom` is the folder's own index
      check(allowed.some((folder) => `${to}/`.startsWith(folder)), `layers: ${posix(path)} imports ${name}`);
    }
  }
  // Without these the check would pass on nothing
  check(seen > 0, `layers: no import was read in ${layer}`);
}
for (const folder of GONE) check(!existsSync(join(root, folder)), `layers: ${folder} is back`);

const files = existsSync(dist) ? readdirSync(dist).filter((f) => f.endsWith(".js")) : [];
const missing = problems.length;
for (const entry of ENTRIES) {
  check(files.includes(entry), `${entry}: missing`);
  check(existsSync(join(dist, entry.replace(/\.js$/, ".d.ts"))), `${entry}: no type definitions`);
}
if (problems.length > missing) finish();

const read = (file) => readFileSync(join(dist, file), "utf8");
const { build } = createRequire(createRequire(import.meta.url).resolve("tsup"))("esbuild");

/** What each module imports, as it is written there. esbuild lists imports only when it bundles. */
const { metafile } = await build({
  entryPoints: files.map((file) => join(dist, file)),
  outdir: "out",
  bundle: true,
  format: "esm",
  packages: "external",
  write: false,
  metafile: true,
  logLevel: "silent",
});
const imports = new Map(
  Object.entries(metafile.inputs).map(([path, { imports: list }]) => [basename(path), list.map((i) => i.original ?? i.path)]),
);
// Without these every check of the graph below would pass on an empty one
for (const file of files) check(imports.has(file), `${file}: its imports weren't read`);
check(imports.get("node.js")?.includes("node:async_hooks"), "node.js: node:async_hooks isn't among its imports");
check((imports.get("react.js")?.length ?? 0) > 0, "react.js: no imports were read");

for (const file of files) {
  const code = read(file);
  for (const path of imports.get(file) ?? []) {
    const own = /^\.\/[\w.-]+\.js$/.test(path);
    const peer = /^(react|react-dom)(\/|$)/.test(path);
    const node = NODE.includes(file) && path.startsWith("node:");
    check(own || peer || node, `${file}: imports ${path}`);
  }
  const directive = /^\s*["']use client["']/m.test(code);
  check(directive === CLIENT.includes(file), `${file}: ${directive ? "has" : "lacks"} "use client"`);
  if (directive) check(code.startsWith('"use client";'), `${file}: "use client" isn't its first line`);
}
check(
  files.some((file) => read(file).includes("process.env.NODE_ENV")),
  "dist: process.env.NODE_ENV was replaced at build time",
);

/** A module and all it loads, itself included */
function closure(entry) {
  const seen = new Set([entry]);
  for (const file of seen) {
    for (const path of imports.get(file) ?? []) if (path.startsWith("./")) seen.add(path.slice(2));
  }
  return [...seen];
}
/** Never `agent.js` or `collectors.js` */
const PANEL_DOWNWARD = ["ui.js", "ui-dom.js", "inspect.js", "bridge.js", "react.js", "index.js", "core.js"];
/** The entries a module may load besides chunks; none may load anything above it */
const DOWNWARD = {
  "core.js": [],
  "inspect.js": [],
  "ui-dom.js": [],
  "bridge.js": ["ui-dom.js"],
  "ui.js": ["ui-dom.js"],
  "panel.js": PANEL_DOWNWARD,
  "panel-live.js": PANEL_DOWNWARD,
  "agent.js": ["react.js", "index.js"],
  "panel-server.js": ["panel.js", ...PANEL_DOWNWARD],
};
for (const entry of ENTRIES) {
  for (const file of closure(entry)) {
    if (file === entry || !ENTRIES.includes(file)) continue;
    check((DOWNWARD[entry] ?? ["index.js"]).includes(file), `${entry}: loads ${file}`);
  }
}
for (const leaf of [...NOOP, ...NODE]) check(closure(leaf).length === 1, `${leaf}: loads ${closure(leaf).slice(1).join(", ")}`);
const UPPER = ["DebugsyPanel", "enableAgent", "getAgentKernel"];
/** Names that the files of an entry may not hold: of the layers above, and for `/core` of the rest of the core too */
const ABOVE = {
  "index.js": UPPER,
  "inspect.js": UPPER,
  // It names `enableAgent` in what it tells an agent it may not do
  "bridge.js": ["DebugsyPanel", "getAgentKernel", "@n-uf/debugsy.store", "DevtoolsShell"],
  "core.js": [...UPPER, "computeChangeVerdict", "configureDebugsy", "exportTrace", "parseTrace", "exposeConsole", "snapshotValue"],
  "ui-dom.js": [...UPPER, "@n-uf/debugsy.store", "DevtoolsShell"],
};
for (const [entry, above] of Object.entries(ABOVE)) {
  for (const file of closure(entry)) {
    const code = read(file);
    for (const marker of above) check(!code.includes(marker), `${entry}: ${file} holds ${marker}`);
    for (const path of imports.get(file) ?? []) check(!/^react/.test(path), `${entry}: ${file} imports ${path}`);
  }
}

/** An app's production bundle of `contents`, with React left out of it. `options` are esbuild's */
async function bundle(contents, options) {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: dist },
    bundle: true,
    minify: true,
    write: false,
    format: "esm",
    target: "es2022",
    packages: "external",
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
    ...options,
  });
  const [{ text, contents: bytes }] = outputFiles;
  return { text, gzip: gzipSync(bytes, { level: 9 }).length };
}
const whole = (file) => bundle(`export * from "./${file}";`);

for (const [name, contents, limit] of LIMITS) {
  const { gzip, text } = await bundle(contents);
  sizes[`${name} (at most ${limit})`] = gzip;
  check(gzip <= limit, `${name}: ${gzip} bytes gzip in production, over ${limit}`);
  if (!name.startsWith("react")) check(!/from\s*"react/.test(text), `${name}: a production bundle imports React`);
  // The words of a built-in point's description, and what opens a value: both for development only
  for (const marker of ["Commits of the components", "react.transitional.element"]) {
    check(!text.includes(marker), `${name}: a production bundle holds "${marker}"`);
  }
}
const leaves = metafile.outputs["out/collectors.js"]?.exports ?? [];
check(leaves.length > 0, "collectors.js: its exports weren't read");
for (const name of Object.keys(COLLECTOR_LIMITS)) check(leaves.includes(name), `collectors.js: no ${name}, which has a limit of its own`);
for (const name of leaves) {
  const limit = COLLECTOR_LIMITS[name] ?? COLLECTOR_LIMIT;
  const { gzip, text } = await bundle(`export { ${name} } from "./collectors.js";`);
  sizes[`collectors, ${name} (at most ${limit})`] = gzip;
  check(gzip <= limit, `collectors, ${name}: ${gzip} bytes gzip in production, over ${limit}`);
  check(!/from\s*"react/.test(text), `collectors, ${name}: a production bundle imports React`);
}
sizes["inspect, every export"] = (await whole("inspect.js")).gzip;
{
  // Whether values show is settled in a production build, so nothing is left that asks. Read by name, so not minified.
  const { text } = await bundle('export * from "./core.js";', { minifyIdentifiers: false, minify: false, minifySyntax: true });
  check(text.includes("shapeOf"), "core: the names in a production bundle weren't read");
  for (const name of ["revealsValues", "hidesValues", "openValue"]) check(!text.includes(name), `core: a production bundle holds ${name}`);
}

const server = await bundle('export { DebugsyPanel } from "./panel-server.js";');
sizes["panel-server"] = server.gzip;
check(/^var (\w+)=\(\)=>null;export\{\1 as DebugsyPanel\};\s*$/.test(server.text), `panel-server: not () => null in production: ${server.text}`);
for (const file of ["panel.js", "agent.js"]) {
  const { gzip } = await whole(file);
  sizes[file.replace(".js", "")] = gzip;
  check(gzip <= SHELL_LIMIT, `${file}: ${gzip} bytes gzip in production, over ${SHELL_LIMIT}`);
}

{
  // As an app's bundler splits it: what comes with the page, and what is fetched as the panel's parts first show
  const { outputFiles, metafile: split } = await build({
    entryPoints: [join(dist, "panel-live.js")],
    bundle: true,
    splitting: true,
    minify: true,
    write: false,
    metafile: true,
    format: "esm",
    target: "es2022",
    packages: "external",
    define: { "process.env.NODE_ENV": '"production"' },
    outdir: "out",
    logLevel: "silent",
  });
  const chunks = new Map(outputFiles.map(({ path, contents, text }) => [basename(path), { gzip: gzipSync(contents, { level: 9 }).length, text }]));
  const loads = new Map(Object.entries(split.outputs).map(([path, { imports: list }]) => [basename(path), list.filter(({ external }) => !external)]));
  /** A chunk and those it imports, without what it only fetches later */
  const statically = (entry) => {
    const seen = new Set([entry]);
    for (const file of seen) for (const { kind, path } of loads.get(file)) if (kind === "import-statement") seen.add(basename(path));
    return seen;
  };
  const sum = (names) => [...names].reduce((total, name) => total + chunks.get(name).gzip, 0);
  const shell = statically("panel-live.js");
  const lazy = [...chunks.keys()].filter((name) => !shell.has(name));
  sizes[`panel-live, what it imports (at most ${PANEL_SHELL_LIMIT})`] = sum(shell);
  sizes[`panel-live, all it fetches later (at most ${PANEL_LAZY_LIMIT})`] = sum(lazy);
  const fetched = (part) => new Set([...chunks.keys()].filter((name) => name.startsWith(`${part}-`)).flatMap((name) => [...statically(name)]));
  const [tray, log] = [fetched("tray"), fetched("log-view")];
  check(tray.size > 0 && log.size > 0, "panel-live: its parts weren't found by their names");
  const trayTotal = sum(new Set([...shell, ...tray]));
  sizes[`panel-live, with the tray open (at most ${PANEL_TRAY_LIMIT})`] = trayTotal;
  check(trayTotal <= PANEL_TRAY_LIMIT, `panel-live: ${trayTotal} bytes gzip in production with the tray open, over ${PANEL_TRAY_LIMIT}`);
  // For whoever wonders what the full view costs. No limit of its own: it is a part of the two around it
  sizes["panel-live, with the full log open"] = sum(new Set([...shell, ...tray, ...log]));
  check(sum(shell) <= PANEL_SHELL_LIMIT, `panel-live: imports ${sum(shell)} bytes gzip in production, over ${PANEL_SHELL_LIMIT}`);
  check(sum(lazy) <= PANEL_LAZY_LIMIT, `panel-live: fetches ${sum(lazy)} bytes gzip in production, over ${PANEL_LAZY_LIMIT}`);
  check(lazy.length >= 8, `panel-live: only ${lazy.length} chunks are fetched later`);
  const inShell = [...shell].map((name) => chunks.get(name).text).join("\n");
  check(inShell.includes("debugsy-host"), "panel-live: a production bundle lacks the panel");
  const inLazy = lazy.map((name) => chunks.get(name).text).join("\n");
  // The help, the value tree, the list and the palette come when they are asked for
  for (const marker of ["What it does", "dbg-node", "treegrid", "Type a command", "Copy a brief for an agent"]) {
    check(!inShell.includes(marker), `panel-live: the shell holds "${marker}"`);
    // Or the check above would pass on words that are nowhere
    check(inLazy.includes(marker), `panel-live: "${marker}" is in no chunk, so it tells nothing of the shell`);
  }
  // A setting of the hooks', which log nothing in a live site
  check(!inLazy.includes("initPhaseMs"), "panel-live: a production bundle holds the dependency control");
}

const hooks = await bundle('export { useWhyRendered, useRenderTracker, DebugsyProfiler } from "./react.js";');
for (const marker of ["DebugsyPanel", "enableAgent", "data-debugsy-highlight", "__REACT_DEVTOOLS_GLOBAL_HOOK__", "churns"]) {
  check(!hooks.text.includes(marker), `react: a production bundle of the hooks holds ${marker}`);
}

for (const file of NOOP) {
  // What stays by itself, whether or not the app uses the names
  const { gzip } = await bundle(`import * as unused from "./${file}";`);
  sizes[`${file.replace(".js", "")}, unused`] = gzip;
  check(gzip <= NOOP_LIMIT, `${file}: leaves ${gzip} bytes gzip behind, over ${NOOP_LIMIT}`);
  sizes[`${file.replace(".js", "")}, every export`] = (await whole(file)).gzip;
}
for (const name of ["noop-panel", "noop-agent"]) {
  check(sizes[`${name}, every export`] <= NOOP_LIMIT, `${name}.js: ${sizes[`${name}, every export`]} bytes gzip, over ${NOOP_LIMIT}`);
}

{
  // Even when something above has failed: what is over its budget may still be right, or wrong here too
  try {
    check(typeof window === "undefined", "Node check: a window exists, so this is no server check");
    const before = Reflect.ownKeys(globalThis).length;
    const load = (file) => import(pathToFileURL(join(dist, file)).href);
    const [lib, panel, node, core, ui, inspect, bridge] = await Promise.all(
      ["index.js", "panel-server.js", "node.js", "core.js", "ui-dom.js", "inspect.js", "bridge.js", "collectors.js", "vite.js", "next.js", "webpack.js", ...NOOP].map(load),
    );
    // Without a window: the analysis works, and there is no bridge, which is no reason to fail
    const { pass, verdicts } = inspect.evaluateBudgets(lib.dsy.getSnapshot(), { maxErrors: 0 });
    check(pass && verdicts.length === 1, "inspect.js: a budget of an empty log doesn't pass in Node");
    check(inspect.readHealthMetrics().debugsy.eventCount === 0, "inspect.js: no health in Node");
    const handle = bridge.registerAgentNamespace({ namespace: "check", version: "1", label: "Check", tools: [] });
    handle.unregister();
    check(bridge.getPageAgentBridge() === null, "bridge.js: a bridge where there is no page");
    const css = gzipSync(ui.HOST_CSS + ui.UI_CSS, { level: 9 }).length;
    sizes[`ui-dom, HOST_CSS and UI_CSS (at most ${UI_CSS_LIMIT})`] = css;
    check(css <= UI_CSS_LIMIT, `ui-dom: ${css} bytes gzip of CSS, over ${UI_CSS_LIMIT}`);
    check(core.dsy === lib.dsy && core.getKernel().dsy === lib.dsy, "core.js: its dsy isn't the one of index.js");

    const point = lib.defineModule("check", { label: "Check", points: { dist: { label: "dist" } } }).dist;
    const received = [];
    const remove = lib.addCollector({ id: "check", onBatch: (events) => void received.push(...events) });
    point.info("logged in Node", { password: "hunter2" });
    await sleep(0);
    check(received.length === 1, "server: a collector didn't get the event");
    check(!JSON.stringify(received).includes("hunter2"), "server: a secret reached a collector");
    remove();
    check(lib.dsy.getSnapshot().events.length === 0, "server: the default log keeps events");
    check(Reflect.ownKeys(globalThis).length === before, "server: the default log writes to globalThis");
    check(typeof panel.DebugsyPanel === "function", "panel-server.js: no DebugsyPanel");

    const request = (name) =>
      node.runWithDebugsyScope(async (debugsy) => {
        point.info(`${name} starts`);
        await sleep(5);
        point.info(`${name} ends`);
        return debugsy.getSnapshot().events.map((event) => event.message);
      });
    const [a, b] = await Promise.all([request("a"), request("b")]);
    check(a.join() === "a starts,a ends" && b.join() === "b starts,b ends", `node: scopes mix: ${JSON.stringify([a, b])}`);
    check(lib.dsy.getSnapshot().events.length === 0, "node: a scope's events reached the default log");

    // node.js is a bundle of its own: it finds what the others have added on globalThis, there from the first to the last
    const keys = Reflect.ownKeys(globalThis).length;
    const forget = core.addRedactor({ id: "check", patterns: [/starts|ends/] });
    const redacted = await request("c");
    check(redacted.join() === "c [REDACTED],c [REDACTED]", `node: a redactor added at startup is lost in a scope: ${JSON.stringify(redacted)}`);
    forget();
    check(Reflect.ownKeys(globalThis).length === keys, "server: a redactor that was removed leaves something on globalThis");
  } catch (error) {
    problems.push(`Node check failed: ${error instanceof Error ? error.stack : String(error)}`);
  }
}
finish();

function finish() {
  if (problems.length === 0) console.log("dist check ok");
  console.log("Production bundles, bytes gzip:");
  for (const [name, size] of Object.entries(sizes)) console.log(`  ${name}: ${size}`);
  if (problems.length === 0) return;
  console.error(`dist check failed:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
