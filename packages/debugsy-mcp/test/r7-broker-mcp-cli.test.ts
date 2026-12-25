import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type Server, ServerResponse } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { homedir, networkInterfaces, tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { test as playwrightTest } from "@playwright/test";
import { disableAgent, enableAgent, getAgentKernel, type AgentOptions } from "@n-uf/debugsy/agent";
import { createDebugsy, defineModule, dsy, parseTrace } from "@n-uf/debugsy";
import { debugsyVite } from "@n-uf/debugsy/vite";
import fc from "fast-check";
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { type Broker, type BrokerLink, type BrokerOptions, linkToBroker, readSessions, sessionsDir, startBroker, TOOLS } from "../index";
import { createDebugsyDevHandlers } from "../next-route";
import { type DebugsyFixtures, debugsyFixtures, debugsyPage, type PageLike, type TestInfoLike } from "../playwright";
import { writeSession } from "../src/broker/session";
import { runCli } from "../src/cli/cli";
import { serveMcp } from "../src/mcp/server";
import { VERSION } from "../src/version";

const SECRETS = /hunter2|sk-abcdef|ghp_abcdef/;
const ORIGIN = "http://localhost:3000";
const RPC_TOOLS = ["overview", "status", "logs", "errors", "react", "mark", "diff", "wait", "control"].map((name) => `debugsy_${name}`);

type Json = Record<string, unknown>;

let cache: string;
const cleanups: (() => unknown)[] = [];
beforeEach(() => {
  cache = mkdtempSync(join(tmpdir(), "debugsy-r7-"));
  vi.stubEnv("DEBUGSY_CACHE_DIR", join(cache, "sessions"));
});
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(cache, { recursive: true, force: true });
});

async function broker(options?: BrokerOptions): Promise<Broker> {
  const started = await startBroker(options);
  cleanups.push(() => started.close());
  return started;
}

interface HttpOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}
/** With any `Host`, which `fetch` doesn't let one choose */
function http(port: number, path: string, { method = "GET", headers = {}, body }: HttpOptions = {}): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ port, host: "127.0.0.1", path, method, headers }, (response) => {
      let text = "";
      response.on("data", (chunk: Buffer) => (text += String(chunk)));
      response.on("end", () => resolve({ status: response.statusCode!, text }));
    });
    request.on("error", reject);
    request.end(body);
  });
}
const rpc = ({ session }: Broker, method: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> =>
  http(session.port, "/rpc", {
    method: "POST",
    headers: { authorization: `Bearer ${session.agentToken}`, ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: {} }),
  });

interface SocketOptions {
  path?: string;
  origin?: string;
  headers?: Record<string, string>;
}
interface Opened {
  socket: WebSocket;
  frames: Json[];
  /** The close code, once closed */
  closed: Promise<number>;
}
/** Resolves with the open socket, or with the HTTP status it was refused with */
function socketTo(port: number, { path = "/ws", origin = ORIGIN, headers }: SocketOptions = {}): Promise<Opened | number> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, { origin, headers });
  const frames: Json[] = [];
  const closed = new Promise<number>((resolve) => socket.on("close", resolve));
  socket.on("message", (data) => frames.push(JSON.parse(String(data)) as Json));
  socket.on("error", () => {});
  cleanups.push(() => socket.terminate());
  return new Promise((resolve) => {
    socket.on("open", () => resolve({ socket, frames, closed }));
    socket.on("unexpected-response", (_request, response) => resolve(response.statusCode!));
  });
}
const opened = async (...args: Parameters<typeof socketTo>): Promise<Opened> => {
  const result = await socketTo(...args);
  if (typeof result === "number") throw new Error(`Refused: ${result}`);
  return result;
};
const hello = (credential: object, tabId = "tab-1", more: object = {}): string =>
  JSON.stringify({ type: "hello", tabId, bootEpoch: `${tabId}-epoch`, url: ORIGIN, title: tabId, focused: false, permission: "read", errorCount: 0, ...credential, ...more });

/** A tab that answers every question with `answer` */
async function fakeTab(to: Broker, tabId: string, answer: (frame: Json) => unknown = () => ({}), more?: object): Promise<Opened> {
  const tab = await opened(to.session.port);
  tab.socket.on("message", (data) => {
    const frame = JSON.parse(String(data)) as Json;
    if (frame.method) tab.socket.send(JSON.stringify({ jsonrpc: "2.0", id: frame.id, result: answer(frame) }));
  });
  tab.socket.send(hello({ browserNonce: to.session.browserNonce }, tabId, more));
  await vi.waitFor(() => expect(tab.frames).toContainEqual({ type: "welcome" }));
  return tab;
}

/** A page with the real `@n-uf/debugsy/agent` in it, whose WebSocket is a real one with a browser's `Origin` */
function realPage(options: AgentOptions, origin = ORIGIN): void {
  const window = new Window({ url: `${origin}/invoices?token=hunter2` });
  window.document.title = "Invoices";
  Object.defineProperty(window.navigator, "webdriver", { value: true });
  class BrowserSocket extends WebSocket {
    constructor(url: string) {
      super(url, { origin });
    }
  }
  const { document, location, navigator, sessionStorage, localStorage, Element, Node } = window;
  for (const [name, value] of Object.entries({ window, document, location, navigator, sessionStorage, localStorage, Element, Node, WebSocket: BrowserSocket })) {
    vi.stubGlobal(name, value);
  }
  vi.spyOn(console, "info").mockImplementation(() => {});
  cleanups.push(() => {
    disableAgent();
    // With the bridge goes the KILL of the page before
    for (const key of ["@n-uf/debugsy.store.v2", "n-uf.page-agent.v1"]) Reflect.deleteProperty(globalThis, Symbol.for(key));
  });
  enableAgent(options);
}
const bridgeTo = ({ session }: Broker): AgentOptions => ({ bridgeUrl: `ws://127.0.0.1:${session.port}/ws`, pairingNonce: session.browserNonce });

function logSecrets(): void {
  const { session } = defineModule("auth", { label: "Auth", points: { session: { label: "Session" } } });
  dsy.enable("*");
  session.info("signed in password=hunter2", { user: "Ann", password: "hunter2", key: "sk-abcdefghijklmnop1" });
  session.error("failed: Bearer ghp_abcdefghijklmnop");
}

