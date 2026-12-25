import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { act, createElement as h, type ReactNode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOOLS as MCP_TOOLS } from "../../debugsy-mcp/src/protocol";
import { type AgentKernel, type AgentOptions, disableAgent, enableAgent, getAgentKernel } from "../agent";
import { configureDebugsy, defineModule, dsy } from "../index";
import { captureBoundaryError, discoverReactRoots } from "../react";
import type { AgentStateSlice, DebugsyStore, RenderEvent } from "../src/kernel/types";
import { freshPage, NODE_ENVS, settled, STORE_KEY, withNodeEnv } from "./helpers";

const MAX = 49_152;
const TOOLS = ["overview", "status", "logs", "errors", "react", "mark", "diff", "wait", "control"].map((name) => `debugsy_${name}`);
const SECRETS = /hunter2|sk-abcdef|ghp_abcdef|eyJhbGci/;
const HOOK = "__REACT_DEVTOOLS_GLOBAL_HOOK__";

type Answer = Record<string, unknown> & { error?: { code: number; message: string } };
interface Page extends Answer {
  items: Record<string, unknown>[];
  nextSeq: number;
  droppedCount: number;
  cleared: boolean;
  truncated: boolean;
}

const globals = globalThis as unknown as Record<string | symbol, unknown>;
const store = (): DebugsyStore => globals[STORE_KEY] as DebugsyStore;
const slice = (): AgentStateSlice => store().agent!;
const bytes = (text: string): number => new TextEncoder().encode(text).length;
/** The bridge's pill, one for all libraries on the page */
const badge = (): HTMLElement | null => document.querySelector("devtools-agent-pill");
const happyDom = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM;
const HOME = "http://localhost:3000/";

function open(options?: AgentOptions): AgentKernel {
  enableAgent(options);
  return getAgentKernel()!;
}
/** Every answer in this file is checked to be one line of JSON within the limit */
async function ask<T = Answer>(tool: string, params?: object, kernel = getAgentKernel()!): Promise<T> {
  const text = await kernel.call(`debugsy_${tool}`, params);
  expect(text).not.toMatch(/[\r\n]/);
  expect(bytes(text)).toBeLessThanOrEqual(MAX);
  return JSON.parse(text) as T;
}

