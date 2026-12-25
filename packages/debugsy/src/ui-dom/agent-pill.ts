/**
 * `AGENT · PAIR · KILL`: the least a page shows while an agent may look and no panel is there to say so. It goes along
 * with the agent's side of debugsy, so on its own it takes no more of the kit than it shows: 1,650 bytes gzip at most.
 */
import { containEvents, putOnTop, undoHiding } from "./bare-host";
import type { ShadowHost } from "./host";
import { PILL_CSS } from "./styles";

/** As long as either stylesheet takes to let it go */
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

function add(parent: Node, tag: string, attributes: Readonly<Record<string, string>> = {}): HTMLElement {
  const made = document.createElement(tag);
  for (const name in attributes) made.setAttribute(name, attributes[name]!);
  return parent.appendChild(made);
}

/** A host with nothing but the pill to come in it, usable while one of the page's dialogs is open */
function makeBareHost(): HTMLElement {
  const host = document.createElement("devtools-agent-pill");
  const shadowRoot = host.attachShadow({ mode: "open" });
  try {
    // Needs no permission from the page's CSP
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(PILL_CSS);
    shadowRoot.adoptedStyleSheets = [sheet];
  } catch {
    // an older browser
    add(shadowRoot, "style").textContent = PILL_CSS;
  }
  // For as long as the element lives
  undoHiding(host);
  containEvents(host, () => true, ["click"]);
  return host;
}

export function mountHeadlessAgentPill({ shadowHost, onKill, onPair, onReconnect, ...state }: AgentPillOptions): AgentPill {
  if (navigator.webdriver) return { element: null, update() {}, remove() {} };
  const own = shadowHost ? null : makeBareHost();
  const element = add((own ?? shadowHost!.element).shadowRoot!, "div", { class: "dbg-pill", role: "group", "aria-label": "Agent" });
  const status = add(element, "span", { class: "dbg-word", role: "status" });
  const lamp = add(status, "span", { class: "dbg-lamp" });
  const label = status.appendChild(new Text());
  // Which of the two it is stays the same for as long as the pill is there
  const onLink = onPair ?? onReconnect;
  const link = add(element, "button", { class: "dbg-word", "data-tone": "led" });
  link.onclick = () => onLink?.();
  // Last, at the end that stays where it is whatever comes and goes before it
  const kill = add(element, "button", { class: "dbg-word", "data-tone": "caution", title: "Cut the agent off" });
  kill.textContent = "Kill";
  kill.onclick = () => {
    if (removed) return;
    onKill();
    remove();
  };

  let removed = false;
  const remove = (): void => {
    if (removed) return;
    removed = true;
    element.inert = true;
    element.dataset.leaving = "";
    setTimeout(() => (own ?? element).remove(), LEAVE_MS);
  };
  const update = (next?: Partial<AgentPillState>): void => {
    if (removed) return;
    Object.assign(state, next);
    const { mode, connected = true, pairingCode } = state;
    const code = connected || !pairingCode ? "" : ` ${pairingCode}`;
    if (connected) lamp.dataset.tone = mode === "read" ? "led" : "warn";
    else delete lamp.dataset.tone;
    status.title = connected ? `May ${MAY[mode]} this page` : "";
    label.data = `Agent${onPair ? "" : code}`;
    link.textContent = onPair ? `Pair${code}` : "Reconnect";
    link.style.display = connected || !onLink ? "none" : "";
  };
  update();
  if (own) putOnTop(own);
  // Under what floats there
  else shadowHost!.portalRoot.before(element);

  return { element, update, remove };
}
