/**
 * Chrome DevTools MCP, started with `--categoryExperimentalThirdParty=true`, asks a page for its tools by a
 * `devtoolstooldiscovery` event with a `respondWith`. This answers with the same nine, over the same kernel.
 */
import { TOOL_NAMES } from "./rpc";
import type { AgentKernel } from "./types";

export function answerDevToolsMcp(kernel: AgentKernel, ended: AbortSignal): void {
  const tools = TOOL_NAMES().map((name) => ({
    name,
    description: `${name.replace("_", " ")}: see the README of @n-uf/debugsy-mcp for its parameters. Start with debugsy_overview.`,
    inputSchema: { type: "object", properties: {} },
    execute: async (args?: unknown): Promise<unknown> => JSON.parse(await kernel.call(name, args)),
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
