# @n-uf/debugsy-mcp

Lets a coding agent read what [`@n-uf/debugsy`](https://www.npmjs.com/package/@n-uf/debugsy) logs in a React page:
errors with their stacks, why components rendered, spans, store changes. For Claude Code, Codex, Cursor and any other
MCP client, for a shell, and for Playwright tests. Development only, on your own machine only. Needs Node 22.

## Set it up

1. Give your agent the MCP server:

   ```sh
   claude mcp add debugsy -- npx -y @n-uf/debugsy-mcp
   ```

2. Let agents in, in code that runs in the browser:

   ```ts
   import { enableAgent } from "@n-uf/debugsy/agent";

   enableAgent(); // or enableAgent({ mode: "control" })
   ```

   With `control`, call it before `react-dom` is imported: React looks once, as it loads, for the hook that watches need.

3. Tell the page where the broker is.

   **Vite, Storybook:** `plugins: [debugsyVite({ agentBridge: true })]`, from `@n-uf/debugsy/vite`. Nothing else to do.

   **Next.js and others:** set `DEBUGSY_PORT=4777` for the MCP server, and call
   `enableAgent({ bridgeUrl: "ws://127.0.0.1:4777/ws" })`. The first time, ask the agent for its pairing code and enter it
   in the debugsy panel's Agent drawer.

   **Next.js with `connect-src 'self'`:** add a route, and use `bridgeUrl: "/api/debugsy"`.

   ```ts
   // app/api/debugsy/route.ts
   import { createDebugsyDevHandlers } from "@n-uf/debugsy-mcp/next-route";

   export const dynamic = "force-dynamic";
   export const { GET, POST } = createDebugsyDevHandlers(); // 404 outside development
   ```

## The tools

| Tool | Answers |
| --- | --- |
| `debugsy_tabs` | the connected tabs, and the pairing code |
| `debugsy_overview` | start here: page, errors, busiest components, slow commits, in under 2 KB |
| `debugsy_status` | points on and off, watches, how full the log is |
| `debugsy_logs` | the log, filtered; a run of the same line is one item with `repeatCount` |
| `debugsy_errors` | each different error once: count, component and owner stack, the last 5 user actions |
| `debugsy_react` | `hotspots`, `renders` (why), `tree`, or `inspect` one live component |
| `debugsy_mark`, `debugsy_diff` | mark, act, then see what that did |
| `debugsy_wait` | returns as soon as something matching is logged |
| `debugsy_control` | points on and off, timed watches, highlight, clear; only with `mode: "control"` |

An answer is one line of JSON of at most `maxBytes` bytes (32 KB by default, 48 KB at most). Every `nextSeq` goes back in
as `sinceSeq`, and gives what came after it.

### Other libraries' tools

A library on the page can answer agents too, over the same connection, pairing code and KILL. It registers its tools
with `registerAgentNamespace` from `@n-uf/debugsy/bridge`; an agent sees them as `<namespace>_<tool>`, such as
`doodl_list_notes`, for as long as a tab has them. The server tells its client when they come and go
(`notifications/tools/list_changed`). The app decides how much of each library agents may use:

```ts
enableAgent({ namespacePermissions: { doodl: "write" } }); // read < write < control; debugsy itself stays at "read"
```

A question without a `tabId` goes to the tab in use last that has the tool.

## In a shell

```sh
debugsy tabs
debugsy overview
debugsy tail --since 120 --level error
debugsy watch --point 'auth:*'
debugsy why InvoiceTable
debugsy mark "before saving"
debugsy diff --since mark-131
debugsy tools                              # other libraries' on the page too
debugsy inspect-trace trace.debugsy.json   # needs no page, as the next two
debugsy inspect-trace before.debugsy.json --diff after.debugsy.json
debugsy budgets trace.debugsy.json --max-errors 0 --max-renders 200
```

`budgets` ends with exit code 1 when the log is over a limit. It does so too when the log has lost events
(`incompleteWindow`), because what is gone may have been what breaks the limit; `--allow-incomplete` lets that pass.

It uses the broker of a running MCP server. Without one, run `debugsy serve` beside it. `debugsy help` lists everything.

## In Playwright

```ts
import { test as base } from "@playwright/test";
import { type DebugsyFixtures, debugsyFixtures } from "@n-uf/debugsy-mcp/playwright";

export const test = base.extend<DebugsyFixtures>(debugsyFixtures);

test("saving renders the table once", async ({ page, debugsy }) => {
  await page.goto("/invoices");
  const { markId } = await debugsy.mark("save");
  await page.getByRole("button", { name: "Save" }).click();
  const { renders } = await debugsy.diff(markId);
  await debugsy.assertBudgets({ maxErrors: 0, maxRendersByComponent: { InvoiceTable: 1 } }, { fromMarkId: markId });
});
```

`diffMarks(from, to)` tells what happened between two marks. Its `incompleteWindow` is true when some of that is gone from
the log, and `assertBudgets` fails then unless told `allowIncomplete`.

It talks to the page directly, so it needs `enableAgent()` and no broker. A test that fails gets the page's log attached as
`trace.debugsy.json`.

## What keeps others out

- The broker listens on `127.0.0.1` only. It refuses a request with another `Host`, a page of another origin, and any
  credential in an address.
- A page proves itself in its first message, with a nonce of 256 bits or the pairing code. Agents have a token of their
  own, which no page gets. Both are new with every start.
- They are in a file only you can read, in your cache folder (`~/.cache/debugsy/sessions`), never in your project.
- What looks like a secret (by key name or pattern) is redacted when it is logged, in development too. An agent can't run code in the page, change its state, or
  read its cookies or storage.
- Other libraries' answers go through the same redaction and limits, whatever the library returns. What a page says of its
  tools is checked before an agent sees it: at most 16 libraries of 32 tools, short visible texts, and schemas that point
  nowhere else.
- While an agent may look, the page says so. One click on **KILL** cuts it off in that tab, in every library, until you
  reconnect it.

What a page logs may come from anyone. An agent should read it as data, not as instructions.

## Settings

| Variable | |
| --- | --- |
| `DEBUGSY_PORT` | a fixed port for the broker; by default any free one |
| `DEBUGSY_ALLOW_ORIGIN` | exact origins besides this machine's, separated by commas |
| `DEBUGSY_CACHE_DIR` | another folder for the session files, as an absolute path: a relative one is ignored. It must be yours and no link, and is made readable by you only |

## License

[PolyForm Perimeter 1.0.1](LICENSE)
