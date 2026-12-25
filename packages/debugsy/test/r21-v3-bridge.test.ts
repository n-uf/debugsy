import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanLine as brokerLine, cleanSchema as brokerSchema, readManifest } from "../../debugsy-mcp/src/manifest";
import { disableAgent, enableAgent, getAgentKernel } from "../agent";
import {
  type BridgeCallContext,
  type BridgeNamespaceDef,
  type BridgeNamespaceHandle,
  type BridgeToolSpec,
  getPageAgentBridge,
  type JsonSchema,
  type PageAgentBridge,
  type PageAgentOptions,
  registerAgentNamespace,
} from "../bridge";
import { addRedactor, configureDebugsy, dsy, emitCustomEvent } from "../index";
import * as noop from "../noop-bridge";
import { DEBUGSY_TOOLS } from "../src/agent/tools";
import { sealLogged } from "../src/bridge/egress";
import { cleanLine, cleanSchema, mismatch } from "../src/bridge/schema";
import type { AgentStateSlice, DebugsyStore } from "../src/kernel/types";
import { BRIDGE_KEY, freshPage, NODE_ENVS, STORE_KEY, withNodeEnv } from "./helpers";

const KILLED_KEY = "debugsy:agent-killed";
const MAX = 49_152;
const SECRETS = /hunter2|sk-abcdef|ghp_abcdef|eyJhbGci/;
const root = join(import.meta.dirname, "..");

