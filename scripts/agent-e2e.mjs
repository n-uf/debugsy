// End-to-end test of the agent path with real processes: `pnpm turbo run build`, then `pnpm test:agent-e2e`.
// A React 19 development fixture bundled from the built packages runs in headless Chromium. It is asked through the
// real broker (`debugsy serve`), the real stdio MCP server (`debugsy-mcp`), the real command line and the real
// development route. Prints a Markdown table; exits 0 when every check passes, 1 otherwise.
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIBRARY = path.join(ROOT, "packages/debugsy");
const MCP = path.join(ROOT, "packages/debugsy-mcp");
const CLI_BIN = path.join(MCP, "bin/debugsy.mjs");
const MCP_BIN = path.join(MCP, "bin/debugsy-mcp.mjs");

const STEP_MS = 10_000;
/** Longer than the broker waits for a tab */
const RPC_MS = 15_000;
/** Under the job's own limit, so that a run that hangs still says where */
const RUN_MS = 4 * 60_000;
/** Time enough for a page to connect, were it going to */
const QUIET_MS = 2_000;
const CSP = "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'";
const EVIL_ORIGIN = "https://evil.example";
const NO_TAB = -32002;

/** Put together at run time, here and in the page, so that no file holds what looks like a key */
const SECRET_PARTS = ["sk", "live", "e2e000111222333"];
const SECRET = SECRET_PARTS.join("_");
/** Its last part alone would already be a leak */
const SECRET_TAIL = SECRET_PARTS.at(-1);

const scrub = (text) => String(text).replaceAll(SECRET, "‹secret›").replaceAll(SECRET_TAIL, "‹secret›");

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

function noLeak(value, where) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  expect(!text.includes(SECRET_TAIL), `the secret shows in ${where}`);
}

// ── results ─────────────────────────────────────────────────────────────────

const NAMES = {
  1: "WS pairing and stdio MCP",
  2: "strict CSP: SSE and POST through /api/debugsy",
  3: "command line: overview, why, inspect-trace",
  4: "strangers are refused",
  5: "AgentStrip, KILL and the latch over a reload",
  6: "in-page window.__DEBUGSY_AGENT__",
};
const results = new Map(Object.keys(NAMES).map((id) => [id, { ok: false, detail: "not run" }]));

/** The first line, and where Playwright's call log says what it was waiting for */
function firstLine(error) {
  const [first, ...rest] = String(error?.message ?? error).split("\n");
  const waiting = rest.find((line) => line.includes("waiting for "));
  return scrub(waiting ? `${first} ${waiting.trim()}` : first);
}

async function check(id, run) {
  try {
    results.set(String(id), { ok: true, detail: (await run()) ?? "" });
  } catch (error) {
    results.set(String(id), { ok: false, detail: firstLine(error) });
  }
  const { ok, detail } = results.get(String(id));
  console.log(`${ok ? "PASS" : "FAIL"} ${id}. ${NAMES[id]}: ${scrub(detail)}`);
}

let setupError = "";

function printSummary() {
  const cell = (text) => scrub(text).replaceAll("|", "\\|").replaceAll("\n", " ");
  console.log("\n| # | check | result | detail |\n|---|---|---|---|");
  for (const [id, { ok, detail }] of results) console.log(`| ${id} | ${cell(NAMES[id])} | ${ok ? "PASS" : "FAIL"} | ${cell(detail)} |`);
  if (setupError) console.log(`\nThe run stopped: ${scrub(setupError)}`);
  const passed = [...results.values()].filter(({ ok }) => ok).length;
  console.log(`\n${passed} of ${results.size} checks passed`);
  return !setupError && passed === results.size;
}

// ── processes ───────────────────────────────────────────────────────────────

const TMP = mkdtempSync(path.join(tmpdir(), "debugsy-agent-e2e-"));
const SESSIONS = path.join(TMP, "sessions");
// The development route runs in this process: it reads both
process.env.DEBUGSY_CACHE_DIR = SESSIONS;
process.env.NODE_ENV = "development";
const childEnv = { ...process.env };
delete childEnv.DEBUGSY_PORT;
delete childEnv.DEBUGSY_ALLOW_ORIGIN;

/** Every process started and not yet reaped */
const children = new Set();
/** Every process there was, for what it printed */
const printed = [];
/** The ones that have to outlive the run */
const services = [];