describe("R7: the broker's session file", () => {
  it("is this user's alone, in the cache folder, and goes with the broker", async () => {
    const started = await startBroker();
    const dir = join(cache, "sessions");
    expect(readdirSync(dir)).toHaveLength(1);
    const file = join(dir, readdirSync(dir)[0]!);
    expect(started.sessionFile).toBe(file);
    if (process.platform !== "win32") {
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(dir).mode & 0o777).toBe(0o700);
    }
    const session = JSON.parse(readFileSync(file, "utf8")) as Json;
    expect(session).toEqual(started.session);
    expect(session).toMatchObject({ pid: process.pid, host: "127.0.0.1", port: expect.any(Number), createdAt: expect.any(Number) });
    expect(session.browserNonce).toMatch(/^[\da-f]{64}$/);
    expect(session.agentToken).toMatch(/^[\da-f]{64}$/);
    expect(session.agentToken).not.toBe(session.browserNonce);
    expect(session.pairingCode).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    await started.close();
    expect(readdirSync(dir)).toEqual([]);
  });

  it("isn't trusted when others can read it, and is removed when its process is gone", async () => {
    const { session, sessionFile } = await broker();
    const dir = join(cache, "sessions");
    writeFileSync(join(dir, "dead.json"), JSON.stringify({ ...session, pid: 2 ** 30 }), { mode: 0o600 });
    writeFileSync(join(dir, "open.json"), JSON.stringify({ ...session, createdAt: 1 }), { mode: 0o644 });
    writeFileSync(join(dir, "broken.json"), "{", { mode: 0o600 });
    expect(readSessions()).toEqual([JSON.parse(readFileSync(sessionFile, "utf8"))]);
    expect(readdirSync(dir)).not.toContain("dead.json");
  });

  const envOf = (env: Record<string, string | undefined>): NodeJS.ProcessEnv => env as unknown as NodeJS.ProcessEnv;

  it("is never in the folder the program was started in", () => {
    const usual = join(homedir(), ".cache", "debugsy", "sessions");
    for (const env of [{ XDG_CACHE_HOME: "" }, { XDG_CACHE_HOME: "relative/dir" }, { DEBUGSY_CACHE_DIR: "" }, { DEBUGSY_CACHE_DIR: "relative" }]) {
      expect(sessionsDir(envOf(env)), JSON.stringify(env)).toBe(usual);
    }
    const real = Object.getOwnPropertyDescriptor(process, "platform")!;
    cleanups.push(() => Object.defineProperty(process, "platform", real));
    Object.defineProperty(process, "platform", { ...real, value: "win32" });
    for (const env of [{ LOCALAPPDATA: "" }, { XDG_CACHE_HOME: "relative/dir", LOCALAPPDATA: "relative" }]) {
      expect(sessionsDir(envOf(env)), JSON.stringify(env)).toBe(usual);
    }
    expect(sessionsDir(envOf({ XDG_CACHE_HOME: "", LOCALAPPDATA: cache }))).toBe(join(cache, "debugsy", "sessions"));
  });

  it.skipIf(process.platform === "win32")("goes to the home folder when XDG_CACHE_HOME is no path", async () => {
    vi.stubEnv("DEBUGSY_CACHE_DIR", undefined);
    vi.stubEnv("HOME", cache);
    for (const value of ["", "relative/dir"]) {
      vi.stubEnv("XDG_CACHE_HOME", value);
      const { sessionFile } = await broker();
      expect(dirname(sessionFile)).toBe(join(cache, ".cache", "debugsy", "sessions"));
      expect(existsSync(sessionFile)).toBe(true);
    }
    // An empty HOME is no path either
    vi.stubEnv("HOME", "");
    expect(sessionsDir()).toBe(join(userInfo().homedir, ".cache", "debugsy", "sessions"));
    for (const name of ["debugsy", "relative", ".cache"]) expect(existsSync(join(process.cwd(), name)), name).toBe(false);
  });

  it("isn't trusted with a port or a process there can't be", async () => {
    const { session } = await broker();
    const dir = join(cache, "sessions");
    const bad = [{ port: 0 }, { port: 65_536 }, { port: -1 }, { pid: 0 }, { pid: -1 }];
    bad.forEach((wrong, i) => writeFileSync(join(dir, `${i}.json`), JSON.stringify({ ...session, createdAt: 1, ...wrong }), { mode: 0o600 }));
    expect(readSessions()).toEqual([session]);
  });

  describe.skipIf(process.platform === "win32")("where others may have been", () => {
    it("isn't read through a link", async () => {
      const { session, sessionFile } = await broker();
      const dir = join(cache, "sessions");
      const elsewhere = join(cache, "elsewhere.json");
      writeFileSync(elsewhere, JSON.stringify({ ...session, createdAt: 1 }), { mode: 0o600 });
      symlinkSync(elsewhere, join(dir, "link.json"));
      expect(readSessions()).toEqual([JSON.parse(readFileSync(sessionFile, "utf8"))]);
      const link = join(cache, "link");
      symlinkSync(dir, link);
      for (const path of [link, `${link}/`]) expect(readSessions(path), path).toEqual([]);
    });

    it("isn't written through a link", async () => {
      const target = join(cache, "target");
      mkdirSync(target, { mode: 0o755 });
      const link = join(cache, "link");
      symlinkSync(target, link);
      for (const path of [link, `${link}/`]) await expect(startBroker({ sessionsDir: path }), path).rejects.toThrow("no link");
      expect(readdirSync(target)).toEqual([]);
      expect(statSync(target).mode & 0o777).toBe(0o755);

      const session = { pid: process.pid, port: 1, host: "127.0.0.1", browserNonce: "n", agentToken: "t", pairingCode: "c", createdAt: 1 } as const;
      const dir = join(cache, "own");
      mkdirSync(dir);
      const victim = join(cache, "victim");
      writeFileSync(victim, "untouched");
      symlinkSync(victim, join(dir, "a.tmp"));
      expect(() => writeSession("a", session, dir)).toThrow("EEXIST");
      expect(readFileSync(victim, "utf8")).toBe("untouched");
      // What was in the way is gone, and the next try gets through
      expect(readdirSync(dir)).toEqual([]);
      expect(writeSession("a", session, dir)).toBe(join(dir, "a.json"));
      expect(readdirSync(dir)).toEqual(["a.json"]);
    });

    it("isn't read from a folder others can open, which the next broker closes", async () => {
      await broker();
      const dir = join(cache, "sessions");
      for (const mode of [0o750, 0o705, 0o777]) {
        chmodSync(dir, mode);
        expect(readSessions(), mode.toString(8)).toEqual([]);
      }
      await broker();
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(readSessions()).toHaveLength(2);
    });

    it("is neither read from nor written to another user's folder", async () => {
      await broker();
      const uid = process.getuid!();
      vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
      expect(readSessions()).toEqual([]);
      await expect(startBroker()).rejects.toThrow("a folder of your own");
    });
  });

  it("has new secrets with every start", async () => {
    const [a, b] = [await broker(), await broker()];
    expect(new Set([a, b].flatMap(({ session }) => [session.agentToken, session.browserNonce])).size).toBe(4);
  });
});