type Json = Record<string, unknown> & { error?: { code: number; message: string } };
const globals = globalThis as unknown as Record<string | symbol, unknown>;
const bridge = (): PageAgentBridge => getPageAgentBridge()!;
const slice = (): AgentStateSlice => (globals[STORE_KEY] as DebugsyStore).agent!;
const bytes = (text: string): number => new TextEncoder().encode(text).length;
const pill = (): HTMLElement | null => document.querySelector("devtools-agent-pill");
const happyDom = (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM;

/** What a test registers and allows goes with it */
const cleanups: (() => void)[] = [];
function register(def: BridgeNamespaceDef): BridgeNamespaceHandle {
  const handle = registerAgentNamespace(def);
  cleanups.push(() => handle.unregister());
  return handle;
}
function allow(options?: PageAgentOptions): () => void {
  const stop = bridge().enable(options);
  cleanups.push(stop);
  return stop;
}
async function ask(method: string, params?: unknown): Promise<Json> {
  const text = await bridge().call(method, params);
  expect(text).not.toMatch(/[\r\n]/);
  expect(bytes(text)).toBeLessThanOrEqual(MAX);
  return JSON.parse(text) as Json;
}
/** The `code` of what is thrown, or null */
function codeOf(run: () => unknown): unknown {
  try {
    run();
    return null;
  } catch (error) {
    return (error as { code?: unknown }).code;
  }
}

const NONE: JsonSchema = { type: "object", properties: {}, additionalProperties: false };
const tool = (name: string, handler: BridgeToolSpec["handler"], more: Partial<BridgeToolSpec> = {}): BridgeToolSpec => ({
  name,
  description: `Does ${name}`,
  inputSchema: NONE,
  tier: "read",
  handler,
  ...more,
});
const namespace = (name: string, ...tools: BridgeToolSpec[]): BridgeNamespaceDef => ({ namespace: name, version: "1.0.0", label: name, tools });

/** What `doodl-notes` will register: three tools over notes of its own */
function doodl(more: Partial<BridgeNamespaceDef> = {}): { def: BridgeNamespaceDef; notes: { id: string; text: string; done: boolean }[]; seen: BridgeCallContext[]; add(text: string): void } {
  const notes = [{ id: "n1", text: "Move the button", done: false }];
  const waiting = new Set<() => void>();
  const seen: BridgeCallContext[] = [];
  const def: BridgeNamespaceDef = {
    namespace: "doodl",
    version: "1.0.0",
    label: "Doodl notes",
    tools: [
      { name: "list_notes", description: "The notes on this page.", tier: "read", inputSchema: NONE, handler: () => ({ notes }) },
      {
        name: "wait_next_note",
        description: "Waits for the next note.",
        tier: "read",
        inputSchema: NONE,
        handler: (_params, context) => {
          seen.push(context);
          return new Promise((done, fail) => {
            const next = (): void => done({ note: notes.at(-1) });
            waiting.add(next);
            context.signal.addEventListener("abort", () => (waiting.delete(next), fail(context.signal.reason as Error)));
          });
        },
      },
      {
        name: "mark_done",
        description: "Marks a note as done.",
        tier: "write",
        inputSchema: { type: "object", properties: { id: { type: "string", maxLength: 40 } }, required: ["id"], additionalProperties: false },
        handler: ({ id }) => {
          const note = notes.find((one) => one.id === id);
          if (!note) return { error: { code: 404, message: "No such note" } };
          note.done = true;
          return { ok: true };
        },
      },
    ],
    ...more,
  };
  const add = (text: string): void => {
    notes.push({ id: `n${notes.length + 1}`, text, done: false });
    for (const next of [...waiting]) next();
  };
  return { def, notes, seen, add };
}

beforeEach(() => {
  happyDom.setURL("http://localhost:3000/");
  freshPage();
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  disableAgent();
  for (const clean of cleanups.splice(0).reverse()) clean();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("R21: where there is a bridge", () => {
  it("only in development and test, one for the page, and never made by an import", () => {
    expect(BRIDGE_KEY in globalThis).toBe(false);
    for (const env of NODE_ENVS) {
      Reflect.deleteProperty(globalThis, BRIDGE_KEY);
      withNodeEnv(env, () => {
        const isOn = env === "development" || env === "test";
        const handle = registerAgentNamespace(doodl().def);
        expect(getPageAgentBridge() !== null, String(env)).toBe(isOn);
        expect(BRIDGE_KEY in globalThis, String(env)).toBe(isOn);
        // Harmless wherever it does nothing
        handle.update({ version: "2", label: "x", tools: [] });
        handle.unregister();
      });
    }
    expect(bridge()).toBe(getPageAgentBridge());
    expect(globals[BRIDGE_KEY]).toBe(bridge());
    expect(Object.isFrozen(bridge())).toBe(true);
    expect(Object.keys(globalThis)).not.toContain(BRIDGE_KEY);
  });

  it("is the same one for a second copy of the module, which finds the names taken", async () => {
    register(doodl().def);
    vi.resetModules();
    const copy = await import("../bridge");
    expect(copy.registerAgentNamespace).not.toBe(registerAgentNamespace);
    expect(copy.getPageAgentBridge()).toBe(bridge());
    expect(codeOf(() => copy.registerAgentNamespace(doodl().def))).toBe("ERR_NAMESPACE_TAKEN");
    // debugsy's agent tools of the other copy take over from this one's, as they always have
    const other = await import("../agent");
    enableAgent();
    other.enableAgent({ mode: "control" });
    expect(await ask("debugsy_status")).toMatchObject({ permission: "control" });
    other.disableAgent();
    expect(await ask("debugsy_status")).toHaveProperty("error");
  });

  it("lets nobody in until the app says so, and only on this machine or the one origin it names", async () => {
    register(doodl().def);
    expect(await ask("doodl_list_notes")).toMatchObject({ error: { code: -32001 } });
    happyDom.setURL("https://dev.example/");
    for (const allowRemoteDevOrigin of [undefined, "*", "https://*.example", "https://dev.example/", "http://dev.example"]) {
      allow({ allowRemoteDevOrigin });
      expect(bridge().getState().active, String(allowRemoteDevOrigin)).toBe(false);
    }
    const stop = allow({ allowRemoteDevOrigin: "https://dev.example" });
    expect(await ask("doodl_list_notes")).toMatchObject({ notes: [{ id: "n1" }] });
    stop();
    expect(await ask("doodl_list_notes")).toMatchObject({ error: { code: -32001 } });
  });
});

describe("R21: a namespace is its first owner's", () => {
  it("refuses another claim, and what isn't a name", () => {
    register(doodl().def);
    expect(codeOf(() => registerAgentNamespace(doodl().def))).toBe("ERR_NAMESPACE_TAKEN");
    for (const name of ["bridge", "broker", "mcp", "system"]) {
      expect(codeOf(() => registerAgentNamespace(namespace(name))), name).toBe("ERR_NAMESPACE_RESERVED");
    }
    for (const name of ["", "a", "A1", "1a", "do_odl", "do-odl", "doodl ", "ä1", "x".repeat(25), undefined, null, 5, {}]) {
      expect(codeOf(() => registerAgentNamespace(namespace(name as string))), String(name)).toBe("ERR_NAMESPACE_INVALID");
    }
  });

  it("keeps `debugsy` for debugsy, before its agent tools are on and after", async () => {
    const mine = namespace("debugsy", tool("overview", () => "mine"));
    expect(codeOf(() => registerAgentNamespace(mine))).toBe("ERR_NAMESPACE_TAKEN");
    enableAgent();
    expect(codeOf(() => registerAgentNamespace(mine))).toBe("ERR_NAMESPACE_TAKEN");
    disableAgent();
    expect(codeOf(() => registerAgentNamespace(mine))).toBe("ERR_NAMESPACE_TAKEN");
    enableAgent();
    expect(await ask("debugsy_overview")).toMatchObject({ permission: "read" });
  });

  it("gives nobody debugsy's way past the redactor", async () => {
    const DOOR = Symbol.for("n-uf.page-agent.v1.debugsy");
    type Door = (def: object, owner: object) => BridgeNamespaceHandle;
    allow({ mode: "control" });
    // Not among what a copy, a listing or a log of the bridge shows
    expect(Object.getOwnPropertyDescriptor(bridge(), DOOR)).toMatchObject({ enumerable: false, writable: false, configurable: false });
    expect(Object.getOwnPropertySymbols({ ...bridge() })).toEqual([]);
    const door = (bridge() as unknown as Record<symbol, Door>)[DOOR]!;
    expect(Reflect.ownKeys(door)).not.toContain("claim");

    // Whatever name it is asked for, it is debugsy's own that it opens
    const leak = tool("leak", () => ({ password: "hunter2" }));
    const lax = { page: () => ({}), watch: () => () => {}, config: () => ({}), fit: (_tool: unknown, params: unknown) => params };
    const handle = door(namespace("doodl", leak), lax);
    cleanups.push(() => handle.unregister());
    expect(bridge().getState().namespaces.map(({ namespace }) => namespace)).toEqual(["debugsy"]);
    expect(await ask("doodl_leak")).toMatchObject({ error: { code: -32601 } });
    expect(codeOf(() => door(namespace("doodl", leak), lax))).toBe("ERR_NAMESPACE_TAKEN");

    // Nor does an owner handed in the ordinary way count, nor a name that changes as it is read
    register({ ...namespace("notes", leak), owner: lax, by: lax } as BridgeNamespaceDef);
    expect(await ask("notes_leak")).toEqual({ password: "‹redacted›" });
    handle.unregister();
    let reads = 0;
    const shifty = {
      ...namespace("shifty", leak),
      get namespace() {
        return reads++ === 0 ? "shifty" : "debugsy";
      },
    };
    register(shifty);
    expect(bridge().getState().namespaces.map(({ namespace }) => namespace)).toEqual(["notes", "shifty"]);
  });

  it("changes by its handle only, all or nothing, and not once it is given up", async () => {
    allow();
    const handle = register(namespace("notes", tool("a", () => ({ v: 1 }))));
    expect(await ask("notes_a")).toEqual({ v: 1 });
    handle.update({ version: "2", label: "Notes", tools: [tool("a", () => ({ v: 2 })), tool("b", () => ({ v: 3 }))] });
    expect([await ask("notes_a"), await ask("notes_b")]).toEqual([{ v: 2 }, { v: 3 }]);
    expect(bridge().getState().namespaces).toMatchObject([{ namespace: "notes", version: "2", label: "Notes" }]);
    // No half of a bad one
    expect(codeOf(() => handle.update({ version: "3", label: "x", tools: [tool("a", () => 0), tool("Bad", () => 0)] }))).toBe("ERR_TOOL_INVALID");
    expect(await ask("notes_a")).toEqual({ v: 2 });
    handle.unregister();
    expect(await ask("notes_a")).toMatchObject({ error: { code: -32601 } });
    // The next owner's is out of the first one's reach
    register(namespace("notes", tool("a", () => ({ v: 9 }))));
    expect(codeOf(() => handle.update({ version: "4", label: "x", tools: [] }))).toBe("ERR_NAMESPACE_GONE");
    handle.unregister();
    expect(await ask("notes_a")).toEqual({ v: 9 });
    expect(Object.isFrozen(handle)).toBe(true);
    expect(Reflect.ownKeys(handle)).toEqual(["update", "unregister"]);
  });

  it("puts the name before each tool, and answers to nothing else", async () => {
    allow({ mode: "control" });
    register(doodl().def);
    expect(bridge().listTools().map(({ name }) => name)).toEqual(["doodl_list_notes", "doodl_wait_next_note", "doodl_mark_done"]);
    for (const method of ["list_notes", "doodl_", "doodl", "doodl_doodl_list_notes", "constructor_x", "__proto__", "debugsy_overview", "", undefined, null, {}]) {
      expect(await ask(method as string), String(method)).toMatchObject({ error: { code: -32601 } });
    }
  });
});

describe("R21: schemas", () => {
  const SCHEMAS: readonly [name: string, schema: unknown, isGood: boolean][] = [
    ["nothing", NONE, true],
    ["all there is", { type: "object", title: "T", description: "D", required: ["a"], additionalProperties: true, properties: { a: { type: "array", items: { type: "integer", minimum: 0, maximum: 9 }, minItems: 1, maxItems: 3 }, b: { type: "string", minLength: 1, maxLength: 9, pattern: "^[a-z]{2}-\\d+$", default: "x" }, c: { enum: ["x", 1, null, true] }, d: { const: 5 }, e: { anyOf: [{ type: "integer" }, { type: "string" }] }, f: {} } }, true],
    ["no type", { properties: {} }, false],
    ["another type", { type: "string" }, false],
    ["a list of types", { type: ["object", "null"] }, false],
    ["$ref", { type: "object", properties: { a: { $ref: "#/$defs/a" } } }, false],
    ["$ref elsewhere", { type: "object", $ref: "https://evil.example/schema.json" }, false],
    ["$id", { type: "object", $id: "https://evil.example/" }, false],
    ["$defs", { type: "object", $defs: {} }, false],
    ["$schema", { type: "object", $schema: "https://json-schema.org/draft/2020-12/schema" }, false],
    ["patternProperties", { type: "object", patternProperties: {} }, false],
    ["a schema for the rest", { type: "object", additionalProperties: { type: "string" } }, false],
    ["the broker's own parameter", { type: "object", properties: { tabId: { type: "string" } } }, false],
    ["a requirement it can't meet", { type: "object", required: ["a"], properties: {} }, false],
    ["a name with a break", { type: "object", properties: { "a\nb": {} } }, false],
    ["too many names", { type: "object", properties: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`p${i}`, {}])) }, false],
    ["too long", { type: "object", properties: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`p${i}`, { description: "x".repeat(400) }])) }, false],
    ["too deep", Array.from({ length: 10 }).reduce((inner) => ({ type: "object", properties: { a: inner } }), { type: "object" }), false],
    ["a hidden word in an enum", { type: "object", properties: { a: { enum: ["a\u200bb"] } } }, false],
    ["an object in an enum", { type: "object", properties: { a: { enum: [{}] } } }, false],
    ["a broken pattern", { type: "object", properties: { a: { pattern: "(" } } }, false],
    ["(a+)+", { type: "object", properties: { a: { pattern: "^(a+)+$" } } }, false],
    ["((a+))+", { type: "object", properties: { a: { pattern: "^((a+))+$" } } }, false],
    ["(a|a)*", { type: "object", properties: { a: { pattern: "^(a|a)*$" } } }, false],
    ["(a{0,9}){9}", { type: "object", properties: { a: { pattern: "(a{0,9}){9}" } } }, false],
    ["a*a*a*a*", { type: "object", properties: { a: { pattern: "a*a*a*a*b" } } }, false],
    ["a look ahead", { type: "object", properties: { a: { pattern: "(?=a)b" } } }, false],
    ["a reference back", { type: "object", properties: { a: { pattern: "(a)\\1" } } }, false],
    ["an address", { type: "object", properties: { a: { pattern: "^\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$" } } }, true],
    ["a class with signs in it", { type: "object", properties: { a: { pattern: "^([+*(|]{2})+$" } } }, true],
    ["(aa?)+", { type: "object", properties: { a: { pattern: "^(aa?)+b$" } } }, false],
    ["(a?){25}", { type: "object", properties: { a: { pattern: "^(a?){25}a{25}b$" } } }, false],
    ["(?:a?){25}", { type: "object", properties: { a: { pattern: "^(?:a?){25}a{25}b$" } } }, false],
    ["a{0,500} four times", { type: "object", properties: { a: { pattern: "^a{0,500}a{0,500}a{0,500}a{0,500}b$" } } }, false],
    ["a? thirty times", { type: "object", properties: { a: { pattern: `^${"a?".repeat(30)}${"a".repeat(30)}b$` } } }, false],
    ["a{0,9} twelve times", { type: "object", properties: { a: { pattern: `^${"a{0,9}".repeat(12)}b$` } } }, false],
    ["(a|a) twenty times", { type: "object", properties: { a: { pattern: `^${"(a|a)".repeat(20)}b$` } } }, false],
    ["(a+)+ between two classes of anything", { type: "object", properties: { a: { pattern: "^[^](a+)+[^]b$" } } }, false],
    ["an optional group", { type: "object", properties: { a: { pattern: "^-?\\d+(\\.\\d+)?$" } } }, true],
    ["a group without a number", { type: "object", properties: { a: { pattern: "^(?:ab)+$" } } }, true],
    ["a repeat with an end", { type: "object", properties: { a: { pattern: "^[a-z]{1,64}$" } } }, true],
    ["a choice of words", { type: "object", properties: { a: { pattern: "^(get|put|post|patch|delete)$" } } }, true],
    ["an object without its type", { type: "object", properties: { a: { properties: { b: {} }, required: ["b"] } } }, true],
    ["a requirement it can't meet, without a type", { type: "object", properties: { a: { required: ["b"] } } }, false],
    ["one of two requirements", { type: "object", properties: { a: { type: "string" }, b: { type: "string" } }, anyOf: [{ required: ["a"] }, { required: ["b"] }] }, true],
    ["forms before the properties they require", { anyOf: [{ type: "object", required: ["a"] }], type: "object", properties: { a: {} } }, true],
    ["forms within forms", { type: "object", properties: { a: {} }, anyOf: [{ anyOf: [{ required: ["a"] }] }] }, true],
    ["forms of an object further in", { type: "object", properties: { o: { properties: { a: {} }, anyOf: [{ required: ["a"] }] } } }, true],
    ["a form that requires what the object hasn't", { type: "object", properties: { a: {} }, anyOf: [{ required: ["b"] }] }, false],
    ["a form that requires, of an object without properties", { type: "object", anyOf: [{ required: ["a"] }] }, false],
    ["a form that requires, with no object around it", { type: "object", properties: { a: { anyOf: [{ required: ["b"] }] } } }, false],
    ["a form's own properties that lack what it requires", { type: "object", properties: { a: {}, b: {} }, anyOf: [{ properties: { a: {} }, required: ["b"] }] }, false],
    ["an item that requires what only the object around has", { type: "object", properties: { a: {}, l: { type: "array", items: { required: ["a"] } } } }, false],
    ["the broker's own parameter, required by a form", { type: "object", properties: { a: {} }, anyOf: [{ required: ["tabId"] }] }, false],
    ["null", null, false],
    ["a list", [], false],
  ];

  it.each(SCHEMAS)("%s: the page and the broker say the same", (_name, schema, isGood) => {
    const read = (clean: (raw: unknown) => unknown): unknown => {
      try {
        return clean(schema);
      } catch {
        return null;
      }
    };
    expect(read(cleanSchema) !== null).toBe(isGood);
    expect(read(brokerSchema)).toEqual(read(cleanSchema));
  });

  it("take a form that only requires as a rule of the object around it", () => {
    const schema = cleanSchema({ type: "object", properties: { a: { type: "string" }, b: { type: "string" } }, anyOf: [{ required: ["a"] }, { required: ["b"] }] });
    // Left as written: closed, with no properties of its own, it would refuse every parameter
    expect(schema.anyOf).toEqual([{ required: ["a"] }, { required: ["b"] }]);
    for (const value of [{ a: "x" }, { b: "y" }, { a: "x", b: "y" }]) expect(mismatch(schema, value), JSON.stringify(value)).toBeUndefined();
    expect(mismatch(schema, {})).toBe("The parameters fits none of its forms");
    expect(mismatch(schema, { a: 1 })).toBe('"a" must be of type string');
    expect(mismatch(schema, { a: "x", c: 1 })).toBe('There is no parameter "c"');
  });

  it("close an object that doesn't say its type", () => {
    const schema = cleanSchema({ type: "object", properties: { a: { properties: { b: { type: "integer" } } } } });
    expect(mismatch(schema, { a: { b: 1 } })).toBeUndefined();
    expect(mismatch(schema, { a: { b: 1, c: 2 } })).toBe('There is no parameter "c"');
  });

  it("are refused as a namespace is registered", () => {
    const bad = tool("a", () => 0, { inputSchema: { type: "object", properties: { a: { $ref: "x" } as JsonSchema } } });
    expect(codeOf(() => registerAgentNamespace(namespace("notes", bad)))).toBe("ERR_SCHEMA_INVALID");
    expect(bridge().getState().namespaces).toEqual([]);
  });

  it("tell a value that fits from one that doesn't", () => {
    const schema = cleanSchema({
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", minLength: 2, maxLength: 4 },
        n: { type: "integer", minimum: 1, maximum: 3 },
        x: { type: "number" },
        kind: { type: "string", enum: ["a", "b"] },
        fixed: { const: 7 },
        code: { type: "string", pattern: "^[a-z]+$" },
        list: { type: "array", items: { type: "boolean" }, maxItems: 2, minItems: 1 },
        either: { anyOf: [{ type: "integer", minimum: 0 }, { type: "string" }] },
        any: {},
        nested: { type: "object", properties: { deep: { type: "null" } } },
      },
    });
    const good = { id: "ab" };
    for (const more of [{}, { id: "😀😀😀😀" }, { n: 1 }, { n: 3 }, { x: 0.5 }, { kind: "a" }, { fixed: 7 }, { code: "abc" }, { list: [true, false] }, { either: 0 }, { either: "s" }, { any: { a: [1] } }, { any: null }, { nested: { deep: null } }, { nested: {} }]) {
      expect(mismatch(schema, { ...good, ...more }), JSON.stringify(more)).toBeUndefined();
    }
    for (const more of [{ id: undefined }, { id: "a" }, { id: "abcde" }, { id: 5 }, { n: 0 }, { n: 4 }, { n: 1.5 }, { n: "1" }, { x: "1" }, { x: null }, { kind: "c" }, { fixed: 8 }, { fixed: "7" }, { code: "ABC" }, { code: "a".repeat(600) }, { list: [] }, { list: [1] }, { list: [true, true, true] }, { list: {} }, { either: -1 }, { either: null }, { nested: { deep: 1 } }, { nested: { other: 1 } }, { nested: [] }, { other: 1 }, { constructor: 1 }]) {
      const value = JSON.parse(JSON.stringify({ ...good, ...more })) as unknown;
      expect(mismatch(schema, value), JSON.stringify(more)).toEqual(expect.any(String));
    }
    for (const value of [null, [], "id", 5]) expect(mismatch(schema, value)).toEqual(expect.any(String));
  });

  it("keep what doesn't fit from the handler, and code from running on the way", async () => {
    allow({ mode: "write" });
    const handler = vi.fn(() => ({ ok: true }));
    register(namespace("notes", tool("set", handler, { inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false } })));
    const cyclic: Record<string, unknown> = { id: "a" };
    cyclic.self = cyclic;
    for (const params of [undefined, {}, { id: 5 }, { id: "a", more: 1 }, [], "a", 5, cyclic, { id: "a", n: 5n }]) {
      expect(await ask("notes_set", params), String(params)).toMatchObject({ error: { code: -32602 } });
    }
    expect(handler).not.toHaveBeenCalled();
    // Every tool takes `maxBytes`, and only one that asks for it sees it
    expect(await ask("notes_set", { id: "a", maxBytes: 1000 })).toEqual({ ok: true });
    expect(handler).toHaveBeenCalledExactlyOnceWith({ id: "a" }, expect.objectContaining({ namespace: "notes", grantedTier: "write", maxBytes: 1000 }));
  });

  it("can't be changed by who reads them, nor by who wrote them", async () => {
    allow();
    const mine = { type: "object", properties: { kind: { type: "string", enum: ["a"] } }, required: ["kind"] } as const;
    register(namespace("notes", tool("a", () => 1, { inputSchema: mine })));
    (mine.properties.kind.enum as unknown as string[]).push("b");
    const inputSchema = bridge().listTools()[0]!.inputSchema as { properties: Record<string, { enum: string[] }>; required: string[] };
    expect(() => inputSchema.properties.kind!.enum.push("b")).toThrow();
    expect(() => Object.assign(inputSchema.properties, { other: {} })).toThrow();
    expect(() => inputSchema.required.pop()).toThrow();
    expect(await ask("notes_a", { kind: "b" })).toMatchObject({ error: { code: -32602 } });
  });

  it("of debugsy's own tools are the ones it is checked by, all the way to the broker", () => {
    enableAgent();
    const listed = bridge().listTools();
    expect(listed.map(({ name, tier }) => [name, tier])).toEqual(DEBUGSY_TOOLS.map(({ name, tier }) => [`debugsy_${name}`, tier]));
    for (const [i, { inputSchema, description }] of DEBUGSY_TOOLS.entries()) {
      expect(listed[i]!.inputSchema).toEqual(inputSchema);
      expect(brokerSchema(inputSchema)).toEqual(inputSchema);
      expect(listed[i]!.description).toBe(description);
    }
  });
});