const isRunning = ({ child }) => child.exitCode === null && child.signalCode === null;

/** In a process group of its own, so that it and whatever it starts end together */
function launch(name, args) {
  const child = spawn(process.execPath, args, { cwd: ROOT, env: childEnv, detached: true, stdio: ["pipe", "pipe", "pipe"] });
  const proc = { name, child, out: "", err: "" };
  child.stdout.on("data", (chunk) => (proc.out += chunk));
  child.stderr.on("data", (chunk) => (proc.err += chunk));
  child.stdin.on("error", () => {});
  child.on("error", (error) => (proc.err += String(error)));
  proc.closed = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
  children.add(proc);
  printed.push(proc);
  return proc;
}

function signalGroup({ child }, signal) {
  if (!child.pid) return false;
  try {
    process.kill(-child.pid, signal);
    return true;
  } catch {
    return false; // the whole group has ended
  }
}

async function reap(proc) {
  if (signalGroup(proc, "SIGTERM")) {
    // Signal 0 only asks whether anything in the group is still there
    for (let i = 0; i < 30 && signalGroup(proc, 0); i++) await sleep(100);
    signalGroup(proc, "SIGKILL");
  }
  await Promise.race([proc.closed, sleep(2000, undefined, { ref: false })]);
  children.delete(proc);
}

function assertAlive() {
  for (const proc of services) {
    const { exitCode, signalCode } = proc.child;
    expect(isRunning(proc), `${proc.name} exited (${exitCode ?? signalCode}): ${proc.err.trim().split("\n").at(-1) ?? ""}`);
  }
}

process.on("exit", () => {
  for (const proc of children) signalGroup(proc, "SIGKILL");
  rmSync(TMP, { recursive: true, force: true });
});
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(signal, () => process.exit(code));
}

/** Asks from here, again and again. `page.waitForFunction` would need `eval`, which the strict page forbids. */
async function until(what, probe, ms = STEP_MS) {
  const deadline = Date.now() + ms;
  for (;;) {
    assertAlive();
    const value = await probe();
    if (value) return value;
    expect(Date.now() < deadline, `no ${what} within ${ms / 1000} s`);
    await sleep(100);
  }
}

// ── broker, MCP and command line ────────────────────────────────────────────

/** `debugsy serve`, and the file through which programs find it */
async function startBroker() {
  const proc = launch("debugsy serve", [CLI_BIN, "serve"]);
  services.push(proc);
  await until("line from debugsy serve", () => proc.out.includes("\n"));
  const [file, ...others] = readdirSync(SESSIONS).filter((name) => name.endsWith(".json"));
  expect(file && others.length === 0, `expected one session file, found ${others.length + (file ? 1 : 0)}`);
  return JSON.parse(readFileSync(path.join(SESSIONS, file), "utf8"));
}

function startMcp() {
  const proc = launch("debugsy-mcp", [MCP_BIN]);
  services.push(proc);
  const waiting = new Map();
  let nextId = 1;
  createInterface({ input: proc.child.stdout }).on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      for (const { reject } of waiting.values()) reject(new Error("debugsy-mcp printed a line that isn't JSON"));
      return;
    }
    waiting.get(message.id)?.resolve(message);
  });
  proc.closed.then(() => {
    for (const { reject } of waiting.values()) reject(new Error(`debugsy-mcp exited: ${proc.err.trim()}`));
  });

  const send = (message) => proc.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const request = (method, params) => {
    assertAlive();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method}: no answer within ${RPC_MS / 1000} s`)), RPC_MS);
      const settle = (done) => (value) => {
        clearTimeout(timer);
        waiting.delete(id);
        done(value);
      };
      waiting.set(id, { resolve: settle(resolve), reject: settle(reject) });
      send({ id, method, params });
    });
  };
  /** One tool call, whether or not the tool says it failed */
  const tool = async (name, args = {}) => {
    const { result, error } = await request("tools/call", { name, arguments: args });
    expect(!error, `${name}: ${error?.message}`);
    const [content] = result.content;
    noLeak(content.text, `the answer of ${name}`);
    return { isError: result.isError, body: JSON.parse(content.text), text: content.text };
  };
  /** A tool call that has to succeed */
  const ask = async (name, args) => {
    const { isError, body } = await tool(name, args);
    expect(!isError && !body.error, `${name}: ${body.error?.message}`);
    return body;
  };
  return { request, notify: (method) => send({ method }), tool, ask };
}

async function cli(...args) {
  const proc = launch(`debugsy ${args[0]}`, [CLI_BIN, ...args]);
  proc.child.stdin.end();
  const timer = setTimeout(() => signalGroup(proc, "SIGKILL"), RPC_MS);
  const { code, signal } = await proc.closed;
  clearTimeout(timer);
  children.delete(proc);
  noLeak(proc.out + proc.err, `the output of debugsy ${args[0]}`);
  expect(code === 0, `debugsy ${args[0]} ended with ${code ?? signal}: ${proc.err.trim()}`);
  return JSON.parse(proc.out);
}

// ── fixture ─────────────────────────────────────────────────────────────────

const built = (file) => JSON.stringify(path.join(LIBRARY, "dist", file));

/** The app under test. The component's name and the element ids are what the checks ask for. */
const fixtureSource = () => `
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { defineModule, dsy, exportTrace } from ${built("index.js")};
import { useWhyRendered } from ${built("react.js")};
import { enableAgent } from ${built("agent.js")};
import { DebugsyPanel } from ${built("panel-live.js")};

