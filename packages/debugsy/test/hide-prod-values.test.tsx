import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { initializationPhase } from "../src/debugsy-deps/logic/change-tracking";
import { useWhyDidYouUpdate } from "../src/debugsy-deps/use-deps";
import type { DebugLogEntry, DepsLogLevel } from "../src/debugsy-space/debugsy-constants";
import { getDebugsy } from "../src/debugsy-space/debugsy-space";
import {
  depsSettingsControls,
  getGlobalDebugState,
} from "../src/debugsy-space/debugsy-space-settings";
import { ChangeExpansionContent } from "../src/ui/ui-blocks/log-entry/formatters/change-formatter";

/**
 * In a production build (`isDevelopment()` false) no line `useWhyDidYouUpdate` writes holds a value passed to it:
 * not in the stored log (the panel reads it), not in what the console printer is given. Development is as before.
 * The tests stub `NODE_ENV`: `isDevelopment()` reads `process.env.NODE_ENV` at each call.
 */
(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let nameCounter = 0;
const uniqueName = () => `Hide${++nameCounter}`;

function Watched(props: { name: string; deps: Record<string, unknown> }) {
  useWhyDidYouUpdate(props.name, props.deps);
  return null;
}

/**
 * Every string a value holds, at any depth, as one text: own keys and values, Map keys and values, Set members,
 * array items, a function's source, and bigint and symbol as strings.
 */
function everything(value: unknown, seen = new Set<unknown>()): string {
  if (typeof value === "function") return `function ${Function.prototype.toString.call(value)}`;
  if (typeof value !== "object" || value === null) return String(value);
  if (seen.has(value)) return "";
  seen.add(value);
  const parts: string[] = [];
  if (value instanceof Map) {
    for (const [k, v] of value) parts.push(everything(k, seen), everything(v, seen));
  } else if (value instanceof Set) {
    for (const v of value) parts.push(everything(v, seen));
  } else {
    for (const key of Object.keys(value)) {
      parts.push(key, everything((value as Record<string, unknown>)[key], seen));
    }
  }
  return parts.join(" ");
}

const STRING_MARK = "__DSY_MARK_7f3a__";
const KEY_MARK = "__DSY_KEY_7f3a__";

/** One render's props: a string, a number, a bigint, a symbol, a function, a React element, and the marker at depth 3 in an object, an array and a Map */
function propsOf(i: number): Record<string, unknown> {
  return {
    node: createElement("div", { title: `${STRING_MARK}${i}` }, `${STRING_MARK}${i}`),
    label: `${STRING_MARK}${i}`,
    count: Number(`987654321${i}`),
    big: BigInt(`987654321987${i}`),
    tag: Symbol(`${STRING_MARK}${i}`),
    options: { apiKey: `sk-${STRING_MARK}${i}`, nested: { deep: { token: `${STRING_MARK}${i}`, [`${KEY_MARK}${i}`]: 1 } } },
    list: [[[`${STRING_MARK}${i}`]]],
    table: new Map<string, unknown>([[`${KEY_MARK}${i}`, { a: { b: `${STRING_MARK}${i}` } }]]),
    members: new Set([`${STRING_MARK}${i}`]),
    onSelect: () => `${STRING_MARK}${i}`,
  };
}
const MARKERS = [/__DSY_MARK_7f3a__/, /987654321/, /__DSY_KEY_7f3a__/, /apiKey/, /token/, /deep/];

const LEVELS: DepsLogLevel[] = ["silent", "quiet", "normal", "verbose", "debug"];

const consoleCalls: unknown[][] = [];

/** Three renders of the same component, each changing every prop */
function runChanging(level: DepsLogLevel) {
  depsSettingsControls.setLevel(level);
  getGlobalDebugState().logs = [];
  consoleCalls.length = 0;
  const name = uniqueName();
  const root = createRoot(document.createElement("div"));
  for (let i = 0; i < 3; i++) {
    act(() => root.render(<Watched name={name} deps={propsOf(i)} />));
    vi.setSystemTime(Date.now() + 200);
  }
  act(() => root.unmount());
  const logs = getGlobalDebugState().logs.filter((l) => l.point === "dependencies");
  return { name, logs, console: consoleCalls.map((args) => everything(args)).join("\n") };
}

const serialised = (logs: DebugLogEntry[]) =>
  logs.map((l) => `${l.message}\n${JSON.stringify(l.data, (_k, v) => (typeof v === "bigint" || typeof v === "symbol" ? String(v) : v))}\n${everything(l.data)}`).join("\n");

/** What the panel's diff view shows of a logged record: each changed prop and the values beside it */
function diffViewProps(entry: DebugLogEntry) {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <ChangeExpansionContent
        log={{ id: 1, timestamp: "12:00", point: "dependencies", message: entry.message, data: entry.data }}
      />,
    ),
  );
  const props = [...container.querySelectorAll(".dbg-diff-prop")].map((prop) => ({
    name: prop.querySelector(".dbg-diff-propname")?.textContent,
    values: [...prop.querySelectorAll(".dbg-diff-value")].map((v) => v.textContent),
  }));
  act(() => root.unmount());
  return props;
}