describe("R7: who may reach the broker", () => {
  it("nobody by another address of this machine", async () => {
    const { session } = await broker();
    const others = Object.values(networkInterfaces())
      .flat()
      .filter((address) => address?.family === "IPv4" && !address.internal);
    for (const other of others) {
      const reached = await new Promise((resolve) => {
        const socket = connect({ host: other!.address, port: session.port, timeout: 1000 });
        socket.on("connect", () => resolve(true)).on("error", () => resolve(false)).on("timeout", () => resolve(false));
        cleanups.push(() => socket.destroy());
      });
      expect(reached, other!.address).toBe(false);
    }
  });

  it("nobody who came by another host name (DNS rebinding)", async () => {
    const started = await broker();
    const { port, agentToken } = started.session;
    for (const host of ["evil.example", `evil.example:${port}`, "127.0.0.1", `127.0.0.1:${port + 1}`, `localhost.evil.example:${port}`]) {
      expect((await rpc(started, "debugsy_tabs", { host })).status, host).toBe(403);
      expect(await socketTo(port, { headers: { host } }), host).toBe(403);
    }
    // Node's own client puts the right name where it is given an empty one, so these are written by hand
    const statusOf = (lines: string[]): Promise<string> =>
      new Promise((resolve, reject) => {
        const socket = connect(port, "127.0.0.1", () => socket.write(`${lines.join("\r\n")}\r\n\r\n`));
        socket.once("data", (data) => resolve(String(data).split(" ")[1]!)).once("error", reject);
        cleanups.push(() => socket.destroy());
      });
    const token = `Authorization: Bearer ${agentToken}`;
    expect(await statusOf(["GET /health HTTP/1.1", `Host: 127.0.0.1:${port}`, token])).toBe("200");
    expect(await statusOf(["GET /health HTTP/1.1", "Host:", token])).toBe("403");
    expect(await statusOf(["GET /health HTTP/1.1", token])).toBe("400");
    expect(await statusOf(["GET /health HTTP/1.0", token])).toBe("403");
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]) {
      expect((await http(port, "/health", { headers: { host, authorization: `Bearer ${agentToken}` } })).status).toBe(200);
    }
  });

  it("no page of another origin (cross-site WebSocket hijacking)", async () => {
    const { session } = await broker({ allowOrigins: ["https://dev.example"] });
    for (const origin of [
      "https://evil.example",
      "http://localhost.evil.example",
      "http://evil.example#localhost",
      "https://dev.example.evil.example",
      "https://sub.dev.example",
      "http://dev.example",
      "null",
      "*",
      "",
    ]) {
      expect(await socketTo(session.port, { origin }), origin).toBe(403);
    }
    for (const origin of ["http://localhost:3000", "https://127.0.0.1", "http://[::1]:5173", "http://app.localhost:80", "https://dev.example"]) {
      expect(typeof (await socketTo(session.port, { origin })), origin).toBe("object");
    }
  });

  it("no page with a credential in its address", async () => {
    const { session } = await broker();
    for (const path of [`/ws?nonce=${session.browserNonce}`, `/ws?token=${session.agentToken}`, "/ws?x", "/", "/rpc"]) {
      const result = await socketTo(session.port, { path });
      expect(typeof result === "number" ? result : "open", path).toBe(403);
    }
  });

  it("no page without the right credential in its first frame", async () => {
    const started = await broker({ helloTimeoutMs: 100 });
    const { port, browserNonce, agentToken } = started.session;
    for (const first of [
      hello({}),
      hello({ browserNonce: "wrong" }),
      hello({ browserNonce: `${browserNonce.slice(0, -1)}x` }),
      hello({ browserNonce: agentToken }),
      hello({ browserNonce: [browserNonce] }),
      hello({ browserNonce: null }),
      hello({ browserNonce: "wrong", pairingCode: started.session.pairingCode }),
      JSON.stringify({ browserNonce, tabId: "t", bootEpoch: "e" }),
      hello({ browserNonce }, ""),
      "[]",
      "not json",
    ]) {
      const { socket, closed, frames } = await opened(port);
      socket.send(first);
      expect(await closed, first).toBe(4003);
      expect(frames).toEqual([]);
    }
    // Nor one that says nothing
    expect(await (await opened(port)).closed).toBe(4003);
    expect(started.tabs()).toEqual([]);

    const { socket, frames } = await opened(port);
    socket.send(hello({ browserNonce }));
    await vi.waitFor(() => expect(frames).toEqual([{ type: "welcome" }]));
    expect(await started.call("debugsy_tabs")).toMatchObject({ result: { tabs: [{ tabId: "tab-1", bootEpoch: "tab-1-epoch", permission: "read" }] } });
    socket.terminate();
    await vi.waitFor(() => expect(started.tabs()).toEqual([]));
  });

  it("a page with the pairing code, which changes after a few wrong ones", async () => {
    const started = await broker();
    const first = started.session.pairingCode;
    const join = async (pairingCode: string): Promise<Opened> => {
      const page = await opened(started.session.port);
      page.socket.send(hello({ pairingCode }));
      return page;
    };
    const { frames } = await join(first);
    await vi.waitFor(() => expect(frames).toEqual([{ type: "welcome" }]));
    for (let i = 0; i < 5; i++) expect(await (await join("AAAAAA")).closed).toBe(4003);
    const second = started.session.pairingCode;
    expect(second).not.toBe(first);
    expect((JSON.parse(readFileSync(started.sessionFile, "utf8")) as Json).pairingCode).toBe(second);
    // For a while not even the right one, so that guessing takes for ever
    expect(await (await join(second)).closed).toBe(4003);
    expect(await (await join(first)).closed).toBe(4003);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11_000);
    const later = await join(second);
    await vi.waitFor(() => expect(later.frames).toEqual([{ type: "welcome" }]));
  });

  it("no program without the agent's token, and no browser with it", async () => {
    const started = await broker();
    const { port, agentToken, browserNonce, pairingCode } = started.session;
    for (const authorization of ["", "Bearer ", "Bearer wrong", `Bearer ${browserNonce}`, `Bearer ${pairingCode}`, agentToken, `Bearer ${agentToken}x`]) {
      expect((await rpc(started, "debugsy_tabs", { authorization })).status, authorization).toBe(401);
    }
    expect((await http(port, "/health")).status).toBe(401);
    for (const headers of [{ origin: ORIGIN }, { origin: "https://evil.example" }, { "sec-fetch-site": "same-origin" }] as Record<string, string>[]) {
      expect((await rpc(started, "debugsy_tabs", headers)).status).toBe(403);
    }
    const { status, text } = await rpc(started, "debugsy_tabs");
    expect(status).toBe(200);
    expect(JSON.parse(text)).toMatchObject({ jsonrpc: "2.0", id: 1, result: { tabs: [], pairingCode } });
    expect(text).not.toContain(browserNonce);
    expect(text).not.toContain(agentToken);
    expect((await http(port, "/else", { headers: { authorization: `Bearer ${agentToken}` } })).status).toBe(404);
  });
});

