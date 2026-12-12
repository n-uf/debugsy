import { act, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureReactWarnings, dsy, exposeConsole, exposeToAgents, registerModule, useWhyDidYouUpdate } from "../index";
import * as core from "../core";
import type { ChangeRecord, RecordedChange } from "../src/debugsy-deps/logic/change-record";
import { MAX_STORED_LOGS } from "../src/debugsy-space/debugsy-constants";
import { getDebugsy } from "../src/debugsy-space/debugsy-space";
import { getGlobalDebugState } from "../src/debugsy-space/debugsy-space-settings";

/**
 * The agent tools, driven the way Chrome DevTools MCP does (its McpPage.ts): dispatch `devtoolstooldiscovery` with
 * a `respondWith` on it, then call a tool's `execute`. Answers are measured as it prints them, indented by 2.
 */
interface Tool {
  name: string;
  description: string;
  inputSchema: {
    type: string;
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
  };
  execute: (args?: unknown) => unknown;
}
interface Group {
  name: string;
  description: string;
  tools: Tool[];
}
interface Answer {
  error?: string;
  message?: string;
  notes?: string[];
  component?: string;
  components?: string[];
  records?: Array<{ time: string; why: string; renders: number; changes: Record<string, Record<string, unknown>> }>;
  entries?: Array<{ time: string; point: string; level: string; message: string; tags?: string[]; data?: unknown }>;
  [field: string]: unknown;
}

const AGENT_KEY = Symbol.for("@n-uf/debugsy/agent");
const SPACE_KEY = Symbol.for("@n-uf/debugsy");
const MAX_CHARS = 50_000;
const nodeEnv = process.env.NODE_ENV;

function discover(): Group[] {
  const groups: Group[] = [];
  const event = new CustomEvent("devtoolstooldiscovery");
  Object.assign(event, { respondWith: (group: Group) => groups.push(group) });
  window.dispatchEvent(event);
  return groups;
}

function call(name: string, args?: unknown): Answer {
  const tool = discover()[0]?.tools.find((t) => t.name === name);
  if (!tool) throw new Error(`${name} isn't on the page`);
  return tool.execute(args) as Answer;
}
const why = (args: unknown) => call("debugsy_why_rendered", args);
const read = (args?: unknown) => call("debugsy_read_log", args);
const status = () => call("debugsy_status", {});
const notes = (answer: Answer) => (answer.notes ?? []).join("\n");
const printed = (answer: Answer) => JSON.stringify(answer, null, 2);

function change(from: unknown, to: unknown, verdict: RecordedChange["verdict"] = "different"): RecordedChange {
  const changeType =
    typeof to === "function" ? "function" : typeof to === "object" ? "object" : "primitive";
  return { from, to, verdict, tracking: { count: 3, isFrequent: false, isStable: true, changeType } };
}

/** Logs a record as the deps logger does: the summary line, then the avoidable line when it says so */
function logChanges(component: string, changes: ChangeRecord["changes"], options: { renders?: number; avoidable?: boolean } = {}) {
  const record: ChangeRecord = { component, renders: options.renders ?? 1, changes };
  dsy.log("dependencies", `🔄 [${component}] Dependencies changed:`, record, "info", ["dep-change"]);
  if (!options.avoidable) return;
  for (const key of Object.keys(changes)) {
    dsy.log("dependencies", `📦 [${component}] ${key}: object changed (#3), same value`, undefined, "info", ["obj-recreation"]);
  }
  dsy.log(
    "dependencies",
    `♻️ [${component}] Avoidable unless its own state or context changed: every changed value is equal by value`,
    undefined,
    "info",
    ["avoidable"]
  );
}

function logNoChange(component: string, renders = 1) {
  const record: ChangeRecord = { component, renders, changes: {} };
  dsy.log("dependencies", `🔁 [${component}] Rendered with no passed value changed`, record, "info", ["no-prop-change"]);
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  dsy.setConsoleEnabled(false);
  dsy.disableAll();
  dsy.enable("dependencies");
  dsy.deps.reset();
  dsy.clearLogs();
  exposeToAgents(true);
});

afterEach(() => {
  process.env.NODE_ENV = nodeEnv;
  exposeToAgents(false);
  captureReactWarnings(false);
  exposeConsole(true);
  globalThis.__DEBUGSY_EMERGENCY_STOP.active = false;
  Object.assign(getGlobalDebugState().deps, { throttleMs: 100, allowedHooks: null, excludedHooks: [] });
  vi.restoreAllMocks();
});

