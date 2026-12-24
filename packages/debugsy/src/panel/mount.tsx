/**
 * Puts the panel on the page, in a React root of its own inside `<debugsy-host>`. There is one per page, whoever asks
 * for it and however often. An app's tree that crashes takes `<DebugsyPanel />` with it, and the panel stays to say why.
 */
import { Component, type FC } from "react";
import { createRoot } from "react-dom/client";
import { own } from "../core/read";
import { reactStore } from "../react/state";
import { captureReactWarnings } from "../react/warnings";
import { agentIsIn, agentStatus, reconnectAgent } from "./agent-view";
import { Chassis } from "./chassis";
import { ModelContext } from "./hooks";
import { createHost } from "./host";
import { createModel } from "./model";
import { startPicker } from "./picker";
import { listenForKeys } from "./shortcuts";
import type { DebugsyPanelEdge, DebugsyPanelMode, DebugsyPanelProps } from "./types";

/** On the document, so another copy of debugsy finds the panel, even one whose element the app has just thrown out */
const PANEL = Symbol.for("@n-uf/debugsy.panel.v2");

/** `data-dock` on the host, for the page to see: the edge of a full panel */
const dockOf = (mode: DebugsyPanelMode, edge: DebugsyPanelEdge): string => (mode === "full" ? edge : mode === "tray" ? "tray" : "hidden");

interface MountedPanel {
  /** The latest to ask decides how it looks */
  use(owner: object, props: DebugsyPanelProps): void;
  /** Takes the panel down with its last owner */
  release(owner: object): void;
  /** The owner's tree is gone: the panel stays until someone else asks for it */
  abandon(owner: object): void;
}

const page = (): Document & { [PANEL]?: MountedPanel } => document;

const objectAt = (object: object | null, key: string): object | null => {
  const value = object && own(object, key);
  return typeof value === "object" ? (value as object | null) : null;
};

/** So that debugsy's inspection and commit observers skip its own tree */
function markAsOwn(container: Element): void {
  const key = Object.keys(container).find((name) => name.startsWith("__reactContainer$"));
  const root = key ? objectAt(objectAt(container, key), "stateNode") : null;
  if (root) reactStore().internalRoots.add(root);
}