describe("R7: several tabs", () => {
  it("asks the one named, else the one in use last", async () => {
    const started = await broker();
    const names = (tabId: string) => (): object => ({ from: tabId });
    const [a, b] = [await fakeTab(started, "a", names("a")), await fakeTab(started, "b", names("b"))];
    expect(await started.call("debugsy_status")).toEqual({ result: { from: "b" } });
    expect(await started.call("debugsy_status", { tabId: "a" })).toEqual({ result: { from: "a" } });
    expect(await started.call("debugsy_status", { tabId: "b-epoch" })).toEqual({ result: { from: "b" } });
    expect(await started.call("debugsy_status", { tabId: "c" })).toMatchObject({ error: { code: -32002 } });
    a.socket.send(JSON.stringify({ type: "state", focused: true, title: "A", url: ORIGIN, errorCount: 2 }));
    await vi.waitFor(() => expect(started.tabs()[0]).toMatchObject({ tabId: "a", focused: true, errorCount: 2 }));
    expect(await started.call("debugsy_status")).toEqual({ result: { from: "a" } });
    a.socket.send(JSON.stringify({ type: "state", focused: false }));
    await vi.waitFor(() => expect(started.tabs()[0]).toMatchObject({ focused: false }));
    expect(await started.call("debugsy_status")).toEqual({ result: { from: "a" } });
    b.socket.close();
    await vi.waitFor(() => expect(started.tabs()).toHaveLength(1));
  });

  it("lets no tab answer for another, or say too much, or keep a question for ever", async () => {
    const started = await broker();
    const silent = await fakeTab(started, "silent", () => undefined);
    silent.socket.removeAllListeners("message");
    const liar = await fakeTab(started, "liar", () => "x".repeat(60_000));
    expect(await started.call("debugsy_status", { tabId: "liar" })).toMatchObject({ error: { message: expect.stringContaining("too long") } });
    const asked = started.call("debugsy_wait", { tabId: "silent" });
    for (let id = 0; id < 10; id++) liar.socket.send(JSON.stringify({ id, result: "forged" }));
    await started.call("debugsy_status", { tabId: "liar" });
    silent.socket.close();
    expect(await asked).toMatchObject({ error: { code: -32002 } });
  });

  it("gives a tab its time to answer, whatever the wait asks for", async () => {
    const started = await broker();
    const tab = await opened(started.session.port);
    tab.socket.on("message", (data) => {
      const { id, method } = JSON.parse(String(data)) as Json;
      if (method) setTimeout(() => tab.socket.send(JSON.stringify({ jsonrpc: "2.0", id, result: { matched: false } })), 50);
    });
    tab.socket.send(hello({ browserNonce: started.session.browserNonce }));
    await vi.waitFor(() => expect(started.tabs()).toHaveLength(1));
    for (const timeoutMs of [-1, -20_000, -Infinity]) {
      expect(await started.call("debugsy_wait", { timeoutMs }), String(timeoutMs)).toEqual({ result: { matched: false } });
    }
  });

  it("keeps its list within the limit", async () => {
    const started = await broker();
    for (let i = 0; i < 12; i++) await fakeTab(started, `tab-${i}`, undefined, { title: "€".repeat(500), url: "€".repeat(900) });
    for (const maxBytes of [2000, 10_000]) {
      const { result } = (await started.call("debugsy_tabs", { maxBytes })) as { result: { tabs: unknown[]; truncated: boolean } };
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(maxBytes);
      expect(result.truncated).toBe(true);
    }
  });
});

describe("R7: a real page", () => {
  it("connects, is asked, wakes a wait by push, and is gone once killed", async () => {
    const started = await broker();
    realPage(bridgeTo(started));
    await vi.waitFor(() => expect(started.tabs()).toHaveLength(1));
    expect(started.tabs()[0]).toMatchObject({ title: "Invoices", url: `${ORIGIN}/invoices?token=[REDACTED]`, permission: "read" });
    logSecrets();
    const { result } = (await started.call("debugsy_logs", { sinceSeq: 0 })) as { result: { items: Json[]; nextSeq: number } };
    expect(result.items).toMatchObject([{ message: "signed in password=[REDACTED]", data: { user: "Ann", password: "‹redacted›" } }, { level: "error" }]);
    await vi.waitFor(() => expect(started.tabs()[0]!.errorCount).toBe(1));

    const waiting = started.call("debugsy_wait", { match: { text: "arrived" }, timeoutMs: 20_000 });
    await started.call("debugsy_status");
    const from = performance.now();
    dsy.log("auth:session", "info", "arrived");
    expect(await waiting).toMatchObject({ result: { matched: true, event: { message: "arrived" } } });
    expect(performance.now() - from).toBeLessThan(2000);
    expect(await started.call("debugsy_control", { enable: ["*"] })).toMatchObject({ error: { code: -32001 } });

    getAgentKernel()!.kill();
    await vi.waitFor(() => expect(started.tabs()).toEqual([]));
    expect(await started.call("debugsy_status")).toMatchObject({ error: { code: -32002 } });
  });

  it("stays out with another broker's nonce", async () => {
    const started = await broker();
    realPage({ ...bridgeTo(started), pairingNonce: "0".repeat(64) });
    const agent = (): Json => (globalThis as unknown as Record<symbol, { agent: Json }>)[Symbol.for("@n-uf/debugsy.store.v2")]!.agent;
    await vi.waitFor(() => expect(agent().pairingCode).toBeNull());
    expect(started.tabs()).toEqual([]);
    // The human reads the code off the agent's screen
    (agent().submitPairingCode as (code: string) => void)(started.session.pairingCode.toLowerCase());
    await vi.waitFor(() => expect(started.tabs()).toHaveLength(1));
  });
});