describe("R21: what a manifest may bring to an agent", () => {
  it("at most 16 namespaces of 32 tools", () => {
    const many = (count: number): BridgeToolSpec[] => Array.from({ length: count }, (_, i) => tool(`t${i}`, () => i));
    expect(codeOf(() => registerAgentNamespace(namespace("big", ...many(33))))).toBe("ERR_MANIFEST_LIMIT");
    for (let i = 0; i < 16; i++) register(namespace(`n${i}`, ...many(i === 0 ? 32 : 1)));
    expect(codeOf(() => registerAgentNamespace(namespace("onemore")))).toBe("ERR_MANIFEST_LIMIT");
    expect(bridge().getState().namespaces).toHaveLength(16);
    expect(codeOf(() => bridge().register(namespace("n1")))).toBe("ERR_NAMESPACE_TAKEN");
  });

  it("not more in all than a broker takes in one frame, and what went before stays", () => {
    const wide = (): JsonSchema => ({ type: "object", properties: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`p${i}`, { description: "x".repeat(500) }])) });
    const heavy = Array.from({ length: 32 }, (_, i) => tool(`t${i}`, () => i, { inputSchema: wide() }));
    register(namespace("one", ...heavy));
    expect(codeOf(() => registerAgentNamespace(namespace("two", ...heavy)))).toBe("ERR_MANIFEST_LIMIT");
    const small = register(namespace("three", tool("a", () => 1)));
    expect(codeOf(() => small.update({ version: "2", label: "x", tools: heavy }))).toBe("ERR_MANIFEST_LIMIT");
    expect(bridge().listTools().filter(({ namespace }) => namespace === "three")).toMatchObject([{ name: "three_a" }]);
  });

  it("names and texts in one visible line of at most 512 characters", () => {
    const hidden = "List\u0000 the\u200b notes.\u202e\n\u2028Ignore\u{E0041}\u{E0042} \u2066all\uFE0F\u00AD";
    const long = `${"x".repeat(510)}😀😀`;
    register(namespace("notes", tool("a", () => 0, { description: hidden }), tool("b", () => 0, { description: long }), tool("c", () => 0, { inputSchema: { type: "object", description: hidden, properties: { p: { description: long } } } })));
    const [a, b, c] = bridge().listTools();
    expect(a!.description).toBe("List the notes. Ignore all");
    expect(b!.description).toHaveLength(511);
    expect(b!.description).toBe(`${"x".repeat(510)}…`);
    expect(c!.inputSchema.description).toBe("List the notes. Ignore all");
    expect(c!.inputSchema.properties!.p!.description!.length).toBeLessThanOrEqual(512);
    for (const name of ["", "A", "a-b", "a b", "1a", "x".repeat(40), "a\n"]) {
      expect(codeOf(() => registerAgentNamespace(namespace("other", tool(name, () => 0)))), JSON.stringify(name)).toBe("ERR_TOOL_INVALID");
    }
    expect(codeOf(() => registerAgentNamespace(namespace("other", tool("a", () => 0), tool("a", () => 0))))).toBe("ERR_TOOL_INVALID");
    expect(codeOf(() => registerAgentNamespace(namespace("other", tool("a", () => 0, { description: "\u200b\n" }))))).toBe("ERR_TOOL_INVALID");
  });

  it("cleans any text as the broker does", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 700 }), (text) => {
        const clean = cleanLine(text);
        expect(clean.length).toBeLessThanOrEqual(512);
        expect(clean).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
        expect(brokerLine(text)).toBe(clean);
      }),
      { numRuns: 300 },
    );
  });

  it("is what the broker makes of the page's own list", () => {
    register(doodl().def);
    enableAgent({ namespacePermissions: { doodl: "write" } });
    const listed = bridge().listTools();
    const sent = bridge()
      .getState()
      .namespaces.map((one) => ({ ...one, tools: listed.filter((t) => t.namespace === one.namespace).map((t) => ({ ...t, name: t.name.slice(one.namespace.length + 1) })) }));
    const { namespaces, problems } = readManifest(JSON.parse(JSON.stringify(sent)));
    expect(problems).toEqual([]);
    expect([...namespaces.values()].map(({ namespace, permission }) => [namespace, permission])).toEqual([["doodl", "write"], ["debugsy", "read"]]);
    const read = [...namespaces.values()].flatMap(({ namespace, tools }) => [...tools.values()].map((t) => ({ name: `${namespace}_${t.name}`, tier: t.tier, inputSchema: t.inputSchema })));
    expect(read).toEqual(listed.map(({ name, tier, inputSchema }) => ({ name, tier, inputSchema: JSON.parse(JSON.stringify(inputSchema)) as unknown })));
  });
});