describe("exposeToAgents", () => {
  it("is exported from the root and the core", () => {
    expect(typeof exposeToAgents).toBe("function");
    expect((core as Record<string, unknown>).exposeToAgents).toBe(exposeToAgents);
  });

  it("answers the discovery event with one group of three tools, as the MCP server checks them", () => {
    const groups = discover();
    expect(groups).toHaveLength(1);
    expect(typeof groups[0]!.name).toBe("string");
    expect(typeof groups[0]!.description).toBe("string");
    expect(groups[0]!.tools.map((t) => t.name)).toEqual([
      "debugsy_why_rendered",
      "debugsy_read_log",
      "debugsy_status",
    ]);
    for (const tool of groups[0]!.tools) {
      expect(typeof tool.description).toBe("string");
      expect(typeof tool.execute).toBe("function");
      expect(tool.inputSchema.type).toBe("object");
      // It goes to the server as JSON
      expect(JSON.parse(JSON.stringify(tool.inputSchema))).toEqual(tool.inputSchema);
    }
  });

  it("is off until asked for, and again after exposeToAgents(false)", () => {
    expect(discover()).toHaveLength(1);
    const stale = discover()[0]!.tools[2]!;
    exposeToAgents(false);
    expect(discover()).toHaveLength(0);
    // A tool the server still holds reads nothing any more
    expect((stale.execute({}) as Answer).error).toContain("exposeToAgents(true)");
    expect((stale.execute({}) as Answer).error).toContain("List the page's tools again");
    exposeToAgents(false);
    exposeToAgents(true);
    expect(discover()).toHaveLength(1);
  });

  it("registers once, however often it's called", () => {
    exposeToAgents(true);
    exposeToAgents(true);
    expect(discover()).toHaveLength(1);
    exposeToAgents(false);
    expect(discover()).toHaveLength(0);
  });

  it("shares one registration with a second copy of debugsy: the first keeps it until it's switched off", async () => {
    const first = discover()[0]!;
    // The copy loaded last makes the page's debug space: put this file's back afterwards
    const page = globalThis as unknown as Record<symbol, unknown>;
    const space = page[SPACE_KEY];
    vi.resetModules();
    const second = (await import("../core")) as unknown as typeof core & { exposeToAgents: typeof exposeToAgents };
    expect(second.exposeToAgents).not.toBe(exposeToAgents);

    second.exposeToAgents(true);
    expect(discover()).toHaveLength(1);
    expect(discover()[0]).toBe(first);

    second.exposeToAgents(false);
    expect(discover()).toHaveLength(0);
    second.exposeToAgents(true);
    expect(discover()).toHaveLength(1);
    expect(discover()[0]).not.toBe(first);

    // Whichever copy answers, it reads the page's one log
    getDebugsy().enable("dependencies");
    getDebugsy().log("dependencies", "from the page's space", undefined, "info");
    expect(read().entries?.[0]?.message).toBe("from the page's space");
    exposeToAgents(false);
    expect(discover()).toHaveLength(0);
    page[SPACE_KEY] = space;
  });

  it("does nothing in a production build", () => {
    expect(discover()).toHaveLength(1);
    exposeToAgents(false);
    const holder = globalThis as unknown as Record<symbol, unknown>;
    delete holder[AGENT_KEY];
    process.env.NODE_ENV = "production";
    exposeToAgents(true);
    expect(discover()).toHaveLength(0);
    expect(holder[AGENT_KEY]).toBeUndefined();
  });

  it("leaves an event without respondWith alone", () => {
    expect(discover()).toHaveLength(1);
    const onError = vi.fn();
    window.addEventListener("error", onError);
    window.dispatchEvent(new CustomEvent("devtoolstooldiscovery"));
    window.removeEventListener("error", onError);
    expect(onError).not.toHaveBeenCalled();
  });

  it("survives a client that refuses the group", () => {
    const event = new CustomEvent("devtoolstooldiscovery");
    const respondWith = vi.fn(() => {
      throw new Error("refused");
    });
    Object.assign(event, { respondWith });
    const onError = vi.fn((e: Event) => e.preventDefault());
    window.addEventListener("error", onError);
    expect(() => window.dispatchEvent(event)).not.toThrow();
    window.removeEventListener("error", onError);
    expect(respondWith).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it("tells an agent when to use a tool and what a component must do to be seen", () => {
    const [whyTool, readTool, statusTool] = discover()[0]!.tools as [Tool, Tool, Tool];
    expect(whyTool.description).toContain("useWhyDidYouUpdate(");
    expect(whyTool.description).toMatch(/state, context/);
    expect(whyTool.description).toMatch(/lists the names/);
    expect(whyTool.description).toContain("timesChanged");
    expect(whyTool.description).toContain("changesOften");
    expect(whyTool.inputSchema.required).toEqual(["component"]);
    expect(Object.keys(whyTool.inputSchema.properties)).toEqual(["component", "limit"]);
    expect(Object.keys(readTool.inputSchema.properties)).toEqual(["point", "level", "text", "limit"]);
    expect(readTool.inputSchema.required).toBeUndefined();
    expect(Object.keys(statusTool.inputSchema.properties)).toEqual([]);
    for (const tool of [whyTool, readTool]) {
      for (const field of Object.values(tool.inputSchema.properties)) expect(field.description).toBeTruthy();
      // The server refuses a limit over a schema's maximum; debugsy lowers it instead
      expect(tool.inputSchema.properties.limit).not.toHaveProperty("maximum");
    }
  });
});

describe("debugsy_why_rendered", () => {
  it("returns the newest records first, each with a sentence, its renders and its changes", () => {
    logChanges("Card", { page: change(1, 2) });
    logChanges("List", { rows: change([1], [1, 2]) });
    logChanges("Card", { page: change(2, 3), onClick: change(() => {}, () => {}) });

    const answer = why({ component: "Card" });
    expect(answer.component).toBe("Card");
    expect(answer.records).toHaveLength(2);
    expect(notes(answer)).toContain("may not be written yet"); // the newest is a moment old
    const [newest, oldest] = answer.records!;
    expect(newest!.why).toBe("Card rendered with 2 passed values changed: page (2 → 3), onClick (new function).");
    expect(newest!.renders).toBe(1);
    expect(new Date(newest!.time).toISOString()).toBe(newest!.time);
    expect(newest!.changes.page).toEqual({ from: 2, to: 3, verdict: "different", timesChanged: 3 });
    expect(oldest!.why).toBe("Card rendered with 1 passed value changed: page (1 → 2).");
  });

  it("takes the component's name exactly", () => {
    logChanges("Card", { a: change(1, 2) });
    for (const component of ["card", "Car", "Card "]) {
      expect(why({ component }).records).toBeUndefined();
    }
    expect(why({ component: "Card" }).records).toHaveLength(1);
  });

  it("says how each value changed, and no more than it knows", () => {
    class Store {}
    const sentence = (c: RecordedChange) => {
      logChanges("Card", { v: c });
      return /changed: v \((.*)\)\.$/.exec(why({ component: "Card", limit: 1 }).records![0]!.why)?.[1];
    };
    expect(sentence(change([1], [1], "same"))).toBe("new array, equal by value");
    expect(sentence(change({ a: 1 }, { a: 2 }))).toBe("new object, content changed");
    expect(sentence(change(new Store(), new Store(), "unknown"))).toBe("new object, not fully compared");
    expect(sentence(change(undefined, "abc"))).toBe('undefined → "abc"');
    expect(sentence(change(null, { a: 1 }))).toBe("null → an object");
    expect(sentence(change([], {}))).toBe("an array → an object");
    expect(sentence(change(undefined, () => {}))).toBe("undefined → a function");
    expect(sentence(change(0, -0))).toBe("0 → -0");
    expect(sentence(change("x".repeat(500), "y"))!.length).toBeLessThan(80);
  });

  it("says when a record stands for several renders, and when a value came back", () => {
    logChanges("Card", { page: change(1, 1), items: change([1], [3]) }, { renders: 3 });
    const [record] = why({ component: "Card" }).records!;
    expect(record!.renders).toBe(3);
    expect(record!.why).toBe(
      "Card rendered 3 times with passed values changed: page (changed and came back to 1), items (new array, content changed)."
    );
  });

  it("calls a render avoidable only where the log does", () => {
    logChanges("Card", { items: change([1], [1], "same") });
    logChanges("Card", { items: change([1], [1], "same") }, { avoidable: true });
    logChanges("List", { items: change([1], [1], "same") });
    const [avoidable, plain] = why({ component: "Card" }).records!;
    expect(avoidable!.why).toBe(
      "Card rendered with 1 passed value changed: items (new array, equal by value). " +
        "Avoidable unless its own state or context changed: every changed value is equal by value."
    );
    // Without that line the filter may have left a real change out of the record
    expect(plain!.why).not.toContain("Avoidable");
    expect(why({ component: "List" }).records![0]!.why).not.toContain("Avoidable");
  });

  it("says of a render with nothing changed that it can't tell state, context and parent apart", () => {
    dsy.deps.verbose();
    logNoChange("Card");
    logNoChange("Card", 4);
    const [several, one] = why({ component: "Card" }).records!;
    expect(one!.why).toBe(
      "Card rendered with no passed value changed: its own state, a context or its parent. debugsy can't tell which."
    );
    expect(several!.why).toBe(
      "Card rendered 4 times with no passed value changed: its own state, a context or its parent. debugsy can't tell which."
    );
    expect(one!.changes).toEqual({});
    expect(notes(why({ component: "Card" }))).not.toContain("first of a run");
  });

  it("notes what the level and the filter leave out of the records", () => {
    logNoChange("Card");
    expect(notes(why({ component: "Card" }))).toMatch(/level "normal".*first of a run/);
    dsy.deps.functionsOnly();
    expect(notes(why({ component: "Card" }))).toContain('filter is "functions-only"');
  });

  it("answers an unknown name with the names that are there, newest first", () => {
    logChanges("List", { a: change(1, 2) });
    logNoChange("Card");
    logChanges("List", { a: change(2, 3) });
    const answer = why({ component: "Crad" });
    expect(answer.records).toBeUndefined();
    expect(answer.message).toContain('"Crad"');
    expect(answer.components).toEqual(["List", "Card"]);
  });

  it("says how a component gets recorded when the point is on and nothing is", () => {
    const answer = why({ component: "Card" });
    expect(answer.components).toEqual([]);
    expect(answer.message).toContain('useWhyDidYouUpdate("Card", ');
    // The first render with the point on is only compared with
    expect(answer.message).toContain('twice with the "dependencies" point on');
    expect(answer.message).not.toContain("is off");
  });

  it("says which point to turn on, and how, when it's off", () => {
    dsy.disable("dependencies");
    const answer = why({ component: "Card" });
    expect(answer.message).toContain('"dependencies" point is off');
    expect(answer.message).toContain('dsy.enable("dependencies")');
    expect(answer.message).toContain('debugsy.enable("dependencies")');
    exposeConsole(false);
    expect(why({ component: "Card" }).message).toContain('dsy.enable("dependencies")');
    expect(why({ component: "Card" }).message).not.toContain("debugsy.enable(");
  });

  it("still returns old records when the point is off, and says nothing new comes in", () => {
    logChanges("Card", { a: change(1, 2) });
    dsy.disable("dependencies");
    const answer = why({ component: "Card" });
    expect(answer.records).toHaveLength(1);
    expect(notes(answer)).toContain('"dependencies" point is off');
  });

  it("says so when the deps level or the emergency stop keeps renders out", () => {
    dsy.deps.quiet();
    expect(why({ component: "Card" }).message).toContain('level is "quiet"');
    expect(why({ component: "Card" }).message).toContain("debugsy.deps.normal()");
    dsy.deps.reset();
    globalThis.__DEBUGSY_EMERGENCY_STOP.active = true;
    expect(why({ component: "Card" }).message).toContain("emergency stop");
  });

  it("returns 20 records unless asked, at most 100, and says how many are older", () => {
    for (let i = 0; i < 130; i++) logChanges("Card", { page: change(i, i + 1) });
    const byDefault = why({ component: "Card" });
    expect(byDefault.records).toHaveLength(20);
    expect(byDefault.records![0]!.changes.page!.to).toBe(130);
    expect(notes(byDefault)).toContain("110 older records not shown");
    expect(why({ component: "Card", limit: 3 }).records).toHaveLength(3);
    const lowered = why({ component: "Card", limit: 1000 });
    expect(lowered.records).toHaveLength(100);
    expect(notes(lowered)).toContain("30 older records not shown");
  });

  it("drops whole records from the oldest end until the answer fits, its notice included", () => {
    const rows = (n: number) => Array.from({ length: 60 }, (_, i) => ({ id: i + n, name: `row ${i}`, note: "n".repeat(40) }));
    for (let i = 0; i < 100; i++) logChanges("Table", { rows: change(rows(i), rows(i + 1)), n: change(i, i + 1) });
    const answer = why({ component: "Table", limit: 100 });
    const shown = answer.records!.length;
    expect(shown).toBeGreaterThan(5);
    expect(shown).toBeLessThan(100);
    expect(printed(answer).length).toBeLessThanOrEqual(MAX_CHARS);
    expect(printed(answer).length).toBeGreaterThan(MAX_CHARS / 2);
    expect(answer.records!.map((r) => r.changes.n!.to)).toEqual(Array.from({ length: shown }, (_, i) => 100 - i));
    expect(notes(answer)).toContain(`${100 - shown} older records not shown`);
    expect(notes(answer)).toContain("50,000 characters");
  });

  it("fits a record however big its values and however many its keys", () => {
    const huge = () => Array.from({ length: 100_000 }, (_, i) => ({ id: i, text: "t".repeat(1000) }));
    const many = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`key${i}`, change("a".repeat(5000), "b".repeat(5000))]));
    const started = performance.now();
    logChanges("Big", { rows: change(huge(), huge(), "unknown"), text: change("a".repeat(1e6), "b".repeat(1e6)) });
    logChanges("Big", many);
    const built = performance.now();
    const answer = why({ component: "Big" });
    expect(performance.now() - built).toBeLessThan(1000);
    expect(built - started).toBeGreaterThan(0);
    expect(answer.records).toHaveLength(2);
    expect(printed(answer).length).toBeLessThanOrEqual(MAX_CHARS);
    // What was left out of a record is said in it
    expect(JSON.stringify(answer.records![0])).toContain("460 more");
    expect(JSON.stringify(answer.records![1])).toContain("more");
  });

  it("is told by a component that renders, whatever it's passed", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    function Card(props: { items: number[]; onClick: () => void }) {
      useWhyDidYouUpdate("Real", props);
      return null;
    }
    await act(async () => root.render(<Card items={[1]} onClick={() => {}} />));
    await act(async () => root.render(<Card items={[1]} onClick={() => {}} />));
    const [record] = why({ component: "Real" }).records!;
    expect(record!.why).toContain("Real rendered with 2 passed values changed: items (new array, equal by value), onClick (new function).");
    expect(record!.changes.items).toMatchObject({ from: [1], to: [1], verdict: "same", timesChanged: 1 });
    await act(async () => root.unmount());
  });
});