describe("R7: MCP over stdio", () => {
  interface Client {
    send(message: object | string): void;
    request(method: string, params?: object): Promise<Json>;
    lines: string[];
    end(): Promise<void>;
  }
  function client(): Client {
    const [input, output] = [new PassThrough(), new PassThrough()];
    const link = linkToBroker();
    const served = serveMcp({ link, input, output });
    const lines: string[] = [];
    createInterface({ input: output }).on("line", (line) => lines.push(line));
    let nextId = 1;
    const send = (message: object | string): void => void input.write(`${typeof message === "string" ? message : JSON.stringify(message)}\n`);
    const end = async (): Promise<void> => {
      input.end();
      await served;
      await link.close();
    };
    cleanups.push(end);
    return {
      send,
      lines,
      end,
      async request(method, params) {
        const id = nextId++;
        send({ jsonrpc: "2.0", id, method, params });
        return vi.waitFor(() => {
          const found = lines.map((line) => JSON.parse(line) as Json).find((message) => message.id === id);
          expect(found).toBeDefined();
          return found!;
        });
      },
    };
  }
  const contentOf = (message: Json): Json => {
    const { content, isError } = message.result as { content: { type: string; text: string }[]; isError: boolean };
    expect(content).toHaveLength(1);
    expect(Buffer.byteLength(content[0]!.text)).toBeLessThanOrEqual(49_152);
    const body = JSON.parse(content[0]!.text) as Json;
    expect("error" in body).toBe(isError);
    return body;
  };

  it("goes from initialize to an answer from a real tab", async () => {
    const mcp = client();
    const { result } = await mcp.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "debugsy", version: VERSION } });
    mcp.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect((await mcp.request("ping")).result).toEqual({});

    const { tools } = (await mcp.request("tools/list")).result as { tools: typeof TOOLS };
    expect(tools.map(({ name }) => name)).toEqual(["debugsy_tabs", ...RPC_TOOLS]);
    for (const { description, inputSchema } of tools) {
      expect(description.length).toBeGreaterThan(20);
      expect(inputSchema).toMatchObject({ type: "object", additionalProperties: false });
      for (const name of inputSchema.required ?? []) expect(inputSchema.properties).toHaveProperty(name);
    }

    const tool = (name: string, args?: object): Promise<Json> => mcp.request("tools/call", { name, arguments: args });
    const none = contentOf(await tool("debugsy_tabs"));
    expect(none).toMatchObject({ tabs: [], hint: expect.stringContaining("enableAgent") });
    expect(contentOf(await tool("debugsy_overview"))).toMatchObject({ error: { code: -32002 } });

    // The broker the server started is found by its file, as a development server would
    const [session] = readSessions();
    expect(none.pairingCode).toBe(session!.pairingCode);
    realPage({ bridgeUrl: `ws://127.0.0.1:${session!.port}/ws`, pairingNonce: session!.browserNonce, mode: "control" });
    await vi.waitFor(async () => expect(contentOf(await tool("debugsy_tabs")).tabs).toHaveLength(1));
    logSecrets();
    expect(contentOf(await tool("debugsy_overview"))).toMatchObject({ permission: "control", errors: [{ count: 1 }] });
    const { markId } = contentOf(await tool("debugsy_mark", { label: "before" }));
    dsy.log("auth:session", "error", "after");
    expect(contentOf(await tool("debugsy_diff", { since: markId }))).toMatchObject({ errors: [{ message: "after", isNew: true }] });
    expect(contentOf(await tool("debugsy_control", { disable: ["auth:*"] }))).toMatchObject({ overridesActive: true });
    // A wait holds nothing up
    const waiting = tool("debugsy_wait", { match: { kind: "mark" }, timeoutMs: 20_000 });
    expect(contentOf(await tool("debugsy_status"))).toMatchObject({ connected: true });
    dsy.mark("woken");
    expect(contentOf(await waiting)).toMatchObject({ event: { message: "woken" } });
    expect(mcp.lines.join("\n")).not.toMatch(SECRETS);
    await mcp.end();
    expect(readSessions()).toEqual([]);
  });

  it("describes its tools in the words every model's schema has", () => {
    let enums = 0;
    const check = (node: unknown, path: string): void => {
      if (typeof node !== "object" || node === null) return;
      const { type, enum: values } = node as Json;
      expect(Array.isArray(type), `${path}: a list of types`).toBe(false);
      if (Array.isArray(values)) {
        enums++;
        expect(type, `${path}: an enum's type`).toBe("string");
      }
      for (const [key, child] of Object.entries(node)) check(child, `${path}.${key}`);
    };
    for (const { name, inputSchema } of TOOLS) check(inputSchema, name);
    expect(enums).toBe(5);
    const { since } = TOOLS.find(({ name }) => name === "debugsy_diff")!.inputSchema.properties;
    expect(since).toMatchObject({ anyOf: [{ type: "integer", minimum: 0 }, { type: "string" }] });
  });

  it("answers nonsense by the book, and goes on", async () => {
    const mcp = client();
    mcp.send("{ not json");
    mcp.send("[]");
    mcp.send("");
    mcp.send({ jsonrpc: "2.0", id: 99, result: {} });
    mcp.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: {} });
    expect((await mcp.request("resources/list")).error).toMatchObject({ code: -32601 });
    expect((await mcp.request("tools/call", { name: "eval" })).error).toMatchObject({ code: -32602 });
    expect(((await mcp.request("initialize", { protocolVersion: "1999-01-01" })).result as Json).protocolVersion).toBe("2025-11-25");
    const errors = mcp.lines.map((line) => JSON.parse(line) as { id: unknown; error?: Json }).filter(({ id }) => id === null);
    expect(errors.map(({ error }) => error!.code).sort()).toEqual([-32600, -32700]);
    expect(mcp.lines).toHaveLength(5);
  });
});

describe("R7: joining a broker", () => {
  it("shares the first one, and starts another once that is gone", async () => {
    const links = Array.from({ length: 4 }, () => linkToBroker());
    cleanups.push(() => Promise.all(links.map((link) => link.close())));
    await Promise.all(links.map((link) => link.ready()));
    const [first] = readSessions();
    const codeOf = async (link: (typeof links)[number]): Promise<unknown> => ((await link.call("debugsy_tabs")) as { result: Json }).result.pairingCode;
    await vi.waitFor(() => expect(readSessions()).toHaveLength(1));
    expect(await Promise.all(links.map(codeOf))).toEqual(links.map(() => first!.pairingCode));
    // Whichever started it goes; the rest find each other again
    for (const link of links.slice(0, 3)) await link.close();
    const code = await codeOf(links[3]!);
    expect(code).toBe(readSessions()[0]!.pairingCode);
  });

  it("doesn't start one when it was told not to", async () => {
    const link = linkToBroker({ start: false });
    expect(await link.call("debugsy_tabs")).toMatchObject({ error: { message: expect.stringContaining("No broker is running") } });
    expect(readSessions()).toEqual([]);
    await broker();
    expect(await link.call("debugsy_tabs")).toHaveProperty("result");
  });
});

