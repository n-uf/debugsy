import { act, Component, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as ownerStack from "../src/debugsy-react/owner-stack";
import { captureReactWarnings } from "../src/debugsy-react/react-capture";
import type { DebugLogEntry } from "../src/debugsy-space/debugsy-constants";
import { getDebugsy } from "../src/debugsy-space/debugsy-space";

/**
 * Captured warnings carry React's owner stack (`captureOwnerStack`, React 19.1+ in development): which component
 * created the one that failed. React only has it while it reports, so it is read inside the console call or the
 * error event.
 */
const CAPTURE_KEY = Symbol.for("@n-uf/debugsy/react-capture");
const realError = console.error;
const realWarn = console.warn;
const act$ = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

const UPDATE_FORMAT =
  "Cannot update a component (`%s`) while rendering a different component (`%s`). To locate the bad setState() call inside `%s`, follow the stack trace as described in https://react.dev/link/setstate-in-render";
const MAX_DEPTH =
  "Maximum update depth exceeded. This can happen when a component calls setState inside useEffect, but useEffect either doesn't have a dependency array, or one of the dependencies changes on every render.";
const UNCAUGHT_NOTE = "%s\n\n%s\n";

let pageError: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
let container: HTMLDivElement;
let root: Root;

const entries = (point: string): DebugLogEntry[] => getDebugsy().getLogs().filter((e) => e.point === point);
const dataOf = (entry: DebugLogEntry | undefined) => entry?.data as Record<string, unknown>;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The stacks React would have for the next reports, in order; none left: null, as outside React */
function stacks(...values: Array<string | undefined>) {
  return vi.spyOn(ownerStack, "readOwnerStack").mockImplementation(() => values.shift());
}

beforeEach(() => {
  act$.IS_REACT_ACT_ENVIRONMENT = true;
  pageError = vi.fn<(...args: unknown[]) => void>();
  console.error = pageError;
  console.warn = vi.fn<(...args: unknown[]) => void>();
  vi.spyOn(console, "log").mockImplementation(() => {});
  getDebugsy().setConsoleEnabled(false);
  getDebugsy().clearLogs();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  captureReactWarnings(true);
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
  vi.doUnmock("react");
  vi.resetModules();
});

describe("with the real React", () => {
  it("names the owner on a warning, and leaves the console call as it was", async () => {
    let once = false;
    function StackChild(props: { onRender: () => void }) {
      if (!once) {
        once = true;
        props.onRender();
      }
      return null;
    }
    function StackParent() {
      const [, setValue] = useState(0);
      return <StackChild onRender={() => setValue((v) => v + 1)} />;
    }
    act(() => root.render(<StackParent />));
    await settle();

    expect(dataOf(entries("react")[0]).ownerStack).toMatch(/StackParent/);
    expect(pageError.mock.calls.find((args) => args[0] === UPDATE_FORMAT)).toEqual([
      UPDATE_FORMAT,
      "StackParent",
      "StackChild",
      "StackChild",
    ]);
  });

  it("names the owner on an error thrown under an error boundary", async () => {
    class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? null : this.props.children;
      }
    }
    function Looping() {
      const [n, setN] = useState(0);
      setN(n + 1);
      return null;
    }
    function LoopOwner() {
      return <Looping />;
    }
    act(() =>
      root.render(
        <Boundary>
          <LoopOwner />
        </Boundary>
      )
    );
    await settle();
    expect(entries("react")).toHaveLength(1);
    expect(dataOf(entries("react")[0])).toMatchObject({ component: "Looping" });
    expect(dataOf(entries("react")[0]).ownerStack).toMatch(/LoopOwner/);
  });

  it("names the owner on an uncaught error that isn't React's own", async () => {
    function Failing(): ReactNode {
      throw new Error("app broke");
    }
    function FailOwner() {
      return <Failing />;
    }
    act$.IS_REACT_ACT_ENVIRONMENT = false;
    const onWindowError = (event: ErrorEvent) => event.preventDefault?.();
    window.addEventListener("error", onWindowError);
    try {
      flushSync(() => root.render(<FailOwner />));
    } catch {
      // some React builds rethrow from flushSync
    }
    window.removeEventListener("error", onWindowError);
    await settle();
    expect(entries("errors")[0]!.message).toBe("Uncaught Error: app broke");
    expect(dataOf(entries("errors")[0]).ownerStack).toMatch(/FailOwner/);
  });
});

