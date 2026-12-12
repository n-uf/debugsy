import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DebugsyLook, type DebugsyLookProps } from "../src/debugsy-look";
import { isCapturingReactWarnings } from "../src/debugsy-react/react-capture";
import { getDebugsy } from "../src/debugsy-space/debugsy-space";
import { DisplayQueueProvider, useDisplayQueueContext } from "../src/ui";

// The panel's own render count: every render of the panel body calls useDebugsy
vi.mock("../src/debugsy-logs/use-debugsy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/debugsy-logs/use-debugsy")>();
  return { ...actual, useDebugsy: vi.fn(actual.useDebugsy) };
});
import { useDebugsy } from "../src/debugsy-logs/use-debugsy";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const dsy = getDebugsy();

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  dsy.enable("react");
  dsy.clearLogs();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  dsy.clearLogs();
  vi.restoreAllMocks();
});

const renders = () => (useDebugsy as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
const rows = () => [...container.querySelectorAll(".dbg-log-row")].map((r) => r.textContent ?? "");

function Parent(props: { theme?: "dark" | "light"; onReady?: (bump: () => void) => void }) {
  const [, setN] = useState(0);
  props.onReady?.(() => setN((n) => n + 1));
  return <DebugsyLook initialVisible initialIsCompact={false} theme={props.theme} />;
}

describe("the panel renders only for itself", () => {
  it("renders nothing inside when its parent re-renders with the same prop values", () => {
    act(() => dsy.log("react", "a line"));
    let bump = () => {};
    act(() => root.render(<Parent onReady={(b) => (bump = b)} />));
    const before = renders();
    expect(before).toBeGreaterThan(0);
    act(() => bump());
    act(() => bump());
    expect(renders()).toBe(before);
  });

  it("applies a new prop at once", () => {
    act(() => root.render(<Parent theme="dark" />));
    expect(container.querySelector<HTMLElement>(".dbg-root")!.dataset.dbgTheme).toBe("dark");
    act(() => root.render(<Parent theme="light" />));
    expect(container.querySelector<HTMLElement>(".dbg-root")!.dataset.dbgTheme).toBe("light");
  });

  it("renders once for a change of any prop, and not for the same values again", () => {
    // Every prop has to be here, or this doesn't compile
    const changed: Required<DebugsyLookProps> = {
      closeOnClickOutside: true,
      initialVisible: true,
      initialIsCompact: false,
      theme: "light",
      captureReactWarnings: true,
    };
    let props: DebugsyLookProps = {};
    act(() => root.render(<DebugsyLook {...props} />));
    for (const key of Object.keys(changed) as Array<keyof DebugsyLookProps>) {
      props = { ...props, [key]: changed[key] };
      const before = renders();
      act(() => root.render(<DebugsyLook {...props} />));
      expect(renders(), key).toBe(before + 1);
      act(() => root.render(<DebugsyLook {...props} />));
      expect(renders(), `${key} again`).toBe(before + 1);
    }
  });

  it("hands every prop on to the panel", () => {
    const closesOutside = () =>
      container.querySelector('[title="Toggle click outside to close"]')?.getAttribute("aria-pressed");
    // A key of its own for each, because three of them only count when the panel mounts
    act(() => root.render(<DebugsyLook key="defaults" />));
    expect(container.querySelector(".dbg-root")).toBeNull();
    act(() => root.render(<DebugsyLook key="visible" initialVisible />));
    expect(container.querySelector<HTMLElement>(".dbg-root")!.dataset.dbgTheme).toBe("dark");
    expect(container.querySelector(".dbg-body")).toBeNull();
    act(() => root.render(<DebugsyLook key="extended" initialVisible initialIsCompact={false} />));
    expect(container.querySelector(".dbg-body")).not.toBeNull();
    expect(closesOutside()).toBe("false");
    expect(isCapturingReactWarnings()).toBe(false);
    act(() =>
      root.render(
        <DebugsyLook key="all" initialVisible initialIsCompact={false} theme="light" closeOnClickOutside captureReactWarnings />
      )
    );
    expect(container.querySelector<HTMLElement>(".dbg-root")!.dataset.dbgTheme).toBe("light");
    expect(closesOutside()).toBe("true");
    expect(isCapturingReactWarnings()).toBe(true);
  });

  it("still renders for itself: a new log line shows up", async () => {
    act(() => root.render(<Parent />));
    const before = renders();
    act(() => dsy.log("react", "fresh line"));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
    expect(renders()).toBeGreaterThan(before);
    expect(rows().join("|")).toContain("fresh line");
  });

  it("keeps its published type: React.FC<DebugsyLookProps>", () => {
    const same: Equal<typeof DebugsyLook, React.FC<DebugsyLookProps>> = true;
    expect(same).toBe(true);
    expect(DebugsyLook.displayName).toBe("DebugsyLook");
  });

  it("the provider's own context value does not force its consumers to render", () => {
    let consumerRenders = 0;
    const Consumer = React.memo(function Consumer() {
      useDisplayQueueContext();
      consumerRenders++;
      return null;
    });
    const child = <Consumer />;
    act(() => root.render(<DisplayQueueProvider>{child}</DisplayQueueProvider>));
    const before = consumerRenders;
    act(() => root.render(<DisplayQueueProvider>{child}</DisplayQueueProvider>));
    act(() => root.render(<DisplayQueueProvider>{child}</DisplayQueueProvider>));
    expect(consumerRenders).toBe(before);
  });
});