const secret = ${JSON.stringify(SECRET_PARTS)}.join("_");
const shop = defineModule("e2e", { label: "E2E", points: { checkout: { label: "Checkout" } } });
dsy.enable("*");
const root = document.getElementById("root");
enableAgent({ bridgeUrl: root.dataset.bridge });

function E2ECounter({ count, note }) {
  useWhyRendered("E2ECounter", { count, note });
  return <output id="e2e-count">{count}</output>;
}

function E2EApp() {
  const [count, setCount] = useState(0);
  const charge = () => {
    shop.checkout.info("charge with " + secret, { apiKey: secret, attempt: count + 1 });
    shop.checkout.error("charge failed for " + secret);
    setCount(count + 1);
  };
  return (
    <main>
      <button id="e2e-act" type="button" onClick={charge}>Charge</button>
      <E2ECounter count={count} note={secret + "#" + count} />
      <DebugsyPanel defaultMode="full" enableAgent />
    </main>
  );
}

window.__e2e = { exportTrace };
createRoot(root).render(<E2EApp />);
`;

/** esbuild is no dependency of its own here: it is the one the library is built with */
function loadEsbuild() {
  const tsup = createRequire(path.join(LIBRARY, "package.json")).resolve("tsup");
  return createRequire(tsup)("esbuild");
}

async function bundleFixture() {
  const outfile = path.join(TMP, "fixture.js");
  await loadEsbuild().build({
    stdin: { contents: fixtureSource(), loader: "jsx", resolveDir: LIBRARY, sourcefile: "agent-e2e-fixture.jsx" },
    bundle: true,
    format: "esm",
    platform: "browser",
    jsx: "automatic",
    keepNames: true,
    outfile,
    define: { "process.env.NODE_ENV": '"development"', "process.env.NEXT_PUBLIC_DEBUGSY": '""' },
    logLevel: "error",
  });
  return readFileSync(outfile);
}

// ── server ──────────────────────────────────────────────────────────────────

let server = null;
/** What went through the development route */
const routed = { GET: 0, POST: 0 };

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

/** What Next.js does for a route handler: a `Request` in, a `Response` out, aborted when the browser goes away */
async function serveRoute(handlers, incoming, outgoing) {
  const gone = new AbortController();
  outgoing.on("close", () => gone.abort());
  const headers = new Headers();
  for (let i = 0; i < incoming.rawHeaders.length; i += 2) headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
  const body = incoming.method === "POST" ? await readBody(incoming) : undefined;
  const url = `http://${incoming.headers.host}${incoming.url}`;
  const response = await handlers[incoming.method](new Request(url, { method: incoming.method, headers, body, signal: gone.signal }));
  if (response.ok) routed[incoming.method]++;
  outgoing.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) return void outgoing.end();
  outgoing.flushHeaders();
  await pipeline(Readable.fromWeb(response.body), outgoing);
}

