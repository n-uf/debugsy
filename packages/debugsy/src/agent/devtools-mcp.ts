/**
 * Chrome DevTools MCP, started with `--categoryExperimentalThirdParty=true`, asks a page for its tools by a
 * `devtoolstooldiscovery` event with a `respondWith`. This answers with debugsy's nine, over the same kernel.
 */
import { DEBUGSY_TOOLS } from "./tools";
import type { AgentKernel } from "./types";

export function answerDevToolsMcp(kernel: AgentKernel, ended: AbortSignal): void {
  const tools = DEBUGSY_TOOLS.map(({ name, description, inputSchema }) => ({
    name: `debugsy_${name}`,
    description,
    inputSchema,
    execute: async (args?: unknown): Promise<unknown> => JSON.parse(await kernel.call(`debugsy_${name}`, args)),
  }));
  const group = { name: "debugsy", description: "The debug log, renders and errors of this React page, redacted.", tools };
  window.addEventListener(
    "devtoolstooldiscovery",
    (event) => {
      const { respondWith } = event as Event & { respondWith?: unknown };
      if (typeof respondWith !== "function") return;
      try {
        Reflect.apply(respondWith, event, [group]);
      } catch {
        // the client's affair, not the page's
      }
    },
    { signal: ended },
  );
}