describe("what isn't recorded, said both when nothing is found and beside the records", () => {
  /** The notes of an answer with a record, and the message of one without */
  function both(): string[] {
    const logged = getGlobalDebugState().logs;
    const entry = { timestamp: Date.now() - 60_000, level: "info" as const, point: "dependencies", message: "", sessionId: "default" };
    const record: ChangeRecord = { component: "Card", renders: 1, changes: { a: change(1, 2) } };
    getGlobalDebugState().logs = [...logged.slice(1), { ...entry, tags: ["dep-change"], data: record }];
    const found = why({ component: "Card" });
    expect(found.records).toHaveLength(1);
    getGlobalDebugState().logs = logged;
    const none = why({ component: "Card" });
    expect(none.records).toBeUndefined();
    return [notes(found), none.message!];
  }

  it("says nothing more when renders are recorded and the records are old", () => {
    const [found, none] = both();
    expect(found).toBe("");
    expect(none).toMatch(/^No render of "Card" is recorded\. +A component is recorded once it calls/);
  });

  it("changes still held, only beside a record young enough to hold them back", () => {
    const held = "last 100 ms may not be written yet: ask again";
    logChanges("Card", { a: change(1, 2) });
    expect(notes(why({ component: "Card" }))).toContain(held);

    // A first change is written at once, so with no record there's nothing to wait for
    expect(why({ component: "Crad" }).message).not.toContain("ask again");
    dsy.deps.functionsOnly();
    expect(why({ component: "Crad" }).message).not.toContain("ask again");
    dsy.deps.all();

    getGlobalDebugState().deps.excludedHooks = ["Card", "Crad"];
    expect(notes(why({ component: "Card" }))).not.toContain("ask again");
    expect(why({ component: "Crad" }).message).not.toContain("ask again");
    getGlobalDebugState().deps.excludedHooks = [];
    getGlobalDebugState().deps.allowedHooks = ["List"];
    expect(notes(why({ component: "Card" }))).not.toContain("ask again");
    expect(why({ component: "Crad" }).message).not.toContain("ask again");
    getGlobalDebugState().deps.allowedHooks = null;

    getGlobalDebugState().deps.throttleMs = 0;
    expect(notes(why({ component: "Card" }))).not.toContain("ask again");
  });

  it("the filter", () => {
    dsy.deps.functionsOnly();
    for (const text of both()) {
      expect(text).toContain('filter is "functions-only"');
      expect(text).toContain("deps.all()");
    }
  });

  it("a name that is excluded, or not among the allowed ones", () => {
    getGlobalDebugState().deps.excludedHooks = ["Card"];
    for (const text of both()) expect(text).toContain('"Card" is in debugsy\'s excludedHooks');
    getGlobalDebugState().deps.excludedHooks = ["List"];
    getGlobalDebugState().deps.allowedHooks = ["List"];
    for (const text of both()) {
      expect(text).toContain('"Card" is not in debugsy\'s allowedHooks');
      expect(text).not.toContain("excludedHooks");
    }
    getGlobalDebugState().deps.allowedHooks = ["Card"];
    for (const text of both()) expect(text).not.toContain("allowedHooks");
  });

  it("the level, the point and the emergency stop", () => {
    dsy.deps.quiet();
    for (const text of both()) expect(text).toContain('level is "quiet"');
    dsy.deps.reset();
    dsy.disable("dependencies");
    for (const text of both()) {
      expect(text).toContain('"dependencies" point is off');
      expect(text).not.toContain("may not be written yet"); // what was held is dropped
    }
    globalThis.__DEBUGSY_EMERGENCY_STOP.active = true;
    for (const text of both()) expect(text).toContain("emergency stop");
  });

  it("the lines a full log has let go", () => {
    const entry = { timestamp: 0, level: "info" as const, point: "performance", message: "x", sessionId: "default" };
    getGlobalDebugState().logs = Array.from({ length: MAX_STORED_LOGS }, () => entry);
    const newest = `only its newest ${MAX_STORED_LOGS.toLocaleString("en-US")} entries`;
    for (const text of both()) expect(text).toContain(newest);
    expect(notes(read({ limit: 1 }))).toContain(newest);
    expect(notes(status())).toContain(newest);
    getGlobalDebugState().logs = getGlobalDebugState().logs.slice(1);
    for (const text of both()) expect(text).not.toContain(newest);
  });

  it("several at once", () => {
    dsy.disable("dependencies");
    getGlobalDebugState().deps.filter = "objects-only";
    getGlobalDebugState().deps.excludedHooks = ["Card"];
    for (const text of both()) {
      expect(text).toContain("point is off");
      expect(text).toContain("objects-only");
      expect(text).toContain("excludedHooks");
    }
  });
});