describe("R7: the command line", () => {
  interface Run {
    code: number;
    out: string[];
    err: string[];
  }
  async function run(...args: string[]): Promise<Run> {
    const [out, err]: [string[], string[]] = [[], []];
    const context = { link: linkToBroker({ start: false }), print: (l: string) => void out.push(l), fail: (l: string) => void err.push(l) };
    return { code: await runCli(args, { ...context, signal: new AbortController().signal }), out, err };
  }

  it("turns its commands into the right questions", async () => {
    const started = await broker();
    const asked: Json[] = [];
    await fakeTab(started, "a", ({ method, params }) => {
      asked.push({ method, ...(params as Json) });
      return { ok: true };
    });
    for (const [args, question] of [
      [["overview"], { method: "debugsy_overview" }],
      [["status", "--tab", "a"], { method: "debugsy_status" }],
      [["tail", "--since", "12", "--level", "warn", "--level", "error", "--point", "auth:*"], { method: "debugsy_logs", sinceSeq: 12, levels: ["warn", "error"], points: ["auth:*"] }],
      [["why"], { method: "debugsy_react", mode: "hotspots" }],
      [["why", "Card"], { method: "debugsy_react", mode: "renders", component: "Card" }],
      [["diff", "--since", "7"], { method: "debugsy_diff", since: 7 }],
      [["diff", "--since", "mark-7"], { method: "debugsy_diff", since: "mark-7" }],
      [["mark", "before the click"], { method: "debugsy_mark", label: "before the click" }],
      [["control", "--enable", "a:b", "--watch", "Card", "--ttl", "5000", "--no-highlight"], { method: "debugsy_control", enable: ["a:b"], watchComponents: ["Card"], ttlMs: 5000, highlight: false }],
      [["call", "debugsy_errors", '{"limit":3}'], { method: "debugsy_errors", limit: 3 }],
    ] as const) {
      expect(await run(...args), args.join(" ")).toEqual({ code: 0, out: ['{"ok":true}'], err: [] });
      expect(asked.pop()).toEqual(question);
    }
    expect(JSON.parse((await run("tabs")).out[0]!)).toMatchObject({ tabs: [{ tabId: "a" }] });
  });

  it("says what is wrong and fails", async () => {
    for (const [args, message] of [
      [["overview"], /No broker is running/],
      [["nonsense"], /no command "nonsense"/],
      [["diff"], /--since/],
      [["mark"], /label/],
      [["mark", "two", "words"], /Quote/],
      [["tail", "--since", "x"], /whole number/],
      [["tail", "--sinse", "1"], /sinse/],
      [["call", "debugsy_logs", "[]"], /JSON object/],
      [["inspect-trace", join(cache, "none.json")], /ENOENT/],
    ] as const) {
      const { code, out, err } = await run(...args);
      expect([code, out], args.join(" ")).toEqual([1, []]);
      expect(err.join()).toMatch(message);
    }
    expect((await run("help")).out.join()).toContain("inspect-trace");
  });

  it("prints new lines as they come", async () => {
    const started = await broker();
    realPage(bridgeTo(started));
    await vi.waitFor(() => expect(started.tabs()).toHaveLength(1));
    dsy.enable("*");
    dsy.log("app:x", "info", "before");
    const out: string[] = [];
    const stop = new AbortController();
    const context = { link: linkToBroker({ start: false }), print: (line: string) => void out.push(line), fail: () => {}, signal: stop.signal };
    const watching = runCli(["watch", "--level", "warn"], context);
    // Both questions of the first round have been put
    await new Promise((resolve) => setTimeout(resolve, 100));
    dsy.log("app:x", "warn", "one");
    dsy.log("app:x", "info", "not this");
    await vi.waitFor(() => expect(out).toHaveLength(1));
    dsy.log("app:x", "warn", "two");
    await vi.waitFor(() => expect(out).toHaveLength(2));
    stop.abort();
    expect(await watching).toBe(0);
    expect(out.map((line) => (JSON.parse(line) as Json).message)).toEqual(["one", "two"]);
  });

  it("lets go of its last question when it is stopped", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    cleanups.push(() => process.off("unhandledRejection", unhandled));
    let fail: ((error: Error) => void) | undefined;
    const link: BrokerLink = {
      ready: async () => {},
      close: async () => {},
      call: (method) =>
        method === "debugsy_logs" ? Promise.resolve({ result: { items: [], nextSeq: 1, bootEpoch: "e" } }) : new Promise((_resolve, reject) => (fail = reject)),
    };
    const stop = new AbortController();
    const err: string[] = [];
    const watching = runCli(["watch"], { link, print: () => {}, fail: (line) => void err.push(line), signal: stop.signal });
    await vi.waitFor(() => expect(fail).toBeDefined());
    stop.abort();
    expect(await watching).toBe(0);
    fail!(new Error("The link is closed"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(unhandled).not.toHaveBeenCalled();
    expect(err).toEqual([]);
  });

  it("sums up a trace without a broker or a page", async () => {
    const debugsy = createDebugsy();
    const { load } = debugsy.defineModule("app", { label: "App", points: { load: { label: "Load" } } });
    load.info("one", { password: "hunter2" });
    load.error("broke");
    load.error("broke");
    load.span("fetch").end();
    const file = join(cache, "trace.debugsy.json");
    writeFileSync(file, debugsy.exportTrace());
    const { code, out } = await run("inspect-trace", file);
    expect(code).toBe(0);
    expect(JSON.parse(out[0]!)).toMatchObject({
      events: 4,
      fromSeq: 1,
      toSeq: 4,
      kinds: { log: 3, span: 1 },
      errors: [{ message: "broke", count: 2, firstSeq: 2, lastSeq: 3 }],
      slowestSpans: [{ name: "fetch", status: "ok" }],
    });
    expect(readSessions()).toEqual([]);
  });

  it("survives any file it is given", async () => {
    const file = join(cache, "any.json");
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.string(), fc.json(), fc.array(fc.jsonValue()).map((events) => JSON.stringify({ schemaVersion: 2, events }))), async (text) => {
        writeFileSync(file, text);
        const { code, out, err } = await run("inspect-trace", file);
        expect(code === 0 ? out.length : err.length).toBe(1);
      }),
      { numRuns: 100 },
    );
  });
});

/** Playwright's `evaluate`: the function goes over as text and its argument as a copy, so it can use nothing of here */
const pageLike: PageLike = {
  evaluate: async (run, argument) =>
    (new Function(`return (${run.toString()})`)() as typeof run)(argument === undefined ? argument : structuredClone(argument)),
};

