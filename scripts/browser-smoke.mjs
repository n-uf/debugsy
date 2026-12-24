// Browser smoke test of the built site: `pnpm turbo run build`, then `pnpm test:browser`.
// Starts apps/web's production server, drives it in headless Chromium and prints a Markdown table.
// Exits 0 when every check passes, 1 otherwise. Port: DEBUGSY_SMOKE_PORT (default 3044).
import { spawn } from "node:child_process";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.DEBUGSY_SMOKE_PORT || 3044);
const BASE = `http://127.0.0.1:${PORT}/`;
const SERVER_WAIT_MS = 20_000;
const STEP_MS = 10_000;
const DESKTOP = { width: 1280, height: 800 };
const VIEWPORTS = [DESKTOP, { width: 800, height: 700 }, { width: 375, height: 812 }];
const TOGGLE = "Alt+Shift+KeyD";
/** What the redaction demo sends and no part of the panel may show */
const SECRETS = ["demo-only-pass-42", ["sk", "live", "9f8a7b6c5d4e3f2a1b0c"].join("_"), "eyJhbGciOiJIUzI1NiJ9"];

const results = [];
const problems = [];

async function check(name, run) {
  try {
    results.push({ name, ok: true, detail: (await run()) ?? "" });
  } catch (error) {
    results.push({ name, ok: false, detail: String(error?.message ?? error).split("\n")[0] });
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

// ── server ──────────────────────────────────────────────────────────────────

let server = null;
let serverLog = "";

const answers = async () => {
  try {
    const response = await fetch(BASE, { signal: AbortSignal.timeout(2000) });
    return response.status === 200;
  } catch {
    return false;
  }
};

async function startServer() {
  expect(!(await answers()), `something already serves port ${PORT}`);
  // Its own process group, so that pnpm, the shell and next all end together
  server = spawn("pnpm", ["--filter", "web", "start", "--port", String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const keep = (chunk) => (serverLog = (serverLog + chunk).slice(-4000));
  server.stdout.on("data", keep);
  server.stderr.on("data", keep);
  server.on("error", (error) => keep(String(error)));

  const deadline = Date.now() + SERVER_WAIT_MS;
  while (Date.now() < deadline) {
    expect(server.exitCode === null && server.signalCode === null, `the server exited (${server.exitCode ?? server.signalCode})`);
    if (await answers()) return;
    await sleep(250);
  }
  throw new Error(`no HTTP 200 from ${BASE} within ${SERVER_WAIT_MS / 1000} s`);
}

function signalServer(signal) {
  if (!server?.pid) return false;
  try {
    process.kill(-server.pid, signal);
    return true;
  } catch {
    return false; // the whole group has ended
  }
}

async function stopServer() {
  if (!signalServer("SIGTERM")) {
    server = null;
    return;
  }
  // Signal 0 only asks whether anything in the group is still there
  for (let i = 0; i < 30 && signalServer(0); i++) await sleep(100);
  signalServer("SIGKILL");
  server = null;
}

process.on("exit", () => signalServer("SIGKILL"));
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(signal, () => process.exit(code));
}

// ── browser helpers ─────────────────────────────────────────────────────────

async function openPage(browser, initScript) {
  const context = await browser.newContext({ viewport: DESKTOP });
  context.setDefaultTimeout(STEP_MS);
  // Vercel serves its analytics script itself; a local server has none, which would read as a console error
  await context.route("**/_vercel/**", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
  if (initScript) await context.addInitScript(initScript);
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console.error: ${message.text()} ${message.location().url}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: "load" });
  return page;
}

const dockOf = (page) => page.evaluate(() => document.querySelector("debugsy-host")?.dataset.dock ?? "absent");

async function waitDock(page, dock) {
  try {
    await page.waitForFunction((want) => document.querySelector("debugsy-host")?.dataset.dock === want, dock);
  } catch {
    throw new Error(`data-dock is "${await dockOf(page)}", expected "${dock}"`);
  }
}

/** The text of the panel, without its stylesheet */
const panelText = (page) =>
  page.evaluate(() => document.querySelector("debugsy-host")?.shadowRoot?.querySelector(".dbg-chassis")?.textContent ?? "");

async function waitPanelText(page, text) {
  try {
    await page.waitForFunction(
      (want) => document.querySelector("debugsy-host")?.shadowRoot?.querySelector(".dbg-chassis")?.textContent.includes(want),
      text,
    );
  } catch {
    throw new Error(`the panel never showed "${text}"`);
  }
}

async function press(page, selector) {
  const target = page.locator(selector);
  await target.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await target.click();
}

/** The tabs strip and the group list must fit their width */
async function assertFits(page, where) {
  const boxes = await page.evaluate(() => {
    const shadow = document.querySelector("debugsy-host")?.shadowRoot;
    return [".dbg-views", ".dbg-groups"].flatMap((selector) => {
      const element = shadow?.querySelector(selector);
      return element ? [{ selector, scroll: element.scrollWidth, client: element.clientWidth }] : [];
    });
  });
  expect(boxes.some((box) => box.selector === ".dbg-views"), `${where}: no .dbg-views`);
  for (const { selector, scroll, client } of boxes) {
    expect(client > 0 && scroll <= client + 2, `${where}: ${selector} scrollWidth ${scroll} > clientWidth ${client}`);
  }
}

// ── checks ──────────────────────────────────────────────────────────────────

async function panelChecks(page) {
  await check("panel mounts (1280x800)", async () => {
    await waitDock(page, "bottom");
    await page.locator("debugsy-host .dbg-chassis").waitFor();
    await page.locator("debugsy-host .dbg-log-row").first().waitFor();
    expect(await page.evaluate(() => !!document.querySelector("debugsy-host").shadowRoot), "no shadow root");
    return `data-dock=bottom, ${await page.locator("debugsy-host .dbg-log-row").count()} log rows`;
  });

  await check("Alt+Shift+D toggles bottom / tray", async () => {
    await page.keyboard.press(TOGGLE);
    await waitDock(page, "tray");
    await page.keyboard.press(TOGGLE);
    await waitDock(page, "bottom");
    return "bottom → tray → bottom";
  });

  await check("Escape hides, Alt+Shift+D restores", async () => {
    // Escape is the panel's only while it has the focus
    await page.locator("debugsy-host .dbg-chassis").focus();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => {
      const host = document.querySelector("debugsy-host");
      return !host || host.dataset.dock === "hidden" || !host.shadowRoot.querySelector(".dbg-chassis");
    });
    await page.keyboard.press(TOGGLE);
    await waitDock(page, "tray");
    await page.keyboard.press(TOGGLE);
    await waitDock(page, "bottom");
    return "hidden → tray → bottom";
  });
}

async function demoChecks(page) {
  await check("demo 03: secrets are redacted", async () => {
    await press(page, "#log-payload");
    await page.locator("#demo-redact td.is-stored.is-redacted").first().waitFor();
    const stored = (await page.locator("#demo-redact td.is-stored").allTextContents()).join(" ");
    expect(stored.includes("[REDACTED]"), "the card shows no [REDACTED]");
    await waitDock(page, "bottom");
    await waitPanelText(page, "charge with [REDACTED]");
    const text = await panelText(page);
    expect(SECRETS.every((secret) => !text.includes(secret)), "a secret shows in the panel");
    const shape = /‹object\(\d+\)›/.exec(`${stored} ${text}`)?.[0] ?? "no shape label";
    return `card and panel show [REDACTED] (${shape})`;
  });

  await check("demo 05: failed payment is logged", async () => {
    await press(page, "#fail-payment-step");
    const status = page.locator("#demo-error [role=status]");
    await page.waitForFunction(() => {
      const element = document.querySelector("#demo-error [role=status]");
      return element && !/Not run yet|Not recorded/.test(element.textContent);
    });
    await waitPanelText(page, "POST /api/charge -> 502");
    return (await status.textContent()).trim();
  });
}

async function viewChecks(page) {
  for (const viewport of VIEWPORTS) {
    const size = `${viewport.width}x${viewport.height}`;
    await check(`views and expand-all (${size})`, async () => {
      await page.setViewportSize(viewport);
      await waitDock(page, "bottom");
      const seen = [];
      for (const view of ["Stream", "Renders", "Errors"]) {
        const tab = page.locator("debugsy-host .dbg-views").getByRole("button", { name: view, exact: true });
        await tab.click();
        await page.waitForFunction(
          (name) =>
            [...document.querySelector("debugsy-host").shadowRoot.querySelectorAll(".dbg-views button")].some(
              (button) => button.textContent.trim() === name && button.getAttribute("aria-pressed") === "true",
            ),
          view,
        );
        await assertFits(page, `${view} closed`);
        const all = page.locator("debugsy-host .dbg-view-all button");
        // A production build logs no renders, so that view may have nothing to open
        if (await all.isDisabled()) {
          expect(view === "Renders", `${view}: Expand all is disabled`);
          seen.push(`${view} empty`);
          continue;
        }
        const label = async (want) => expect((await all.textContent()).trim() === want, `${view}: button is not "${want}"`);
        await label("Expand all");
        await all.click();
        await label("Collapse all");
        await assertFits(page, `${view} expanded`);
        await all.click();
        await label("Expand all");
        await assertFits(page, `${view} collapsed`);
        seen.push(`${view} ok`);
      }
      return seen.join(", ");
    });
  }
}

/** Every shift the reader didn't cause, from the first paint on */
const COUNT_SHIFTS = () => {
  window.__cls = 0;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__cls += entry.value;
  }).observe({ type: "layout-shift", buffered: true });
};