describe("renders recorded by the real hook", () => {
  let root: Root;
  let component = "";
  let count = 0;
  let clock = Date.now();
  type Deps = Record<string, unknown>;
  function Watched({ deps }: { deps: Deps }) {
    useWhyDidYouUpdate(component, deps);
    return null;
  }
  const mount = (ui: ReactNode) => act(() => root.render(ui));
  const render = (deps: Deps) => mount(<Watched deps={deps} />);
  const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  const sentences = () => why({ component }).records!.map((r) => r.why.replaceAll(component, "Card"));
  const AVOIDABLE = " Avoidable unless its own state or context changed: every changed value is equal by value.";
  const UNCHANGED = "with no passed value changed: its own state, a context or its parent. debugsy can't tell which.";

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime((clock += 60_000));
    component = `Hooked${++count}`;
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => {
    act(() => root.unmount());
    act(() => void vi.runOnlyPendingTimers());
    vi.useRealTimers();
  });

  it("none of a fresh component, and nothing to ask again for", () => {
    render({ page: 1 });
    expect(why({ component }).message).toContain("No render of");
    expect(why({ component }).message).not.toContain("ask again");
    // Its first change is there at once
    render({ page: 2 });
    expect(why({ component }).records).toHaveLength(1);
  });

  it("an avoidable one, and one that isn't", () => {
    const run = () => {};
    render({ items: [1], run });
    render({ items: [1], run });
    expect(sentences()).toEqual([`Card rendered with 1 passed value changed: items (new array, equal by value).${AVOIDABLE}`]);
    advance(1000);
    render({ items: [1], run: () => {} });
    expect(sentences()[0]).toBe("Card rendered with 2 passed values changed: items (new array, equal by value), run (new function).");
  });

  it("several joined in one record, once its window ends", () => {
    render({ page: 1, items: [1] });
    render({ page: 2, items: [1] });
    advance(10);
    render({ page: 3, items: [1] });
    render({ page: 4, items: [2] });
    // Held: the answer has only the first, and says more may come
    const early = why({ component });
    expect(early.records).toHaveLength(1);
    expect(notes(early)).toContain("last 100 ms may not be written yet");
    advance(100);
    const [joined] = why({ component }).records!;
    expect(joined!.renders).toBe(2);
    expect(joined!.changes.page).toMatchObject({ from: 2, to: 4, timesChanged: 3 });
    expect(sentences()[0]).toBe("Card rendered 2 times with passed values changed: page (2 → 4), items (new array, content changed).");
    advance(1000);
    expect(notes(why({ component }))).not.toContain("may not be written yet");
  });

  it("one with nothing changed", () => {
    let setState: (n: number) => void = () => {};
    const deps = { a: 1 };
    function Stateful() {
      setState = useState(0)[1];
      useWhyDidYouUpdate(component, deps);
      return null;
    }
    mount(<Stateful />);
    act(() => setState(1));
    expect(why({ component }).records![0]).toMatchObject({ renders: 1, changes: {} });
    expect(sentences()).toEqual([`Card rendered ${UNCHANGED}`]);
  });

  it("a batch with both: the avoidable line stays with the change it's about", () => {
    dsy.deps.verbose();
    const items = [1];
    render({ items });
    render({ items: [1] });
    advance(10);
    const next = [1];
    render({ items: next });
    render({ items: next });
    render({ items: next });
    advance(100);
    expect(sentences()).toEqual([
      `Card rendered 2 times ${UNCHANGED}`,
      `Card rendered with 1 passed value changed: items (new array, equal by value).${AVOIDABLE}`,
      `Card rendered with 1 passed value changed: items (new array, equal by value).${AVOIDABLE}`,
    ]);
  });

  it("two instances with one name in one commit, only one of them avoidable", () => {
    const two = (n: number) => (
      <>
        <Watched key="1" deps={{ items: [1] }} />
        <Watched key="2" deps={{ items: [1], n }} />
      </>
    );
    mount(two(1));
    mount(two(2));
    expect(sentences()).toEqual([
      "Card rendered with 2 passed values changed: items (new array, equal by value), n (1 → 2).",
      `Card rendered with 1 passed value changed: items (new array, equal by value).${AVOIDABLE}`,
    ]);
  });
});