describe("when React has no stack", () => {
  it("adds no field and no note", async () => {
    console.error(MAX_DEPTH); // outside React: captureOwnerStack() is null
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("plain"), message: "plain" }));
    await settle();
    expect(dataOf(entries("react")[0])).not.toHaveProperty("ownerStack");
    expect(dataOf(entries("errors")[0])).not.toHaveProperty("ownerStack");
    expect(entries("react")[0]!.message).toBe("Maximum update depth exceeded");
  });

  it.each([
    ["no captureOwnerStack (React before 19.1, production)", undefined, undefined],
    ["null", () => null, undefined],
    ["an empty text", () => "", undefined],
    ["a throw", () => { throw new Error("no"); }, undefined],
    ["a text", () => "\n    at Owner", "\n    at Owner"],
  ])("reads %s", async (_, capture, expected) => {
    vi.resetModules();
    vi.doMock("react", () => ({ default: {}, ...(capture ? { captureOwnerStack: capture } : {}) }));
    const { readOwnerStack } = await import("../src/debugsy-react/owner-stack");
    expect(readOwnerStack()).toBe(expected);
  });
});

describe("reading and keeping it", () => {
  it("reads it inside the console call, not later", () => {
    const read = stacks("at Owner");
    console.error(MAX_DEPTH);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("doesn't ask React for calls that aren't its warnings", () => {
    const read = stacks();
    console.error("app failed to save");
    console.warn("An error occurred in the <X> component.");
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps the first stack any occurrence got", async () => {
    stacks(undefined, "at First", undefined, "at Second");
    for (let i = 0; i < 4; i++) {
      console.error(MAX_DEPTH);
      await settle();
      expect(dataOf(entries("react")[0]).ownerStack).toBe(i === 0 ? undefined : "at First");
    }
    expect(entries("react")).toHaveLength(1);
    expect(entries("react")[0]!.message).toBe("Maximum update depth exceeded (×4)");
  });

  it("gives a thrown error the stack of whichever report has one first", async () => {
    const thrown = () => new Error("Too many re-renders. React limits the number of renders to prevent an infinite loop.");
    const report = (error: Error) => {
      window.dispatchEvent(new ErrorEvent("error", { error, message: error.message }));
      console.warn(UNCAUGHT_NOTE, "An error occurred in the <Looper> component.", "Consider adding an error boundary");
    };
    stacks(undefined, "at Note");
    report(thrown());
    await settle();
    expect(dataOf(entries("react")[0])).toMatchObject({ component: "Looper", ownerStack: "at Note" });

    getDebugsy().clearLogs();
    stacks("at Event", "at Note");
    report(thrown());
    await settle();
    expect(dataOf(entries("react")[0])).toMatchObject({ component: "Looper", ownerStack: "at Event" });

    // The window saw the error first, with no stack; the error boundary's report has one
    getDebugsy().clearLogs();
    stacks(undefined, "at Boundary");
    const error = thrown();
    window.dispatchEvent(new ErrorEvent("error", { error, message: error.message }));
    console.error("%o\n\n%s\n\n%s\n", error, "The above error occurred in the <Looper> component.", "React will try…");
    await settle();
    expect(entries("react")).toHaveLength(1);
    expect(dataOf(entries("react")[0])).toMatchObject({ component: "Looper", ownerStack: "at Boundary", count: 1 });
  });
});

describe("next to React DevTools", () => {
  // DevTools wraps the console and appends the component stack: as text, or as an Error made for it. These are the
  // two names its console hook (installHook.js) gives that Error: the second with owner stacks, as in React 19.1+
  const asText = "\n    at Child (http://localhost:3000/app.js:1:1)\n    at Parent (http://localhost:3000/app.js:2:1)";
  const asError = (name: "Error Component Stack" | "Error Stack") => {
    const error = new Error("");
    error.name = name;
    error.stack = `${name}:${asText}`;
    return error;
  };

  it("an appended stack changes neither the kind, the names nor the grouping", async () => {
    console.error(UPDATE_FORMAT, "Parent", "Child", "Child");
    console.error(UPDATE_FORMAT, "Parent", "Child", "Child", asText);
    console.error(UPDATE_FORMAT, "Parent", "Child", "Child", asError("Error Component Stack"));
    console.error(UPDATE_FORMAT, "Parent", "Child", "Child", asError("Error Stack"));
    console.error(MAX_DEPTH);
    console.error(MAX_DEPTH, asText);
    console.error(MAX_DEPTH, asError("Error Component Stack"));
    console.error(MAX_DEPTH, asError("Error Stack"));
    await settle();
    expect(entries("react").map((entry) => entry.message)).toEqual([
      "Cannot update Parent while rendering Child (×4)",
      "Maximum update depth exceeded (×4)",
    ]);
    expect(dataOf(entries("react")[0])).toMatchObject({
      kind: "update-while-rendering",
      updated: "Parent",
      component: "Child",
    });
  });

  it("the text stays in the message", async () => {
    console.error(MAX_DEPTH, asText);
    await settle();
    expect(dataOf(entries("react")[0]).reactMessage).toBe(`${MAX_DEPTH} ${asText}`);
  });

  it("an app's own report with an error stays out", async () => {
    console.error("save failed", new Error("Maximum update attempts"));
    await settle();
    expect(entries("react")).toHaveLength(0);
  });
});