function createPanel(first: DebugsyPanelProps): MountedPanel {
  let props = first;
  const owners = new Set<object>();
  const abandoned = new Set<object>();
  const model = createModel(props);
  const host = createHost(props.cspNonce);
  const { element, shadow, container } = host;

  const root = createRoot(container, {
    identifierPrefix: "dbg-",
    // Not to `reportError`: the panel's own failure is no error of the app's
    onUncaughtError: (error) => console.error("debugsy: the panel failed.", error),
  });
  markAsOwn(container);
  host.raise();

  let restoreWarnings: (() => void) | null = null;
  const apply = (): void => {
    host.setStayInteractive(props.stayInteractiveOverModals !== false);
    const capture = props.captureReactWarnings !== false;
    // Only what the panel turned on is the panel's to turn off
    if (capture && !restoreWarnings && !reactStore().restoreConsole) {
      captureReactWarnings(true);
      restoreWarnings = () => captureReactWarnings(false);
    } else if (!capture) {
      restoreWarnings?.();
      restoreWarnings = null;
    }
  };

  let stopPicker: (() => void) | null = null;
  let prevMode = model.get().mode;
  let wasAgentIn = agentIsIn(model.get().agent);
  let cameFrom: Element | null = null;
  let raising = false;
  /**
   * Above whatever the app has opened since. The panel leaves the top layer for a moment, which may cost it the focus:
   * the browser then hands it to an element of the app's, and that one is not where the reader came from.
   */
  const raise = (): void => {
    const focused = shadow.activeElement instanceof HTMLElement ? shadow.activeElement : null;
    raising = true;
    try {
      host.raise();
      if (focused?.isConnected && shadow.activeElement !== focused) focused.focus({ preventScroll: true });
    } finally {
      raising = false;
    }
  };
  const onChange = (): void => {
    const { mode, edge, picking, agent } = model.get();
    const shown = mode !== "none";
    const agentIn = agentIsIn(agent);
    const dock = dockOf(mode, edge);
    if (element.dataset.dock !== dock) element.dataset.dock = dock;
    // A crash of an app that renders the whole document takes every element with it. A dialog the app has opened is
    // above the panel until the reader asks for another mode, or an agent's light and KILL come on beside a closed one
    if (!element.isConnected || (shown && mode !== prevMode) || (!shown && agentIn && !wasAgentIn)) raise();
    if (picking !== (stopPicker !== null)) {
      stopPicker?.();
      stopPicker = picking ? startPicker({ host: element, shadow, onPick: model.pick }) : null;
    }
    if (!shown && prevMode !== "none" && shadow.activeElement) {
      (shadow.activeElement as HTMLElement).blur();
      if (cameFrom instanceof HTMLElement) cameFrom.focus({ preventScroll: true });
    }
    prevMode = mode;
    wasAgentIn = agentIn;
  };
  onChange();
  const unsubscribe = model.subscribe(onChange);

  const onFocusIn = (event: FocusEvent): void => {
    if (!raising && event.relatedTarget instanceof Element) cameFrom = event.relatedTarget;
  };
  element.addEventListener("focusin", onFocusIn);
  const stopKeys = listenForKeys({
    shadow,
    shortcut: () => model.get().shortcut,
    toggle() {
      model.cycle();
      const { activeElement } = document;
      // Into the panel only when nothing in the app has the focus: debugging an app must not change its state
      if (activeElement && activeElement !== document.body) return;
      requestAnimationFrame(() => shadow.querySelector<HTMLElement>(".dbg-chassis")?.focus({ preventScroll: true }));
    },
    isPicking: () => model.get().picking,
    escape: () => model.escape(shadow.activeElement?.matches("[data-dbg-query]") ?? false),
  });

  root.render(
    <ModelContext value={model}>
      <Chassis hostRef={{ current: element }} publishRoom={host.publishRoom} />
    </ModelContext>,
  );

  const takeDown = (): void => {
    delete page()[PANEL];
    stopPicker?.();
    stopKeys();
    unsubscribe();
    model.dispose();
    restoreWarnings?.();
    host.remove();
    // React won't unmount a root while it renders another, which is when an effect's cleanup calls this
    queueMicrotask(() => root.unmount());
  };

  const panel: MountedPanel = {
    use(owner, next) {
      const isNew = !owners.has(owner);
      const taken = owners.size > 0;
      const connects = next.enableAgent && (isNew || !props.enableAgent);
      if (!element.isConnected) host.raise();
      for (const gone of abandoned) owners.delete(gone);
      abandoned.clear();
      owners.add(owner);
      props = next;
      model.follow(next, isNew && taken);
      apply();
      if (connects) {
        const { state, connected, canReconnect } = agentStatus();
        if (state !== "killed" && !connected && canReconnect) reconnectAgent();
      }
    },
    release(owner) {
      if (owners.delete(owner) && owners.size === 0) takeDown();
    },
    abandon(owner) {
      if (!owners.has(owner)) return;
      abandoned.add(owner);
      // Nobody is left to answer: from here on the panel holds its mode itself, without the app's own actions
      props = { ...props, mode: undefined, onModeChange: undefined, onThemeChange: undefined, extraActions: undefined };
      model.follow(props);
    },
  };
  page()[PANEL] = panel;
  return panel;
}

const getPanel = (props: DebugsyPanelProps): MountedPanel => page()[PANEL] ?? createPanel(props);

/** The panel without a component. Returns the call that takes it down. */
export function mountPanel(props: DebugsyPanelProps = {}): () => void {
  if (typeof document === "undefined") return () => {};
  const owner = {};
  const panel = getPanel(props);
  panel.use(owner, props);
  return () => panel.release(owner);
}

/** The FiberRoot a component is in. A class component, because only its instance knows its Fiber. */
function rootOf(component: object): object | null {
  let fiber = objectAt(component, "_reactInternals");
  for (let above = fiber; above; above = objectAt(above, "return")) fiber = above;
  return objectAt(fiber, "stateNode");
}

/** Renders nothing where it stands: it keeps the panel on the page for as long as it's mounted */
class PanelAnchor extends Component<DebugsyPanelProps> {
  private panel: MountedPanel | null = null;
  private mounted = false;

  override componentDidMount(): void {
    this.mounted = true;
    this.panel = getPanel(this.props);
    this.panel.use(this, this.props);
  }

  override componentDidUpdate(): void {
    this.panel?.use(this, this.props);
  }

  override componentWillUnmount(): void {
    this.mounted = false;
    const { panel } = this;
    const root = rootOf(this);
    // Once the commit is over: Strict Mode has mounted it again by then, and an emptied root tells a crash (or the
    // end of the whole app) from an app that only took the panel out
    queueMicrotask(() => {
      if (this.mounted) return;
      const current = objectAt(root, "current");
      if (current && !objectAt(current, "child")) panel?.abandon(this);
      else panel?.release(this);
    });
  }

  override render(): null {
    return null;
  }
}

export const LivePanel: FC<DebugsyPanelProps> = (props) => <PanelAnchor {...props} />;