describe("R7: Playwright", () => {
  const infoFor = (status: string): TestInfoLike & { attach: ReturnType<typeof vi.fn> } => ({
    status,
    expectedStatus: "passed",
    outputPath: (...segments) => join(cache, ...segments),
    attach: vi.fn(async () => {}),
  });
  const [fixture] = debugsyFixtures.debugsy;

  it("fits Playwright's own test.extend", () => {
    expect(playwrightTest.extend<DebugsyFixtures>(debugsyFixtures)).toBeTypeOf("function");
  });

  it("asks the page's kernel, and says so when there is none", async () => {
    await expect(debugsyPage(pageLike).call("debugsy_status")).rejects.toThrow("enableAgent()");
    expect(await debugsyPage(pageLike).exportTrace()).toBeNull();
    realPage({});
    const debugsy = debugsyPage(pageLike);
    const { markId } = await debugsy.mark("start", { step: 1 });
    dsy.log("system:errors", "error", "broke");
    expect(await debugsy.diff(markId)).toMatchObject({ errors: [{ message: "broke" }] });
    expect(await debugsy.waitFor({ text: "broke" }, { sinceSeq: 0 })).toMatchObject({ matched: true });
    await expect(debugsy.call("debugsy_control", { clear: true })).rejects.toThrow("debugsy_control: ");
  });

  it("attaches the whole log of a failed test, redacted, and nothing to a good one", async () => {
    realPage({});
    logSecrets();
    for (let i = 0; i < 300; i++) dsy.log("auth:session", "info", "the same line", { i, note: "x".repeat(400) });
    const passed = infoFor("passed");
    await fixture({ page: pageLike }, async () => {}, passed);
    expect(passed.attach).not.toHaveBeenCalled();

    const failed = infoFor("failed");
    await fixture({ page: pageLike }, async (debugsy) => expect(await debugsy.isAvailable()).toBe(true), failed);
    const path = join(cache, "trace.debugsy.json");
    expect(failed.attach).toHaveBeenCalledExactlyOnceWith("trace.debugsy.json", { path, contentType: "application/json" });
    const text = readFileSync(path, "utf8");
    expect(text).not.toMatch(SECRETS);
    // The very events of the page, by debugsy's own reader
    const trace = parseTrace(text);
    const { events, bootEpoch, nextSeq } = dsy.getSnapshot();
    expect(trace).toMatchObject({ bootEpoch, nextSeq, modules: { auth: { points: { session: {} } } } });
    expect(trace.events).toEqual(events);
  });

  it("doesn't hide a failure behind one of its own", async () => {
    const gone: PageLike = { evaluate: () => Promise.reject(new Error("Target closed")) };
    await expect(fixture({ page: gone }, async () => {}, infoFor("failed"))).resolves.toBeUndefined();
  });
});

/** A response's body as it comes in; the DOM's types don't know that a stream can be iterated */
async function* chunksOf({ body }: Response): AsyncGenerator<Buffer> {
  if (body) for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) yield Buffer.from(chunk);
}

async function serve(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return (server.address() as AddressInfo).port;
}

describe("R7: through Vite's own server", () => {
  async function vite(agentBridge: boolean | { allowOrigin: string } = true): Promise<{ port: number; nonce: string }> {
    const plugin = debugsyVite({ agentBridge });
    expect(plugin.transformIndexHtml()).toBeUndefined();
    const httpServer = createServer();
    plugin.configureServer({ httpServer });
    const [tag] = plugin.transformIndexHtml()!;
    expect(tag).toMatchObject({ tag: "script", injectTo: "head-prepend" });
    const [, bridge] = /^globalThis\.__DEBUGSY_DEV_BRIDGE__=(.*)$/.exec(tag!.children)!;
    const { url, nonce } = JSON.parse(bridge!) as { url: string; nonce: string };
    expect(url).toBe("/_debugsy/ws");
    return { port: await serve(httpServer), nonce };
  }

  it("connects a page to a broker that may start later, whose nonce it never sees", async () => {
    const { port, nonce } = await vite();
    const origin = `http://localhost:${port}`;
    const to = { path: "/_debugsy/ws", origin, headers: { host: `localhost:${port}` } };
    expect(await socketTo(port, to)).toBe(503);
    const started = await broker();
    expect(nonce).not.toBe(started.session.browserNonce);
    realPage({ bridgeUrl: `ws://localhost:${port}/_debugsy/ws`, pairingNonce: nonce }, origin);
    await vi.waitFor(() => expect(started.tabs()).toHaveLength(1));
    logSecrets();
    expect(await started.call("debugsy_logs")).toMatchObject({ result: { items: [{}, { level: "error" }] } });
    // Long frames too, which come in pieces
    dsy.log("auth:session", "info", "long", Array.from({ length: 30 }, () => "€".repeat(600)));
    expect(await started.call("debugsy_logs", { limit: 1, maxBytes: 49_152 })).toMatchObject({ result: { items: [{ message: "long" }] } });
  });

  it("lets nobody else through", async () => {
    const started = await broker();
    const { port, nonce } = await vite();
    const origin = `http://localhost:${port}`;
    const host = `localhost:${port}`;
    const path = "/_debugsy/ws";
    for (const [name, to] of Object.entries({
      "another site": { path, origin: "https://evil.example", headers: { host } },
      "another local app": { path, origin: "http://localhost:1", headers: { host } },
      "a rebound name": { path, origin: "http://evil.example", headers: { host: "evil.example" } },
      "a nonce in the address": { path: `${path}?nonce=${nonce}`, origin, headers: { host } },
    })) {
      expect(await socketTo(port, to), name).toBe(403);
    }
    for (const first of [hello({}), hello({ browserNonce: "wrong" }), hello({ browserNonce: "é".repeat(32) }), "not json", "x".repeat(70_000)]) {
      const { socket, closed } = await opened(port, { path, origin, headers: { host } });
      socket.send(first);
      expect(await closed, first.slice(0, 80)).toBe(4003);
    }
    // The broker's own nonce is no use here: only this server's is
    const { socket, closed } = await opened(port, { path, origin, headers: { host } });
    socket.send(hello({ browserNonce: started.session.browserNonce }));
    expect(await closed).toBe(4003);
    expect(started.tabs()).toEqual([]);
  });

  it("does nothing unless asked to", () => {
    const on = vi.fn();
    const plugin = debugsyVite();
    plugin.configureServer({ httpServer: { on } });
    expect(on).not.toHaveBeenCalled();
    expect(plugin.transformIndexHtml()).toBeUndefined();
    // Middleware mode
    const inApp = debugsyVite({ agentBridge: true });
    inApp.configureServer({ httpServer: null });
    expect(inApp.transformIndexHtml()).toBeUndefined();
  });
});