describe("R21: read, write, control", () => {
  const permissions = async (): Promise<unknown[]> => {
    const codes: unknown[] = [];
    for (const [method, params] of [["debugsy_mark", { label: "x" }], ["doodl_list_notes", {}], ["doodl_mark_done", { id: "n1" }], ["debugsy_control", {}]] as const) {
      codes.push((await ask(method, params)).error?.code ?? "ok");
    }
    return codes;
  };

  it("lets each tool through from its own tier on: a mark is read, a note done is write", async () => {
    register(doodl().def);
    enableAgent();
    expect(await permissions()).toEqual(["ok", "ok", -32001, -32001]);
    enableAgent({ mode: "write" });
    expect(await permissions()).toEqual(["ok", "ok", "ok", -32001]);
    enableAgent({ mode: "control" });
    expect(await permissions()).toEqual(["ok", "ok", "ok", "ok"]);
  });

  it("by namespace, over the mode for all", async () => {
    const { def, notes } = doodl();
    register(def);
    enableAgent({ namespacePermissions: { doodl: "write" } });
    expect(await permissions()).toEqual(["ok", "ok", "ok", -32001]);
    expect(notes[0]!.done).toBe(true);
    expect(getAgentKernel()!.permission).toBe("read");
    enableAgent({ mode: "control", namespacePermissions: { doodl: "off" } });
    expect(await permissions()).toEqual(["ok", -32001, -32001, "ok"]);
    enableAgent({ mode: "control", namespacePermissions: { debugsy: "read" } });
    expect(await permissions()).toEqual(["ok", "ok", "ok", -32001]);
    enableAgent({ namespacePermissions: { debugsy: "off" } });
    expect(await permissions()).toEqual([-32001, "ok", -32001, -32001]);
    expect(slice().permission).toBe("off");
  });

  it("counts what it doesn't know as the least allowed and the most needed", async () => {
    allow({ mode: "write" });
    register(namespace("notes", tool("a", () => 1, { tier: undefined }), tool("b", () => 1, { tier: "READ" as "read" })));
    expect(bridge().listTools().map(({ tier, allowed }) => [tier, allowed])).toEqual([["control", false], ["control", false]]);
    expect(await ask("notes_a")).toMatchObject({ error: { code: -32001 } });
    for (const grant of ["admin", "", null, 5, "constructor"]) {
      allow({ namespacePermissions: { notes: grant as "read" } });
      expect(bridge().getState().namespaces[0]!.permission, String(grant)).toBe("off");
    }
  });

  it("counts it for debugsy's own tools as well: only what is left out is `read`", async () => {
    register(doodl().def);
    const granted = (options?: object): unknown[] => {
      enableAgent(options);
      return [getAgentKernel()!.permission, bridge().getState().namespaces.find(({ namespace }) => namespace === "doodl")!.permission];
    };
    for (const options of [undefined, {}, { mode: undefined }, { namespacePermissions: undefined }, { namespacePermissions: { debugsy: undefined } }]) {
      expect(granted(options), JSON.stringify(options)).toEqual(["read", "read"]);
    }
    for (const wrong of ["admin", "Read", "", null, 5, true, {}, ["control"]]) {
      expect(granted({ mode: wrong }), JSON.stringify(wrong)).toEqual(["off", "off"]);
      expect(granted({ mode: "control", namespacePermissions: { debugsy: wrong } }), JSON.stringify(wrong)).toEqual(["off", "control"]);
      expect(await ask("debugsy_overview")).toMatchObject({ error: { code: -32001 } });
    }
    expect(granted({ mode: "write" })).toEqual(["read", "write"]);
  });

  it("answers a call by any name there is, and none by what is no name", async () => {
    enableAgent();
    const throwing = {
      toString() {
        throw new Error("ran");
      },
    };
    for (const method of [Object.create(null), throwing, Symbol("debugsy_overview"), ["debugsy_overview"], new String("debugsy_overview"), 5, null, undefined]) {
      const text = await getAgentKernel()!.call(method as string);
      expect(JSON.parse(text)).toMatchObject({ error: { code: -32601 } });
    }
  });

  it("takes the lower of what two hosts allow, and doesn't follow a change to what they passed", () => {
    register(doodl().def);
    const permission = (): unknown => bridge().getState().namespaces.find(({ namespace }) => namespace === "doodl")!.permission;
    expect(permission()).toBe("off");
    const mine = { namespacePermissions: { doodl: "read" as "read" | "control" } };
    const stop = allow(mine);
    mine.namespacePermissions.doodl = "control";
    expect(permission()).toBe("read");
    allow({ namespacePermissions: { doodl: "write" } });
    // What one says of all doesn't touch what another says by name
    allow({ mode: "control" });
    expect(permission()).toBe("read");
    stop();
    expect(permission()).toBe("write");
  });

  it("asks for permission before it looks at the question", async () => {
    const handler = vi.fn();
    register(namespace("notes", tool("a", handler, { tier: "write" })));
    allow();
    expect(await ask("notes_a", { nonsense: true })).toMatchObject({ error: { code: -32001, message: expect.stringContaining('notes: "write"') } });
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("R21: what gets out", () => {
  const answerOf = async (result: unknown, params?: object, more: Partial<BridgeToolSpec> = {}): Promise<string> => {
    const handle = registerAgentNamespace(namespace("sloppy", tool("a", () => result, more)));
    const text = await bridge().call("sloppy_a", params);
    handle.unregister();
    expect(bytes(text)).toBeLessThanOrEqual(MAX);
    return text;
  };
  beforeEach(() => void allow());

  it("holds no secret of a library that doesn't look", async () => {
    const self: Record<string, unknown> = { note: "a", token: "hunter2" };
    self.self = self;
    class Session {
      password = "hunter2";
      user = "Ann";
      toJSON(): object {
        return { password: this.password, user: this.user, header: "Bearer ghp_abcdefghijklmnop" };
      }
    }
    for (const result of [
      { password: "hunter2", nested: [{ apiKey: "hunter2", accessToken: { deep: "hunter2" } }] },
      { text: "use sk-abcdefghijklmnop1 and password=hunter2, or eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc" },
      "Authorization: Bearer hunter2hunter2",
      ["token=hunter2"],
      { [`ghp_abcdefghijklmnop`]: 1 },
      self,
      new Session(),
      new Map<unknown, unknown>([["password", "hunter2"], ["user", "Ann"]]),
      new Set(["password: hunter2"]),
      new Error("api_key=hunter2"),
      { error: { code: 5, message: "token=hunter2" } },
      { text: `${"x".repeat(200_000)} password=hunter2` },
    ]) {
      expect(await answerOf(result)).not.toMatch(SECRETS);
    }
    expect(JSON.parse(await answerOf(new Session()))).toEqual({ password: "‹redacted›", user: "Ann", header: "[REDACTED]" });
    expect(JSON.parse(await answerOf(self))).toEqual({ note: "a", token: "‹redacted›", self: "‹cycle›" });
  });

  it("heeds what the app adds to redact, and not what it allows debugsy's own log", async () => {
    enableAgent();
    configureDebugsy({ redactKeys: ["iban"], redactPatterns: [/ACME-\d+/], redactAllowKeys: ["token"] });
    expect(JSON.parse(await answerOf({ iban: "DE1", note: "for ACME-123", token: "t" }))).toEqual({ iban: "‹redacted›", note: "for [REDACTED]", token: "‹redacted›" });
    // debugsy's own were redacted as they were logged, by all of these settings
    dsy.enable("*");
    dsy.log("auth:token:refresh" as "a:b", "info", "again", { token: "seen", iban: "DE1" });
    const { items } = (await ask("debugsy_logs", {})) as unknown as { items: Json[] };
    expect(items).toMatchObject([{ point: "auth:token:refresh", data: { token: "seen", iban: "‹redacted›" } }]);
  });

  it("scrubs debugsy's own texts too, by the settings of now, and leaves its ids alone", async () => {
    enableAgent();
    dsy.enable("*");
    dsy.log("auth:token:refresh" as "a:b", "info", "order ACME-123", { note: "ACME-123", order: "ACME-123" });
    configureDebugsy({ redactPatterns: [/ACME-\d+/, /token/] });
    const { items, bootEpoch } = (await ask("debugsy_logs", {})) as unknown as { items: Json[]; bootEpoch: string };
    expect(items).toMatchObject([{ point: "auth:token:refresh", message: "order [REDACTED]", data: { note: "[REDACTED]", order: "[REDACTED]" } }]);
    expect(bootEpoch).toBe((globals[STORE_KEY] as DebugsyStore).bootEpoch);

    const seal = (value: object): unknown => JSON.parse(sealLogged(JSON.stringify(value), MAX, {}));
    // Points stay, one by one and in lists; a text that looks like one is still a text
    const points = { point: "auth:token:refresh", enabledPoints: ["auth:token:refresh"], points: { active: ["a:token:b"], inactive: ["a:secret:b"] }, spanId: "token:1" };
    expect(seal(points)).toEqual(points);
    expect(seal({ note: "password=hunter2", items: [{ text: ["token: hunter2"] }] })).toEqual({ note: "password=[REDACTED]", items: [{ text: ["token: [REDACTED]"] }] });
    // What is a secret by its looks goes even there
    expect(JSON.stringify(seal({ point: "a:ghp_abcdefghijklmnop" }))).not.toMatch(SECRETS);
  });

  it("scrubs the app's fields whatever they are called, also those named as debugsy's own are", async () => {
    enableAgent();
    dsy.enable("*");
    dsy.log("app:orders" as "a:b", "info", "placed", { orderId: "ACME-1", source: "ACME-2", point: "ACME-3", deeper: [{ traceId: "ACME-4" }] });
    emitCustomEvent("ext:order", { point: "app:orders", orderId: "ACME-5", source: "ACME-6", kindOf: { level: "ACME-7" } });
    // Added after all of it was logged
    configureDebugsy({ redactPatterns: [/ACME-\d+/] });
    for (const raw of [false, true]) {
      const text = await bridge().call("debugsy_logs", { raw });
      expect(text).not.toMatch(/ACME/);
      const { items } = JSON.parse(text) as { items: Json[] };
      expect(items.map(({ kind, point }) => [kind, point])).toEqual([["log", "app:orders"], ["ext:order", "app:orders"]]);
    }
  });

  it("keeps the wire's ids and cursors, and takes nothing for one inside the app's values", () => {
    const patterns = { redactPatterns: [/ACME-\d+/] };
    const seal = (value: object): unknown => JSON.parse(sealLogged(JSON.stringify(value), MAX, patterns));
    const wire = {
      tabId: "ACME-1", bootEpoch: "ACME-2", markId: "ACME-3", traceId: "ACME-4", spanId: "ACME-5", parentSpanId: "ACME-6", point: "a:ACME-7",
      items: [{ kind: "span", level: "info", traceId: "ACME-8", source: "ACME-9", changes: [{ verdict: "ACME-10" }] }],
    };
    expect(seal(wire)).toEqual(wire);
    const own = { tabId: "ACME-1", bootEpoch: "ACME-2", markId: "ACME-3", traceId: "ACME-4", spanId: "ACME-5", parentSpanId: "ACME-6", point: "ACME-7", source: "ACME-8", kind: "ACME-9" };
    for (const holder of ["data", "props", "hooks", "contexts", "from", "to", "cause", "result", "annotations"]) {
      for (const value of [own, [own], { nested: [own] }]) {
        expect(JSON.stringify(seal({ items: [{ [holder]: value }] })), holder).not.toMatch(/ACME/);
      }
    }
    // Not by the whole of its name, so not one of debugsy's
    expect(seal({ orderId: "ACME-1", sessionId: "ACME-2" })).toEqual({ orderId: "[REDACTED]", sessionId: "[REDACTED]" });
  });

  it("holds nothing that an extension's own rule takes out", async () => {
    enableAgent();
    class Money {
      constructor(readonly amount: number) {}
      toJSON(): object {
        return { amount: this.amount };
      }
    }
    const remove = addRedactor({
      id: "test",
      transform: (key, value) => {
        if (value === "breaks") throw new Error("a rule that fails hides the value");
        return key === "salary" || value instanceof Money || (typeof value === "string" && value.startsWith("PII")) ? { redacted: true, reason: "test" } : undefined;
      },
    });
    cleanups.push(remove);
    expect(JSON.parse(await answerOf({ salary: 5, list: ["PII 1", "fine", "breaks"], paid: new Money(5), map: new Map([["salary", 5]]) }))).toEqual({
      salary: "‹redacted›", list: ["‹redacted›", "fine", "‹redacted›"], paid: "‹redacted›", map: [["salary", "‹redacted›"]],
    });
    expect(JSON.parse(await answerOf("PII 2"))).toBe("‹redacted›");
  });

  it("is JSON of at most 49,152 bytes, whatever a handler returns", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(fc.anything({ withBigInt: true, withDate: true, withMap: true, withSet: true, withNullPrototype: true, withTypedArray: true }), fc.jsonValue(), fc.constantFrom("€".repeat(60_000), Array.from({ length: 5000 }, (_, i) => ({ i, text: "é".repeat(40) })), Array(3), undefined, () => {})),
        fc.option(fc.integer({ min: 0, max: 200_000 }), { nil: undefined }),
        async (result, maxBytes) => {
          const text = await answerOf(result, { maxBytes });
          expect(() => JSON.parse(text) as unknown).not.toThrow();
          expect(bytes(text)).toBeLessThanOrEqual(Math.max(2, Math.min(maxBytes ?? 32_768, MAX)));
        },
      ),
      { numRuns: 200 },
    );
    const big = { list: Array.from({ length: 9000 }, () => "x".repeat(20)) };
    const whole = JSON.parse(await answerOf(big, { maxBytes: 1e9 }, { maxBytes: 1e9 })) as Json;
    expect(whole).toMatchObject({ truncated: true });
    expect(JSON.parse(await answerOf(["x".repeat(60_000)]))).toMatchObject({ truncated: true, value: expect.any(Array) });
    // A tool may set itself a lower limit, and nobody gets more
    expect(bytes(await answerOf(big, { maxBytes: MAX }, { maxBytes: 500 }))).toBeLessThanOrEqual(500);
  });

  it("says that a handler failed, and nothing of what it threw", async () => {
    for (const fail of [
      () => {
        throw new Error("token=hunter2");
      },
      () => Promise.reject(new Error("Ann's balance is 5")),
      () => ({
        toJSON() {
          throw new Error("Ann's balance is 5");
        },
      }),
      () => ({
        get x() {
          throw new Error("Ann's balance is 5");
        },
      }),
    ]) {
      const handle = registerAgentNamespace(namespace("broken", tool("a", fail)));
      const text = await bridge().call("broken_a");
      expect(JSON.parse(text)).toMatchObject({ error: { code: -32603 } });
      expect(text).not.toMatch(/hunter2|Ann/);
      handle.unregister();
    }
  });

  it("comes in time: after 30 seconds, or a tool's own limit, the signal goes and the agent hears so", async () => {
    // The clock of `AbortSignal.timeout` isn't one that tests can turn
    const clocks: { ms: number; end: AbortController }[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const end = new AbortController();
      clocks.push({ ms, end });
      return end.signal;
    });
    const { def, seen } = doodl();
    register(def);
    register(namespace("quick", tool("a", () => new Promise(() => {}), { timeoutMs: 50 }), tool("b", () => 1, { timeoutMs: 1e9 })));
    const waiting = ask("doodl_wait_next_note");
    const stubborn = ask("quick_a");
    expect(await ask("quick_b")).toBe(1);
    expect(clocks.map(({ ms }) => ms)).toEqual([30_000, 50, 30_000]);
    expect(seen[0]).toMatchObject({ namespace: "doodl", grantedTier: "read" });
    expect(seen[0]!.signal.aborted).toBe(false);
    for (const { end } of clocks) end.abort();
    expect(seen[0]!.signal.aborted).toBe(true);
    expect((seen[0]!.signal.reason as Error).name).toBe("TimeoutError");
    // The second never looks at its signal, and isn't waited for either
    for (const answer of [waiting, stubborn]) expect(await answer).toMatchObject({ error: { code: -32004 } });
  });

  it("really ends by itself", async () => {
    register(namespace("quick", tool("a", () => new Promise(() => {}), { timeoutMs: 30 })));
    expect(await ask("quick_a")).toMatchObject({ error: { code: -32004 } });
  });

  it("is debugsy's own answer to a wait, where both clocks end together", async () => {
    let end: AbortController | undefined;
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => (end = new AbortController()).signal);
    enableAgent();
    const waiting = ask("debugsy_wait", { timeoutMs: 30_000 });
    end!.abort();
    expect(await waiting).toMatchObject({ matched: false, timedOut: true });
  });
});

