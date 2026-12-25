import { createRequire } from "node:module";
import {
  act,
  Component,
  createContext,
  forwardRef,
  memo,
  type ReactNode,
  type Ref,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureDebugsy, dsy } from "../index";
import {
  captureBoundaryError,
  captureReactWarnings,
  createReactErrorHandlers,
  DebugsyProfiler,
  discoverReactRoots,
  inspectFiberComponent,
  installEarlyReactHook,
} from "../react";
import type { DebugsyStore, ErrorEvent, RenderEvent } from "../src/kernel/types";
import { freshPage, STORE_KEY, withNodeEnv } from "./helpers";

let container: HTMLElement;
let root: Root;
const store = (): DebugsyStore => (globalThis as unknown as Record<symbol, DebugsyStore>)[STORE_KEY]!;
const errors = (): ErrorEvent[] => dsy.getSnapshot().events.filter((e): e is ErrorEvent => e.kind === "error");
const render = (node: ReactNode, on = root): Promise<void> => act(async () => on.render(node));

beforeEach(() => {
  freshPage();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("R11: DebugsyProfiler", () => {
  it("logs React's measures", async () => {
    dsy.enable("perf:profiler");
    await render(<DebugsyProfiler id="List">one</DebugsyProfiler>);
    await render(<DebugsyProfiler id="List">two</DebugsyProfiler>);
    const events = dsy.getSnapshot().events as RenderEvent[];
    expect(events.map((e) => [e.component, e.phase, e.point])).toEqual([
      ["List", "mount", "perf:profiler"],
      ["List", "update", "perf:profiler"],
    ]);
    for (const { actualMs, baseMs } of events) expect(Number.isFinite(actualMs) && Number.isFinite(baseMs)).toBe(true);
  });

  it("is its children in production", async () => {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    const { DebugsyProfiler: Plain } = await import("../src/react/profiler");
    vi.unstubAllEnvs();
    const element = Plain({ id: "x", children: "only this" });
    expect(element.props).toEqual({ children: "only this" });
    expect(renderToString(<Plain id="x">only this</Plain>)).toBe("only this");
    vi.resetModules();
  });
});

function Thrower({ error }: { error: unknown }): ReactNode {
  throw error;
}
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render = (): ReactNode => (this.state.failed ? "failed" : this.props.children);
}

describe("R11: errors React reports", () => {
  it("logs them with both stacks and hands them on unchanged", async () => {
    const delegate = { onUncaughtError: vi.fn(), onCaughtError: vi.fn(), onRecoverableError: vi.fn() };
    const other = createRoot(document.createElement("div"), createReactErrorHandlers(delegate));
    const caught = new Error("caught password=hunter2");
    await render(
      <Boundary>
        <Thrower error={caught} />
      </Boundary>,
      other,
    );
    expect(delegate.onCaughtError).toHaveBeenCalledExactlyOnceWith(caught, expect.objectContaining({ componentStack: expect.any(String) }));
    const uncaught = new Error("uncaught");
    // Inside `act` React keeps uncaught errors for itself
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    flushSync(() => other.render(<Thrower error={uncaught} />));
    expect(delegate.onUncaughtError).toHaveBeenCalledExactlyOnceWith(uncaught, expect.anything());
    expect(errors()).toMatchObject([
      { source: "caught", level: "error", message: "Error: caught password=[REDACTED]", count: 1 },
      { source: "uncaught", level: "critical", message: "Error: uncaught" },
    ]);
    for (const event of errors()) {
      expect(event.componentStack).toContain("Thrower");
      expect(event).toHaveProperty("ownerStack");
    }
    expect(exportAll()).not.toContain("hunter2");
  });

  it("does what React would where the app has no handler", async () => {
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const handlers = createReactErrorHandlers();
    const [a, b, c] = [new Error("a"), new Error("b"), new Error("c")];
    handlers.onUncaughtError(a, {});
    handlers.onRecoverableError(b, {});
    handlers.onCaughtError(c, {});
    expect(report.mock.calls).toEqual([[a], [b]]);
    expect(log.mock.calls).toEqual([[c]]);
  });

  it("counts repeats, and one error reported twice once", () => {
    const same = new Error("same");
    captureBoundaryError(same, {});
    captureBoundaryError(same, {});
    captureBoundaryError(new Error("same"), { componentStack: null });
    captureBoundaryError("just text", {});
    captureBoundaryError(null, {});
    expect(errors().map((e) => [e.message, e.count])).toEqual([["Error: same", 1], ["Error: same", 2], ["just text", 1], ["Error", 1]]);
  });

  it("names the error and no more where values are hidden", () => {
    withNodeEnv("production", () => {
      captureBoundaryError(new TypeError("Ann's balance is 100"), {});
      captureBoundaryError("Ann's balance is 100", {});
    });
    expect(errors().map((e) => e.message)).toEqual(["TypeError", "Error"]);
    expect(exportAll()).not.toContain("Ann");
  });

  it("captures React's warnings after the console has them, and puts the console back", async () => {
    const original = vi.spyOn(console, "error").mockImplementation(() => {});
    const before = console.error;
    captureReactWarnings(true);
    captureReactWarnings(true);
    // eslint-disable-next-line react/jsx-key -- the warning about it is what this is for
    await render([<b />, <i />]);
    console.error("mine", { big: "object" });
    console.error("Cannot update a component (`%s`) while rendering a different component (`%s`).", "Parent", "Child");
    expect(original.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(errors().map((e) => e.source)).toEqual(["missing-key", "update-while-rendering"]);
    expect(errors()[1]!.message).toContain("(`Parent`) while rendering a different component (`Child`)");
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("on the page"), message: "x" }));
    expect(errors()[2]).toMatchObject({ source: "window", message: "Error: on the page" });
    captureReactWarnings(false);
    expect(console.error).toBe(before);
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("unheard") }));
    expect(errors()).toHaveLength(3);
  });

  it("doesn't capture what debugsy prints itself", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    captureReactWarnings(true);
    dsy.setConsole(true);
    captureBoundaryError(new Error("Too many re-renders"), {});
    expect(errors()).toHaveLength(1);
    captureReactWarnings(false);
  });
});