/** Two pages over one bundle: `/ws-app` goes to the broker itself, `/csp-app` through `/api/debugsy` */
async function startServer({ bundle, handlers, brokerPort }) {
  const page = (bridge) =>
    `<!doctype html><meta charset="utf-8"><title>debugsy agent e2e</title>` +
    `<div id="root" data-bridge="${bridge}"></div><script type="module" src="/fixture.js"></script>`;
  const routes = {
    "/ws-app": [{ "content-type": "text/html" }, page(`ws://127.0.0.1:${brokerPort}/ws`)],
    "/csp-app": [{ "content-type": "text/html", "content-security-policy": CSP }, page("/api/debugsy")],
    "/fixture.js": [{ "content-type": "text/javascript" }, bundle],
  };
  server = createServer((incoming, outgoing) => {
    const { pathname } = new URL(incoming.url, "http://127.0.0.1");
    if (pathname === "/api/debugsy" && (incoming.method === "GET" || incoming.method === "POST")) {
      // A stream ends by being aborted, which is no failure
      return void serveRoute(handlers, incoming, outgoing).catch(() => outgoing.destroy());
    }
    const found = routes[pathname];
    if (found) return void outgoing.writeHead(200, found[0]).end(found[1]);
    outgoing.writeHead(pathname === "/favicon.ico" ? 204 : 404).end();
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function stopServer() {
  if (!server) return;
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  server = null;
}

// ── browser helpers ─────────────────────────────────────────────────────────

async function openFixture(browser, url, initScript) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  context.setDefaultTimeout(STEP_MS);
  if (initScript) await context.addInitScript(initScript);
  const page = await context.newPage();
  const errors = [];
  const sockets = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("websocket", (socket) => sockets.push(socket));
  const response = await page.goto(url, { waitUntil: "load" });
  return { context, page, response, errors, sockets };
}

const noPageErrors = ({ errors }) => expect(errors.length === 0, `pageerror: ${errors[0]}`);

/** What a developer does: opens the panel's Agent drawer and types the code the agent reads out */
async function pair(page, code) {
  await page.locator("debugsy-host .dbg-agent-open").click();
  const drawer = page.locator("debugsy-host .dbg-drawer");
  await drawer.getByRole("textbox", { name: "Pairing code" }).fill(code);
  await drawer.getByRole("button", { name: "Pair", exact: true }).click();
}

/** The tab the broker has for the page at this path */
async function tabAt(mcp, pathname) {
  const { tabs } = await mcp.ask("debugsy_tabs");
  return tabs.find(({ url }) => new URL(url).pathname === pathname);
}

const hasTab = async (mcp, tabId) => (await mcp.ask("debugsy_tabs")).tabs.some((tab) => tab.tabId === tabId);

const inPage = (page, method, params) =>
  page.evaluate(([name, input]) => window.__DEBUGSY_AGENT__.call(name, input), [method, params]);

const agentKind = (page) => page.evaluate(() => typeof window.__DEBUGSY_AGENT__);
const latch = (page) => page.evaluate(() => sessionStorage.getItem("debugsy:agent-killed"));

// ── strangers ───────────────────────────────────────────────────────────────

const statusOf = (port, pathname, { method = "GET", headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const request = httpRequest({ host: "127.0.0.1", port, path: pathname, method, headers, timeout: STEP_MS }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on("timeout", () => request.destroy(new Error(`${method} ${pathname}: no answer`)));
    request.on("error", reject);
    request.end(body);
  });

/** One WebSocket, up to how it was refused. Without a frame to send, opening is the answer. */
function knock(WebSocket, url, origin, frame) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { origin });
    const frames = [];
    const timer = setTimeout(() => {
      reject(new Error(`the broker neither refused nor closed (${frames[0] ?? "no frame"})`));
      socket.terminate();
    }, STEP_MS);
    const done = (answer) => {
      clearTimeout(timer);
      resolve({ ...answer, frames });
      socket.terminate();
    };
    socket.on("unexpected-response", (_request, response) => done({ status: response.statusCode }));
    socket.on("open", () => (frame ? socket.send(JSON.stringify(frame)) : done({ status: 101 })));
    socket.on("message", (data) => frames.push(String(data)));
    socket.on("close", (code) => done({ code }));
    socket.on("error", () => {});
  });
}

// ── checks ──────────────────────────────────────────────────────────────────

