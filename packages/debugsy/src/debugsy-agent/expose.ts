/**
 * `exposeToAgents(true)`: a coding agent connected to the page through Chrome DevTools MCP can read debugsy's log.
 *
 * Chrome DevTools MCP, started with `--categoryExperimentalThirdParty=true`, dispatches a `devtoolstooldiscovery`
 * event on `window` after it opens or navigates a page, when an agent lists the page's tools, and again before it runs
 * one of them. It takes what a listener hands to the event's `respondWith`. So this is one listener, with no server
 * and no network: nothing leaves the page unless such a client asks for it.
 *
 * The registration lives under a `Symbol.for` key, so a second copy of debugsy or an HMR reload finds it and doesn't
 * register twice. The first copy keeps it until it's switched off, from whichever copy; it reads the page's one log.
 */
import { isDevelopment } from "../shared/dev-mode";
import { agentTools } from "./agent-tools";
import type { AgentAnswer } from "./agent-answer";

const DISCOVERY_EVENT = "devtoolstooldiscovery";

interface AgentHolder {
  /** The listener on the page, while the tools are exposed */
  listener?: (event: Event) => void;
}

function holder(): AgentHolder {
  const page = globalThis as unknown as Record<symbol, AgentHolder | undefined>;
  return (page[Symbol.for("@n-uf/debugsy/agent")] ??= {});
}

/** The tool group, which answers only while `isExposed`: the client may keep it after exposeToAgents(false) */
function toolGroup(isExposed: () => boolean): object {
  const answering =
    (execute: (args?: unknown) => AgentAnswer) =>
    (args?: unknown): AgentAnswer => {
      if (!isExposed()) {
        return {
          error:
            "The page has switched this copy of debugsy's tools off. List the page's tools again; if debugsy's aren't " +
            "there, the app has to call exposeToAgents(true).",
        };
      }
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
    tools: agentTools().map((tool) => ({ ...tool, execute: answering(tool.execute) })),
  };
}

/**
 * Lets a coding agent read debugsy's log through Chrome DevTools MCP (started with
 * `--categoryExperimentalThirdParty=true`): why a component re-rendered, the log's entries and what is being
 * recorded. Read-only, off by default, and the same for every copy of debugsy on the page.
 *
 * What the agent reads goes to its model: messages, logged data and the values passed to `useWhyDidYouUpdate`. Long
 * values are cut, but nothing is redacted, so don't log secrets on a page you expose. Only `exposeToAgents(false)`
 * switches the tools off; `exposeConsole(false)` doesn't.
 *
 * Development only: in a production build it does nothing, even where `useWhyDidYouUpdate` logs.
 *
 * @experimental Chrome DevTools MCP's page tools are experimental, so this may change or go in any release.
 */
export function exposeToAgents(on: boolean): void {
  if (!isDevelopment()) return;
  // The same question again, written out: a bundler answers this one itself and drops `expose` from a production build
  if (process.env.NODE_ENV !== "production") expose(on);
}

function expose(on: boolean): void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  const h = holder();
  if (!on) {
    if (h.listener) window.removeEventListener(DISCOVERY_EVENT, h.listener);
    h.listener = undefined;
    return;
  }
  if (h.listener) return;
  const listener = (event: Event): void => {
    const { respondWith } = event as Event & { respondWith?: unknown };
    if (typeof respondWith !== "function") return;
    try {
      respondWith.call(event, group);
    } catch {
      // The client refused the tools: that's its affair, not an error of the page
    }
  };
  const group = toolGroup(() => h.listener === listener);
  h.listener = listener;
  window.addEventListener(DISCOVERY_EVENT, listener);
}
