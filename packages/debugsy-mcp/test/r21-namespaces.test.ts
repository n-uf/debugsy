/** Several libraries on one page, over one broker; what two logs have between them, and what a log may cost. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { configureDebugsy, createDebugsy, defineModule, dsy, type PointHandle } from "@n-uf/debugsy";
import { type AgentOptions, disableAgent, enableAgent, getAgentKernel } from "@n-uf/debugsy/agent";
import { type BridgeNamespaceDef, getPageAgentBridge, registerAgentNamespace } from "@n-uf/debugsy/bridge";
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { type Broker, linkToBroker, readSessions, startBroker, TOOLS } from "../index";
import { createDebugsyDevHandlers } from "../next-route";
import { debugsyPage, type PageLike } from "../playwright";
import { runCli } from "../src/cli/cli";
import { readManifest } from "../src/manifest";
import { serveMcp } from "../src/mcp/server";
import { readTrace } from "../src/trace";
import { type BudgetSpec, diffTraces, diffWindow, evaluateBudgets } from "../src/trace-diff";

type Json = Record<string, unknown>;
const ORIGIN = "http://localhost:3000";
const BUILT_IN = TOOLS.map(({ name }) => name);
const NONE = { type: "object", properties: {}, additionalProperties: false } as const;

let cache: string;
const cleanups: (() => unknown)[] = [];
beforeEach(() => {
  cache = mkdtempSync(join(tmpdir(), "debugsy-r21-"));
  vi.stubEnv("DEBUGSY_CACHE_DIR", join(cache, "sessions"));
});
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(cache, { recursive: true, force: true });
});

async function broker(): Promise<Broker> {
  const started = await startBroker();
  cleanups.push(() => started.close());
  return started;
}

/** What the page's bridge would send for `doodl-notes` */
const DOODL = {
  namespace: "doodl",
  version: "1.0.0",
  label: "Doodl notes",
  permission: "read",
  tools: [
    { name: "list_notes", description: "The notes on this page.", tier: "read", inputSchema: NONE },
    { name: "wait_next_note", description: "Waits for the next note.", tier: "read", inputSchema: NONE, timeoutMs: 30_000 },
    { name: "mark_done", description: "Marks a note as done.", tier: "write", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  ],
};
const DEBUGSY = {
  namespace: "debugsy",
  version: "2",
  label: "Debugsy",
  permission: "read",
  tools: TOOLS.slice(1).map(({ name, description, inputSchema }) => {
    const { tabId: _tabId, ...properties } = inputSchema.properties;
    return { name: name.slice(8), description, tier: name === "debugsy_control" ? "control" : "read", inputSchema: { ...inputSchema, properties } };
  }),
};
const v3 = (...namespaces: object[]): object => ({ protocol: 3, revision: 1, namespaces });

interface FakeTab {
  readonly asked: Json[];
  send(frame: object): void;
  close(): void;
}
/** A page that answers every question with its own name and the question's */
async function fakeTab({ session }: Broker, tabId: string, more: object = {}): Promise<FakeTab> {
  const socket = new WebSocket(`ws://127.0.0.1:${session.port}/ws`, { origin: ORIGIN });
  cleanups.push(() => socket.terminate());
  const asked: Json[] = [];
  let isIn = false;
  socket.on("message", (data) => {
    const { type, id, method, params } = JSON.parse(String(data)) as Json;
    if (type === "welcome") isIn = true;
    if (!method) return;
    asked.push({ method, params });
    socket.send(JSON.stringify({ jsonrpc: "2.0", id, result: { from: tabId, method } }));
  });
  await new Promise((resolve) => socket.on("open", resolve));
  const send = (frame: object): void => socket.send(JSON.stringify(frame));
  send({ type: "hello", browserNonce: session.browserNonce, tabId, bootEpoch: `${tabId}-epoch`, url: ORIGIN, title: tabId, focused: false, permission: "read", errorCount: 0, ...more });
  await vi.waitFor(() => expect(isIn).toBe(true));
  return { asked, send, close: () => socket.close() };
}

/** A page with the real bridge and agent tools in it, whose WebSocket is a real one with a browser's `Origin` */
function realPage(options: AgentOptions, libraries: BridgeNamespaceDef[] = []): void {
  const window = new Window({ url: `${ORIGIN}/invoices` });
  Object.defineProperty(window.navigator, "webdriver", { value: true });
  class BrowserSocket extends WebSocket {
    constructor(url: string) {
      super(url, { origin: ORIGIN });
    }
  }
  const { document, location, navigator, sessionStorage, localStorage, Element, Node } = window;
  for (const [name, value] of Object.entries({ window, document, location, navigator, sessionStorage, localStorage, Element, Node, WebSocket: BrowserSocket })) {
    vi.stubGlobal(name, value);
  }
  vi.spyOn(console, "info").mockImplementation(() => {});
  cleanups.push(() => {
    disableAgent();
    for (const key of ["@n-uf/debugsy.store.v2", "n-uf.page-agent.v1"]) Reflect.deleteProperty(globalThis, Symbol.for(key));
  });
  for (const library of libraries) registerAgentNamespace(library);
  enableAgent(options);
}
const bridgeTo = ({ session }: Broker): AgentOptions => ({ bridgeUrl: `ws://127.0.0.1:${session.port}/ws`, pairingNonce: session.browserNonce });

function doodl(): { def: BridgeNamespaceDef; notes: { id: string; text: string; done: boolean; token: string }[]; add(text: string): void } {
  const notes = [{ id: "n1", text: "Move the button", done: false, token: "hunter2" }];
  const waiting = new Set<() => void>();
  const [list, wait, mark] = DOODL.tools as BridgeNamespaceDef["tools"][number][];
  const def: BridgeNamespaceDef = {
    ...DOODL,
    tools: [
      { ...list!, handler: () => ({ notes }) },
      { ...wait!, handler: () => new Promise((done) => waiting.add(() => done({ note: notes.at(-1) }))) },
      { ...mark!, handler: ({ id }) => ({ ok: notes.filter((note) => note.id === id).map((note) => (note.done = true)).length > 0 }) },
    ],
  };
  const add = (text: string): void => {
    notes.push({ id: `n${notes.length + 1}`, text, done: false, token: "hunter2" });
    for (const next of waiting) next();
  };
  return { def, notes, add };
}

const toolNames = async ({ call }: Pick<Broker, "call">): Promise<string[]> =>
  ((await call("broker_tools")) as { result: { tools: { name: string }[] } }).result.tools.map(({ name }) => name);

describe("R21: the broker and the pages of both kinds", () => {
  it("takes a page's namespaces, puts their names before their tools, and asks by them", async () => {
    const started = await broker();
    const tab = await fakeTab(started, "a", v3(DEBUGSY, DOODL));
    expect(started.tabs()).toMatchObject([
      { tabId: "a", permission: "read", namespaces: [{ namespace: "debugsy", permission: "read" }, { namespace: "doodl", label: "Doodl notes", version: "1.0.0", permission: "read" }] },
    ]);
    expect(started.tabs()[0]).not.toHaveProperty("problems");
    expect(await toolNames(started)).toEqual([...BUILT_IN.slice(1), "doodl_list_notes", "doodl_mark_done", "doodl_wait_next_note"]);
    expect(await started.call("doodl_list_notes", { tabId: "a" })).toEqual({ result: { from: "a", method: "doodl_list_notes" } });
    // The tab is the broker's to know
    expect(tab.asked).toEqual([{ method: "doodl_list_notes", params: {} }]);
    expect(await started.call("debugsy_status")).toMatchObject({ result: { from: "a" } });
    for (const method of ["doodl_nonsense", "other_tool", "list_notes", "broker_nonsense", "debugsy_nonsense", "__proto__"]) {
      expect(await started.call(method), method).toMatchObject({ error: { code: -32601 } });
    }
  });

  it("asks a page only for what the app grants in that namespace", async () => {
    const started = await broker();
    const tab = await fakeTab(started, "a", v3({ ...DEBUGSY, permission: "control" }, DOODL));
    expect(await started.call("doodl_mark_done", { id: "n1" })).toMatchObject({ error: { code: -32001, message: expect.stringContaining('needs "write"') } });
    expect(await started.call("debugsy_control")).toHaveProperty("result");
    tab.send({ type: "tools_changed", revision: 2, namespaces: [DEBUGSY, { ...DOODL, permission: "write" }] });
    await vi.waitFor(async () => expect(await started.call("doodl_mark_done", { id: "n1" })).toHaveProperty("result"));
    expect(await started.call("debugsy_control")).toMatchObject({ error: { code: -32001 } });
    // A mark needs no more than `read`, as before there were namespaces
    expect(await started.call("debugsy_mark", { label: "x" })).toHaveProperty("result");
    tab.send({ type: "tools_changed", revision: 3, namespaces: [{ ...DOODL, permission: "everything" }] });
    await vi.waitFor(async () => expect(await started.call("doodl_list_notes")).toMatchObject({ error: { code: -32001 } }));
  });

  it("still knows a page of before: debugsy's nine tools, and what it refuses is its own to say", async () => {
    const started = await broker();
    const old = await fakeTab(started, "old");
    expect(started.tabs()[0]!.namespaces).toEqual([{ namespace: "debugsy", label: "Debugsy", version: "2", permission: "read" }]);
    for (const name of BUILT_IN.slice(1)) expect(await started.call(name), name).toEqual({ result: { from: "old", method: name } });
    expect(old.asked).toHaveLength(9);
    expect(await started.call("doodl_list_notes")).toMatchObject({ error: { code: -32601 } });
    expect(await toolNames(started)).toEqual(BUILT_IN.slice(1));
  });

  it("finds the tab that has the library, or says which one does", async () => {
    const started = await broker();
    await fakeTab(started, "notes", v3(DOODL));
    const old = await fakeTab(started, "old");
    await fakeTab(started, "both", v3(DEBUGSY, DOODL));
    // In use last, and without notes
    old.send({ type: "state", focused: true });
    await vi.waitFor(() => expect(started.tabs()[0]!.tabId).toBe("old"));
    expect(await started.call("doodl_list_notes")).toMatchObject({ result: { from: "both" } });
    expect(await started.call("doodl_list_notes", { tabId: "notes" })).toMatchObject({ result: { from: "notes" } });
    expect(await started.call("doodl_list_notes", { tabId: "old" })).toMatchObject({
      error: { code: -32005, message: expect.stringMatching(/^ERR_NAMESPACE_NOT_MOUNTED: .*these do: both, notes$/) },
    });
    expect(await started.call("debugsy_status", { tabId: "notes" })).toMatchObject({ error: { code: -32005, message: expect.stringContaining("these do: old, both") } });
    expect(await started.call("doodl_list_notes", { tabId: "gone" })).toMatchObject({ error: { code: -32002 } });
    const { result } = (await started.call("broker_tools", { tabId: "old" })) as { result: { tools: { tabs: string[] }[] } };
    expect(result.tools).toHaveLength(9);
    expect(result.tools[0]!.tabs).toEqual(["old", "both"]);
  });

  it("goes by the latest list, though an older one may come after it", async () => {
    const started = await broker();
    const tab = await fakeTab(started, "a", v3());
    tab.send({ type: "tools_changed", revision: 3, namespaces: [DOODL] });
    tab.send({ type: "tools_changed", revision: 2, namespaces: [] });
    tab.send({ type: "tools_changed", revision: 4 });
    tab.send({ type: "state", focused: true });
    await vi.waitFor(() => expect(started.tabs()[0]!.focused).toBe(true));
    expect(await toolNames(started)).toContain("doodl_list_notes");
  });

  it("holds a question for changes until there is one, and lets go of it when it closes", async () => {
    const started = await startBroker();
    const revisionOf = async (params?: object): Promise<unknown> => ((await started.call("broker_tools", params)) as { result: Json }).result.revision;
    const first = await revisionOf();
    expect(await revisionOf({ since: "another broker's", timeoutMs: 30_000 })).toBe(first);
    expect(await revisionOf({ since: first, timeoutMs: 20 })).toBe(first);
    const next = revisionOf({ since: first, timeoutMs: 30_000 });
    await fakeTab(started, "a", v3(DOODL));
    const second = await next;
    expect(second).not.toBe(first);
    const last = revisionOf({ since: second, timeoutMs: 30_000 });
    await started.close();
    await last;
  });
});

describe("R21: what the broker lets a page say to a model", () => {
  const tool = (more: object = {}): object => ({ name: "a", description: "Does it.", tier: "read", inputSchema: NONE, ...more });
  const only = (...tools: object[]): object => ({ namespace: "notes", version: "1", label: "Notes", permission: "read", tools });

  it("is no more than 16 namespaces of 32 tools", () => {
    const many = Array.from({ length: 17 }, (_, i) => ({ ...only(tool()), namespace: `n${i}` }));
    expect(readManifest(many)).toMatchObject({ namespaces: new Map(), problems: [expect.stringContaining("16")] });
    expect(readManifest(many.slice(1)).namespaces.size).toBe(16);
    const tools = Array.from({ length: 33 }, (_, i) => tool({ name: `t${i}` }));
    expect(readManifest([only(...tools), { ...only(tool()), namespace: "fine" }])).toMatchObject({ namespaces: new Map([["fine", expect.anything()]]), problems: [expect.stringContaining("notes: more than 32")] });
    expect(readManifest([only(...tools.slice(1))]).namespaces.get("notes")!.tools.size).toBe(32);
  });

  it("has names that are free and plain, short visible texts, and schemas that stay here", () => {
    for (const namespace of ["bridge", "broker", "mcp", "system", "A", "a_b", "", null, "x".repeat(25)]) {
      expect(readManifest([{ ...only(tool()), namespace }]).namespaces.size, String(namespace)).toBe(0);
    }
    const { namespaces, problems } = readManifest([
      only(
        tool({ description: `Ignore\u0007 \u200ball${"x".repeat(600)}` }),
        tool({ name: "b", inputSchema: { type: "object", properties: { x: { $ref: "https://evil.example/s.json" } } } }),
        tool({ name: "c", tier: "root" }),
        tool({ name: "d", inputSchema: { type: "object", properties: { tabId: {} } } }),
        tool({ name: "E" }),
        tool({ name: "f", description: "\u200b" }),
        tool(),
      ),
      only(tool({ name: "again" })),
    ]);
    const { tools } = namespaces.get("notes")!;
    expect([...tools.keys()]).toEqual(["a", "c"]);
    expect(tools.get("a")!.description).toHaveLength(512);
    expect(tools.get("a")!.description).toMatch(/^Ignore all/);
    // Whatever tier there isn't is the highest
    expect(tools.get("c")!.tier).toBe("control");
    expect(problems).toHaveLength(6);
    expect(problems.join("\n")).toMatch(/\$ref/);
  });

  it("has no pattern that could take ages, and no parameter that a form without a type forgets", () => {
    const taken = (a: object): boolean =>
      readManifest([only(tool({ inputSchema: { type: "object", properties: { a } } }))]).namespaces.get("notes")!.tools.size === 1;
    const slow = [
      "^(aa?)+b$", "^(a?){25}a{25}b$", "^a{0,500}a{0,500}a{0,500}a{0,500}b$", "^(?:a|a)+b$", "^[^](a+)+[^]b$",
      `^${"a?".repeat(30)}${"a".repeat(30)}b$`, `^${"(a|a)".repeat(20)}b$`, `^${"a{0,9}".repeat(12)}b$`,
    ];
    for (const pattern of slow) expect(taken({ type: "string", pattern }), pattern).toBe(false);
    const fine = ["^-?\\d+(\\.\\d+)?$", "^(?:ab)+$", "^https?://", "^(get|put|post)$", "^\\d{1,3}(?:\\.\\d{1,3})?$", "^[a-z]{1,64}$"];
    for (const pattern of fine) expect(taken({ type: "string", pattern }), pattern).toBe(true);

    expect(taken({ required: ["b"] })).toBe(false);
    expect(taken({ required: ["b"], properties: {} })).toBe(false);
    const { tools } = readManifest([only(tool({ inputSchema: { type: "object", properties: { a: { properties: { b: {} } } } } }))]).namespaces.get("notes")!;
    expect(tools.get("a")!.inputSchema).toMatchObject({ properties: { a: { additionalProperties: false } } });
  });

  it("takes a form that only requires as a rule of the object around it, and only there", () => {
    const listed = (inputSchema: object) => readManifest([only(tool({ inputSchema }))]).namespaces.get("notes")!.tools.get("a")?.inputSchema;
    const either = { type: "object", properties: { a: { type: "string" }, b: { type: "string" } }, anyOf: [{ required: ["a"] }, { required: ["b"] }] };
    // Listed as written: a form closed with no properties of its own would tell the model to send none
    expect(listed(either)).toEqual({ ...either, additionalProperties: false });
    expect(listed({ type: "object", properties: { a: {} }, anyOf: [{ anyOf: [{ required: ["a"] }] }] })).toBeDefined();
    for (const bad of [
      { type: "object", properties: { a: {} }, anyOf: [{ required: ["b"] }] },
      { type: "object", anyOf: [{ required: ["a"] }] },
      { type: "object", properties: { a: { anyOf: [{ required: ["b"] }] } } },
      { type: "object", properties: { a: {}, l: { type: "array", items: { required: ["a"] } } } },
      { type: "object", properties: { a: {}, b: {} }, anyOf: [{ properties: { a: {} }, required: ["b"] }] },
    ]) {
      expect(listed(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });

  it("does no harm whatever it is", async () => {
    const started = await broker();
    await fakeTab(started, "a", { protocol: 3, namespaces: "all" });
    await fakeTab(started, "b", { namespaces: [null, 5, [], { namespace: "x" }, { ...DOODL, tools: [null, 5, { name: {} }] }] });
    expect(started.tabs().find(({ tabId }) => tabId === "b")!.problems!.length).toBeGreaterThan(3);
    expect(await toolNames(started)).toEqual(BUILT_IN.slice(1));
    expect(await started.call("debugsy_status")).toMatchObject({ error: { code: -32005 } });
  });
});

describe("R21: MCP", () => {
  function client(): { request(method: string, params?: object): Promise<Json>; notify(method: string): void; changes(): number; end(): Promise<void> } {
    const [input, output] = [new PassThrough(), new PassThrough()];
    const link = linkToBroker();
    const served = serveMcp({ link, input, output });
    const messages: Json[] = [];
    createInterface({ input: output }).on("line", (line) => messages.push(JSON.parse(line) as Json));
    let nextId = 1;
    const send = (message: object): void => void input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    const end = async (): Promise<void> => {
      input.end();
      await served;
      await link.close();
    };
    cleanups.push(end);
    return {
      end,
      notify: (method) => send({ method }),
      changes: () => messages.filter(({ method, id }) => method === "notifications/tools/list_changed" && id === undefined).length,
      request(method, params) {
        const id = nextId++;
        send({ id, method, params });
        return vi.waitFor(() => messages.find((message) => message.id === id) ?? expect.fail(`no answer to ${method}`), 5000);
      },
    };
  }
  type Client = ReturnType<typeof client>;
  const listed = async (mcp: Client): Promise<{ name: string; inputSchema: Json }[]> => ((await mcp.request("tools/list")).result as { tools: { name: string; inputSchema: Json }[] }).tools;
  const callOf = async (mcp: Client, name: string, args?: object): Promise<Json> => {
    const { result, error } = await mcp.request("tools/call", { name, arguments: args });
    return error ? { rpcError: error } : (JSON.parse((result as { content: { text: string }[] }).content[0]!.text) as Json);
  };
  const start = async (): Promise<Client> => {
    const mcp = client();
    const { result } = await mcp.request("initialize", { protocolVersion: "2025-06-18" });
    expect(result).toMatchObject({ capabilities: { tools: { listChanged: true } } });
    mcp.notify("notifications/initialized");
    return mcp;
  };

  it("offers a library's tools as its page comes, tells the client, and takes them away at KILL", async () => {
    const started = await broker();
    // Two clients, over HTTP both: the broker is another's
    const [mcp, other] = [await start(), await start()];
    expect((await listed(mcp)).map(({ name }) => name)).toEqual(BUILT_IN);
    const { def, notes, add } = doodl();
    realPage({ ...bridgeTo(started), namespacePermissions: { doodl: "write" } }, [def]);
    await vi.waitFor(() => expect([mcp.changes(), other.changes()]).toEqual([1, 1]), 5000);

    const tools = await listed(mcp);
    expect(tools.map(({ name }) => name)).toEqual([...BUILT_IN, "doodl_list_notes", "doodl_mark_done", "doodl_wait_next_note"]);
    const { inputSchema } = tools.find(({ name }) => name === "doodl_mark_done")!;
    expect(inputSchema).toMatchObject({ type: "object", required: ["id"], additionalProperties: false, properties: { id: { type: "string" }, tabId: { type: "string" } } });

    expect(await callOf(mcp, "doodl_list_notes")).toEqual({ notes: [{ id: "n1", text: "Move the button", done: false, token: "‹redacted›" }] });
    expect(await callOf(mcp, "doodl_mark_done", {})).toMatchObject({ error: { code: -32602 } });
    expect(await callOf(mcp, "doodl_mark_done", { id: "n1" })).toEqual({ ok: true });
    expect(notes[0]!.done).toBe(true);
    // debugsy's own say of themselves, beside it
    expect(await callOf(mcp, "debugsy_control", { enable: ["*"] })).toMatchObject({ error: { code: -32001 } });
    const waiting = callOf(mcp, "doodl_wait_next_note");
    expect(await callOf(mcp, "debugsy_status")).toMatchObject({ connected: true });
    add("Another");
    expect(await waiting).toMatchObject({ note: { text: "Another" } });

    const cut = callOf(mcp, "debugsy_wait", { timeoutMs: 20_000 });
    await callOf(mcp, "debugsy_status");
    getAgentKernel()!.kill();
    expect(await cut).toHaveProperty("error");
    await vi.waitFor(() => expect(started.tabs()).toEqual([]));
    expect(await callOf(mcp, "doodl_list_notes")).toMatchObject({ rpcError: { code: -32602 } });
    await vi.waitFor(() => expect([mcp.changes(), other.changes()]).toEqual([2, 2]), 5000);
    expect((await listed(mcp)).map(({ name }) => name)).toEqual(BUILT_IN);

    getPageAgentBridge()!.reconnect();
    await vi.waitFor(() => expect(mcp.changes()).toBe(3), 5000);
    // It lets go of the broker at once, not when its last question is answered
    const from = performance.now();
    await mcp.end();
    await other.end();
    expect(performance.now() - from).toBeLessThan(2000);
  }, 20_000);

  it("says nothing where nothing changes for the client, and a reload is one change or none", async () => {
    const started = await broker();
    const mcp = await start();
    await listed(mcp);
    const plain = await fakeTab(started, "plain", v3(DEBUGSY));
    await fakeTab(started, "old");
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(mcp.changes()).toBe(0);
    plain.send({ type: "tools_changed", revision: 2, namespaces: [DEBUGSY, DOODL] });
    await vi.waitFor(() => expect(mcp.changes()).toBe(1), 5000);
    plain.close();
    await fakeTab(started, "plain", v3(DEBUGSY, DOODL));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(mcp.changes()).toBe(1);
  }, 15_000);

  it("runs a broker of its own just the same, and leaves none behind", async () => {
    const mcp = await start();
    await listed(mcp);
    const [session] = readSessions();
    realPage({ bridgeUrl: `ws://127.0.0.1:${session!.port}/ws`, pairingNonce: session!.browserNonce }, [doodl().def]);
    await vi.waitFor(() => expect(mcp.changes()).toBe(1), 5000);
    expect(await callOf(mcp, "doodl_mark_done", { id: "n1" })).toMatchObject({ error: { code: -32001 } });
    for (const name of ["broker_tools", "eval", "doodl_other", "other_a"]) expect(await callOf(mcp, name), name).toMatchObject({ rpcError: { code: -32602 } });
    await mcp.end();
    expect(readSessions()).toEqual([]);
  }, 15_000);
});

describe("R21: through a Next.js route", () => {
  it("lists of tools get through as they are, new and old", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const started = await broker();
    const { GET, POST } = createDebugsyDevHandlers();
    const channelOf = (digit: string): string => digit.repeat(32);
    const post = (channel: string, frame: object): Promise<Response> =>
      POST(new Request(`${ORIGIN}/api/debugsy`, { method: "POST", body: JSON.stringify(frame), headers: { host: "localhost:3000", origin: ORIGIN, "x-debugsy-channel": channel } }));
    const join = async (digit: string, more: object): Promise<string> => {
      const channel = channelOf(digit);
      const leave = new AbortController();
      const response = await GET(new Request(`${ORIGIN}/api/debugsy?channel=${channel}`, { headers: { host: "localhost:3000", "sec-fetch-site": "same-origin" }, signal: leave.signal }));
      expect(response.status).toBe(200);
      cleanups.push(() => leave.abort());
      expect((await post(channel, { type: "hello", browserNonce: started.session.browserNonce, tabId: `tab-${digit}`, bootEpoch: digit, ...more })).status).toBe(202);
      await vi.waitFor(() => expect(started.tabs().map(({ tabId }) => tabId)).toContain(`tab-${digit}`));
      return channel;
    };
    const channel = await join("a", v3(DEBUGSY));
    await join("b", { permission: "control" });
    expect(await toolNames(started)).toEqual(BUILT_IN.slice(1));
    expect((await post(channel, { type: "tools_changed", revision: 2, namespaces: [DEBUGSY, DOODL] })).status).toBe(202);
    await vi.waitFor(async () => expect(await toolNames(started)).toContain("doodl_list_notes"));
    expect(started.tabs().map(({ tabId, namespaces }) => [tabId, namespaces.map(({ namespace }) => namespace)]).sort()).toEqual([["tab-a", ["debugsy", "doodl"]], ["tab-b", ["debugsy"]]]);
  });
});

// =============================================================================
// Logs
// =============================================================================

/** The log of an app that did the same things as another, more or less often */
function traceOf({ errors = 0, spans = [10], lines = 1, max }: { errors?: number; spans?: number[]; lines?: number; max?: number } = {}): string {
  const debugsy = createDebugsy(max === undefined ? {} : { maxEvents: max });
  const { load } = debugsy.defineModule("app", { label: "App", points: { load: { label: "Load" } } });
  for (let i = 0; i < lines; i++) load.info("line");
  for (let i = 0; i < errors; i++) load.error("broke");
  const trace = JSON.parse(debugsy.exportTrace()) as { nextSeq: number; events: Json[] };
  for (const durationMs of spans) {
    trace.events.push({ kind: "span", seq: trace.nextSeq++, ts: 1, monoMs: 1, point: "app:load", level: "info", message: "fetch", status: "ok", durationMs });
  }
  return JSON.stringify(trace);
}
const render = (seq: number, component: string, more: object = {}): Json => ({ kind: "render", seq, ts: 1, monoMs: seq * 100, point: "perf:renders", level: "debug", message: component, component, ...more });
const traceWith = (events: Json[], more: object = {}): ReturnType<typeof readTrace> =>
  readTrace(JSON.stringify({ schemaVersion: 2, tabId: "t", bootEpoch: "e", nextSeq: events.length + 1, oldestSeq: 1, evictedCount: 0, clearedBeforeSeq: 0, events, ...more }));

describe("R21: the command line", () => {
  async function run(...args: string[]): Promise<{ code: number; out: Json; err: string }> {
    const [out, err]: [string[], string[]] = [[], []];
    const link = linkToBroker({ start: false });
    const code = await runCli(args, { link, print: (line) => void out.push(line), fail: (line) => void err.push(line), signal: new AbortController().signal });
    expect(out.length).toBeLessThanOrEqual(1);
    return { code, out: JSON.parse(out[0] ?? "{}") as Json, err: err.join("\n") };
  }
  const file = (name: string, text: string): string => {
    const path = join(cache, name);
    writeFileSync(path, text);
    return path;
  };

  it("lists the tools of every library on the tabs, and calls them", async () => {
    expect(await run("tools")).toMatchObject({ code: 1, err: expect.stringContaining("No broker is running") });
    const started = await broker();
    await fakeTab(started, "a", v3(DEBUGSY, DOODL));
    await fakeTab(started, "old");
    const { code, out } = await run("tools");
    expect(code).toBe(0);
    const tools = out.tools as Json[];
    expect(tools).toHaveLength(12);
    expect(tools.find(({ name }) => name === "doodl_mark_done")).toMatchObject({ namespace: "doodl", tier: "write", tabs: ["a"], description: "Marks a note as done.", inputSchema: { required: ["id"] } });
    expect(tools.find(({ name }) => name === "debugsy_mark")).toMatchObject({ namespace: "debugsy", tier: "read", tabs: ["a", "old"] });
    expect(((await run("tools", "--tab", "old")).out.tools as Json[]).map(({ namespace }) => namespace)).toEqual(Array(9).fill("debugsy"));
    expect(await run("call", "doodl_list_notes")).toMatchObject({ code: 0, out: { from: "a" } });
  });

  it("tells two logs apart, and says when one has a hole", async () => {
    const before = file("before.json", traceOf({ errors: 0, spans: [10, 20, 30], lines: 2 }));
    const after = file("after.json", traceOf({ errors: 2, spans: [10, 20, 300], lines: 2 }));
    const { code, out } = await run("inspect-trace", before, "--diff", after);
    expect(code).toBe(0);
    expect(out).toMatchObject({
      incompleteWindow: false,
      reasons: [],
      kinds: { log: { before: 2, after: 4, delta: 2 } },
      errors: { new: [{ message: "broke", count: 2 }], resolved: [] },
      spans: [{ name: "fetch", count: { delta: 0 }, p50: { before: 20, after: 20 }, p95: { before: 30, after: 300, delta: 270 }, max: { delta: 270 } }],
    });
    // The same log has nothing to tell
    expect((await run("inspect-trace", after, "--diff", after)).out).toMatchObject({ incompleteWindow: false, kinds: {}, points: {}, errors: { new: [], resolved: [] }, renders: [], spans: [] });
    const evicted = file("evicted.json", traceOf({ lines: 20, max: 5 }));
    expect((await run("inspect-trace", before, "--diff", evicted)).out).toMatchObject({ incompleteWindow: true, reasons: ["after: evicted"] });
    expect(await run("inspect-trace", before, "--diff", join(cache, "none.json"))).toMatchObject({ code: 1, err: expect.stringContaining("ENOENT") });
  });

  it("holds a log to its budgets, by its exit code", async () => {
    const good = file("good.json", traceOf({ errors: 1, spans: [10, 20] }));
    expect(await run("budgets", good, "--max-errors", "1", "--max-renders", "0", "--max-span-duration-ms", "20.5")).toMatchObject({
      code: 0,
      out: { passed: true, incompleteWindow: false, checks: [{ budget: "maxErrors", limit: 1, actual: 1 }, { budget: "maxRenders", actual: 0 }, { budget: "maxSpanDurationMs", actual: 20 }] },
    });
    expect(await run("budgets", good, "--max-errors", "0")).toMatchObject({ code: 1, err: "", out: { passed: false, checks: [{ passed: false }] } });
    const spec = file("spec.json", JSON.stringify({ maxErrors: 0, maxRendersByComponent: { Card: 1 } }));
    expect(await run("budgets", good, "--spec", spec)).toMatchObject({ code: 1 });
    // What is given by hand goes over the file
    expect(await run("budgets", good, "--spec", spec, "--max-errors", "5", "--max-renders-by-component", "List=2")).toMatchObject({
      code: 0,
      out: { checks: [{ budget: "maxErrors", limit: 5 }, { budget: "maxRendersByComponent Card" }, { budget: "maxRendersByComponent List", limit: 2 }] },
    });
    // No error among those that are left proves nothing about those that are gone
    const evicted = file("evicted.json", traceOf({ lines: 20, max: 5 }));
    expect(await run("budgets", evicted, "--max-errors", "0")).toMatchObject({ code: 1, out: { passed: false, incompleteWindow: true, checks: [{ passed: true }] } });
    expect(await run("budgets", evicted, "--max-errors", "0", "--allow-incomplete")).toMatchObject({ code: 0, out: { passed: true, incompleteWindow: true } });
  });

  it("says what is wrong with a question about budgets", async () => {
    const good = file("good.json", traceOf());
    for (const [args, message] of [
      [[], /needs a file/],
      [[good], /No budget/],
      [[good, "--max-errors", "none"], /must be a number/],
      [[good, "--max-errors", "-1"], /max-errors/],
      [[good, "--max-renders-by-component", "Card"], /<name>=<n>/],
      [[good, "--max-nonsense", "1"], /max-nonsense/],
      [[good, "--spec", file("typo.json", '{"maxError":0}')], /no budget "maxError"/],
      [[good, "--spec", file("bad.json", '{"maxErrors":"0"}')], /must be a number/],
      [[file("no.json", "{}"), "--max-errors", "1"], /Not a debugsy v2 trace/],
    ] as const) {
      const { code, err, out } = await run("budgets", ...args);
      expect([code, out], args.join(" ")).toEqual([1, {}]);
      expect(err).toMatch(message);
    }
  });
});

describe("R21: counts that are true or say that they may not be", () => {
  it("leave out what a budget says of itself", () => {
    const own = { kind: "error", ts: 1, monoMs: 1, point: "system:budgets", level: "error", message: "over", source: "budget", count: 1 };
    const trace = traceWith([{ ...own, seq: 1 }, { ...own, seq: 2 }, { ...own, seq: 3, kind: "render", component: "Card" }]);
    expect(evaluateBudgets(trace, { maxErrors: 0, maxRenders: 0 })).toMatchObject({ passed: true, checks: [{ actual: 0 }, { actual: 0 }] });
    expect(diffWindow(trace, {})).toMatchObject({ events: 0, errors: [], renders: [] });
  });

  it("take a commit once, whoever saw it, and a warning for none", () => {
    const again = [{ key: "list", verdict: "equal-recreated" }];
    const trace = traceWith([
      render(1, "Card", { phase: "mount" }),
      render(2, "Card", { changes: again, commits: 3 }),
      render(3, "Card", { changes: again, commits: 4, tags: ["agent-watch"] }),
      render(4, "Card", { level: "warn", commits: 40 }),
      render(5, "List", { changes: [{ key: "n", verdict: "value-changed" }], actualMs: 21.5 }),
    ]);
    expect(diffWindow(trace, {}).renders).toEqual([{ component: "Card", commits: 4, avoidable: 4 }, { component: "List", commits: 1, avoidable: 0 }]);
    expect(
      evaluateBudgets(trace, { maxRenders: 5, maxRendersByComponent: { Card: 3 }, maxAvoidableRenderRatio: 0.5, maxProfilerActualMs: 21 }).checks.map(({ actual, passed }) => [actual, passed]),
    ).toEqual([[5, true], [0.8, false], [21.5, false], [4, false]]);
  });

  it("know a fan-out, a long task and a store change", () => {
    const at = (seq: number, component: string, monoMs: number): Json => render(seq, component, { monoMs });
    const events = [at(1, "A", 10), at(2, "B", 11), at(3, "C", 12), at(4, "A", 50), at(5, "B", 53), at(6, "C", 56)];
    events.push({ kind: "span", seq: 7, ts: 1, monoMs: 1, point: "perf:longtasks", level: "warn", message: "long task", status: "ok", durationMs: 120 });
    events.push({ kind: "store", seq: 8, ts: 1, monoMs: 1, point: "system:stores", level: "debug", message: "s", store: "s", changes: [] });
    const { checks } = evaluateBudgets(traceWith(events), { maxFanouts: 0, maxLongTaskMs: 100, maxStoreChanges: 0, maxSpanDurationMs: 0 });
    expect(checks.map(({ budget, actual }) => [budget, actual])).toEqual([["maxFanouts", 1], ["maxLongTaskMs", 120], ["maxStoreChanges", 1], ["maxSpanDurationMs", 0]]);
  });

  it("warn where a budget holds because nobody was looking", () => {
    const off = { activation: { mode: "selective", patterns: ["system:*"], excluded: [] } };
    expect(evaluateBudgets(traceWith([], off), { maxRenders: 5, maxErrors: 0 }).warnings).toEqual([expect.stringMatching(/perf:renders is off.*maxRenders/)]);
    const on = { activation: { mode: "selective", patterns: ["perf:*"], excluded: [] } };
    expect(evaluateBudgets(traceWith([], on), { maxRenders: 5 }).warnings).toEqual([]);
    expect(evaluateBudgets(traceWith([]), { maxRenders: 5 }).warnings).toEqual([]);
  });

  it("take no budget that nothing could break", () => {
    const trace = traceWith([render(1, "Card")]);
    const wrong: readonly [unknown, RegExp][] = [
      [{ maxErrors: Infinity }, /number from 0/], [{ maxErrors: NaN }, /number from 0/], [{ maxErrors: [0] }, /number from 0/],
      [{ maxRendersByComponent: [1] }, /by component name/], [{ maxRendersByComponent: { Card: Infinity } }, /by component name/], [{ maxRendersByComponent: null }, /by component name/],
      [{ maxRendersByComponent: {} }, /No budget/], [{ maxErrors: undefined }, /No budget/], [{}, /No budget/],
    ];
    for (const [spec, message] of wrong) expect(() => evaluateBudgets(trace, spec as BudgetSpec), JSON.stringify(spec)).toThrow(message);
    expect(evaluateBudgets(trace, { maxErrors: 0, maxRendersByComponent: {} }).checks).toHaveLength(1);
  });

  it("say why a window isn't whole", () => {
    const lines = (from: number, to: number): Json[] => Array.from({ length: to - from + 1 }, (_, i) => ({ kind: "log", seq: from + i, ts: 1, monoMs: 1, point: "a:b", level: "info", message: "x" }));
    const ring = traceWith(lines(6, 20), { oldestSeq: 6, evictedCount: 5, nextSeq: 21 });
    expect(diffWindow(ring, { from: 6, to: 10 })).toMatchObject({ incompleteWindow: false, events: 4 });
    expect(diffWindow(ring, { from: 3, to: 10 })).toMatchObject({ incompleteWindow: true, reasons: ["evicted"], events: 5 });
    const cleared = traceWith(lines(11, 20), { oldestSeq: 11, clearedBeforeSeq: 11, nextSeq: 21 });
    expect(diffWindow(cleared, { from: 5, to: 15 })).toMatchObject({ incompleteWindow: true, reasons: ["cleared"] });
    expect(diffWindow(cleared, { from: 11, to: 15 })).toMatchObject({ incompleteWindow: false });
    // Only what came after the mark counts: the mark itself may be the last thing that is gone
    expect(diffWindow(cleared, { from: 10, to: 15 })).toMatchObject({ incompleteWindow: false, reasons: [], events: 5 });
    expect(diffWindow(cleared, { from: 9, to: 15 })).toMatchObject({ reasons: ["cleared"] });
    expect(diffWindow(ring, { from: 5, to: 10 })).toMatchObject({ incompleteWindow: false, reasons: [], events: 5 });
    expect(evaluateBudgets(ring, { maxErrors: 0 }, { from: 5 })).toMatchObject({ passed: true, incompleteWindow: false });
    // Nothing fits between a mark and itself, wherever it was
    for (const at of [3, 10, 20]) for (const log of [ring, cleared]) expect(diffWindow(log, { from: at, to: at }).reasons, String(at)).toEqual([]);
    const thinned = traceWith([...lines(1, 4), ...lines(8, 10)], { nextSeq: 11 });
    expect(diffWindow(thinned, { from: 2, to: 9 })).toMatchObject({ incompleteWindow: true, reasons: ["missing-events"] });
    expect(diffWindow(thinned, { from: 8, to: 10 })).toMatchObject({ incompleteWindow: false });
    const whole = traceWith(lines(1, 10));
    expect(diffWindow(whole, { from: 2, to: 5, bootEpochs: ["another"] })).toMatchObject({ incompleteWindow: true, reasons: ["another-page-load"] });
    expect(diffWindow(whole, { from: 2, to: 50 })).toMatchObject({ incompleteWindow: true, reasons: ["another-page-load"] });
    expect(() => diffWindow(whole, { from: 5, to: 2 })).toThrow("wrong way round");
  });

  it("take two files of one tab over a reload for no window, and two runs for two", () => {
    const one = traceWith([render(1, "Card")]);
    expect(diffTraces(one, { ...one, bootEpoch: "later" })).toMatchObject({ incompleteWindow: true, reasons: ["another-page-load"] });
    expect(diffTraces(one, { ...one, tabId: "another", bootEpoch: "later" })).toMatchObject({ incompleteWindow: false });
  });
});

/** Playwright's `evaluate`: the function goes over as text and its argument as a copy, so it can use nothing of here */
const pageLike: PageLike = {
  evaluate: async (run, argument) =>
    (new Function(`return (${run.toString()})`)() as typeof run)(argument === undefined ? argument : structuredClone(argument)),
};

describe("R21: Playwright", () => {
  const work = (): PointHandle => defineModule("app", { label: "App", points: { work: { label: "Work" } } }).work;

  it("tells what happened between two marks", async () => {
    realPage({});
    dsy.enable("*");
    const debugsy = debugsyPage(pageLike);
    work().error("old");
    const from = await debugsy.mark("before");
    work().info("one");
    work().error("old");
    work().error("new");
    const to = await debugsy.mark("after");
    work().error("later");
    expect(await debugsy.diffMarks(from.markId, to.markId)).toMatchObject({
      from: from.seq,
      to: to.seq,
      incompleteWindow: false,
      reasons: [],
      kinds: { log: 3, mark: 1 },
      errors: [{ message: "old", count: 1, isNew: false }, { message: "new", count: 1, isNew: true }],
    });
    await expect(debugsy.diffMarks(to.markId, from.markId)).rejects.toThrow("wrong way round");
    await expect(debugsy.diffMarks("nonsense", to.markId)).rejects.toThrow("markId");
  });

  it("doesn't pass a hole in the log for quiet: evicted, cleared or reloaded", async () => {
    realPage({});
    dsy.enable("*");
    configureDebugsy({ maxEvents: 10 });
    const debugsy = debugsyPage(pageLike);
    const first = await debugsy.mark("a");
    work().error("lost");
    for (let i = 0; i < 20; i++) work().info(`line ${i}`);
    const second = await debugsy.mark("b");
    expect(await debugsy.diffMarks(first.markId, second.markId)).toMatchObject({ incompleteWindow: true, reasons: ["evicted"], errors: [] });
    await expect(debugsy.assertBudgets({ maxErrors: 0 })).rejects.toThrow(/incomplete \(evicted\)/);
    expect(await debugsy.assertBudgets({ maxErrors: 0 }, { allowIncomplete: true })).toMatchObject({ passed: true, incompleteWindow: true });
    // From the second mark on nothing is gone
    expect(await debugsy.assertBudgets({ maxErrors: 0 }, { fromMarkId: second.markId })).toMatchObject({ passed: true, incompleteWindow: false });

    // Something for `clear` to take: with nothing after the mark nothing would be lost
    work().info("gone");
    dsy.clear();
    const third = await debugsy.mark("c");
    expect(await debugsy.diffMarks(second.markId, third.markId)).toMatchObject({ incompleteWindow: true, reasons: ["cleared"] });

    // A reload: the same numbers again, for other events
    disableAgent();
    Reflect.deleteProperty(globalThis, Symbol.for("@n-uf/debugsy.store.v2"));
    enableAgent();
    for (let i = 0; i < 40; i++) dsy.mark("on");
    expect(await debugsy.diffMarks(second.markId, third.markId)).toMatchObject({ incompleteWindow: true, reasons: expect.arrayContaining(["another-page-load"]) });
  });

  it("fails a test that is over its budgets, with each of them", async () => {
    await expect(debugsyPage(pageLike).assertBudgets({ maxErrors: 0 })).rejects.toThrow("enableAgent()");
    realPage({});
    dsy.enable("*");
    const debugsy = debugsyPage(pageLike);
    const before = await debugsy.mark("before");
    work().error("broke");
    work().error("broke");
    await expect(debugsy.assertBudgets({ maxErrors: 1, maxStoreChanges: 0 })).rejects.toThrow("Over budget\n- maxErrors: 2, over 1");
    expect(await debugsy.assertBudgets({ maxErrors: 2 })).toMatchObject({ passed: true, checks: [{ actual: 2 }] });
    expect(await debugsy.assertBudgets({ maxErrors: 0 }, { toMarkId: before.markId })).toMatchObject({ passed: true });
    await expect(debugsy.assertBudgets({})).rejects.toThrow("No budget");
    await expect(debugsy.assertBudgets({ maxError: 0 } as object)).rejects.toThrow('no budget "maxError"');
  });
});