async function clsCheck(browser) {
  await check("scroll-fold CLS < 0.1 (1280x800)", async () => {
    const page = await openPage(browser, COUNT_SHIFTS);
    try {
      await waitDock(page, "bottom");
      // The site folds at most once every 1.5 s, counted from the panel's mount
      await sleep(1600);
      await page.mouse.wheel(0, 600);
      await page.waitForFunction(() => window.scrollY >= 500);
      await waitDock(page, "tray");
      await sleep(600);
      const cls = await page.evaluate(() => window.__cls);
      const detail = `CLS ${cls}, data-dock=${await dockOf(page)}`;
      console.log(`Scroll-fold ${detail}`);
      expect(cls < 0.1, detail);
      return detail;
    } finally {
      await page.context().close();
    }
  });
}

// ── run ─────────────────────────────────────────────────────────────────────

let browser = null;
try {
  await startServer();
  browser = await chromium.launch({ headless: true });
  const page = await openPage(browser);
  await panelChecks(page);
  await demoChecks(page);
  await viewChecks(page);
  await page.context().close();
  await clsCheck(browser);
  await check("no console.error or pageerror", () => {
    expect(problems.length === 0, `${problems.length}: ${problems.slice(0, 3).join(" / ")}`);
    return "none";
  });
} catch (error) {
  results.push({ name: "run", ok: false, detail: String(error?.message ?? error).split("\n")[0] });
  if (serverLog) console.error(serverLog);
} finally {
  await browser?.close().catch(() => {});
  await stopServer();
}

const cell = (text) => String(text).replaceAll("|", "\\|").replaceAll("\n", " ");
console.log("\n| check | result | detail |\n|---|---|---|");
for (const { name, ok, detail } of results) console.log(`| ${cell(name)} | ${ok ? "PASS" : "FAIL"} | ${cell(detail)} |`);
for (const problem of problems) console.log(problem);
process.exitCode = results.length > 0 && results.every((result) => result.ok) ? 0 : 1;