/** 1. The page pairs over a WebSocket, and an agent asks it through stdio MCP */
async function wsAndMcp({ mcp, app, brokerPort }) {
  const { page } = app;
  const { result } = await mcp.request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "agent-e2e", version: "1" },
  });
  expect(result?.serverInfo?.name === "debugsy", "initialize: no debugsy server");
  mcp.notify("notifications/initialized");
  const { result: listed } = await mcp.request("tools/list");
  const names = listed.tools.map(({ name }) => name);
  for (const name of ["debugsy_tabs", "debugsy_overview", "debugsy_mark", "debugsy_diff", "debugsy_react", "debugsy_logs"]) {
    expect(names.includes(name), `tools/list has no ${name}`);
  }

  const before = await mcp.ask("debugsy_tabs");
  expect(before.tabs.length === 0, `${before.tabs.length} tabs before pairing`);
  expect(/^[A-Z2-9]{6}$/.test(before.pairingCode), "no 6-character pairingCode");
  await pair(page, before.pairingCode);
  const { tabId } = await until("tab of /ws-app", () => tabAt(mcp, "/ws-app"));
  expect(
    app.sockets.some((socket) => socket.url() === `ws://127.0.0.1:${brokerPort}/ws` && !socket.isClosed()),
    "the page has no open WebSocket to the broker",
  );

  const overview = await mcp.ask("debugsy_overview", { tabId });
  expect(overview.tabId === tabId && overview.permission === "read", `overview: permission ${overview.permission}`);
  const { markId } = await mcp.ask("debugsy_mark", { tabId, label: "before the charge" });
  expect(markId, "mark: no markId");
  await page.locator("#e2e-act").click();
  await until("render of E2ECounter in the diff", async () => {
    const diff = await mcp.ask("debugsy_diff", { tabId, since: markId });
    return diff.logs?.count > 0 && diff.renders?.some(({ component }) => component === "E2ECounter");
  });

  const why = await mcp.ask("debugsy_react", { tabId, mode: "renders", component: "E2ECounter" });
  expect(why.items?.some(({ component }) => component === "E2ECounter"), "react renders: no line for E2ECounter");
  const inspected = await mcp.ask("debugsy_react", { tabId, mode: "inspect", component: "E2ECounter" });
  expect(inspected.found === true && inspected.name === "E2ECounter", `react inspect: ${inspected.reason ?? "not found"}`);
  expect(inspected.props?.count >= 1, "react inspect: props.count didn't change");
  expect(String(inspected.props?.note).includes("[REDACTED]"), "react inspect: the secret prop isn't [REDACTED]");

  const logs = await mcp.tool("debugsy_logs", { tabId });
  expect(!logs.isError && logs.text.includes("charge with [REDACTED]"), "logs: no redacted charge line");
  noPageErrors(app);
  return `tab paired by code; overview, mark, diff, react renders and inspect answered; secrets [REDACTED]`;
}

/** 6. What a tool that can evaluate in the page sees */
async function directPage({ app }) {
  const { page } = app;
  expect((await agentKind(page)) === "object", "window.__DEBUGSY_AGENT__ is missing");
  await page.locator("#e2e-act").click();
  const text = await inPage(page, "debugsy_overview");
  noLeak(text, "the in-page overview");
  const overview = JSON.parse(text);
  expect(!overview.error && overview.headSeq > 0, `overview: ${overview.error?.message ?? "an empty log"}`);
  expect(text.includes("charge failed for [REDACTED]"), "overview: no redacted error");
  return `overview in page, ${Buffer.byteLength(text)} bytes, secrets [REDACTED]`;
}

/** 3. The same questions from a shell, and a trace with no page at all */
async function commandLine({ mcp, app }) {
  const tab = await tabAt(mcp, "/ws-app");
  expect(tab, "no tab of /ws-app is connected");
  const { tabId } = tab;

  const overview = await cli("overview", "--tab", tabId);
  expect(overview.tabId === tabId && overview.headSeq > 0, "overview: not the tab's");
  const why = await cli("why", "E2ECounter", "--tab", tabId);
  expect(why.items?.some(({ component }) => component === "E2ECounter"), "why: no line for E2ECounter");

  const trace = await app.page.evaluate(() => window.__e2e.exportTrace());
  noLeak(trace, "the exported trace");
  const file = path.join(TMP, "page.debugsy.json");
  writeFileSync(file, trace);
  const summary = await cli("inspect-trace", file);
  expect(summary.events > 0 && summary.tabId === tabId, `inspect-trace: ${summary.events} events`);
  expect(summary.errors?.some(({ message }) => message.includes("[REDACTED]")), "inspect-trace: no redacted error");
  return `all exit 0; the trace holds ${summary.events} events`;
}