describe("debugsy_read_log", () => {
  beforeEach(() => {
    dsy.enable("performance");
    dsy.enable("errors");
  });

  it("returns every entry, newest first, with its time, point, level, message, tags and data", () => {
    dsy.log("performance", "first");
    dsy.warn("errors", "second", { code: 7 }, ["uncaught"]);
    const answer = read();
    expect(answer.entries!.map((e) => e.message)).toEqual(["second", "first"]);
    expect(answer.entries![0]).toEqual({
      time: expect.any(String),
      point: "errors",
      level: "warn",
      message: "second",
      tags: ["uncaught"],
      data: { code: 7 },
    });
    expect(answer.entries![1]).toEqual({ time: expect.any(String), point: "performance", level: "info", message: "first" });
    expect(answer.notes).toBeUndefined();
  });

  it("filters by point, least level and text together", () => {
    dsy.log("performance", "Load slow", undefined, "info");
    dsy.log("performance", "Load done", undefined, "success");
    dsy.warn("performance", "Load late");
    dsy.error("performance", "Load failed");
    dsy.critical("errors", "Load crashed");
    const messages = (args: unknown) => read(args).entries?.map((e) => e.message);
    expect(messages({ point: "performance" })).toHaveLength(4);
    // info = success < warn < error < critical
    expect(messages({ level: "info" })).toHaveLength(5);
    expect(messages({ level: "success" })).toHaveLength(5);
    expect(messages({ level: "warn" })).toEqual(["Load crashed", "Load failed", "Load late"]);
    expect(messages({ level: "error" })).toEqual(["Load crashed", "Load failed"]);
    expect(messages({ level: "critical" })).toEqual(["Load crashed"]);
    expect(messages({ point: "performance", level: "warn", text: "FAIL" })).toEqual(["Load failed"]);
  });

  it("matches text as the panel's search does: message, point or tag, any case, not the data", () => {
    dsy.log("performance", "Alpha", { secret: "zebra" }, "info", ["Slow-Path"]);
    dsy.log("errors", "Beta");
    const messages = (text: string) => read({ text }).entries?.map((e) => e.message);
    expect(messages("alp")).toEqual(["Alpha"]);
    expect(messages("ERRORS")).toEqual(["Beta"]);
    expect(messages("slow-p")).toEqual(["Alpha"]);
    expect(messages("zebra")).toBeUndefined();
    expect(messages("a.*a")).toBeUndefined();
    expect(messages("")).toHaveLength(2);
  });

  it("returns 50 entries unless asked, at most 200", () => {
    for (let i = 0; i < 250; i++) dsy.log("performance", `line ${i}`);
    expect(read().entries).toHaveLength(50);
    expect(notes(read())).toContain("200 older entries not shown");
    expect(read({ limit: 1 }).entries![0]!.message).toBe("line 249");
    expect(read({ limit: 5000 }).entries).toHaveLength(200);
  });

  it("drops the oldest entries when an answer gets too long, and says so", () => {
    for (let i = 0; i < 200; i++) dsy.log("performance", `line ${i} ${"m".repeat(3000)}`, { text: "d".repeat(9000) });
    const answer = read({ limit: 200 });
    const shown = answer.entries!.length;
    expect(shown).toBeGreaterThan(5);
    expect(printed(answer).length).toBeLessThanOrEqual(MAX_CHARS);
    expect(answer.entries![0]!.message).toContain("line 199 ");
    expect(notes(answer)).toContain(`${200 - shown} older entries not shown`);
  });

  it("shows as many entries as fit, and not one more", () => {
    // One line longer each time, so that the cut falls everywhere in an entry, and in the notice
    const lines = (length: number) => {
      dsy.clearLogs();
      for (let i = 0; i < 200; i++) dsy.log("performance", "m".repeat(length));
      return read({ limit: 200 });
    };
    const entryChars = printed(lines(2)).length - printed({ ...lines(2), entries: lines(2).entries!.slice(1) }).length;
    for (const length of [130, 131, 132, 133, 134, 135, 136, 137, 300, 777]) {
      const answer = lines(length);
      const size = printed(answer).length;
      expect(size).toBeLessThanOrEqual(MAX_CHARS);
      if (answer.entries!.length < 200) expect(size + entryChars + length).toBeGreaterThan(MAX_CHARS);
    }
  });

  it("writes a long answer out once, not once per entry", () => {
    for (let i = 0; i < 200; i++) dsy.log("performance", `line ${i}`, { v: "x".repeat(40) });
    const tool = discover()[0]!.tools[1]!;
    let chars = 0;
    const { stringify } = JSON;
    vi.spyOn(JSON, "stringify").mockImplementation(((...args: Parameters<typeof stringify>) => {
      const text = stringify(...args);
      chars += text?.length ?? 0;
      return text;
    }) as typeof stringify);
    const answer = tool.execute({ limit: 200 }) as Answer;
    vi.mocked(JSON.stringify).mockRestore();
    expect(answer.entries).toHaveLength(200);
    expect(chars).toBeLessThan(5 * MAX_CHARS);
  });

  it("takes whatever JavaScript code logs as a message", () => {
    dsy.log("performance", { not: "a string", run: () => {} } as unknown as string);
    dsy.log("performance", "Alpha");
    expect(read().entries!.map((e) => e.message)).toEqual(["Alpha", { not: "a string", run: "[Function: run]" }]);
    expect(read({ text: "alp" }).entries).toHaveLength(1);
  });

  it("takes whatever JavaScript code passes as tags, and keeps the texts", () => {
    const toJSON = vi.fn(() => "ran");
    const tagged = (tags: unknown) => dsy.log("dependencies", "line", undefined, "info", tags as string[]);
    tagged("abc");
    tagged(5);
    tagged(["own", 5, null, { toJSON }]);
    tagged([{ toJSON }]);
    expect(read().entries!.map((e) => e.tags)).toEqual([undefined, ["own"], undefined, undefined]);
    expect(read({ text: "own" }).entries).toHaveLength(1);
    logChanges("Card", { a: change(1, 2) });
    expect(why({ component: "Card" }).records).toHaveLength(1);
    expect(status().error).toBeUndefined();
    printed(read());
    expect(toJSON).not.toHaveBeenCalled();
  });

  it("says which point to turn on, and how, when the one asked for is off", () => {
    dsy.disable("performance");
    const answer = read({ point: "performance" });
    expect(answer.entries).toBeUndefined();
    expect(answer.message).toContain('"performance" point is off');
    expect(answer.message).toContain('dsy.enable("performance")');
    expect(read({ point: "react" }).message).toContain("captureReactWarnings(true)");
  });

  it("says that no point is on when nothing can be logged", () => {
    dsy.disableAll();
    const answer = read();
    expect(answer.message).toContain("No debug point is on");
    expect(answer.message).toContain("dsy.enable(");
  });

  it("says how many entries there are when none passes", () => {
    dsy.log("performance", "Alpha");
    const answer = read({ text: "nothing like it" });
    expect(answer.message).toContain("No entry matches");
    expect(answer.message).toContain("1 entry");
    expect(answer.message).not.toContain("is off");
  });
});