const exportAll = (): string => JSON.stringify(dsy.getSnapshot());

const Theme = createContext("light");
Theme.displayName = "Theme";
const Session = createContext({ user: "Ann" });
Session.displayName = "SessionToken";

function Card({ title }: { title: string; password?: string; onOpen?: () => void }): ReactNode {
  const [count] = useState({ count: 3, apiKey: "sk-abcdefghijklmnop" });
  const ref = useRef("kept");
  useEffect(() => {}, []);
  useContext(Session);
  return (
    <p id="card" data-ref={typeof ref} data-theme={useContext(Theme)}>
      <b>{title}</b>
      {count.count}
    </p>
  );
}
const MemoCard = memo(Card);
const Field = forwardRef(function Field({ label }: { label: string }, ref: Ref<HTMLInputElement>) {
  return <input id="field" aria-label={label} ref={ref} />;
});
class Old extends Component<{ a: number }, { open: boolean }> {
  override state = { open: true };
  override render = (): ReactNode => <i id="old" />;
}

describe("R11: inspectFiberComponent", () => {
  it("reads a live component by element, by name and by Fiber, with every secret out", async () => {
    await render(<Card title="hello" password="hunter2" onOpen={() => {}} />);
    const byElement = inspectFiberComponent(document.querySelector("b")!)!;
    expect(byElement).toMatchObject({
      name: "Card",
      key: null,
      props: { $t: "object", entries: [["title", "hello"], ["password", { $t: "redacted" }], ["onOpen", { $t: "function" }]] },
      contexts: [
        { name: "SessionToken", value: { $t: "redacted" } },
        { name: "Theme", value: "light" },
      ],
    });
    expect(byElement.hooks[0]).toMatchObject({ entries: [["count", 3], ["apiKey", { $t: "redacted" }]] });
    expect(inspectFiberComponent("Card")).toEqual(byElement);
    expect(JSON.stringify(byElement)).not.toMatch(/hunter2|sk-abc/);
  });

  it("shows the state on screen after an update, not the copy before it", async () => {
    await render(<Card title="first" />);
    for (const title of ["second", "third"]) {
      await render(<Card title={title} />);
      expect(inspectFiberComponent(document.querySelector("#card")!)!.props).toMatchObject({ entries: [["title", title]] });
    }
  });

  it("looks inside memo and forwardRef, and knows classes and parents", async () => {
    const Parent = ({ children }: { children: ReactNode }): ReactNode => children;
    await render(
      <Parent>
        <MemoCard title="t" key="k" />
        <Field label="f" />
        <Old a={1} />
      </Parent>,
    );
    expect(inspectFiberComponent(document.querySelector("#card")!)).toMatchObject({ name: "Card", key: "k", parents: ["Parent"] });
    expect(inspectFiberComponent(document.querySelector("#field")!)).toMatchObject({ name: "Field" });
    expect(inspectFiberComponent(document.querySelector("#old")!)).toMatchObject({
      name: "Old",
      hooks: [{ entries: [["open", true]] }],
      props: { entries: [["a", 1]] },
    });
  });

  it("passes over a DebugsyProfiler, which is debugsy's own", async () => {
    const App = ({ title }: { title: string }): ReactNode => (
      <DebugsyProfiler id="App">
        <u id="inside">{title}</u>
        <Card title={title} />
      </DebugsyProfiler>
    );
    await render(<App title="first" />);
    await render(<App title="second" />);
    const inside = inspectFiberComponent(document.querySelector("#inside")!);
    expect(inside).toMatchObject({ name: "App", parents: [], props: { entries: [["title", "second"]] } });
    expect(inspectFiberComponent(document.querySelector("#card")!)).toMatchObject({ name: "Card", parents: ["App"] });
    expect(inspectFiberComponent("MeasuredProfiler")).toBeNull();
    await render(
      <DebugsyProfiler id="Root">
        <u id="inside" />
      </DebugsyProfiler>,
    );
    expect(inspectFiberComponent(document.querySelector("#inside")!)).toBeNull();
  });

  it("tells the copy on screen apart when React shares parts of the tree between both", async () => {
    const Leaf = ({ id }: { id: string }): ReactNode => {
      const [n, setN] = useState(0);
      return (
        <s id={id} onClick={() => setN(n + 1)}>
          {n}
        </s>
      );
    };
    const Middle = ({ id }: { id: string }): ReactNode => (
      <div>
        <Leaf id={id} />
      </div>
    );
    await render(
      <>
        <Middle id="a" />
        <Middle id="b" />
      </>,
    );
    // An update of one side leaves the other's `return` pointers in the tree that was
    for (const id of ["a", "b", "b", "a", "a", "b"]) {
      await act(async () => document.getElementById(id)!.click());
      for (const element of document.querySelectorAll("s")) {
        expect(inspectFiberComponent(element)!.hooks).toEqual([Number(element.textContent)]);
      }
    }
  });

  it("finds the hooks of a component that memo wraps in a Fiber of its own", async () => {
    const Picky = memo(Card, () => false);
    await render(<Picky title="t" />);
    const byName = inspectFiberComponent("Card")!;
    expect(byName.hooks[0]).toMatchObject({ entries: [["count", 3], ["apiKey", { $t: "redacted" }]] });
    expect(byName).toEqual(inspectFiberComponent(document.querySelector("#card")!));
  });

  it("hides values where they are hidden, a key too", async () => {
    await render(<Card title="hello" key="ann@x.dev token=abcdef" />);
    expect(inspectFiberComponent("Card")!.key).toBe("ann@x.dev token=[REDACTED]");
    for (const env of ["staging", "production", undefined] as const) {
      const found = withNodeEnv(env, () => inspectFiberComponent("Card"));
      expect(found).toMatchObject({ name: "Card", key: null, props: { $t: "hidden", shape: "object(1)" } });
      expect(JSON.stringify(found)).not.toMatch(/hello|ann@x\.dev/);
    }
    configureDebugsy({ valueMode: "types-only" });
    expect(inspectFiberComponent("Card")).toMatchObject({ key: null, props: { $t: "hidden" } });
  });

  it("gives null for what is unmounted, foreign, broken or debugsy's own", async () => {
    await render(<Card title="hello" />);
    const element = document.querySelector("#card")!;
    const [fiberRoot] = discoverReactRoots();
    expect(discoverReactRoots()).toHaveLength(1);
    const key = Object.keys(element).find((k) => k.startsWith("__reactFiber$"))!;
    const fiber = (element as unknown as Record<string, object>)[key]!;
    expect(inspectFiberComponent(fiber)).toMatchObject({ name: "Card" });

    store().internalRoots!.add(fiberRoot!);
    expect(inspectFiberComponent(element)).toBeNull();
    expect(discoverReactRoots()).toEqual([]);
    store().internalRoots!.delete(fiberRoot!);

    await render(null);
    expect(inspectFiberComponent(element)).toBeNull();
    expect(inspectFiberComponent(fiber)).toBeNull();
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const loop: Record<string, unknown> = { tag: 0 };
    loop.return = loop;
    const hostLoop: Record<string, unknown> = { tag: 5 };
    hostLoop.return = hostLoop;
    for (const target of ["Nobody", {}, document.createElement("div"), revoked.proxy, loop, hostLoop, { tag: 0, memoizedState: 5 }]) {
      expect(inspectFiberComponent(target)).toBeNull();
    }
  });

  it("reads a component the React Compiler has memoized", async () => {
    // What the compiler makes: values kept in a cache that is a hook of its own
    const { c } = (await import("react/compiler-runtime")) as unknown as { c: (size: number) => unknown[] };
    const Compiled = ({ label }: { label: string }): ReactNode => {
      const cache = c(2);
      if (cache[0] !== label) {
        cache[0] = label;
        cache[1] = <u id="compiled">{label}</u>;
      }
      return cache[1] as ReactNode;
    };
    await render(<Compiled label="x" />);
    expect(inspectFiberComponent(document.querySelector("#compiled")!)).toMatchObject({ name: "Compiled", props: { entries: [["label", "x"]] } });
  });
});

