import { act, Component, useLayoutEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  captureReactWarnings,
  formatConsoleArgs,
  isCapturingReactWarnings,
  parseReactWarning,
} from "../src/debugsy-react/react-capture";
import type { DebugLogEntry } from "../src/debugsy-space/debugsy-constants";
import { getDebugsy } from "../src/debugsy-space/debugsy-space";

/**
 * React warning capture: React's render warnings (console.error) and thrown render errors (window error event
 * or an error boundary's console.error) become one `react` entry per kind and names, with a count for repeats;
 * other uncaught errors and unhandled rejections go to `errors`. The console still gets every call, first and
 * with the same arguments. The strings are React 19.3.1's (react-dom-client.development.js).
 */
const CAPTURE_KEY = Symbol.for("@n-uf/debugsy/react-capture");
const nodeEnv = process.env.NODE_ENV;
const realError = console.error;
const realWarn = console.warn;
const act$ = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

const UPDATE_FORMAT =
  "Cannot update a component (`%s`) while rendering a different component (`%s`). To locate the bad setState() call inside `%s`, follow the stack trace as described in https://react.dev/link/setstate-in-render";
const MAX_DEPTH_EFFECT =
  "Maximum update depth exceeded. This can happen when a component calls setState inside useEffect, but useEffect either doesn't have a dependency array, or one of the dependencies changes on every render.";
const TOO_MANY = "Too many re-renders. React limits the number of renders to prevent an infinite loop.";

/** The page's console, as debugsy finds it before wrapping */
type ConsoleMock = ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
let pageError: ConsoleMock;
let pageWarn: ConsoleMock;
let container: HTMLDivElement;
let root: Root;

function entries(point: string): DebugLogEntry[] {
  return getDebugsy()
    .getLogs()
    .filter((entry) => entry.point === point);
}

/** Recording waits a microtask (out of React's render) */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function named<P extends object>(name: string, fn: (props: P) => ReactNode) {
  Object.defineProperty(fn, "name", { value: name });
  return fn;
}

beforeEach(() => {
  act$.IS_REACT_ACT_ENVIRONMENT = true;
  pageError = vi.fn<(...args: unknown[]) => void>();
  pageWarn = vi.fn<(...args: unknown[]) => void>();
  console.error = pageError;
  console.warn = pageWarn;
  vi.spyOn(console, "log").mockImplementation(() => {});
  getDebugsy().setConsoleEnabled(false);
  getDebugsy().clearLogs();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act$.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    act(() => root.unmount());
  } catch {
    // a root that threw
  }
  container.remove();
  captureReactWarnings(false);
  delete (globalThis as Record<symbol, unknown>)[CAPTURE_KEY];
  console.error = realError;
  console.warn = realWarn;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (nodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = nodeEnv;
});

describe("reading React's messages", () => {
  it("fills console format arguments before parsing", () => {
    expect(formatConsoleArgs([UPDATE_FORMAT, "Parent", "Child", "Child"])).toContain(
      "Cannot update a component (`Parent`) while rendering a different component (`Child`)"
    );
    expect(formatConsoleArgs(["%c styled %s %d%%", "color:red", "x", 4.7])).toBe(" styled x 4%");
    // Objects are never serialised: their getters and toJSON don't run
    const toJSON = vi.fn(() => "x");
    expect(formatConsoleArgs(["a", 1, { b: 2, toJSON }])).toBe("a 1 [object Object]");
    expect(toJSON).not.toHaveBeenCalled();
  });

  it("recognises the three warnings, with the names they carry", () => {
    expect(parseReactWarning(formatConsoleArgs([UPDATE_FORMAT, "Parent", "Child", "Child"]))).toMatchObject({
      kind: "update-while-rendering",
      updated: "Parent",
      component: "Child",
    });
    expect(parseReactWarning(TOO_MANY)?.kind).toBe("too-many-re-renders");
    expect(parseReactWarning(MAX_DEPTH_EFFECT)?.kind).toBe("max-update-depth");
    expect(parseReactWarning("Warning: Each child in a list should have a unique key")).toBeNull();
  });
});