describe("debugsy_status", () => {
  it("says what is on: the points, the deps level and filter, the warnings, the entries", () => {
    dsy.enable("react");
    dsy.log("react", "one");
    dsy.log("dependencies", "two");
    const answer = status();
    expect(answer.pointsOn).toEqual(["react", "dependencies"]);
    expect(answer.pointsOff).toContain("performance");
    expect(answer.pointsOff).not.toContain("react");
    expect(answer.renderTracking).toEqual({
      on: true,
      level: "normal",
      filter: "all",
      throttleMs: 100,
      allowedHooks: null,
      excludedHooks: [],
    });
    expect(answer.capturesReactWarnings).toBe(false);
    expect(answer.entries).toBe(2);

    captureReactWarnings(true);
    dsy.deps.verbose();
    dsy.deps.objectsOnly();
    dsy.disable("dependencies");
    const after = status();
    expect(after.capturesReactWarnings).toBe(true);
    expect(after.renderTracking).toMatchObject({ on: false, level: "verbose", filter: "objects-only" });
    expect(notes(after)).toContain('"dependencies" point is off');
  });

  it("lists the app's own points", () => {
    registerModule("shop", { label: "Shop", emoji: "🛒", description: "", points: { cart: { emoji: "🛒", label: "Cart", description: "" } } });
    expect(status().pointsOff).toContain("cart");
    dsy.enable("cart");
    expect(status().pointsOn).toContain("cart");
  });
});