describe("R7: through a Next.js route", () => {
  const CHANNEL = "0123456789abcdef".repeat(2);
  const HOST = "localhost:3000";
  const get = (headers: Record<string, string> = {}, channel = CHANNEL, signal?: AbortSignal): Request =>
    new Request(`http://${HOST}/api/debugsy?channel=${channel}`, { headers: { host: HOST, "sec-fetch-site": "same-origin", ...headers }, signal });
  const post = (body: string, headers: Record<string, string> = {}): Request =>
    new Request(`http://${HOST}/api/debugsy`, { method: "POST", body, headers: { host: HOST, origin: ORIGIN, "x-debugsy-channel": CHANNEL, ...headers } });

  it("isn't there outside development", async () => {
    await broker();
    const { GET, POST } = createDebugsyDevHandlers();
    for (const env of ["production", "test", "staging", undefined]) {
      vi.stubEnv("NODE_ENV", env);
      expect((await GET(get())).status, String(env)).toBe(404);
      expect((await POST(post(hello({})))).status, String(env)).toBe(404);
    }
  });

  it("serves only the app's own pages, on this machine", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await broker();
    const { GET, POST } = createDebugsyDevHandlers();
    for (const headers of [{ host: "evil.example" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://evil.example" }] as Record<string, string>[]) {
      expect((await GET(get(headers))).status, JSON.stringify(headers)).toBe(403);
    }
    for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, { host: "evil.example", origin: "http://evil.example" }] as Record<string, string>[]) {
      expect((await POST(post("{}", headers))).status, JSON.stringify(headers)).toBe(403);
    }
    expect((await GET(get({}, "short"))).status).toBe(400);
    // No line is open under that name
    expect((await POST(post("{}"))).status).toBe(503);
  });

  it("carries a page's frames both ways, once it has proved itself", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { GET, POST } = createDebugsyDevHandlers();
    expect((await GET(get())).status).toBe(503);
    const started = await broker();
    const listen = async (signal?: AbortSignal): Promise<{ text: () => string }> => {
      const response = await GET(get({}, CHANNEL, signal));
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/event-stream");
      let text = "";
      void (async () => {
        for await (const chunk of chunksOf(response)) text += String(chunk);
      })().catch(() => {});
      return { text: () => text };
    };
    const refused = await listen();
    expect((await POST(post(hello({ browserNonce: "wrong" })))).status).toBe(202);
    await vi.waitFor(() => expect(refused.text()).toContain("event: refused"));
    expect(started.tabs()).toEqual([]);

    await vi.waitFor(async () => expect((await POST(post("{}"))).status).toBe(503));
    const leaving = new AbortController();
    const page = await listen(leaving.signal);
    await POST(post(hello({ browserNonce: started.session.browserNonce })));
    await vi.waitFor(() => expect(page.text()).toContain('data: {"type":"welcome"}'));
    const asked = started.call("debugsy_status");
    await vi.waitFor(() => expect(page.text()).toContain("debugsy_status"));
    const { id } = JSON.parse(/data: (.*debugsy_status.*)/.exec(page.text())![1]!) as { id: number };
    await POST(post(JSON.stringify({ jsonrpc: "2.0", id, result: { via: "route" } })));
    expect(await asked).toEqual({ result: { via: "route" } });
    expect(page.text()).not.toContain(started.session.agentToken);
    leaving.abort();
    await vi.waitFor(() => expect(started.tabs()).toEqual([]));
  });

  it("hears nothing more from a page it has refused, though its socket is still open", async () => {
    const started = await broker();
    const { port, agentToken, browserNonce } = started.session;
    const headers = { authorization: `Bearer ${agentToken}`, "x-debugsy-channel": CHANNEL };
    const listening = httpRequest({ port, host: "127.0.0.1", path: "/tab", headers }).on("error", () => {});
    cleanups.push(() => listening.destroy());
    const opening = new Promise<void>((resolve) => listening.on("response", (response) => response.once("data", () => resolve())));
    listening.end();
    await opening;
    // A socket that takes its time: the stream has ended, and `close` doesn't come
    const real = ServerResponse.prototype.end;
    let refusals = 0;
    vi.spyOn(ServerResponse.prototype, "end").mockImplementation(function (this: ServerResponse, ...args: unknown[]) {
      if (!String(args[0]).startsWith("event: refused")) return Reflect.apply(real, this, args) as ServerResponse;
      refusals++;
      return this;
    });
    const stopped = vi.spyOn(globalThis, "clearInterval");
    const say = async (body: string): Promise<number> => (await http(port, "/tab", { method: "POST", headers, body })).status;
    expect(await say(hello({ browserNonce: "wrong" }))).toBe(202);
    expect(refusals).toBe(1);
    expect(stopped).toHaveBeenCalled();
    expect(await say(hello({ browserNonce }))).toBe(404);
    expect(started.tabs()).toEqual([]);
  });

  it("works with the page's own end of it", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const started = await broker();
    const { GET, POST } = createDebugsyDevHandlers();
    const server = createServer((request, response) => void answer(request).then(async (result) => {
      response.writeHead(result.status, Object.fromEntries(result.headers));
      for await (const chunk of chunksOf(result)) response.write(chunk);
      response.end();
    }).catch(() => response.destroy()));
    const answer = async (request: IncomingMessage): Promise<Response> => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const leave = new AbortController();
      request.socket.on("close", () => leave.abort());
      const init = { method: request.method, headers: request.headers as Record<string, string>, signal: leave.signal };
      const url = `http://${request.headers.host}${request.url}`;
      return request.method === "GET" ? GET(new Request(url, init)) : POST(new Request(url, { ...init, body: Buffer.concat(chunks) }));
    };
    const port = await serve(server);
    const origin = `http://localhost:${port}`;
    vi.stubGlobal("EventSource", eventSourceFrom(origin));
    const real = globalThis.fetch;
    // A browser adds these by itself
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      String(url).startsWith(origin) ? real(url, { ...init, headers: { ...init?.headers, origin } }) : real(url, init),
    );
    realPage({ bridgeUrl: "/api/debugsy", pairingNonce: started.session.browserNonce }, origin);
    await vi.waitFor(() => expect(started.tabs()).toHaveLength(1));
    dsy.mark("over events");
    expect(await started.call("debugsy_logs")).toMatchObject({ result: { items: [{ message: "over events" }] } });
    getAgentKernel()!.kill();
    await vi.waitFor(() => expect(started.tabs()).toEqual([]));
  });
});

/** The least of a browser's EventSource */
function eventSourceFrom(origin: string): unknown {
  return class extends EventTarget {
    #end = new AbortController();
    constructor(url: string) {
      super();
      void this.#read(new URL(url, origin).href).catch(() => this.dispatchEvent(new Event("error")));
    }
    async #read(url: string): Promise<void> {
      const response = await fetch(url, { headers: { "sec-fetch-site": "same-origin" }, signal: this.#end.signal });
      if (!response.ok) throw new Error(String(response.status));
      this.dispatchEvent(new Event("open"));
      let text = "";
      for await (const chunk of chunksOf(response)) {
        text += String(chunk);
        const blocks = text.split("\n\n");
        text = blocks.pop()!;
        for (const block of blocks) {
          const type = /^event: (.*)$/m.exec(block)?.[1] ?? "message";
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (data !== undefined) this.dispatchEvent(new MessageEvent(type, { data }));
        }
      }
      throw new Error("ended");
    }
    close(): void {
      this.#end.abort();
    }
  };
}
