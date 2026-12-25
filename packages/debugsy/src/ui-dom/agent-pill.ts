/** `AGENT · PAIR · KILL`: the least a page shows while an agent may look and no panel is there to say so. */
import { mountShadowHost, type ShadowHost } from "./host";

/** As long as the stylesheet's `dbg-pop-out` */
const LEAVE_MS = 180;

/** What the agent may do at most */
export type AgentPillMode = "read" | "write" | "control";

export interface AgentPillState {
  readonly mode: AgentPillMode;
  /** Whether one is there now. Default true */
  readonly connected?: boolean;
  /** Shown while none is, for the reader to give to it */
  readonly pairingCode?: string;
}

export interface AgentPillOptions extends AgentPillState {
  /** Default one of its own, which goes with it */
  readonly shadowHost?: ShadowHost;
  /** Cuts the agent off. The pill goes once it returns; where it throws, the agent may still be there, and so is the pill. */
  onKill(): void;
  /** While not connected: starts the pairing */
  onPair?(): void;
  /** While not connected, and there is no pairing to do */
  onReconnect?(): void;
}

export interface AgentPill {
  /** Null where nothing is shown: in a browser under automation (`navigator.webdriver`), whose tests see the page as it is */
  readonly element: HTMLElement | null;
  update(state: Partial<AgentPillState>): void;
  remove(): void;
}

const MAY: Readonly<Record<AgentPillMode, string>> = { read: "read", write: "read and write to", control: "read and steer" };

export function mountHeadlessAgentPill(options: AgentPillOptions): AgentPill {
  if (navigator.webdriver) return { element: null, update() {}, remove() {} };
  const { onKill, onPair, onReconnect } = options;
  let state: AgentPillState = options;
  const own = options.shadowHost ? null : mountShadowHost({ tagName: "devtools-agent-pill", theme: "dark" });
  const host = options.shadowHost ?? own!;

  const element = document.createElement("div");
  element.className = "dbg-pill";
  element.setAttribute("role", "group");
  element.setAttribute("aria-label", "Agent");
  const word = (tag: "span" | "button", text: string, tone?: string): HTMLElement => {
    const made = document.createElement(tag);
    made.className = "dbg-word";
    made.textContent = text;
    if (tone) made.dataset.tone = tone;
    if (made instanceof HTMLButtonElement) made.type = "button";
    return element.appendChild(made);
  };
  const status = word("span", "");
  status.setAttribute("role", "status");
  const lamp = document.createElement("span");
  lamp.className = "dbg-lamp";
  const label = document.createElement("span");
  status.append(lamp, label);
  status.style.cursor = "default";
  const pair = word("button", "", "led");
  const reconnect = word("button", "Reconnect", "led");
  // Last, at the end that stays where it is whatever comes and goes before it
  const kill = word("button", "Kill", "caution");
  kill.title = "Cut the agent off in this tab";

  const show = (): void => {
    const { mode, connected = true, pairingCode } = state;
    const pairs = !connected && !!onPair;
    const code = connected || !pairingCode ? "" : ` ${pairingCode}`;
    element.dataset.mode = mode;
    element.toggleAttribute("data-connected", connected);
    if (connected) lamp.dataset.tone = mode === "read" ? "led" : "warn";
    else delete lamp.dataset.tone;
    status.title = connected ? `A coding agent may ${MAY[mode]} this page` : "Waiting for a coding agent";
    label.textContent = `Agent${pairs ? "" : code}`;
    pair.textContent = `Pair${code}`;
    pair.style.display = pairs ? "" : "none";
    reconnect.style.display = !connected && !pairs && onReconnect ? "" : "none";
  };
  show();

  let removed = false;
  const remove = (): void => {
    if (removed) return;
    removed = true;
    element.inert = true;
    element.dataset.leaving = "";
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const drop = (): void => {
      element.remove();
      own?.remove();
    };
    if (still || document.hidden) drop();
    else setTimeout(drop, LEAVE_MS);
  };
  pair.addEventListener("click", () => onPair?.());
  reconnect.addEventListener("click", () => onReconnect?.());
  kill.addEventListener("click", () => {
    if (removed) return;
    onKill();
    remove();
  });
  host.portalRoot.before(element);

  return {
    element,
    update(next) {
      if (removed) return;
      state = { ...state, ...next };
      show();
    },
    remove,
  };
}