describe("bad input", () => {
  const bad = (answer: Answer) => {
    expect(answer.records).toBeUndefined();
    expect(answer.entries).toBeUndefined();
    expect(typeof answer.error).toBe("string");
    return answer.error!;
  };

  it("answers with a message that lists what is valid", () => {
    expect(bad(why({}))).toContain('"component"');
    expect(bad(why(undefined))).toContain('"component"');
    expect(bad(why({ component: 7 }))).toContain('"component"');
    expect(bad(why({ component: "" }))).toContain('"component"');
    expect(bad(why("Card"))).toContain("object");
    expect(bad(why(null))).toContain("object");
    expect(bad(read({ text: 5 }))).toContain('"text"');
    const level = bad(read({ level: "warning" }));
    for (const name of ["info", "success", "warn", "error", "critical"]) expect(level).toContain(name);
    expect(bad(read({ level: "WARN" }))).toContain("critical");
    const point = bad(read({ point: "Dependencies" }));
    expect(point).toContain("dependencies");
    expect(point).toContain("errors");
    expect(bad(read({ query: "x" }))).toContain("point, level, text, limit");
  });

  it("takes a limit only as a whole number of at least 1", () => {
    logChanges("Card", { a: change(1, 2) });
    for (const limit of [0, -1, 2.5, NaN, Infinity, "5", null]) {
      expect(bad(why({ component: "Card", limit }))).toContain("whole number of at least 1");
      expect(bad(read({ limit }))).toContain("whole number of at least 1");
    }
    expect(why({ component: "Card", limit: 1 }).records).toHaveLength(1);
    expect(why({ component: "Card", limit: undefined }).records).toHaveLength(1);
  });

  it("never throws into the page", () => {
    vi.spyOn(getDebugsy(), "getLogs").mockImplementation(() => {
      throw new Error("log broke");
    });
    expect(bad(why({ component: "Card" }))).toContain("log broke");
    const trap = new Proxy({}, { ownKeys: () => { throw new Error("trap"); }, get: () => { throw new Error("trap"); } });
    expect(() => why(trap)).not.toThrow();
  });
});