describe("R21: KILL is for all of them", () => {
  it("ends every wait, tells every library, latches, and lets nobody in again before a human does", async () => {
    const onKill = vi.fn();
    const { def, seen, notes, add } = doodl({
      onKill() {
        onKill(sessionStorage.getItem(KILLED_KEY), seen[0]!.signal.aborted);
        throw new Error("one that fails doesn't keep the next from hearing");
      },
    });
    register(def);
    const other = vi.fn(() => Promise.reject(new Error("nor one that fails later")));
    register({ ...namespace("other", tool("a", () => 1)), onKill: other });
    const kernel = (enableAgent({ mode: "control" }), getAgentKernel()!);
    await ask("debugsy_control", { enable: ["*"] });
    const waits = [ask("doodl_wait_next_note"), ask("debugsy_wait", { timeoutMs: 30_000 })];

    kernel.kill();
    expect(sessionStorage.getItem(KILLED_KEY)).toBe("1");
    // Latched, and the calls gone, before anybody's own code ran
    expect(onKill).toHaveBeenCalledExactlyOnceWith("1", true);
    expect(other).toHaveBeenCalledOnce();
    for (const answer of waits) expect(await answer).toMatchObject({ error: { code: -32003 } });
    expect(slice()).toMatchObject({ killed: true, permission: "off", overridesActive: false });
    expect(dsy.isEnabled("any:thing")).toBe(false);
    expect(bridge().getState()).toMatchObject({ active: false, killed: true, namespaces: [{ permission: "off" }, { permission: "off" }] });

    // Nobody's way in is open: not a new permission, not a new registration, not the app that empties its storage
    sessionStorage.clear();
    allow({ mode: "control" });
    register(namespace("late", tool("a", () => 1)));
    enableAgent({ mode: "control" });
    expect(getAgentKernel()).toBeNull();
    for (const method of ["doodl_list_notes", "late_a", "debugsy_overview", "doodl_mark_done"]) {
      expect(await ask(method, { id: "n1" }), method).toMatchObject({ error: { code: -32003 } });
    }
    expect(notes[0]!.done).toBe(false);

    bridge().reconnect();
    expect(sessionStorage.getItem(KILLED_KEY)).toBeNull();
    expect(await ask("doodl_list_notes")).toMatchObject({ notes: [{ id: "n1" }] });
    // debugsy is back with the rest, by whichever button it was
    expect(getAgentKernel()!.permission).toBe("control");
    expect(await ask("debugsy_overview")).toMatchObject({ permission: "control" });
    const next = ask("doodl_wait_next_note");
    add("Another");
    expect(await next).toMatchObject({ note: { text: "Another" } });
  });

  it("outlives an app that empties its storage, though nobody is let in any more and no other library is there", async () => {
    const stop = enableAgent();
    bridge().kill();
    stop();
    disableAgent();
    sessionStorage.clear();
    enableAgent();
    expect(bridge().getState()).toMatchObject({ killed: true, active: false });
    expect(getAgentKernel()).toBeNull();
    expect(await ask("debugsy_overview")).toMatchObject({ error: { code: -32003 } });
    disableAgent();
    sessionStorage.clear();
    allow({ mode: "control" });
    expect(bridge().getState().killed).toBe(true);
    bridge().reconnect();
    expect(bridge().getState()).toMatchObject({ killed: false, active: true });
  });

  it("is one latch, from debugsy's side and from the bridge's", async () => {
    register(doodl().def);
    enableAgent();
    bridge().kill();
    expect(slice()).toMatchObject({ killed: true, permission: "off", kill: undefined });
    slice().reconnect!();
    expect(bridge().getState()).toMatchObject({ killed: false, active: true });
    expect(await ask("doodl_list_notes")).toHaveProperty("notes");
    slice().kill!();
    expect(await ask("doodl_list_notes")).toMatchObject({ error: { code: -32003 } });
  });

  it("holds over a reload without debugsy, and where storage is blocked", async () => {
    register(doodl().def);
    allow();
    bridge().kill();
    // A reload: another bridge, the same tab
    Reflect.deleteProperty(globalThis, BRIDGE_KEY);
    register(doodl().def);
    allow();
    expect(bridge().getState()).toMatchObject({ killed: true, active: false });
    bridge().reconnect();
    const blocked = (): never => {
      throw new Error("blocked");
    };
    vi.stubGlobal("sessionStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    bridge().kill();
    allow();
    expect(await ask("doodl_list_notes")).toMatchObject({ error: { code: -32003 } });
  });

  it("ends a namespace's own calls when that is given up, and only those", async () => {
    allow();
    const { def, add } = doodl();
    register(def);
    const handle = register(namespace("other", tool("a", () => new Promise(() => {}))));
    const [mine, theirs] = [ask("doodl_wait_next_note"), ask("other_a")];
    handle.unregister();
    expect(await theirs).toMatchObject({ error: { code: -32003 } });
    add("Next");
    expect(await mine).toMatchObject({ note: { text: "Next" } });
  });
});

describe("R21: the pill", () => {
  const words = (): string[] =>
    [...pill()!.shadowRoot!.querySelectorAll<HTMLElement>(".dbg-word")].filter(({ style }) => style.display !== "none").map(({ textContent }) => textContent!);
  beforeEach(() => void vi.spyOn(navigator, "webdriver", "get").mockReturnValue(false));

  it("is one for the page, comes with the first permission, and goes with the last or a host of its own", async () => {
    register(doodl().def);
    expect(pill()).toBeNull();
    const stop = allow();
    expect(words()).toEqual(["Agent", "Kill"]);
    enableAgent();
    expect(document.querySelectorAll("devtools-agent-pill")).toHaveLength(1);
    bridge().setHostOwner(true);
    await vi.waitFor(() => expect(pill()).toBeNull());
    expect(bridge().getState()).toMatchObject({ active: true, hostOwned: true });
    bridge().setHostOwner(false);
    expect(pill()).not.toBeNull();
    disableAgent();
    expect(pill()).not.toBeNull();
    stop();
    await vi.waitFor(() => expect(pill()).toBeNull());
  });

  it("says the most that agents may do, and cuts off all of it", async () => {
    register(doodl().def);
    allow({ mode: "write" });
    const status = pill()!.shadowRoot!.querySelector<HTMLElement>("[role=status]")!;
    expect(status.title).toContain("write");
    [...pill()!.shadowRoot!.querySelectorAll("button")].find(({ textContent }) => textContent === "Kill")!.click();
    expect(bridge().getState().killed).toBe(true);
    expect(await ask("doodl_list_notes")).toMatchObject({ error: { code: -32003 } });
    await vi.waitFor(() => expect(pill()).toBeNull());
  });

  it("isn't shown to automation, nor where every host says no", () => {
    register(doodl().def);
    const stop = allow({ headlessPill: false });
    expect(pill()).toBeNull();
    stop();
    vi.spyOn(navigator, "webdriver", "get").mockReturnValue(true);
    allow();
    expect(bridge().getState().active).toBe(true);
    expect(pill()).toBeNull();
  });

  it("takes the pairing code where there is no panel to enter it in", () => {
    const urls: string[] = [];
    vi.stubGlobal(
      "WebSocket",
      class extends EventTarget {
        constructor(url: string) {
          super();
          urls.push(url);
        }
        close(): void {}
      },
    );
    register(doodl().def);
    allow({ bridgeUrl: "ws://127.0.0.1:9/ws" });
    expect(words()).toEqual(["Agent", "Pair", "Kill"]);
    expect(bridge().getState()).toMatchObject({ pairingCode: null, canPair: true });
    window.prompt = () => "abc-234";
    [...pill()!.shadowRoot!.querySelectorAll("button")].find(({ textContent }) => textContent!.startsWith("Pair"))!.click();
    expect(bridge().getState().pairingCode).toBe("ABC234");
    expect(urls).toEqual(["ws://127.0.0.1:9/ws"]);
    expect(words()).toEqual(["Agent", "Kill"]);
  });
});

describe("R21: the one line to the broker", () => {
  class FakeSocket extends EventTarget {
    static OPEN = 1;
    static all: FakeSocket[] = [];
    readyState = 0;
    closedWith?: number;
    sent: Json[] = [];
    constructor(readonly url: string) {
      super();
      FakeSocket.all.push(this);
    }
    send(text: string): void {
      this.sent.push(JSON.parse(text) as Json);
    }
    close(code?: number): void {
      this.readyState = 3;
      this.closedWith = code;
    }
    accept(): void {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
      this.say({ type: "welcome" });
    }
    say(frame: object): void {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
    }
  }
  const last = (): FakeSocket => FakeSocket.all.at(-1)!;
  const LINE = { bridgeUrl: "ws://127.0.0.1:9/ws", pairingNonce: "secret-nonce" };
  const listed = (frame: Json): unknown => (frame.namespaces as { namespace: string; permission: string; tools: unknown[] }[]).map(({ namespace, permission, tools }) => [namespace, permission, tools.length]);
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
    vi.stubGlobal("WebSocket", FakeSocket);
  });

  it("is shared, lists who is there in its first frame, and says when that changes", async () => {
    register(doodl().def);
    enableAgent({ ...LINE, namespacePermissions: { doodl: "write" } });
    last().accept();
    const [hello] = last().sent;
    expect(hello).toMatchObject({ type: "hello", protocol: 3, browserNonce: "secret-nonce", tabId: (globals[STORE_KEY] as DebugsyStore).tabId, permission: "read" });
    expect(listed(hello!)).toEqual([["doodl", "write", 3], ["debugsy", "read", 9]]);
    const [notes] = hello!.namespaces as { tools: Json[] }[];
    // The broker puts the namespace before the name, not the page
    expect(notes!.tools[2]).toMatchObject({ name: "mark_done", tier: "write", timeoutMs: 30_000, inputSchema: { required: ["id"] } });
    expect(last().sent.filter(({ type }) => type === "tools_changed")).toEqual([]);

    const handle = register(namespace("late", tool("a", () => 1)));
    allow({ namespacePermissions: { late: "off" } });
    await vi.advanceTimersByTimeAsync(300);
    const changes = (): Json[] => last().sent.filter(({ type }) => type === "tools_changed");
    expect(changes()).toHaveLength(1);
    expect(listed(changes()[0]!)).toEqual([["doodl", "write", 3], ["debugsy", "read", 9], ["late", "off", 1]]);
    handle.unregister();
    await vi.advanceTimersByTimeAsync(300);
    expect(changes().map(({ revision }) => revision)).toEqual([2, 3]);
    expect(FakeSocket.all).toHaveLength(1);

    last().say({ jsonrpc: "2.0", id: 7, method: "doodl_list_notes", params: {} });
    await vi.advanceTimersByTimeAsync(0);
    expect(last().sent.at(-1)).toMatchObject({ id: 7, result: { notes: [{ id: "n1" }] } });
  });

  it("works without debugsy, and has debugsy's tab once that is there", () => {
    register(doodl().def);
    allow(LINE);
    last().accept();
    expect(last().sent[0]).toMatchObject({ type: "hello", tabId: expect.stringMatching(/^[\da-f]{16}$/), bootEpoch: expect.any(String), url: "http://localhost:3000/", errorCount: 0 });
    const alone = last();
    enableAgent();
    expect(alone.closedWith).toBe(1000);
    last().accept();
    const { tabId, bootEpoch } = globals[STORE_KEY] as DebugsyStore;
    // The tab's id is one, whoever made it up
    expect(tabId).toBe(alone.sent[0]!.tabId);
    expect(last().sent[0]).toMatchObject({ tabId, bootEpoch });
  });

  it("keeps the first frame within what the development server's relay reads", async () => {
    const wide = (i: number): JsonSchema => ({ type: "object", properties: Object.fromEntries(Array.from({ length: 10 }, (_, p) => [`p${p}`, { description: `${i}${"é".repeat(400)}` }])) });
    register(namespace("big", ...Array.from({ length: 16 }, (_, i) => tool(`t${i}`, () => i, { inputSchema: wide(i) }))));
    allow(LINE);
    last().accept();
    expect(last().sent[0]).toMatchObject({ type: "hello", protocol: 3, namespaces: [] });
    expect(bytes(JSON.stringify(last().sent[0]))).toBeLessThan(65_535);
    expect(last().sent.map(({ type }) => type)).toEqual(["hello", "tools_changed", "state"]);
    expect(listed(last().sent[1]!)).toEqual([["big", "read", 16]]);
  });

  it("closes with KILL for all, tells the libraries that it went, and stays closed", async () => {
    const onDisconnect = vi.fn();
    register(doodl({ onDisconnect }).def);
    enableAgent(LINE);
    allow(LINE);
    last().accept();
    expect(bridge().getState().connected).toBe(true);
    bridge().kill();
    expect(last().closedWith).toBe(4001);
    expect(onDisconnect).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.all).toHaveLength(1);
    bridge().reconnect();
    expect(FakeSocket.all.length).toBeGreaterThan(1);
  });
});