/** Keeps every violation of the page's policy, from the first script on */
const COUNT_VIOLATIONS = () => {
  window.__violations = [];
  document.addEventListener("securitypolicyviolation", (event) =>
    window.__violations.push(`${event.violatedDirective} ${event.blockedURI}`),
  );
};

/** 2. A page that may talk to its own origin only */
async function strictCsp({ browser, mcp, origin, session }) {
  const before = { ...routed };
  const app = await openFixture(browser, `${origin}/csp-app`, COUNT_VIOLATIONS);
  try {
    const { page } = app;
    expect(app.response.headers()["content-security-policy"] === CSP, "the page came without its policy");
    const violations = () => page.evaluate(() => window.__violations);
    const first = await violations();
    expect(first.length === 0, `securitypolicyviolation on load: ${first[0]}`);

    const { pairingCode } = await mcp.ask("debugsy_tabs");
    await pair(page, pairingCode);
    const { tabId } = await until("tab of /csp-app", () => tabAt(mcp, "/csp-app"));
    await page.locator("#e2e-act").click();
    const overview = await until("charge in the overview", async () => {
      const answer = await mcp.ask("debugsy_overview", { tabId });
      return answer.errors?.some(({ message }) => message.includes("charge failed for [REDACTED]")) && answer;
    });
    expect(overview.tabId === tabId, "overview: not the tab's");
    expect(routed.GET > before.GET && routed.POST > before.POST, "nothing went through /api/debugsy");
    expect(app.sockets.length === 0, "the page opened a WebSocket");

    const after = await violations();
    expect(after.length === 0, `securitypolicyviolation: ${after[0]}`);
    noPageErrors(app);
    // The count of none means something only if a violation would have been counted
    await page.evaluate((url) => fetch(url).catch(() => {}), `http://127.0.0.1:${session.port}/health`);
    await until("count of a violation made on purpose", async () => (await violations()).length > 0);
    return `0 violations; ${routed.GET - before.GET} stream, ${routed.POST - before.POST} posts; its overview answered`;
  } finally {
    await app.context.close();
  }
}

/** 4. A wrong origin and a wrong code */
async function strangers({ mcp, session, origin }) {
  const { port, agentToken, pairingCode } = session;
  const authorization = `Bearer ${agentToken}`;
  // With the right token both times, so that the origin is what is refused
  expect((await statusOf(port, "/health", { headers: { authorization } })) === 200, "GET /health without an Origin isn't 200");
  const health = await statusOf(port, "/health", { headers: { authorization, origin: EVIL_ORIGIN } });
  expect(health === 403, `GET /health from ${EVIL_ORIGIN}: ${health}`);
  const posted = await statusOf(Number(new URL(origin).port), "/api/debugsy", {
    method: "POST",
    headers: { origin: EVIL_ORIGIN, "content-type": "application/json", "x-debugsy-channel": "0".repeat(32) },
    body: "{}",
  });
  expect(posted === 403, `POST /api/debugsy from ${EVIL_ORIGIN}: ${posted}`);

  const require = createRequire(path.join(MCP, "package.json"));
  const { WebSocket } = require("ws");
  const url = `ws://127.0.0.1:${port}/ws`;
  const evil = await knock(WebSocket, url, EVIL_ORIGIN);
  expect(evil.status === 403, `WebSocket from ${EVIL_ORIGIN}: ${evil.status ?? evil.code}`);

  const bogus = `${pairingCode.startsWith("Z") ? "Y" : "Z"}${pairingCode.slice(1)}`;
  const wrong = await knock(WebSocket, url, origin, {
    type: "hello",
    tabId: "stranger",
    bootEpoch: "stranger-epoch",
    url: origin,
    title: "stranger",
    focused: false,
    permission: "read",
    errorCount: 0,
    pairingCode: bogus,
  });
  expect(wrong.code === 4003, `a bogus pairing code: closed with ${wrong.code ?? wrong.status}`);
  expect(wrong.frames.length === 0, "a refused page was told something");
  expect(!(await hasTab(mcp, "stranger")), "a refused page became a tab");
  return "evil Origin: 403 (HTTP, route, WebSocket); bogus code: 4003";
}