beforeAll(() => {
  getDebugsy().setConsoleEnabled(true);
});
afterAll(() => {
  getDebugsy().setConsoleEnabled(false);
});

beforeEach(() => {
  getDebugsy().enable("dependencies");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
  initializationPhase.isActive = false;
  const record = (...args: unknown[]) => void consoleCalls.push(args);
  vi.spyOn(console, "log").mockImplementation(record);
  vi.spyOn(console, "error").mockImplementation(record);
  vi.spyOn(console, "warn").mockImplementation(record);
  vi.spyOn(console, "info").mockImplementation(record);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (initializationPhase.endTimeout) {
    clearTimeout(initializationPhase.endTimeout);
    initializationPhase.endTimeout = null;
  }
  initializationPhase.isActive = true;
  depsSettingsControls.setLevel("normal");
  getDebugsy().disable("dependencies");
  getGlobalDebugState().logs = [];
  vi.useRealTimers();
});

describe("in a production build", () => {
  beforeEach(() => vi.stubEnv("NODE_ENV", "production"));

  it.each(LEVELS)("level %s: no value is in the log or the console", (level) => {
    const { logs, console: printed } = runChanging(level);
    if (level !== "silent") {
      expect(logs.length).toBeGreaterThan(0);
      expect(printed.length).toBeGreaterThan(0);
    }
    for (const marker of MARKERS) {
      expect(serialised(logs)).not.toMatch(marker);
      expect(printed).not.toMatch(marker);
    }
  });

  it("names the changed props, their verdicts and tracking; from and to are labels", () => {
    const { name, logs } = runChanging("normal");
    const summaries = logs.filter((l) => (l.tags ?? []).includes("dep-change"));
    expect(summaries).toHaveLength(2);
    expect(summaries[0]?.data).toMatchObject({
      component: name,
      renders: 1,
      changes: {
        count: { from: "‹number›", to: "‹number›", verdict: "different", tracking: { count: 1, changeType: "primitive" } },
        label: { from: "‹string›", to: "‹string›", verdict: "different" },
        big: { from: "‹bigint›", to: "‹bigint›", verdict: "different" },
        tag: { from: "‹symbol›", to: "‹symbol›", verdict: "different" },
        options: { from: "‹object›", to: "‹object›", verdict: "different", tracking: { changeType: "object" } },
        list: { from: "‹array of 1›", to: "‹array of 1›", verdict: "different" },
        table: { from: "‹map›", to: "‹map›", verdict: "different" },
        members: { from: "‹set›", to: "‹set›", verdict: "different" },
        node: { from: "‹element›", to: "‹element›", verdict: "different" },
        onSelect: { verdict: "different", tracking: { changeType: "function" } },
      },
    });
    // The lines about one key still name it, with its count
    expect(logs.some((l) => l.message.includes(`[${name}] options: object changed (#1)`))).toBe(true);
    // A nested change has no line or path of its own: one line per top-level prop
    expect(logs.filter((l) => (l.tags ?? []).includes("obj-recreation"))).toHaveLength(2 * 5);
  });

  it("a number going 1 to 2 is named as different, and is never logged as 1 or 2", () => {
    depsSettingsControls.setLevel("verbose");
    const name = uniqueName();
    const root = createRoot(document.createElement("div"));
    for (const count of [1, 2]) {
      act(() => root.render(<Watched name={name} deps={{ count }} />));
    }
    act(() => root.unmount());
    const logs = getGlobalDebugState().logs.filter((l) => l.point === "dependencies");
    const summary = logs.find((l) => (l.tags ?? []).includes("dep-change"));
    expect(summary?.data).toMatchObject({ changes: { count: { from: "‹number›", to: "‹number›", verdict: "different" } } });
    const prim = logs.find((l) => (l.tags ?? []).includes("prim-change"));
    expect(prim?.data).toEqual({ from: "‹number›", to: "‹number›" });
    expect(prim?.message).toContain("count: number → number");
  });

  it("the hook's return value and the callback payload are the same as in development", () => {
    const run = () => {
      const seen: unknown[] = [];
      const name = uniqueName();
      function Probe(props: { deps: Record<string, unknown> }) {
        seen.push(useWhyDidYouUpdate(name, props.deps, (info) => seen.push({ callback: info })));
        return null;
      }
      const root = createRoot(document.createElement("div"));
      for (let i = 0; i < 4; i++) {
        act(() => root.render(<Probe deps={propsOf(i)} />));
        vi.setSystemTime(Date.now() + 200);
      }
      act(() => root.unmount());
      return JSON.stringify(seen);
    };
    const inProduction = run();
    vi.unstubAllEnvs();
    const inDevelopment = run();
    expect(inProduction).toContain("changeTypes");
    expect(inProduction).toBe(inDevelopment);
  });

  it("the panel's diff view shows each changed prop with its labels", () => {
    const { logs } = runChanging("normal");
    const summary = logs.find((l) => (l.tags ?? []).includes("dep-change"))!;
    const props = diffViewProps(summary);
    expect(props).toContainEqual({ name: "options", values: ["‹object›", "‹object›"] });
    expect(props).toContainEqual({ name: "count", values: ["‹number›", "‹number›"] });
    expect(props).toHaveLength(Object.keys(propsOf(0)).length);
  });

  it("what the app logs itself is untouched", () => {
    getDebugsy().log("dependencies", "app line", { secret: "sk-APP-OWN" });
    const entry = getGlobalDebugState().logs.find((l) => l.message === "app line");
    expect(entry?.data).toEqual({ secret: "sk-APP-OWN" });
  });
});