describe("R11: the DevTools hook", () => {
  const NAME = "__REACT_DEVTOOLS_GLOBAL_HOOK__";
  const page = globalThis as unknown as Record<string, unknown>;
  afterEach(() => Reflect.deleteProperty(page, NAME));

  it("installs a minimal one that React accepts, and hears commits", async () => {
    Reflect.deleteProperty(page, NAME);
    expect(installEarlyReactHook()).toBe(true);
    expect(installEarlyReactHook()).toBe(true);
    const hook = page[NAME] as { supportsFiber: boolean; renderers: Map<number, unknown>; onCommitFiberRoot: (...args: unknown[]) => void };
    expect(hook.supportsFiber).toBe(true);
    // React DOM looks for the hook as it loads, so load it once more
    const require = createRequire(import.meta.url);
    for (const file of Object.keys(require.cache)) if (/node_modules\/react-dom\//.test(file)) Reflect.deleteProperty(require.cache, file);
    const { createRoot: freshCreateRoot } = require("react-dom/client") as typeof import("react-dom/client");
    expect(hook.renderers.size).toBe(1);

    const seen: object[] = [];
    discoverReactRoots(); // the store is made on first use
    store().commitObservers!.add((r) => {
      seen.push(r);
      throw new Error("observer");
    });
    const fresh = freshCreateRoot(container.appendChild(document.createElement("div")));
    await act(async () => fresh.render("hello"));
    expect(seen).toHaveLength(1);
    await act(async () => fresh.unmount());
  });

  it("listens to an existing hook without changing what it does", () => {
    const original = vi.fn(() => "result");
    const hook = { onCommitFiberRoot: original, renderers: new Map() };
    page[NAME] = hook;
    expect(installEarlyReactHook()).toBe(true);
    expect(page[NAME]).toBe(hook);
    const root = {};
    expect((hook.onCommitFiberRoot as (...args: unknown[]) => unknown)(1, root, 2)).toBe("result");
    expect(original).toHaveBeenCalledExactlyOnceWith(1, root, 2);
    expect(original.mock.contexts[0]).toBe(hook);
  });

  it("gives up on a sealed one", () => {
    page[NAME] = Object.freeze({ onCommitFiberRoot: () => {} });
    expect(installEarlyReactHook()).toBe(false);
  });
});
