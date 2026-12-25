/** The panel, the agent tools and the React layer together, each the real one, on a page React rendered. */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type AgentKernel, type AgentOptions, disableAgent, enableAgent, getAgentKernel } from "../agent";
import { getPageAgentBridge } from "../bridge";
import { dsy } from "../index";
import { DebugsyPanel } from "../panel";
import { DebugsyProfiler } from "../react";
import type { AgentStateSlice, DebugsyStore } from "../src/kernel/types";
import { agentStatus, handToAgent } from "../src/panel/agent-view";
import { BUILT_INS } from "../src/panel/built-ins";
import { fetchPlugin } from "../src/panel/registry";
import { freshPage, settled, STORE_KEY } from "./helpers";

// The panel's parts are here already: how they come is R22's to test
beforeAll(async () => void (await Promise.all(BUILT_INS.map(fetchPlugin))));

const KILLED_KEY = "debugsy:agent-killed";

const globals = globalThis as unknown as Record<string | symbol, unknown>;
const slice = (): AgentStateSlice => (globals[STORE_KEY] as DebugsyStore).agent!;
const shadow = (): ShadowRoot => document.querySelector("debugsy-host")!.shadowRoot!;
const drawer = (): string => shadow().querySelector(".dbg-drawer")?.textContent ?? "";
const light = (): string | undefined => shadow().querySelector<HTMLElement>(".dbg-agent")?.dataset.agent;
/** What the light says to a screen reader */
const says = (): string => shadow().querySelector(".dbg-agent")?.getAttribute("aria-label") ?? "";
const button = (name: string): HTMLButtonElement => {
  const found = [...shadow().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
  if (!found) throw new Error(`No button "${name}"`);
  return found;
};

/** A frame, and the zero-length exit animations of reduced motion */
const frame = (): Promise<void> => act(async () => void (await new Promise((done) => setTimeout(done, 40))));
const click = async (target: Element): Promise<void> => {
  await act(async () => void target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true })));
  await frame();
};

async function ask(tool: string, params?: object, kernel: AgentKernel = getAgentKernel()!): Promise<Record<string, unknown>> {
  let text = "";
  await act(async () => void (text = await kernel.call(`debugsy_${tool}`, params)));
  return JSON.parse(text) as Record<string, unknown>;
}

function Card({ title }: { title: string; password?: string }): ReactNode {
  return (
    <DebugsyProfiler id="Card">
      <button id="save">{title}</button>
    </DebugsyProfiler>
  );
}
const App = (): ReactNode => (
  <main>
    <Card title="Save" password="hunter2" />
    <DebugsyPanel defaultVisible />
  </main>
);

let root: Root;
/** The page as an app sets it up: the agent first, then React with the panel in the tree */
async function start(options?: AgentOptions): Promise<AgentKernel> {
  enableAgent(options);
  await act(async () => root.render(<App />));
  await frame();
  return getAgentKernel()!;
}