beforeEach(() => {
  happyDom.setURL(HOME);
  freshPage();
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  disableAgent();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("R7: when an agent may look at all", () => {
  it("only in development and test", () => {
    for (const env of NODE_ENVS) {
      withNodeEnv(env, () => {
        const stop = enableAgent();
        const allowed = env === "development" || env === "test";
        expect(getAgentKernel() !== null, String(env)).toBe(allowed);
        expect("__DEBUGSY_AGENT__" in globalThis).toBe(allowed);
        stop();
      });
      expect(getAgentKernel()).toBeNull();
    }
  });

  it("only on this machine's addresses, or at the one exact origin the app names", () => {
    const at = (url: string, allowRemoteDevOrigin?: string): boolean => {
      happyDom.setURL(url);
      const stop = enableAgent({ allowRemoteDevOrigin });
      const isOn = getAgentKernel() !== null;
      stop();
      return isOn;
    };
    for (const url of ["http://localhost:3000/", "http://127.0.0.1/", "http://[::1]:5173/", "https://app.localhost:1/", "http://a.b.localhost/"]) {
      expect(at(url), url).toBe(true);
    }
    for (const url of ["https://evil.example/", "http://localhost.evil.example/", "http://127.0.0.1.evil.example/", "http://evillocalhost/", "http://192.168.1.5:3000/", "http://0.0.0.0/"]) {
      expect(at(url), url).toBe(false);
    }
    const dev = "https://dev.example";
    expect(at(`${dev}/page`, dev)).toBe(true);
    for (const allowed of ["*", "https://*.example", "https://dev", `${dev}/`, "http://dev.example", "dev.example", ""]) {
      expect(at(`${dev}/page`, allowed), allowed).toBe(false);
    }
    expect(at("https://dev.example.evil.example/", dev)).toBe(false);
  });

  it("puts a frozen kernel on the page, says so once, and takes it off again", () => {
    const stop = enableAgent();
    const kernel = globals.__DEBUGSY_AGENT__ as AgentKernel;
    expect(kernel).toBe(getAgentKernel());
    expect(kernel).toMatchObject({ version: 2, permission: "read" });
    expect(() => Object.assign(kernel, { permission: "control" })).toThrow();
    expect(vi.mocked(console.info).mock.calls).toEqual([[expect.stringContaining("__DEBUGSY_AGENT__.kill()")]]);
    expect(slice()).toMatchObject({ permission: "read", killed: false, connected: false, overridesActive: false });
    stop();
    expect("__DEBUGSY_AGENT__" in globalThis).toBe(false);
    expect(slice()).toMatchObject({ permission: "off", killed: false });
    expect(sessionStorage.getItem("debugsy:agent-killed")).toBeNull();
  });

  it("lets a later enableAgent replace an earlier one, whose own end then does nothing", () => {
    const stopFirst = enableAgent();
    enableAgent({ mode: "control" });
    stopFirst();
    expect(getAgentKernel()!.permission).toBe("control");
  });

  it("tells the store's readers of every change", async () => {
    const heard = vi.fn();
    dsy.subscribe(heard);
    enableAgent();
    await settled();
    expect(heard).toHaveBeenCalledTimes(1);
    slice().kill!();
    await settled();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe("R7: the kill latch", () => {
  it("cuts the agent off until a human reconnects, over reloads too", async () => {
    const kernel = open({ mode: "control" });
    const waiting = kernel.call("debugsy_wait", { timeoutMs: 30_000 });
    kernel.kill();
    expect(sessionStorage.getItem("debugsy:agent-killed")).toBe("1");
    expect(getAgentKernel()).toBeNull();
    expect(slice()).toMatchObject({ permission: "off", killed: true, connected: false, kill: undefined });
    for (const answer of [await waiting, await kernel.call("debugsy_overview")]) {
      expect(JSON.parse(answer)).toMatchObject({ error: { code: -32003 } });
    }

    enableAgent({ mode: "control" });
    expect(getAgentKernel()).toBeNull();
    // A reload: a new store, the same tab
    Reflect.deleteProperty(globalThis, STORE_KEY);
    enableAgent({ mode: "control" });
    expect(getAgentKernel()).toBeNull();
    expect(slice()).toMatchObject({ killed: true, permission: "off" });

    slice().reconnect!();
    expect(getAgentKernel()!.permission).toBe("control");
    expect(sessionStorage.getItem("debugsy:agent-killed")).toBeNull();
  });

  it("holds for the page load where storage is blocked", () => {
    const kernel = open();
    vi.stubGlobal("sessionStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {},
    });
    kernel.kill();
    enableAgent();
    expect(getAgentKernel()).toBeNull();
    slice().reconnect!();
    expect(getAgentKernel()).not.toBeNull();
  });

  it("offers no way back once the app itself has turned it off", () => {
    const stop = enableAgent();
    slice().kill!();
    stop();
    expect(slice().reconnect).toBeUndefined();
  });

  it("tells the store's readers when the way back goes", async () => {
    const stop = enableAgent();
    slice().kill!();
    await settled();
    const heard = vi.fn(() => slice().reconnect);
    dsy.subscribe(heard);
    stop();
    await settled();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveReturnedWith(undefined);
    disableAgent();
    await settled();
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("R7: the badge", () => {
  // happy-dom says it is driven by automation, which it is
  beforeEach(() => void vi.spyOn(navigator, "webdriver", "get").mockReturnValue(false));

  it("is there while no panel is, and its button kills", async () => {
    open({ mode: "control" });
    expect(badge()).not.toBeNull();
    const panel = document.body.appendChild(document.createElement("debugsy-host"));
    await vi.waitFor(() => expect(badge()).toBeNull());
    panel.remove();
    await vi.waitFor(() => expect(badge()).not.toBeNull());
    const buttons = [...badge()!.shadowRoot!.querySelectorAll("button")].filter(({ style }) => style.display !== "none");
    expect(buttons.map(({ textContent }) => textContent)).toEqual(["Kill"]);
    expect(badge()!.shadowRoot!.querySelector<HTMLElement>("[role=status]")!.title).toContain("read and steer");
    buttons[0]!.click();
    expect(getAgentKernel()).toBeNull();
    expect(slice().killed).toBe(true);
    await vi.waitFor(() => expect(badge()).toBeNull());
  });

  it("never comes up beside a panel that is there already, not even as the app turns the agent off", async () => {
    document.body.append(document.createElement("debugsy-host"));
    const added = vi.fn();
    const observer = new MutationObserver((records) => records.flatMap(({ addedNodes }) => [...addedNodes]).forEach(added));
    observer.observe(document.body, { childList: true });
    const stop = enableAgent();
    stop();
    enableAgent();
    await new Promise((done) => setTimeout(done, 20));
    observer.disconnect();
    expect(added).not.toHaveBeenCalled();
  });

  it("isn't there for automation, or when the app says no", () => {
    open({ headlessBadge: false });
    expect(badge()).toBeNull();
    vi.spyOn(navigator, "webdriver", "get").mockReturnValue(true);
    open();
    expect(badge()).toBeNull();
  });
});

/** An app's log with secrets in every place one could be */
function fillLog(): void {
  dsy.enable("*");
  const { session } = defineModule("auth", { label: "Auth", points: { session: { label: "Session" }, off: { label: "Off" } } });
  dsy.disable("auth:off");
  session.info("signed in with password=hunter2", { user: "Ann", password: "hunter2", key: "sk-abcdefghijklmnop1" });
  session.error("refresh failed: Bearer ghp_abcdefghijklmnop", new Error("token=hunter2"));
  const span = session.span("load", { apiKey: "hunter2" });
  span.annotate({ secret: "hunter2" });
  span.end({ status: "error", data: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc" });
  captureBoundaryError(new Error("broke: api_key=hunter2"), { componentStack: "\n at Card" });
}

describe("R7: answers and their size", () => {
  it("answers every tool by name, and nothing else", async () => {
    const kernel = open({ mode: "control" });
    for (const tool of TOOLS) {
      const params = { label: "x", since: 0, timeoutMs: 0 };
      expect(JSON.parse(await kernel.call(tool, params)), tool).not.toHaveProperty("error");
    }
    for (const method of ["eval", "debugsy_eval", "constructor", "__proto__", "toString", "", "debugsy_tabs", undefined, null, {}]) {
      expect(JSON.parse(await kernel.call(method as string)), String(method)).toMatchObject({ error: { code: -32601 } });
    }
  });

  it("refuses parameters of the wrong kind, without a throw", async () => {
    const kernel = open({ mode: "control" });
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const [tool, params] of [
      ["logs", 5],
      ["logs", [1]],
      ["logs", cyclic],
      ["logs", { limit: "many" }],
      ["logs", { points: [1] }],
      ["logs", { fromMark: "mark-999999" }],
      ["logs", { fromMark: "nonsense" }],
      ["mark", {}],
      ["diff", {}],
      ["react", { mode: "eval" }],
      ["react", { mode: "inspect" }],
      ["react", { selector: ":::" }],
      ["wait", { match: { kind: "x" } }],
      ["control", { enable: 5 }],
      ["control", { clear: "yes" }],
    ] as const) {
      expect(JSON.parse(await kernel.call(`debugsy_${tool}`, params)), `${tool} ${typeof params}`).toMatchObject({ error: { code: -32602 } });
    }
    expect(slice().overridesActive).toBe(false);
  });

  it("stays within min(maxBytes, 48 KB) in valid JSON, whatever the log and the question", async () => {
    const messages = fc.oneof(fc.string({ unit: "binary", maxLength: 300 }), fc.constantFrom("same", "é€😀".repeat(900), "\u0000".repeat(2000)));
    const entry = fc.record({
      level: fc.constantFrom("debug", "info", "warn", "error", "critical"),
      message: messages,
      data: fc.oneof(fc.jsonValue({ maxDepth: 3 }), messages, fc.constant({ list: Array.from({ length: 60 }, () => "€".repeat(700)) })),
      copies: fc.integer({ min: 1, max: 4 }),
    });
    const maybe = <T>(arbitrary: fc.Arbitrary<T>): fc.Arbitrary<T | undefined> => fc.option(arbitrary, { nil: undefined });
    const params = fc.record({
      maxBytes: maybe(fc.oneof(fc.integer({ min: 2, max: 400 }), fc.integer({ min: 2, max: 200_000 }))),
      sinceSeq: maybe(fc.nat(80)),
      since: fc.nat(80),
      limit: maybe(fc.integer({ min: -5, max: 2000 })),
      raw: maybe(fc.boolean()),
      levels: maybe(fc.subarray(["info", "error"])),
      text: maybe(fc.string({ maxLength: 3 })),
      mode: maybe(fc.constantFrom("hotspots", "renders", "tree")),
      match: maybe(fc.record({ kind: fc.constantFrom("log", "error") })),
      timeoutMs: fc.constant(0),
      label: messages.filter(Boolean),
      data: maybe(fc.jsonValue()),
    });
    let cut = 0;
    await fc.assert(
      fc.asyncProperty(fc.array(entry, { maxLength: 40 }), fc.constantFrom(...TOOLS), params, async (entries, tool, input) => {
        freshPage();
        document.title = "€".repeat(500);
        const kernel = open({ mode: "control", headlessBadge: false });
        dsy.enable("*");
        for (const { level, message, data, copies } of entries) {
          for (let i = 0; i < copies; i++) dsy.log("app:x", level as "info", message, data);
          if (level === "critical") captureBoundaryError(new Error(message), { componentStack: message });
        }
        const text = await kernel.call(tool, input);
        expect(bytes(text)).toBeLessThanOrEqual(Math.min(input.maxBytes ?? 32_768, MAX));
        const answer = JSON.parse(text) as Answer;
        // Compact: no white space between the parts
        expect(text).not.toMatch(/[\r\n]/);
        expect(bytes(JSON.stringify(answer))).toBe(bytes(text));
        if (answer.truncated) cut++;
      }),
      { numRuns: 250 },
    );
    expect(cut).toBeGreaterThan(20);
  }, 60_000);

  it("keeps the overview under 2 KB when everything there is to say is long", async () => {
    document.title = "😀".repeat(400);
    window.history.replaceState(null, "", `/${"é".repeat(900)}?token=hunter2`);
    open();
    dsy.enable("*");
    for (let i = 0; i < 80; i++) {
      defineModule(`module-${i}`, { label: "M", points: { [`${"point".repeat(9)}${i}`]: { label: "P" } } });
      dsy.log("app:x", "critical", `${"\u0001€".repeat(400)}${i}`);
    }
    const text = await getAgentKernel()!.call("debugsy_overview");
    expect(bytes(text)).toBeLessThan(2048);
    const overview = JSON.parse(text) as Answer;
    expect(overview).toMatchObject({ tabId: store().tabId, bootEpoch: store().bootEpoch, permission: "read", headSeq: 80, truncated: true });
    expect((overview.errors as unknown[]).length).toBeGreaterThan(0);
    expect(text).not.toMatch(SECRETS);
  });
});

describe("R7: no secret gets out", () => {
  it("in any answer, in development too", async () => {
    window.history.replaceState(null, "", "/?token=hunter2&page=2#access_token=hunter2");
    document.title = "Session Bearer ghp_abcdefghijklmnop";
    open({ mode: "control" });
    fillLog();
    const answers: string[] = [];
    for (const tool of TOOLS) {
      for (const params of [{}, { raw: true }, { mode: "renders" }]) {
        const label = "password=hunter2";
        answers.push(await getAgentKernel()!.call(tool, { ...params, label, data: { token: "hunter2" }, since: 0, sinceSeq: 0, timeoutMs: 0 }));
      }
    }
    expect(answers.join("\n")).not.toMatch(SECRETS);
    expect(answers.join("\n")).toContain("‹redacted›");
    expect(answers[0]).toContain("page=2");
    expect(answers.join("\n")).toContain("Ann");
  });

  it("never reads cookies or storage, and runs nothing from outside", async () => {
    document.cookie = "sid=hunter2";
    localStorage.setItem("theirs", "hunter2");
    sessionStorage.setItem("theirs", "hunter2");
    open({ mode: "control" });
    fillLog();
    const cookie = vi.spyOn(document, "cookie", "get");
    const read = vi.fn(() => null);
    const storage = { getItem: read, setItem: read, removeItem: read, clear: read, key: read, length: 0 };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    vi.stubGlobal("eval", read);
    const before = document.body.innerHTML;
    for (const tool of TOOLS) {
      const text = await getAgentKernel()!.call(tool, { label: "x", since: 0, timeoutMs: 0, selector: "body", enable: ["a:b"], text: "hunter2" });
      expect(text).not.toMatch(SECRETS);
    }
    expect(cookie).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(document.body.innerHTML).toBe(before);
    vi.unstubAllGlobals();
  });

  it("has no code that could", () => {
    for (const folder of [join(import.meta.dirname, "../src/agent"), join(import.meta.dirname, "../src/bridge")]) {
      for (const file of readdirSync(folder)) {
        const code = readFileSync(join(folder, file), "utf8").replace(/\/\*[^]*?\*\/|\/\/.*/g, "");
        expect(code, file).not.toMatch(/\beval\s*\(|new Function|document\.cookie|localStorage|process\.env|innerHTML|insertAdjacentHTML/);
        // The keys that are debugsy's own: the kill latch, the pairing code and the tab's id
        for (const [, argument] of code.matchAll(/sessionStorage\.\w+\((\w+)/g)) expect(["KILLED_KEY", "CODE_KEY", "TAB_KEY"]).toContain(argument);
      }
    }
  });

  it("hides every value where values are hidden", async () => {
    configureDebugsy({ valueMode: "types-only" });
    window.history.replaceState(null, "", "/clients/ann");
    document.title = "Ann's account";
    open();
    fillLog();
    const text = (await getAgentKernel()!.call("debugsy_logs", { raw: true })) + (await getAgentKernel()!.call("debugsy_overview"));
    expect(text).not.toMatch(/Ann|clients/);
    expect(text).toContain('"url":"http://localhost:3000"');
  });
});

describe("R7: the log and its cursors", () => {
  beforeEach(() => {
    open();
    dsy.enable("*");
  });
  const log = (message: string, data?: unknown): void => dsy.log("app:x", "info", message, data);

  it("joins a run of the same line, and only a run", async () => {
    for (let i = 0; i < 50; i++) log("tick", { i });
    log("tock");
    log("tick");
    const { items } = await ask<Page>("logs", { sinceSeq: 0 });
    expect(items).toMatchObject([
      { seq: 1, message: "tick", repeatCount: 50, lastSeq: 50, data: { i: 0 } },
      { seq: 51, message: "tock" },
      { seq: 52, message: "tick" },
    ]);
    expect(items[1]).not.toHaveProperty("repeatCount");
    expect((await ask<Page>("logs", { sinceSeq: 0, raw: true })).items).toHaveLength(52);
  });

  it("gives each event once, whole, whatever the page size", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.tuple(fc.constantFrom("a", "b", "c"), fc.string({ maxLength: 400 })), { minLength: 1, maxLength: 40 }),
        fc.integer({ min: 900, max: 6000 }),
        fc.integer({ min: 1, max: 9 }),
        fc.boolean(),
        async (lines, maxBytes, limit, raw) => {
          dsy.clear();
          const start = dsy.getSnapshot().nextSeq - 1;
          for (const [message, data] of lines) log(message, data);
          let cursor = start;
          const seen: number[] = [];
          for (;;) {
            const page = await ask<Page>("logs", { sinceSeq: cursor, maxBytes, limit, raw });
            for (const { seq, lastSeq = seq } of page.items as { seq: number; lastSeq?: number }[]) {
              for (let at = seq; at <= lastSeq; at++) seen.push(at);
            }
            expect(page.droppedCount).toBe(0);
            if (!page.truncated) break;
            expect(page.nextSeq).toBeGreaterThan(cursor);
            cursor = page.nextSeq;
          }
          expect(seen).toEqual(lines.map((_, i) => start + 1 + i));
        },
      ),
      { numRuns: 60 },
    );
  });

  it("makes an event smaller when it doesn't fit alone, and goes on after it", async () => {
    log("huge", Array.from({ length: 50 }, () => "x".repeat(2000)));
    log("next");
    const page = await ask<Page>("logs", { sinceSeq: 0, maxBytes: 2000 });
    expect(page).toMatchObject({ items: [{ message: "huge", cut: true }, { message: "next" }], truncated: false, nextSeq: 2 });
    const small = await ask<Page>("logs", { sinceSeq: 0, maxBytes: 600 });
    expect(small).toMatchObject({ items: [{ message: "huge", cut: true }], truncated: true, nextSeq: 1 });
    expect(await ask<Page>("logs", { sinceSeq: 1, maxBytes: 600 })).toMatchObject({ items: [{ message: "next" }], truncated: false });
  });

  it("gives the newest without a cursor", async () => {
    for (let i = 0; i < 20; i++) log(`line ${i}`);
    const page = await ask<Page>("logs", { limit: 3 });
    expect(page.items.map(({ message }) => message)).toEqual(["line 17", "line 18", "line 19"]);
    expect(page).toMatchObject({ truncated: true, nextSeq: 20 });
    expect((await ask<Page>("logs", { sinceSeq: page.nextSeq })).items).toEqual([]);
  });

  it("says what is gone, and starts over with a cursor of another page load", async () => {
    configureDebugsy({ maxEvents: 5 });
    for (let i = 0; i < 12; i++) log(`line ${i}`);
    expect(await ask("logs", { sinceSeq: 3 })).toMatchObject({ droppedCount: 4, oldestSeq: 8, cleared: false });
    dsy.clear();
    expect(await ask("logs", { sinceSeq: 9 })).toMatchObject({ items: [], droppedCount: 3, cleared: true, nextSeq: 12 });
    log("new");
    for (const old of [{ sinceSeq: 5000 }, { sinceSeq: 12, bootEpoch: "another" }]) {
      expect(await ask("logs", old)).toMatchObject({ cursorReset: true, items: [{ message: "new" }] });
    }
    expect(await ask("logs", { sinceSeq: 13, bootEpoch: store().bootEpoch })).not.toHaveProperty("cursorReset");
  });

  it("filters by point, level, tag, words, trace and marks", async () => {
    dsy.log("auth:session", "warn", "expired", { user: "Ann" }, { tags: ["login"], traceId: "t1" });
    const { markId: from } = dsy.mark("from");
    log("inside");
    const { markId: to } = dsy.mark("to");
    log("after");
    const found = async (params: object): Promise<unknown[]> => (await ask<Page>("logs", params)).items.map(({ message }) => message);
    expect(await found({ points: ["auth:*"] })).toEqual(["expired"]);
    expect(await found({ points: "auth" })).toEqual(["expired"]);
    expect(await found({ levels: ["warn"] })).toEqual(["expired"]);
    expect(await found({ tags: ["login", "other"] })).toEqual(["expired"]);
    expect(await found({ traceId: "t1" })).toEqual(["expired"]);
    expect(await found({ text: "ANN" })).toEqual(["expired"]);
    expect(await found({ fromMark: from, toMark: to })).toEqual(["inside", "to"]);
  });
});

describe("R7: errors", () => {
  it("come once each, with both stacks and the last five actions", async () => {
    open();
    freshPage();
    enableAgent();
    dsy.enable("*");
    dsy.mark("make the store");
    store().breadcrumbs = Array.from({ length: 9 }, (_, i) => ({ ts: Date.now() - 100 + i, type: "click" as const, target: `button#b${i}` }));
    for (let i = 0; i < 3; i++) captureBoundaryError(new Error("broke"), { componentStack: "\n at Card\n at App" });
    dsy.log("app:x", "error", "logged");
    dsy.log("app:x", "warn", "only a warning");
    // React gives an owner stack only while it renders
    const { items } = await ask<Page>("errors");
    expect(items).toMatchObject([
      { message: "Error: broke", count: 3, source: "boundary", componentStack: "\n at Card\n at App", data: { error: "Error: broke" } },
      { message: "logged", count: 1 },
    ]);
    for (const { breadcrumbs } of items) {
      expect((breadcrumbs as { target: string }[]).map(({ target }) => target)).toEqual([4, 5, 6, 7, 8].map((i) => `button#b${i}`));
    }
    expect((await ask<Page>("errors", { sinceSeq: 4 })).items).toMatchObject([{ message: "logged" }]);
  });

  it("carry the owner stack of the render that broke", async () => {
    open();
    const { recordProblem } = await import("../src/react/errors");
    const container = document.body.appendChild(document.createElement("div"));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(container);
    const Inner = (): ReactNode => {
      recordProblem("missing-key", "in render", {});
      return null;
    };
    const Outer = (): ReactNode => h(Inner);
    await act(async () => root.render(h(Outer)));
    const { items } = await ask<Page>("errors");
    expect(items[0]!.ownerStack).toContain("Outer");
    await act(async () => root.unmount());
  });
});

describe("R7: a mark and what came after it", () => {
  it("sums up errors, renders, stores, spans and lines, with `read` only", async () => {
    expect(open().permission).toBe("read");
    dsy.enable("*");
    const { work } = defineModule("app", { label: "App", points: { work: { label: "Work" } } });
    captureBoundaryError(new Error("old"), {});
    const { markId, seq, ts } = await ask<{ markId: string; seq: number; ts: number }>("mark", { label: "click", data: { id: 1 } });
    expect(ts).toBeGreaterThan(0);
    captureBoundaryError(new Error("old"), {});
    captureBoundaryError(new Error("new"), { componentStack: "\n at Card" });
    captureBoundaryError(new Error("new"), {});
    work.info("one");
    work.info("one");
    work.warn("two");
    work.span("slow").end({ status: "error" });
    const { attachStore } = await import("../index");
    let state = { page: 1, user: "Ann" };
    let changed = (): void => {};
    const detach = attachStore({
      name: "router",
      subscribe: (listener) => {
        changed = listener;
        return () => {};
      },
      getSnapshot: () => state,
    });
    for (const page of [2, 3]) {
      state = { ...state, page };
      changed();
    }
    detach();

    const diff = await ask<Page & { errors: Answer[] }>("diff", { since: markId });
    expect(diff).toMatchObject({
      since: seq,
      nextSeq: dsy.getSnapshot().nextSeq - 1,
      stores: [{ store: "router", changes: [{ key: "page", times: 2, from: 1, to: 3 }] }],
      spans: { failed: [{ name: "slow", status: "error" }], slowest: [{ name: "slow" }] },
      logs: { count: 3, byLevel: { info: 2, warn: 1 }, samples: [{ message: "one", repeatCount: 2 }, { message: "two" }] },
      truncated: false,
    });
    expect(diff.errors.map(({ message, count, isNew }) => [message, count, isNew])).toEqual([
      ["Error: new", 2, true],
      ["Error: old", 1, false],
    ]);
    expect(diff.errors[0]).toMatchObject({ componentStack: "\n at Card" });
    // Up to a moment, and from a seq
    expect(await ask("diff", { since: seq, until: seq + 1 })).toMatchObject({ errors: [{ message: "Error: old" }], logs: { count: 0 } });
    // The mark has left the log; its id still says where it was
    dsy.clear();
    expect(await ask("diff", { since: markId })).toMatchObject({ since: seq, cleared: true, errors: [] });
  });
});

describe("R7: waiting", () => {
  it("is woken by the event itself, and asks nobody meanwhile", async () => {
    vi.useFakeTimers();
    expect(open({ headlessBadge: false }).permission).toBe("read");
    dsy.enable("*");
    dsy.log("app:x", "error", "before");
    const interval = vi.spyOn(globalThis, "setInterval");
    const frame = vi.spyOn(globalThis, "requestAnimationFrame");
    const waiting = ask("wait", { match: { level: "warn", point: "app:*", text: "WANT" }, timeoutMs: 20_000 });
    await settled();
    // One timer in all: the end of the wait
    expect(vi.getTimerCount()).toBe(1);
    dsy.log("app:x", "info", "wanted, but only info");
    dsy.log("other:x", "error", "wanted, elsewhere");
    await settled();
    dsy.log("app:x", "critical", "wanted");
    // No clock has moved
    expect(await waiting).toMatchObject({ matched: true, event: { message: "wanted" }, nextSeq: 4 });
    expect(vi.getTimerCount()).toBe(0);
    expect(interval).not.toHaveBeenCalled();
    expect(frame).not.toHaveBeenCalled();
    expect(store().subscribers.size).toBe(0);
  });

  it("finds what came after the cursor at once, and ends in time", async () => {
    vi.useFakeTimers();
    open({ headlessBadge: false });
    dsy.enable("*");
    dsy.log("app:x", "info", "one");
    dsy.log("app:x", "info", "two");
    expect(await ask("wait", { sinceSeq: 1 })).toMatchObject({ matched: true, event: { message: "two" } });
    for (const [timeoutMs, takes] of [[undefined, 5000], [100, 100], [9_999_999, 30_000]] as const) {
      const done = vi.fn();
      void ask("wait", { match: { kind: "error" }, timeoutMs }).then(done);
      await vi.advanceTimersByTimeAsync(takes - 1);
      expect(done).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toHaveBeenCalledWith(expect.objectContaining({ matched: false, timedOut: true, nextSeq: 2 }));
    }
  });
});

function Card({ title }: { title: string; password?: string; onOpen?: () => void }): ReactNode {
  const [state] = useState({ count: 3, apiKey: "sk-abcdefghijklmnop1" });
  return h("p", { id: "card" }, h("b", null, title), state.count);
}

describe("R7: React", () => {
  let root: Root;
  const render = (node: ReactNode): Promise<void> => act(async () => root.render(node));
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    root = createRoot(document.body.appendChild(document.createElement("div")));
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    await act(async () => root.unmount());
    Reflect.deleteProperty(globals, HOOK);
  });

  it("inspects by name, by selector and by what was picked, with every secret out", async () => {
    open();
    await render(h(Card, { title: "hello", password: "hunter2", key: "Bearer ghp_abcdefghijklmnop" }));
    const byName = await ask("react", { mode: "inspect", component: "Card" });
    expect(byName).toMatchObject({
      mode: "inspect",
      found: true,
      name: "Card",
      props: { title: "hello", password: "‹redacted›" },
      hooks: [{ count: 3, apiKey: "‹redacted›" }],
    });
    expect(JSON.stringify(byName)).not.toMatch(SECRETS);
    expect(await ask("react", { selector: "#card b" })).toEqual(byName);
    expect(await ask("react", { target: "picked" })).toMatchObject({ found: false });
    slice().pickedElement = document.querySelector("b");
    expect(await ask("react", { target: "picked" })).toEqual(byName);
    for (const params of [{ selector: "#nobody" }, { mode: "inspect", component: "Nobody" }]) {
      expect(await ask("react", params)).toMatchObject({ found: false });
    }
  });

  it("outlines the tree, leaving debugsy's own roots out", async () => {
    open();
    const App = ({ children }: { children?: ReactNode }): ReactNode => h("main", null, children);
    await render(h(App, null, h(Card, { title: "a", key: "k1" }), h(Card, { title: "b", key: "token=hunter2" })));
    const tree = await ask<Page>("react", { mode: "tree" });
    expect(tree.items).toEqual([
      { depth: 0, name: "App" },
      { depth: 1, name: "Card", key: "k1" },
      { depth: 1, name: "Card", key: "token=[REDACTED]" },
    ]);
    expect(tree).toMatchObject({ truncated: false, reactInspector: "dom-snapshot-only" });
    expect((await ask<Page>("react", { mode: "tree", maxDepth: 1 })).items).toHaveLength(1);
    expect((await ask<Page>("react", { mode: "tree", component: "Card" })).items).toMatchObject([{ depth: 0 }, { depth: 0 }]);
    store().internalRoots!.add(discoverReactRoots()[0]!);
    expect((await ask<Page>("react", { mode: "tree" })).items).toEqual([]);
  });

  it("ranks components by commits, and tells the avoidable ones", async () => {
    open();
    dsy.enable("perf");
    const { useWhyRendered } = await import("../react");
    const Busy = ({ list }: { list: number[] }): ReactNode => {
      useWhyRendered("Busy", { list }, { throttleMs: 0 });
      return null;
    };
    const Quiet = (): ReactNode => {
      useWhyRendered("Quiet", {});
      return null;
    };
    for (let i = 0; i < 4; i++) await render([h(Busy, { key: 1, list: [1] }), i === 0 && h(Quiet, { key: 2 })]);
    const { items } = await ask<Page>("react");
    expect(items[0]).toMatchObject({ component: "Busy", commits: 4, avoidable: 3, changes: { list: "equal-recreated ×3" } });
    expect((await ask<{ hotspots: object[] }>("overview")).hotspots[0]).toEqual({ component: "Busy", commits: 4, avoidable: 3 });
    const renders = await ask<Page>("react", { mode: "renders", component: "Busy" });
    expect(renders.items).toMatchObject([{ component: "Busy", repeatCount: 3, changes: [{ key: "list", verdict: "equal-recreated", from: [1], to: [1] }] }]);
  });

  it("lists the commits a profiler found slow", async () => {
    open();
    const { emit } = await import("../src/kernel/store");
    dsy.enable("perf");
    for (const actualMs of [10, 40, 16, 17]) {
      emit(store(), { kind: "render", point: "perf:profiler", level: "debug", message: "x", component: "List", phase: "update", actualMs, baseMs: 1 });
    }
    expect((await ask<{ slowCommits: { ms: number }[] }>("overview")).slowCommits.map(({ ms }) => ms)).toEqual([40, 17]);
  });

  it("hints about perf:renders when hotspots or renders is empty and perf:renders is off", async () => {
    open();
    expect(dsy.isEnabled("perf:renders")).toBe(false);
    for (const params of [undefined, { mode: "hotspots" }, { mode: "renders" }]) {
      const answer = await ask<Page>("react", params);
      expect(answer.items).toEqual([]);
      for (const word of ["perf:renders", "debugsy_control({ watchComponents:", "useWhyRendered", "With read only"]) {
        expect(answer.hint).toEqual(expect.stringContaining(word));
      }
    }

    dsy.enable("perf:renders");
    for (const params of [{ mode: "hotspots" }, { mode: "renders" }]) {
      const answer = await ask<Page>("react", params);
      expect(answer.items).toEqual([]);
      expect(answer).not.toHaveProperty("hint");
    }

    const { emit } = await import("../src/kernel/store");
    emit(store(), { kind: "render", point: "perf:renders", level: "debug", message: "Card rendered", component: "Card", phase: "update" });
    dsy.disable("perf:renders");
    for (const params of [{ mode: "hotspots" }, { mode: "renders" }]) {
      const answer = await ask<Page>("react", params);
      expect(answer.items.length).toBeGreaterThan(0);
      expect(answer).not.toHaveProperty("hint");
    }
  });

  it("leaves the hint out where it would push out the answer's own fields", async () => {
    open();
    for (const mode of ["hotspots", "renders"]) {
      for (let maxBytes = 256; maxBytes <= 560; maxBytes++) {
        const text = await getAgentKernel()!.call("debugsy_react", { mode, maxBytes });
        expect(bytes(text)).toBeLessThanOrEqual(maxBytes);
        const answer = JSON.parse(text) as Page;
        expect(answer, `${mode} ${maxBytes}`).toMatchObject({ mode, items: [], nextSeq: 0, truncated: false, bootEpoch: store().bootEpoch });
        expect("hint" in answer, `${mode} ${maxBytes}`).toBe(maxBytes >= 512);
      }
    }
  });
});

/** The hook as React would call it, with a tree in the shape React has */
interface FakeFiber {
  tag: number;
  type: unknown;
  flags: number;
  memoizedProps: object;
  alternate: FakeFiber | null;
  child: FakeFiber | null;
  sibling: FakeFiber | null;
}
const fiber = (tag: number, type: unknown, extra: Partial<FakeFiber> = {}): FakeFiber => ({
  tag,
  type,
  flags: 0,
  memoizedProps: {},
  alternate: null,
  child: null,
  sibling: null,
  ...extra,
});
function commit(...children: FakeFiber[]): void {
  children.forEach((child, i) => (child.sibling = children[i + 1] ?? null));
  const current = fiber(3, null, { child: children[0], alternate: fiber(3, null) });
  (globals[HOOK] as { onCommitFiberRoot(id: number, root: object): void }).onCommitFiberRoot(1, { current });
}
const renders = (): RenderEvent[] => dsy.getSnapshot().events.filter((event): event is RenderEvent => event.kind === "render");

describe("R7: control", () => {
  function Watched(): null {
    return null;
  }
  afterEach(() => Reflect.deleteProperty(globals, HOOK));

  it("is refused to `read`, whatever it asks for", async () => {
    open();
    const before = JSON.stringify(dsy.getSnapshot().activation);
    dsy.mark("kept");
    for (const params of [{}, { enable: ["*"] }, { clear: true }, { watchComponents: ["Card"] }, { mode: "control" }, { enable: 5 }]) {
      expect(await ask("control", params)).toMatchObject({ error: { code: -32001 } });
    }
    expect(JSON.stringify(dsy.getSnapshot().activation)).toBe(before);
    expect(dsy.getSnapshot().events).toHaveLength(1);
    expect(slice().overridesActive).toBe(false);
  });

  it("turns points on and off, and puts the human's back", async () => {
    dsy.enable("auth:session");
    dsy.disable("auth:noise");
    const before = structuredClone(dsy.getSnapshot().activation);
    const saved = localStorage.getItem("debugsy:v2");
    for (const end of [() => slice().kill!(), () => disableAgent()]) {
      open({ mode: "control" });
      const on = await ask("control", { enable: ["*", "auth:noise"], disable: ["system:marks"] });
      expect(on).toMatchObject({ overridesActive: true });
      expect([dsy.isEnabled("auth:noise"), dsy.isEnabled("any:thing"), dsy.isEnabled("system:marks")]).toEqual([true, true, false]);
      expect(slice().overridesActive).toBe(true);
      expect(localStorage.getItem("debugsy:v2")).toBe(saved);
      end();
      expect(dsy.getSnapshot().activation).toEqual(before);
      expect(slice().overridesActive).toBe(false);
      slice().reconnect?.();
      disableAgent();
    }
  });

  it("keeps what the human changed in between", async () => {
    dsy.enable("auth:session");
    open({ mode: "control" });
    await ask("control", { enable: ["*"], disable: ["auth:session"] });
    dsy.disable("mine:noise");
    await ask("control", { enable: ["other:x"] });
    dsy.enable("mine:wanted");
    slice().kill!();
    const on = ["auth:session", "mine:wanted", "mine:noise", "other:x", "any:thing"].map((point) => dsy.isEnabled(point as "a:b"));
    expect(on).toEqual([true, true, false, false, false]);
    // What a reload would find
    const saved = JSON.parse(localStorage.getItem("debugsy:v2")!) as { mode: string; patterns: string[] };
    expect(saved.mode).toBe("selective");
    expect(saved.patterns).toEqual(expect.arrayContaining(["auth:session", "mine:wanted"]));
    expect(saved.patterns).not.toContain("other:x");
  });

  it("watches components without a change to them, until their time is up", async () => {
    vi.useFakeTimers();
    Reflect.deleteProperty(globals, HOOK);
    open({ mode: "control", headlessBadge: false });
    expect(await ask("control", { watchComponents: ["Watched"], ttlMs: 5000 })).toMatchObject({
      watchedComponents: [{ name: "Watched", ttlRemainingMs: 5000 }],
    });
    expect(slice().watchedComponents).toEqual([{ name: "Watched", expiresAt: Date.now() + 5000 }]);

    const first = fiber(0, Watched, { memoizedProps: { n: 1, token: "hunter2" } });
    commit(first, fiber(0, function Other() {}));
    // Ran again; a copy that only came along with its parent; and a subtree React didn't touch
    const again = fiber(0, Watched, { alternate: first, flags: 1, memoizedProps: { n: 2, token: "hunter2!" } });
    const alongside = fiber(0, Watched, { alternate: fiber(0, Watched) });
    const untouched = fiber(0, Watched);
    commit(again, alongside, fiber(5, "div", { child: untouched, alternate: fiber(5, "div", { child: untouched }) }));
    await vi.advanceTimersByTimeAsync(100);
    expect(renders()).toMatchObject([
      { component: "Watched", phase: "mount", commits: 1, point: "perf:renders" },
      { component: "Watched", phase: "update", commits: 1, changes: [{ key: "n", verdict: "value-changed", from: 1, to: 2 }, { key: "token" }] },
    ]);
    expect(await getAgentKernel()!.call("debugsy_logs", { raw: true })).not.toMatch(SECRETS);
    expect(await ask("react")).toMatchObject({ items: [{ component: "Watched", commits: 2, mounts: 1 }] });

    // A burst is one event
    for (let i = 0; i < 200; i++) commit(fiber(0, Watched, { alternate: first, flags: 1 }));
    await vi.advanceTimersByTimeAsync(100);
    expect(renders()).toHaveLength(3);
    expect(renders()[2]!.commits).toBe(200);

    await vi.advanceTimersByTimeAsync(5000);
    expect(slice()).toMatchObject({ watchedComponents: [], overridesActive: false });
    expect(store().commitObservers!.size).toBe(0);
    commit(fiber(0, Watched));
    await vi.advanceTimersByTimeAsync(1000);
    expect(renders()).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("judges every instance by its own props", async () => {
    vi.useFakeTimers();
    open({ mode: "control", headlessBadge: false });
    await ask("control", { watchComponents: ["Watched"] });
    const ran = (before: object, after: object): FakeFiber =>
      fiber(0, Watched, { flags: 1, memoizedProps: after, alternate: fiber(0, Watched, { memoizedProps: before }) });
    commit(ran({ n: 1 }, { n: 2 }), ran({ n: 7 }, { n: 7 }), ran({ list: [1] }, { list: [1] }), ran({ n: 1, m: 1 }, { n: 1, m: 2 }));
    await vi.advanceTimersByTimeAsync(100);
    const told = renders().map(({ commits, changes }) => [commits, changes!.map(({ key, verdict }) => `${key} ${verdict}`).sort()]);
    expect(told).toHaveLength(2);
    expect(told).toEqual(
      expect.arrayContaining([
        [2, ["m value-changed", "n value-changed"]],
        [2, ["list equal-recreated"]],
      ]),
    );
    expect(await ask("react")).toMatchObject({ items: [{ component: "Watched", commits: 4, avoidable: 2 }] });
  });

  it("is in place before React loads, and says so when it came too late", async () => {
    Reflect.deleteProperty(globals, HOOK);
    open();
    expect(HOOK in globals).toBe(false);
    open({ mode: "control" });
    expect(await ask("control", { watchComponents: ["Watched"] })).toMatchObject({ warning: expect.stringContaining("before the import of react-dom") });
    expect(await ask("control", { unwatchComponents: ["Watched"] })).not.toHaveProperty("warning");
    // As React does when it finds the hook
    (globals[HOOK] as { inject(renderer: object): number }).inject({});
    const heard = await ask("control", { watchComponents: ["Watched"] });
    expect(heard).toMatchObject({ reactInspector: "early-hook" });
    expect(heard).not.toHaveProperty("warning");
  });

  it("limits how long and how many", async () => {
    vi.useFakeTimers();
    open({ mode: "control" });
    const ttlOf = async (ttlMs?: number): Promise<unknown> =>
      (await ask<{ watchedComponents: { ttlRemainingMs: number }[] }>("control", { watchComponents: ["A"], ttlMs })).watchedComponents[0]!.ttlRemainingMs;
    expect([await ttlOf(), await ttlOf(1), await ttlOf(1e9)]).toEqual([60_000, 1000, 300_000]);
    const many = Array.from({ length: 20 }, (_, i) => `C${i}`);
    expect(await ask("control", { watchComponents: many, enable: ["never:on"] })).toMatchObject({ error: { code: -32602 } });
    expect(dsy.isEnabled("never:on")).toBe(false);
    expect(await ask("control", { watchComponents: many, unwatchComponents: ["A"] })).not.toHaveProperty("error");
  });

  it("undoes all of it on kill", async () => {
    vi.useFakeTimers();
    const { highlightRenders } = await import("../react");
    highlightRenders(false);
    open({ mode: "control", headlessBadge: false });
    await ask("control", { enable: ["*"], watchComponents: ["Watched"], highlight: true });
    expect(store()).toMatchObject({ highlight: true });
    commit(fiber(0, Watched));
    getAgentKernel()!.kill();
    expect(dsy.isEnabled("any:thing")).toBe(false);
    expect(store()).toMatchObject({ highlight: false });
    expect(store().commitObservers!.size).toBe(0);
    expect(slice()).toMatchObject({ overridesActive: false, watchedComponents: [], permission: "off", killed: true });
    expect(sessionStorage.getItem("debugsy:agent-killed")).toBe("1");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the log without breaking a cursor", async () => {
    open({ mode: "control" });
    dsy.mark("one");
    expect(await ask("control", { clear: true })).toMatchObject({ nextSeq: 1 });
    dsy.mark("two");
    expect(await ask("logs", { sinceSeq: 1 })).toMatchObject({ items: [{ message: "two", seq: 2 }], cleared: false });
  });
});

describe("R7: Chrome DevTools MCP", () => {
  interface DiscoveredTool {
    name: string;
    description: string;
    inputSchema: {
      type: string;
      properties: Record<string, object>;
      required?: string[];
      additionalProperties?: boolean;
    };
    execute(args?: unknown): Promise<Answer>;
  }
  const discover = (): { tools: DiscoveredTool[] }[] => {
    const groups: ReturnType<typeof discover> = [];
    const respondWith = (group: (typeof groups)[number]): void => void groups.push(group);
    window.dispatchEvent(Object.assign(new Event("devtoolstooldiscovery"), { respondWith }));
    return groups;
  };

  it("finds the tools only where the app opted in, and only while an agent may look", async () => {
    open();
    expect(discover()).toEqual([]);
    open({ enableDevToolsMcpAdapter: true });
    const [group] = discover();
    expect(group!.tools.map(({ name }) => name)).toEqual(TOOLS);
    expect(await group!.tools[0]!.execute()).toMatchObject({ permission: "read" });
    expect(await group!.tools.at(-1)!.execute({ enable: ["*"] })).toMatchObject({ error: { code: -32001 } });
    slice().kill!();
    expect(discover()).toEqual([]);
    expect(await group!.tools[0]!.execute()).toMatchObject({ error: { code: -32003 } });
  });

  it("publishes real descriptions and inputSchemas matching debugsy-mcp protocol for all 9 page tools", () => {
    open({ enableDevToolsMcpAdapter: true });
    const [group] = discover();
    const mcpPageTools = MCP_TOOLS.filter(({ name }) => name !== "debugsy_tabs");
    expect(group!.tools).toHaveLength(9);
    expect(group!.tools.map(({ name }) => name)).toEqual(mcpPageTools.map(({ name }) => name));

    for (const [i, tool] of group!.tools.entries()) {
      const mcpTool = mcpPageTools[i]!;
      expect(tool.description.length, tool.name).toBeGreaterThan(20);
      expect(tool.description, tool.name).toBe(mcpTool.description);
      expect(tool.inputSchema, tool.name).toMatchObject({ type: "object", additionalProperties: false });

      const expectedKeys = Object.keys(mcpTool.inputSchema.properties)
        .filter((key) => key !== "tabId")
        .sort();
      expect(Object.keys(tool.inputSchema.properties).sort(), tool.name).toEqual(expectedKeys);
      expect(tool.inputSchema.required, tool.name).toEqual(mcpTool.inputSchema.required);

      for (const key of expectedKeys) {
        const actualProp = JSON.parse(JSON.stringify(tool.inputSchema.properties[key])) as unknown;
        const expectedProp = JSON.parse(JSON.stringify(mcpTool.inputSchema.properties[key])) as unknown;
        expect(actualProp, `${tool.name}.${key}`).toEqual(expectedProp);
      }
    }

    const byName = new Map(group!.tools.map((tool) => [tool.name, tool]));
    expect(byName.get("debugsy_mark")!.inputSchema.required).toEqual(["label"]);
    expect(byName.get("debugsy_diff")!.inputSchema.required).toEqual(["since"]);
  });
});

describe("R7: the line to the broker", () => {
  class FakeSocket extends EventTarget {
    static OPEN = 1;
    static all: FakeSocket[] = [];
    readyState = 0;
    sent: Answer[] = [];
    constructor(readonly url: string) {
      super();
      FakeSocket.all.push(this);
    }
    send(text: string): void {
      this.sent.push(JSON.parse(text) as Answer);
    }
    close(): void {
      this.readyState = 3;
    }
    accept(): void {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    }
    say(frame: object): void {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
    }
    drop(code: number): void {
      this.readyState = 3;
      this.dispatchEvent(Object.assign(new Event("close"), { code }));
    }
  }
  const last = (): FakeSocket => FakeSocket.all.at(-1)!;
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    vi.stubGlobal("WebSocket", FakeSocket);
  });

  it("proves itself in the first frame and never in the address", async () => {
    open({ bridgeUrl: "/_debugsy/ws?nonce=leaked", pairingNonce: "secret-nonce" });
    expect(last().url).toBe("ws://localhost:3000/_debugsy/ws");
    last().accept();
    expect(last().sent).toMatchObject([{ type: "hello", browserNonce: "secret-nonce", tabId: store().tabId, permission: "read" }]);
    // Nothing is answered before the broker has accepted
    last().say({ jsonrpc: "2.0", id: 1, method: "debugsy_status" });
    await vi.advanceTimersByTimeAsync(0);
    expect(last().sent).toHaveLength(1);
    last().say({ type: "welcome" });
    expect(slice().connected).toBe(true);
    last().say({ jsonrpc: "2.0", id: 2, method: "debugsy_status" });
    await vi.advanceTimersByTimeAsync(0);
    expect(last().sent.at(-1)).toMatchObject({ jsonrpc: "2.0", id: 2, result: { permission: "read", connected: true } });
    slice().kill!();
    expect(last().readyState).toBe(3);
    expect(slice().connected).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("calls again after a while, and not at all once refused", async () => {
    open({ bridgeUrl: "ws://127.0.0.1:9/ws", pairingNonce: "n" });
    last().drop(1006);
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeSocket.all).toHaveLength(2);
    last().drop(4003);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.all).toHaveLength(2);
    expect(slice()).toMatchObject({ connected: false, pairingCode: null });
  });

  it("asks for the pairing code where nobody gave a nonce, and keeps it for the tab", () => {
    open({ bridgeUrl: "ws://127.0.0.1:9/ws" });
    expect(FakeSocket.all).toHaveLength(0);
    expect(slice().pairingCode).toBeNull();
    slice().submitPairingCode!("abc");
    expect(FakeSocket.all).toHaveLength(0);
    slice().submitPairingCode!(" abc-234 ");
    last().accept();
    expect(last().sent[0]).toMatchObject({ type: "hello", pairingCode: "ABC234" });
    expect(last().sent[0]).not.toHaveProperty("browserNonce");
    expect(slice().pairingCode).toBe("ABC234");
    open({ bridgeUrl: "ws://127.0.0.1:9/ws" });
    last().accept();
    expect(last().sent[0]).toMatchObject({ pairingCode: "ABC234" });
    last().drop(4003);
    expect(slice().pairingCode).toBeNull();
    expect(sessionStorage.getItem("debugsy:agent-pairing")).toBeNull();
  });

  it("gives its nonce to this machine and the page's own origin only", () => {
    for (const bridgeUrl of ["wss://evil.example/ws", "ws://192.168.1.5/ws", "ws://localhost.evil.example/ws", "javascript:alert(1)", "http://"]) {
      open({ bridgeUrl, pairingNonce: "n" });
    }
    expect(FakeSocket.all).toEqual([]);
  });

  it("tells the broker when the page's state changes, and only then", async () => {
    open({ bridgeUrl: "ws://127.0.0.1:9/ws", pairingNonce: "n" });
    last().accept();
    last().say({ type: "welcome" });
    const states = (): Answer[] => last().sent.filter(({ type }) => type === "state");
    expect(states()).toHaveLength(1);
    dsy.mark("no news");
    await vi.advanceTimersByTimeAsync(500);
    expect(states()).toHaveLength(1);
    captureBoundaryError(new Error("x"), {});
    await vi.advanceTimersByTimeAsync(500);
    expect(states().at(-1)).toMatchObject({ errorCount: 1 });
  });

  it("isn't tried without an address", () => {
    open();
    expect(FakeSocket.all).toEqual([]);
    expect(slice().pairingCode).toBeUndefined();
  });
});
