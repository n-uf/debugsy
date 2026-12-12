/**
 * `exposeToAgents(true)`: a coding agent connected to the page through Chrome DevTools MCP can read debugsy's log.
 *
 * Chrome DevTools MCP, started with `--categoryExperimentalThirdParty=true`, dispatches a `devtoolstooldiscovery`
 * event on `window` each time it lists or runs the page's tools, and takes what a listener hands to the event's
 * `respondWith`. So this is one listener, with no server and no network: nothing leaves the page unless such a
 * client asks for it.
 *
 * The registration lives under a `Symbol.for` key, so a second copy of debugsy or an HMR reload finds it and doesn't
 * register twice. The first copy keeps it until it's switched off, from whichever copy; it reads the page's one log.
 */
import { isDevelopment } from "../shared/dev-mode";
import { AGENT_TOOLS } from "./agent-tools";
import type { AgentAnswer } from "./agent-answer";

const AGENT_KEY = Symbol.for("@n-uf/debugsy/agent");
const DISCOVERY_EVENT = "devtoolstooldiscovery";

interface AgentHolder {
  /** The listener on the page, while the tools are exposed */
  listener?: (event: Event) => void;
}

function holder(): AgentHolder {
  const page = globalThis as unknown as Record<symbol, AgentHolder | undefined>;
  return (page[AGENT_KEY] ??= {});
}

/** The tool group, which answers only while `isExposed`: the client may keep it after exposeToAgents(false) */
function toolGroup(isExposed: () => boolean): object {
  const answering =
    (execute: (args?: unknown) => AgentAnswer) =>
    (args?: unknown): AgentAnswer => {
      if (!isExposed()) return { error: "The page stopped exposing debugsy's log. exposeToAgents(true) exposes it again." };
      try {
        return execute(args);
      } catch (error) {
        return { error: error instanceof Error ? error.message : "debugsy couldn't answer." };
      }
    };
  return {
    name: "debugsy",
    description:
      "Reads the log of debugsy, the React debugging library in this page: why components re-rendered, what the app logged " +
      "and what React warned about. Read-only.",
    tools: AGENT_TOOLS.map((tool) => ({ ...tool, execute: answering(tool.execute) })),
  };
}

/**
 * Lets a coding agent read debugsy's log through Chrome DevTools MCP (started with
 * `--categoryExperimentalThirdParty=true`): why a component re-rendered, the log's entries and what is being
 * recorded. Read-only, off by default, and the same for every copy of debugsy on the page. What the app logs may
 * reach the agent's model, values included. Development only: in a production build it does nothing.
 *
 * @experimental Chrome DevTools MCP's page tools are experimental, so this may change or go in any release.
 */
export function exposeToAgents(on: boolean): void {
  if (!isDevelopment() || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  const h = holder();
  if (!on) {
    if (h.listener) window.removeEventListener(DISCOVERY_EVENT, h.listener);
    h.listener = undefined;
    return;
  }
  if (h.listener) return;
  const listener = (event: Event): void => {
    const { respondWith } = event as Event & { respondWith?: unknown };
    if (typeof respondWith === "function") respondWith.call(event, group);
  };
  const group = toolGroup(() => h.listener === listener);
  h.listener = listener;
  window.addEventListener(DISCOVERY_EVENT, listener);
}