describe("values", () => {
  const dataOf = (data: unknown) => {
    dsy.log("dependencies", "values", data);
    return read({ limit: 1 }).entries![0]!.data as Record<string, unknown>;
  };

  it("come out as plain data: no nodes, functions, cycles or class instances", () => {
    class Store {
      rows = [1];
    }
    const node = document.createElement("div");
    node.id = "app";
    node.className = "big wide";
    const loop: Record<string, unknown> = { n: 1 };
    loop.self = loop;
    const data = dataOf({
      node,
      loop,
      store: new Store(),
      run: function go() {},
      missing: undefined,
      nan: NaN,
      big: 12n,
      when: new Date(0),
      failed: new TypeError("bad"),
      map: new Map([["a", { x: 1 }]]),
      set: new Set([1, 2]),
      element: <b title="t">hi</b>,
    });
    expect(data).toEqual({
      node: "[DOM: div#app.big.wide]",
      loop: { n: 1, self: "[Circular]" },
      store: "[Store]",
      run: "[Function: go]",
      missing: "[undefined]",
      nan: "NaN",
      big: "12n",
      when: "1970-01-01T00:00:00.000Z",
      failed: "[TypeError: bad]",
      map: { "Map(1)": [["a", { x: 1 }]] },
      set: { "Set(2)": [1, 2] },
      element: { element: "<b>", props: { title: "t", children: "hi" } },
    });
  });

  it("runs no getter, and outlives a proxy that throws and keys that superjson refuses", () => {
    const getter = vi.fn(() => 1);
    const data = dataOf({
      lazy: Object.defineProperty({}, "value", { enumerable: true, get: getter }),
      trap: new Proxy({}, { ownKeys: () => { throw new Error("trap"); } }),
      constructor: "c",
      hasOwnProperty: 5,
      after: 1,
    });
    expect(getter).not.toHaveBeenCalled();
    expect(data.lazy).toEqual({ value: "[getter]" });
    expect(data.trap).toBe("[unreadable]");
    expect(data.after).toBe(1);
    expect(data["[constructor]"]).toBe("c");
    expect(data["[hasOwnProperty]"]).toBe(5);
  });

  it("run none of the app's code, whatever class they're of", () => {
    const ran = vi.fn((what: string) => what);
    class Failure extends Error {
      get message() {
        return ran("message");
      }
      get name() {
        return ran("name");
      }
      static get name() {
        return ran("static name");
      }
    }
    const odd = new TypeError("text");
    Object.defineProperty(odd, "message", { value: { toString: () => ran("toString") } });
    class Day extends Date {
      toISOString() {
        return ran("toISOString");
      }
      valueOf(): number {
        ran("valueOf");
        return 0;
      }
    }
    class Pattern extends RegExp {
      toString() {
        return ran("RegExp toString");
      }
      get source() {
        return ran("source");
      }
    }
    class Index extends Map<string, number> {
      get size() {
        ran("size");
        return 9;
      }
      entries() {
        ran("entries");
        return super.entries();
      }
    }
    class Bag extends Set<number> {
      get size() {
        ran("size");
        return 9;
      }
      values() {
        ran("values");
        return super.values();
      }
    }
    class Panel extends HTMLElement {
      get id() {
        return ran("id");
      }
      getAttribute(name: string) {
        return ran(name);
      }
    }
    customElements.define("x-panel", Panel);
    const index = new Index();
    Map.prototype.set.call(index, "a", 1);
    ran.mockClear();
    const data = dataOf({
      failure: new Failure("bad"),
      odd,
      day: new Day(0),
      never: new Date(NaN),
      pattern: new Pattern("a+"),
      plain: /a+/gi,
      index,
      bag: new Bag(),
      panel: document.createElement("x-panel"),
      made: class Made {
        static get name() {
          return ran("class name");
        }
      },
    });
    expect(ran.mock.calls).toEqual([]);
    expect(data).toMatchObject({
      odd: "[TypeError]",
      day: "1970-01-01T00:00:00.000Z",
      never: "[Invalid Date]",
      pattern: "[Pattern]",
      plain: "/a+/gi",
      index: { "Map(1)": [["a", 1]] },
      bag: { "Set(0)": [] },
      panel: "[DOM: x-panel]",
    });
    expect(JSON.stringify(data.failure)).toContain("bad");
  });

  it("name an aborted request, whose name and message are the browser's own getters", () => {
    expect(dataOf({ aborted: new DOMException("gone", "AbortError") }).aborted).toBe("[AbortError: gone]");
  });

  it("label an object with over 1,000 keys by its size, and list its keys once for a whole answer", () => {
    const listed = vi.fn();
    const keyed = (size: number) => Object.fromEntries(Array.from({ length: size }, (_, i) => [`k${i}`, i]));
    const watched = (size: number) =>
      new Proxy(keyed(size), {
        ownKeys: (target) => {
          listed();
          return Reflect.ownKeys(target);
        },
      });
    const index = watched(1001);
    logChanges("Table", { index: change(index, index) });
    logChanges("Table", { index: change(index, index) });
    const { records } = why({ component: "Table" });
    expect(records!.map((r) => r.changes.index!.to)).toEqual(["[1001 keys]", "[1001 keys]"]);
    expect(listed).toHaveBeenCalledTimes(1);
    expect((dataOf({ index: keyed(1000) }).index as object)).toHaveProperty("k0", 0);

    // Listing keys can't be stopped halfway: after so many, an answer opens no more objects
    logChanges("Big", { a: change(keyed(60_000), keyed(60_000)), b: change(watched(3), { c: 1 }) });
    listed.mockClear();
    const answer = why({ component: "Big" });
    const big = answer.records![0]!.changes;
    expect(big.a).toMatchObject({ from: "[60000 keys]", to: "[60000 keys]" });
    expect(big.b).toMatchObject({ from: "[object, not opened]", to: "[object, not opened]" });
    expect(listed).not.toHaveBeenCalled();
    expect(notes(answer)).toContain('"[object, not opened]"');
    expect(notes(answer)).toContain("over 100,000 keys");
  });

  it("say that objects were not opened only when one in the answer wasn't", () => {
    const huge = () => Object.fromEntries(Array.from({ length: 100_001 }, (_, i) => [`k${i}`, i]));
    dsy.log("dependencies", "older", { small: { a: 1 } });
    dsy.log("dependencies", "newer", huge());
    expect(notes(read({ limit: 1 }))).not.toContain("not opened");
    expect(notes(read({ text: "older" }))).not.toContain("not opened");
    const answer = read({ limit: 2 });
    expect(answer.entries!.map((e) => e.data)).toEqual(["[100001 keys]", "[object, not opened]"]);
    expect(notes(answer)).toContain('"[object, not opened]"');

    // The first entry that doesn't fit was read, but isn't in the answer. A text as long as the label holds its place.
    const index = huge();
    const fill = (unopened?: number) => {
      dsy.clearLogs();
      for (let i = 99; i > 0; i--) dsy.log("dependencies", "m".repeat(900), i === unopened ? { a: 1 } : "x".repeat(20));
      dsy.log("dependencies", "newest", index);
      return read({ limit: 200 });
    };
    const shown = fill().entries!.length;
    expect(shown).toBeLessThan(99);
    expect(notes(fill(1))).toContain("not opened");
    const cut = fill(shown);
    expect(cut.entries).toHaveLength(shown);
    expect(notes(cut)).not.toContain("not opened");
  });

  it("are cut by depth and by size, and say where", () => {
    let deep: unknown = "bottom";
    for (let i = 0; i < 20; i++) deep = { in: deep };
    expect(JSON.stringify(dataOf({ deep }))).toContain("[depth limit]");
    const list = dataOf({ list: Array.from({ length: 1000 }, (_, i) => i) }).list as unknown[];
    expect(list.slice(0, 3)).toEqual([0, 1, 2]);
    expect(list.at(-1)).toMatch(/^… 9\d\d more$/);
    const text = dataOf({ text: "x".repeat(10_000) }).text as string;
    expect(text).toMatch(/x… \d+ more characters$/);
  });

  it("show every field of a long list's first rows, and label what there was no room to open", () => {
    const rows = Array.from({ length: 5000 }, (_, id) => ({ id, name: `row ${id}`, tags: ["a", "b"], size: { w: 1, h: 2 } }));
    logChanges("Table", { rows: change(rows, [...rows]) });
    const shown = why({ component: "Table" }).records![0]!.changes.rows!.from as unknown[];
    expect(shown.length).toBeGreaterThan(5);
    for (const [id, row] of shown.slice(0, 3).entries()) {
      expect(row).toEqual({ id, name: `row ${id}`, tags: "[2 items]", size: "[2 keys]" });
    }
    expect(shown.at(-1)).toBe(`… ${5000 - (shown.length - 1)} more`);
    expect(JSON.stringify(shown)).not.toContain('{"…"');
    // A short list has the room
    logChanges("Table", { rows: change(rows.slice(0, 3), []) });
    expect(why({ component: "Table" }).records![0]!.changes.rows!.from).toEqual(rows.slice(0, 3));
  });

  it("leave the log and the settings as they were", () => {
    const data = { items: [{ id: 1, run: () => {} }], at: new Date(0) };
    const items = data.items;
    dsy.log("dependencies", "kept", data, "info", ["own"]);
    logChanges("Card", { a: change(items, items) });
    const before = getDebugsy().getLogs().map((entry) => ({ ...entry }));
    const settings = JSON.stringify([dsy.deps, getDebugsy().getDepsSettings(), [...getDebugsy().getDebugState().enabled]]);
    read().entries!.at(-1)!.tags!.push("changed by the reader");
    read({ point: "react", text: "q" });
    why({ component: "Card" });
    why({ component: "None" });
    status();
    expect(getDebugsy().getLogs()).toEqual(before);
    expect(getDebugsy().getLogs()[0]!.tags).toEqual(["own"]);
    expect(getDebugsy().getLogs()[0]!.data).toBe(data);
    expect(data.items).toBe(items);
    expect(typeof data.items[0]!.run).toBe("function");
    expect(JSON.stringify([dsy.deps, getDebugsy().getDepsSettings(), [...getDebugsy().getDebugState().enabled]])).toBe(settings);
  });
});