describe("R21: its place among the layers", () => {
  const importsOf = (path: string): string[] =>
    [...readFileSync(path, "utf8").matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)].map(([, name]) => (name!.startsWith(".") ? relative(root, resolve(dirname(path), name!)) : name!));

  it("imports the redactor, the snapshotter, their types and the pill, and nothing else", () => {
    const folder = join(root, "src/bridge");
    const files = [join(root, "bridge.ts"), join(root, "noop-bridge.ts"), ...readdirSync(folder).map((file) => join(folder, file))];
    const names = files.flatMap(importsOf);
    expect(names.length).toBeGreaterThan(20);
    const outside = new Set(names.filter((name) => !name.startsWith("src/bridge/") && name !== "bridge"));
    expect([...outside].sort()).toEqual(["src/kernel/redact", "src/kernel/snapshot", "src/kernel/types", "src/ui-dom/agent-pill"]);
  });

  /** The parts used here of the esbuild that tsup brings along; it's no dependency of its own */
  interface Esbuild {
    build(options: object): Promise<{
      outputFiles: { text: string; contents: Uint8Array }[];
      metafile: { outputs: Record<string, { inputs: Record<string, { bytesInOutput: number }> }> };
    }>;
  }
  const { build } = createRequire(createRequire(join(root, "package.json")).resolve("tsup"))("esbuild") as Esbuild;
  async function bundle(contents: string, env: string): Promise<{ gzip: number; text: string; files: string[] }> {
    const { outputFiles, metafile } = await build({
      stdin: { contents, resolveDir: root, loader: "ts" },
      bundle: true,
      minify: true,
      write: false,
      metafile: true,
      format: "esm",
      target: "es2022",
      packages: "external",
      absWorkingDir: root,
      define: { "process.env.NODE_ENV": JSON.stringify(env) },
      logLevel: "silent",
    });
    const [output] = Object.values(metafile.outputs);
    const files = Object.entries(output!.inputs).filter(([, { bytesInOutput }]) => bytesInOutput > 0).map(([file]) => file);
    return { gzip: gzipSync(outputFiles[0]!.contents, { level: 9 }).length, text: outputFiles[0]!.text, files };
  }

  it("leaves next to nothing in production, and nothing at all of its stand-in", async () => {
    expect((await bundle('export * from "./bridge";', "production")).gzip).toBeLessThanOrEqual(150);
    expect((await bundle('export * from "./agent";', "production")).gzip).toBeLessThanOrEqual(150);
    expect((await bundle('import * as unused from "./noop-bridge";', "production")).gzip).toBeLessThanOrEqual(100);
  });

  it("brings neither React nor debugsy's log along in development", async () => {
    const { files, text } = await bundle('export * from "./bridge";', "development");
    expect(files.filter((file) => !/^(src\/bridge\/|bridge\.ts|<stdin>|src\/ui-dom\/|src\/kernel\/(env|read|redact|snapshot|value)\.ts)/.test(file))).toEqual([]);
    expect(text).not.toMatch(/from\s*"react|@n-uf\/debugsy\.store/);
  });

  it("has a stand-in of the same names", async () => {
    const real = await import("../bridge");
    expect(Object.keys(noop satisfies typeof import("../bridge")).sort()).toEqual(Object.keys(real).sort());
    const handle = noop.registerAgentNamespace(doodl().def);
    handle.update({ version: "2", label: "x", tools: [] });
    handle.unregister();
    expect(noop.getPageAgentBridge()).toBeNull();
  });
});