describe.each([
  ["NODE_ENV staging", "staging"],
  ["NODE_ENV unset", undefined],
])("with %s", (_name, env) => {
  beforeEach(() => vi.stubEnv("NODE_ENV", env));

  it("no value is in the log or the console", () => {
    const { logs, console: printed } = runChanging("debug");
    expect(logs.length).toBeGreaterThan(0);
    expect(printed.length).toBeGreaterThan(0);
    for (const marker of MARKERS) {
      expect(serialised(logs)).not.toMatch(marker);
      expect(printed).not.toMatch(marker);
    }
  });

  it("the panel's diff view shows the labels", () => {
    const { logs } = runChanging("normal");
    const summary = logs.find((l) => (l.tags ?? []).includes("dep-change"))!;
    expect(diffViewProps(summary)).toContainEqual({ name: "options", values: ["‹object›", "‹object›"] });
  });
});

describe("in development", () => {
  it.each(["normal", "verbose", "debug"] as const)("level %s: the values are logged as before", (level) => {
    const { logs, console: printed } = runChanging(level);
    expect(serialised(logs)).toMatch(/sk-__DSY_MARK_7f3a__1/);
    expect(serialised(logs)).toMatch(/__DSY_MARK_7f3a__0/);
    expect(serialised(logs)).toMatch(/__DSY_MARK_7f3a__1/);
    expect(printed).toMatch(/sk-__DSY_MARK_7f3a__1/);
    expect(serialised(logs)).toMatch(/__DSY_KEY_7f3a__1/);
    expect(serialised(logs)).toMatch(/987654321/);
  });
});