/** 5. A closed panel still shows the agent, and KILL holds over a reload */
async function killLatch({ mcp, app }) {
  const { page, sockets } = app;
  const tab = await tabAt(mcp, "/ws-app");
  expect(tab, "no tab of /ws-app is connected");
  const { tabId } = tab;

  await page.locator("debugsy-host .dbg-readout-actions").getByRole("button", { name: "Close", exact: true }).click();
  const strip = page.locator("debugsy-host .dbg-strip");
  await strip.waitFor();
  const dock = await page.evaluate(() => document.querySelector("debugsy-host").dataset.dock);
  expect(dock === "hidden", `data-dock is "${dock}" with the panel closed`);
  const kill = strip.locator(".dbg-kill");
  await kill.waitFor();
  expect(await hasTab(mcp, tabId), "closing the panel disconnected the agent");
  const open = sockets.filter((socket) => !socket.isClosed());
  expect(open.length > 0, "no open WebSocket before KILL");

  await kill.click();
  await until("end of the WebSocket", () => open.every((socket) => socket.isClosed()));
  await until("end of the tab", async () => !(await hasTab(mcp, tabId)));
  const gone = await mcp.tool("debugsy_overview", { tabId });
  expect(gone.isError && gone.body.error?.code === NO_TAB, "MCP still reaches the killed tab");
  expect((await agentKind(page)) === "undefined", "window.__DEBUGSY_AGENT__ outlived KILL");
  expect((await latch(page)) === "1", "KILL set no latch");

  const socketsBefore = sockets.length;
  await page.reload({ waitUntil: "load" });
  await page.locator('debugsy-host .dbg-agent[data-agent="killed"]').first().waitFor();
  await sleep(QUIET_MS);
  expect(sockets.length === socketsBefore, "the page connected again after the reload");
  expect((await agentKind(page)) === "undefined", "window.__DEBUGSY_AGENT__ is back after the reload");
  expect((await latch(page)) === "1", "the latch is gone after the reload");
  expect(!(await hasTab(mcp, tabId)), "the tab is back after the reload");
  noPageErrors(app);
  return "strip with KILL while closed; KILL cut the line; still killed after a reload";
}

// ── run ─────────────────────────────────────────────────────────────────────

let browser = null;

const watchdog = setTimeout(() => {
  setupError = `not done within ${RUN_MS / 1000} s`;
  printSummary();
  process.exit(1);
}, RUN_MS);
watchdog.unref();

try {
  const bundle = await bundleFixture();
  const { createDebugsyDevHandlers } = await import(pathToFileURL(path.join(MCP, "dist/next-route.js")).href);
  const session = await startBroker();
  const origin = await startServer({ bundle, handlers: createDebugsyDevHandlers(), brokerPort: session.port });
  const mcp = startMcp();
  // The signals are this script's: its exit ends the browser too
  browser = await chromium.launch({ headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  const app = await openFixture(browser, `${origin}/ws-app`);
  await app.page
    .locator("debugsy-host .dbg-agent-open")
    .waitFor()
    .catch(() => {
      throw new Error(`the fixture never showed the agent's light: ${app.errors[0] ?? "no pageerror"}`);
    });

  const context = { browser, mcp, app, origin, session, brokerPort: session.port };
  // In this order: KILL comes last, since nothing can reach the tab after it
  await check(1, () => wsAndMcp(context));
  await check(6, () => directPage(context));
  await check(3, () => commandLine(context));
  await check(2, () => strictCsp(context));
  await check(4, () => strangers(context));
  await check(5, () => killLatch(context));
  for (const proc of printed) noLeak(proc.out + proc.err, `what ${proc.name} printed`);
} catch (error) {
  setupError = firstLine(error);
} finally {
  await browser?.close().catch(() => {});
  await stopServer();
  for (const proc of [...children]) await reap(proc);
  clearTimeout(watchdog);
}

const passed = printSummary();
if (!passed) {
  for (const { name, err } of services) if (err.trim()) console.error(`\n${name} stderr:\n${scrub(err.slice(-2000))}`);
}
process.exitCode = passed ? 0 : 1;