beforeEach(() => {
  freshPage();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "info").mockImplementation(() => {});
  const matchMedia = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query.includes("reduced-motion")
      ? ({ matches: true, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList)
      : matchMedia(query),
  );
  const container = document.body.appendChild(document.createElement("div"));
  container.id = "root";
  root = createRoot(container);
});
afterEach(async () => {
  vi.useRealTimers();
  // Out of the app's tree first: when the whole tree goes the panel stays, as after a crash
  await act(async () => root.render(<i />));
  await act(async () => {
    root.unmount();
    disableAgent();
  });
  Reflect.deleteProperty(globals, "__REACT_DEVTOOLS_GLOBAL_HOOK__");
  document.body.replaceChildren();
  void document.activeElement;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("R12: what the human picks, the agent sees", () => {
  it("as the app's component, through a DebugsyProfiler and with every secret out", async () => {
    await start();
    expect(await ask("react", { target: "picked" })).toMatchObject({ found: false });
    const element = document.getElementById("save")!;
    await click(button("Pick an element on the page"));
    await click(element);
    expect(slice().pickedElement).toBe(element);
    expect(drawer()).toContain("Card");
    expect(drawer()).not.toMatch(/MeasuredProfiler|hunter2/);

    const picked = await ask("react", { target: "picked" });
    expect(picked).toMatchObject({ mode: "inspect", found: true, name: "Card", parents: ["App"], props: { title: "Save", password: "‹redacted›" } });
    expect(JSON.stringify(picked)).not.toMatch(/MeasuredProfiler|hunter2/);

    handToAgent(null);
    expect(await ask("react", { target: "picked" })).toMatchObject({ found: false });
    handToAgent(element);
    expect(await ask("react", { target: "picked" })).toEqual(picked);
  });

  it("in the tree too, where a DebugsyProfiler takes no row and no depth", async () => {
    enableAgent();
    const Page = (): ReactNode => (
      <DebugsyProfiler id="Page">
        <Card title="Save" />
      </DebugsyProfiler>
    );
    await act(async () => root.render(<Page />));
    expect((await ask("react", { mode: "tree" })).items).toEqual([
      { depth: 0, name: "Page" },
      { depth: 1, name: "Card" },
    ]);
    expect((await ask("react", { mode: "tree", component: "MeasuredProfiler" })).items).toEqual([]);
  });
});

describe("R12: the panel's KILL and Reconnect", () => {
  it.each(["read", "control"] as const)("cut off an agent with `%s`, and let it in again", async (mode) => {
    const kernel = await start({ mode });
    expect(light()).toBe(mode);
    expect(agentStatus()).toMatchObject({ state: mode, overriding: false });
    const kill = vi.spyOn(slice(), "kill");
    await click(button("Kill"));
    expect(kill).toHaveBeenCalledOnce();
    expect(light()).toBe("killed");
    expect(sessionStorage.getItem(KILLED_KEY)).toBe("1");
    expect(slice()).toMatchObject({ killed: true, permission: "off" });
    expect(getAgentKernel()).toBeNull();
    expect(await ask("overview", {}, kernel)).toMatchObject({ error: { code: -32003 } });

    // The app asks again, as on a hot reload: only the human lets the agent in
    enableAgent({ mode });
    expect(getAgentKernel()).toBeNull();

    const reconnect = vi.spyOn(slice(), "reconnect");
    await click(button("Show agent details"));
    await click(button("Reconnect"));
    expect(reconnect).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem(KILLED_KEY)).toBeNull();
    expect(slice()).toMatchObject({ killed: false, permission: mode });
    expect(light()).toBe(mode);
    expect(await ask("overview")).not.toHaveProperty("error");
    // The cut-off kernel stays cut off
    expect(await ask("overview", {}, kernel)).toMatchObject({ error: { code: -32003 } });
  });

  it("take the agent's watches with them", async () => {
    await start({ mode: "control" });
    await ask("control", { enable: ["perf:renders"], watchComponents: ["Card"] });
    expect(dsy.isEnabled("perf:renders")).toBe(true);
    await click(button("Kill"));
    expect(agentStatus()).toMatchObject({ state: "killed", overriding: false, watches: [] });
    expect(dsy.isEnabled("perf:renders")).toBe(false);
  });

  it("lose the way back when the app turns the agent off, and the readers hear of it", async () => {
    await start();
    await click(button("Kill"));
    expect(slice().reconnect).toBeTypeOf("function");
    const heard = vi.fn(() => slice().reconnect);
    const unsubscribe = dsy.subscribe(heard);
    await act(async () => {
      disableAgent();
      await settled();
    });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveReturnedWith(undefined);
    unsubscribe();
    // Turning it off isn't the human's yes
    expect(slice().killed).toBe(true);
    expect(sessionStorage.getItem(KILLED_KEY)).toBe("1");
  });
});

describe("R12: the page's one bridge", () => {
  const register = (namespace: string, label: string, onKill = vi.fn()): { onKill: typeof onKill; unregister(): void } => {
    const handle = getPageAgentBridge()!.register({
      namespace, label, version: "1", onKill,
      tools: [{ name: "list", description: "Lists", inputSchema: { type: "object" }, tier: "read", handler: () => [] }],
    });
    return { onKill, unregister: handle.unregister };
  };

  it("says what agents may do in each library, and KILL cuts them all off at once", async () => {
    const doodl = register("doodl", "Doodl");
    await start({ mode: "read", namespacePermissions: { debugsy: "read", doodl: "write" } });
    // The most that any of them allows
    expect(light()).toBe("write");
    await click(button("Show agent details"));
    expect(drawer()).toContain("Doodl 1write");
    expect(drawer()).toMatch(/Debugsy \dread/);
    await click(button("Kill"));
    expect(doodl.onKill).toHaveBeenCalledOnce();
    expect(getPageAgentBridge()!.getState()).toMatchObject({ killed: true, active: false });
    expect([light(), slice().killed]).toEqual(["killed", true]);
    await click(button("Reconnect"));
    expect(getPageAgentBridge()!.getState()).toMatchObject({ killed: false, active: true });
    expect(light()).toBe("write");
    doodl.unregister();
  });

  it("shows and cuts off agents that only another library has let in, and lets them back in", async () => {
    const doodl = register("doodl", "Doodl");
    const stop = getPageAgentBridge()!.enable({ mode: "read" });
    await act(async () => root.render(<App />));
    await frame();
    expect(light()).toBe("read");
    await click(button("Kill"));
    expect(doodl.onKill).toHaveBeenCalledOnce();
    expect([light(), sessionStorage.getItem(KILLED_KEY)]).toEqual(["killed", "1"]);
    await click(button("Show agent details"));
    await click(button("Reconnect"));
    expect([light(), sessionStorage.getItem(KILLED_KEY)]).toEqual(["read", null]);
    stop();
    doodl.unregister();
  });
});

describe("R12: what the agent changes, the human sees", () => {
  it("watches with the time they have left, until it's over", async () => {
    await start({ mode: "control" });
    await click(button("Show agent details"));
    expect(drawer()).toContain("None");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

    const startedAt = Date.now();
    const answer = await ask("control", { watchComponents: ["Card", "App"], ttlMs: 30_000 });
    expect(answer).toMatchObject({ permission: "control", overridesActive: true });
    await pass(50);
    const endsAt = startedAt + 30_000;
    expect(agentStatus()).toMatchObject({
      state: "control",
      overriding: true,
      watches: [
        { name: "Card", endsAt },
        { name: "App", endsAt },
      ],
    });
    expect(says()).toBe("Agent: control, overrides active");
    expect(drawer()).toMatch(/Card 30 s left/);
    await pass(10_000);
    expect(drawer()).toMatch(/Card 20 s left/);

    await ask("control", { unwatchComponents: ["App"] });
    await pass(50);
    expect(agentStatus().watches).toEqual([{ name: "Card", endsAt }]);
    expect(drawer()).not.toContain("App ");

    await pass(20_000);
    expect(agentStatus()).toMatchObject({ state: "control", overriding: false, watches: [] });
    expect(says()).toBe("Agent: control");
    expect(drawer()).toContain("None");
  });
});