describe("captureReactWarnings", () => {
  it("captures 'Cannot update a component while rendering a different component' from React, with both names", async () => {
    captureReactWarnings(true);
    const Parent = named("Parent1", () => {
      const [, setValue] = useState(0);
      return <Child1 onRender={() => setValue((v) => v + 1)} />;
    });
    let once = false;
    const Child1 = named("Child1", (props: { onRender: () => void }) => {
      if (!once) {
        once = true;
        props.onRender(); // setState on the parent while the child renders
      }
      return null;
    });
    act(() => root.render(<Parent />));
    await settle();

    // The console got React's call as React made it
    const call = pageError.mock.calls.find((args) => args[0] === UPDATE_FORMAT);
    expect(call).toEqual([UPDATE_FORMAT, "Parent1", "Child1", "Child1"]);

    const [entry] = entries("react");
    expect(entry).toMatchObject({
      message: "Cannot update Parent1 while rendering Child1",
      level: "warn",
      tags: ["update-while-rendering"],
      data: { kind: "update-while-rendering", updated: "Parent1", component: "Child1", count: 1 },
    });
  });

  it("captures 'Too many re-renders' thrown with no error boundary, named, and counts it once across routes", async () => {
    captureReactWarnings(true);
    const Looper = named("Looper", () => {
      const [n, setN] = useState(0);
      setN(n + 1); // every render
      return null;
    });
    // Outside act, so the error reaches the root's onUncaughtError: React's reportGlobalError dispatches a window
    // error event (happy-dom has no reportError), then console.error(error) since nothing cancelled it, then
    // console.warn("An error occurred in the <Looper> component.")
    act$.IS_REACT_ACT_ENVIRONMENT = false;
    const onWindowError = (event: ErrorEvent) => event.preventDefault?.();
    window.addEventListener("error", onWindowError);
    try {
      flushSync(() => root.render(<Looper />));
    } catch {
      // some React builds rethrow from flushSync
    }
    window.removeEventListener("error", onWindowError);
    await settle();

    const found = entries("react");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      message: "Too many re-renders in Looper",
      level: "error",
      data: { kind: "too-many-re-renders", component: "Looper", count: 1 },
    });
    expect(entries("errors")).toHaveLength(0); // React's own errors go to the react point only
  });

  it("captures 'Maximum update depth exceeded' thrown under an error boundary, with the component's name", async () => {
    captureReactWarnings(true);
    class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? null : this.props.children;
      }
    }
    const Deep = named("Deep", () => {
      const [n, setN] = useState(0);
      useLayoutEffect(() => setN(n + 1)); // every commit
      return null;
    });
    act(() =>
      root.render(
        <Boundary>
          <Deep />
        </Boundary>
      )
    );
    await settle();

    // onCaughtError's report reached the console unchanged: the %o format, the error itself, the note
    const report = pageError.mock.calls.find((args) => typeof args[0] === "string" && args[0].startsWith("%o"));
    expect(report?.[1]).toBeInstanceOf(Error);
    expect((report?.[1] as Error).message).toMatch(/^Maximum update depth exceeded/);

    expect(entries("react")).toEqual([
      expect.objectContaining({
        message: "Maximum update depth exceeded in Deep",
        data: expect.objectContaining({ kind: "max-update-depth", component: "Deep", route: "error boundary" }),
      }),
    ]);
  });

  it("groups repeats of one kind and names into one entry with a count", async () => {
    captureReactWarnings(true);
    console.error(MAX_DEPTH_EFFECT);
    console.error(MAX_DEPTH_EFFECT);
    console.error(MAX_DEPTH_EFFECT);
    console.error(UPDATE_FORMAT, "A", "B", "B");
    console.error(UPDATE_FORMAT, "A", "C", "C"); // other names: its own entry
    await settle();

    const found = entries("react");
    expect(found.map((entry) => entry.message).sort()).toEqual([
      "Cannot update A while rendering B",
      "Cannot update A while rendering C",
      "Maximum update depth exceeded (×3)",
    ]);
    const depth = found.find((entry) => entry.message.startsWith("Maximum"));
    expect((depth?.data as { count: number }).count).toBe(3);
  });

  it("calls the original console first, with identical arguments and receiver, and never swallows", async () => {
    captureReactWarnings(true);
    const payload = { a: 1 };
    let entriesAtCall = -1;
    pageError.mockImplementation(function (this: unknown) {
      entriesAtCall = entries("react").length;
      expect(this).toBe(console);
    });
    console.error(UPDATE_FORMAT, "P", "Q", "Q", payload);
    expect(pageError).toHaveBeenCalledTimes(1);
    expect(pageError.mock.calls[0]).toEqual([UPDATE_FORMAT, "P", "Q", "Q", payload]);
    expect(pageError.mock.calls[0]![4]).toBe(payload);
    expect(entriesAtCall).toBe(0); // the console printed before anything was recorded

    console.warn("plain", 1);
    expect(pageWarn).toHaveBeenCalledWith("plain", 1);

    // An original that throws still throws
    pageError.mockImplementation(() => {
      throw new Error("console failed");
    });
    expect(() => console.error("x")).toThrow("console failed");
  });

  it("doesn't capture debugsy's own console echo of an entry, and doesn't loop", async () => {
    getDebugsy().setConsoleEnabled(true);
    captureReactWarnings(true);
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("echoed"), message: "echoed" }));
    await settle();
    await settle();
    // debugsy echoed its entry through the (wrapped) console.error, once
    const echoes = pageError.mock.calls.filter((args) => String(args[0]).includes("[errors]"));
    expect(echoes).toHaveLength(1);
    expect(entries("errors")).toHaveLength(1);
    expect((entries("errors")[0]!.data as { count: number }).count).toBe(1);
  });

  it("doesn't read console calls that can't be React's", () => {
    captureReactWarnings(true);
    const big = { toJSON: vi.fn(() => ({})) };
    console.error("app failed to save", big);
    console.warn("deprecated", big);
    expect(big.toJSON).not.toHaveBeenCalled();
    expect(pageError).toHaveBeenCalledWith("app failed to save", big);
  });

  it("doesn't count a repeat while its point is off, and starts a new entry after a clear", async () => {
    captureReactWarnings(true);
    console.error(MAX_DEPTH_EFFECT);
    await settle();
    getDebugsy().disable("react");
    console.error(MAX_DEPTH_EFFECT);
    await settle();
    getDebugsy().enable("react");
    expect((entries("react")[0]!.data as { count: number }).count).toBe(1);

    getDebugsy().clearLogs();
    console.error(MAX_DEPTH_EFFECT);
    await settle();
    expect(entries("react")).toHaveLength(1);
    expect(entries("react")[0]!.message).toBe("Maximum update depth exceeded");
  });

  it("keeps a repeated entry newest, after entries logged in between", async () => {
    captureReactWarnings(true);
    console.error(MAX_DEPTH_EFFECT);
    console.error(UPDATE_FORMAT, "A", "B", "B");
    await settle();
    console.error(MAX_DEPTH_EFFECT);
    await settle();
    expect(entries("react").map((entry) => entry.message)).toEqual([
      "Cannot update A while rendering B",
      "Maximum update depth exceeded (×2)",
    ]);
  });

  it("wraps again when something put the original console back", async () => {
    captureReactWarnings(true);
    console.error = pageError; // a devtool or test helper restoring "its" original
    captureReactWarnings(true);
    expect(console.error).not.toBe(pageError);
    console.error(MAX_DEPTH_EFFECT);
    await settle();
    expect(pageError).toHaveBeenCalledTimes(1);
    expect(entries("react")).toHaveLength(1);
  });

  it("leaves a point the user switched off alone when capture goes off and on again", () => {
    captureReactWarnings(true);
    getDebugsy().disable("react");
    captureReactWarnings(false);
    captureReactWarnings(true);
    expect(getDebugsy().isEnabled("react")).toBe(false);
    getDebugsy().enable("react");
  });

  it("turns the react and errors points on, so entries show without a click", () => {
    getDebugsy().disable("react");
    getDebugsy().disable("errors");
    captureReactWarnings(true);
    expect(getDebugsy().isEnabled("react")).toBe(true);
    expect(getDebugsy().isEnabled("errors")).toBe(true);
  });

  it("logs uncaught errors and unhandled rejections to errors, grouped", async () => {
    captureReactWarnings(true);
    const fire = (error: Error) =>
      window.dispatchEvent(new ErrorEvent("error", { error, message: error.message, filename: "app.js", lineno: 3, colno: 7 }));
    fire(new Error("boom"));
    fire(new Error("boom"));
    const rejection = new Event("unhandledrejection") as PromiseRejectionEvent;
    Object.defineProperty(rejection, "reason", { value: new Error("nope") });
    window.dispatchEvent(rejection);
    await settle();

    const found = entries("errors");
    expect(found.map((entry) => entry.message).sort()).toEqual([
      "Uncaught Error: boom (×2)",
      "Unhandled rejection: nope",
    ]);
    expect(found.find((entry) => entry.message.startsWith("Uncaught"))?.data).toMatchObject({
      where: "app.js:3:7",
      count: 2,
    });
  });

  it("counts one error object once, whether the window or the console saw it first", async () => {
    captureReactWarnings(true);
    const error = new Error("twice");
    window.dispatchEvent(new ErrorEvent("error", { error, message: error.message }));
    window.dispatchEvent(new ErrorEvent("error", { error, message: error.message }));
    await settle();
    expect(entries("errors")).toHaveLength(1);
    expect((entries("errors")[0]!.data as { count: number }).count).toBe(1);
  });

  it("captureReactWarnings(false) restores the console and removes the listeners", async () => {
    captureReactWarnings(true);
    expect(console.error).not.toBe(pageError);
    captureReactWarnings(false);
    expect(console.error).toBe(pageError);
    expect(console.warn).toBe(pageWarn);
    expect(isCapturingReactWarnings()).toBe(false);

    console.error(MAX_DEPTH_EFFECT);
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("after"), message: "after" }));
    await settle();
    expect(entries("react")).toHaveLength(0);
    expect(entries("errors")).toHaveLength(0);
  });

  it("leaves a wrapper someone added since in place, passing through", async () => {
    captureReactWarnings(true);
    const ours = console.error;
    const theirs = vi.fn((...args: unknown[]) => ours(...args));
    console.error = theirs;
    captureReactWarnings(false);
    expect(console.error).toBe(theirs);
    console.error(MAX_DEPTH_EFFECT);
    expect(pageError).toHaveBeenCalledWith(MAX_DEPTH_EFFECT);
    await settle();
    expect(entries("react")).toHaveLength(0);

    // On again: still one wrapper of ours in the chain
    captureReactWarnings(true);
    console.error(MAX_DEPTH_EFFECT);
    await settle();
    expect(pageError).toHaveBeenCalledTimes(2);
    expect(entries("react")).toHaveLength(1);
  });

  it("installs once across repeated calls, HMR and a second copy of debugsy", async () => {
    captureReactWarnings(true);
    const wrapped = console.error;
    captureReactWarnings(true);
    vi.resetModules();
    const copy = await import("../src/debugsy-react/react-capture");
    copy.captureReactWarnings(true);
    expect(console.error).toBe(wrapped);

    console.error(MAX_DEPTH_EFFECT);
    await settle();
    expect(pageError).toHaveBeenCalledTimes(1);
    expect(entries("react")).toHaveLength(1);
    expect((entries("react")[0]!.data as { count: number }).count).toBe(1);

    copy.captureReactWarnings(false);
    expect(console.error).toBe(pageError);
  });

  it("<DebugsyLook captureReactWarnings /> captures while the panel is mounted", async () => {
    const { DebugsyLook } = await import("../src/debugsy-look");
    act(() => root.render(<DebugsyLook captureReactWarnings />));
    expect(isCapturingReactWarnings()).toBe(true);
    act(() => root.render(null));
    expect(isCapturingReactWarnings()).toBe(false);
    expect(console.error).toBe(pageError);
  });

  it("does nothing in a production build", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const prod = await import("../src/debugsy-react/react-capture");
    const listen = vi.spyOn(window, "addEventListener");
    prod.captureReactWarnings(true);
    expect(listen).not.toHaveBeenCalled();
    expect(console.error).toBe(pageError);
    expect(console.warn).toBe(pageWarn);
    expect(prod.isCapturingReactWarnings()).toBe(false);
  });
});
