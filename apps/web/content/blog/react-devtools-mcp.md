---
title: "React DevTools MCP: let a coding agent see re-renders"
description: "React DevTools MCP gives a coding agent your component tree and profiler. Setup that worked on React 19.3.1, what it costs, and what it can't tell."
h1: "React DevTools MCP: let a coding agent see re-renders"
mainKeyword: "react devtools mcp"
kind: how-to
published: 2027-01-07
updated: 2027-01-07
draft: true
author: n-uf
takeaways:
  - "React DevTools MCP is Chrome DevTools MCP started with the third-party category flag, plus the react-devtools-cdt-mcp package imported in your page before React. The package is not an MCP server."
  - "Its 12 tools give an agent the component tree, props, hooks, source and a profiler. None says why a component rendered. In our run the profiler pointed at the costly component (5.6 ms of a 7.2 ms commit) but not at the cause."
  - "debugsy's experimental exposeToAgents option adds debugsy_why_rendered, which named the changed props. Chrome DevTools MCP alone can already read debugsy's console lines, one call per message."
  - "Nothing is redacted. A fake secret in a prop came out of React's props tool, debugsy's tools and a console message. Use test data."
  - "Tried on React 19.3.1 with Chrome DevTools MCP 1.16.0 and react-devtools-cdt-mcp 0.1.0. Both are experimental and may change between releases."
faq:
  - q: "Is react-devtools-cdt-mcp an MCP server?"
    a: "No. It's a library you import in the page under test, and its README says it doesn't go in your MCP client config. The server is Chrome DevTools MCP, started with the third-party category flag. Once the page loads the library, the React tools appear in that server's list of third-party tools."
  - q: "Does React DevTools MCP work with stable React?"
    a: "It did in our run. We ran stable React 19.3.1 and an experimental build, 19.3.0-experimental-b5cdbc46-20261210, and got the same tools and values. react.dev's Experimental badge says the feature is in the latest Experimental version, but neither that page nor the package README lists supported React versions."
  - q: "Can an agent see why a component re-rendered with React's tools?"
    a: "No. The 12 React tools return the tree, props, hooks, owner stacks, source locations and profiler durations, and none says what changed between renders. In our run the profiler showed where the time went. A tool that compares the passed values between renders, such as debugsy's debugsy_why_rendered, gave the cause."
  - q: "Does an agent send my props and secrets to the model?"
    a: "Whatever a tool returns reaches the model behind your agent, and none of these tools redacts anything. A fake API key in a prop appeared in React's props tool, in debugsy's tools and in a console message read through Chrome DevTools MCP. Use test data, and keep the tools off pages that hold real secrets."
  - q: "How do I turn off Chrome DevTools MCP usage statistics?"
    a: "Add --no-usage-statistics to the server's arguments, or set the environment variable CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS. Collection is on by default and also off when CI is set. Performance tools may send trace URLs to Google's CrUX service, and --no-performance-crux stops that. Both come from Chrome DevTools MCP's own README."
sources:
  - title: "React DevTools for agents (react.dev)"
    url: "https://react.dev/reference/dev-tools/react-devtools-cdt-mcp"
    checked: 2026-12-12
  - title: "react-devtools-cdt-mcp README (React repository on GitHub)"
    url: "https://github.com/react/react/tree/main/packages/react-devtools-cdt-mcp"
    checked: 2026-12-12
  - title: "Introducing third-party developer tools for Chrome DevTools for agents (Chrome for Developers)"
    url: "https://developer.chrome.com/blog/devtools-for-agents-3p-tools"
    checked: 2026-12-12
  - title: "Chrome DevTools MCP README (GitHub)"
    url: "https://github.com/ChromeDevTools/chrome-devtools-mcp"
    checked: 2026-12-12
  - title: "Chrome DevTools MCP: client configurations (GitHub)"
    url: "https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/client-configurations.md"
    checked: 2026-12-12
  - title: "Chrome DevTools MCP: configuration (GitHub)"
    url: "https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/configuration.md"
    checked: 2026-12-12
  - title: "Chrome DevTools MCP: tool reference (GitHub)"
    url: "https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/tool-reference.md"
    checked: 2026-12-12
  - title: "Connect Claude Code to tools via MCP (Claude Code docs)"
    url: "https://code.claude.com/docs/en/mcp"
    checked: 2026-12-12
  - title: "debugsy 26.12.0: package README"
    url: "https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/README.md"
    checked: 2026-12-12
  - title: "debugsy 26.12.0: changelog"
    url: "https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/CHANGELOG.md"
    checked: 2026-12-12
related:
  - /blog/how-to-use-react-devtools
  - /blog/react-debugging-tools
  - /use-cases/why-did-this-component-render
  - /blog/prevent-re-renders-react
---

React DevTools MCP is Chrome DevTools MCP plus `react-devtools-cdt-mcp`, a package from the React repository that registers 12 React tools with it. A coding agent can then read your component tree, props, hooks and source locations, and record a profile. It can't learn why a component rendered: none of the 12 tools says so. Below: the setup that worked, what the tools answered, what that costs and where your data goes.

MCP (Model Context Protocol) is how a coding agent such as Claude Code or Cursor calls tools outside itself. Chrome DevTools MCP is the Chrome team's MCP server that lets the agent drive a Chrome tab.

The package is `react-devtools-cdt-mcp`. The React DevTools browser extension is a separate tool: see [how to use React DevTools](/blog/how-to-use-react-devtools).

## What does React DevTools MCP give an agent?

| Piece | Where it runs | What it adds |
|---|---|---|
| Chrome DevTools MCP 1.16.0 | Started by your agent's client | 37 tools for driving Chrome, 39 with the third-party category |
| `react-devtools-cdt-mcp` 0.1.0 | Your page, in development builds | 12 `react_*` tools |
| debugsy 26.12.0 (optional) | Your page, development only | 3 `debugsy_*` tools |

The two extra tools in the third-party category, `list_3p_developer_tools` and `execute_3p_developer_tool`, are how a page offers tools of its own. The package's README says plainly that it is not an MCP server.

## Set up the Chrome DevTools MCP React tools

Two halves: the server your client starts, and a library in your page.

### 1. Add Chrome DevTools MCP with the third-party category

Claude Code's docs give the syntax `claude mcp add [options] <name> -- <command> [args...]`; everything after `--` goes to the server untouched. For this server:

```sh
claude mcp add chrome-devtools --scope project -- npx -y chrome-devtools-mcp@1.16.0 --categoryExperimentalThirdParty=true --no-usage-statistics
```

We didn't run this command, because it writes to your Claude Code config. Our script started the installed 1.16.0 directly with `node`, headless, with these flags plus `--isolated` and `--no-performance-crux`. We pin the version we tried; Chrome's page uses `@latest`.

For Cursor, Chrome's client page says to open Cursor Settings, then MCP, then New MCP Server, and use its standard config: the JSON below, with the category flag from Chrome's configuration page added. We didn't open Cursor.

```json
{
  "mcpServers": {
    "chrome-devtools": {
      "command": "npx",
      "args": ["-y", "chrome-devtools-mcp@latest", "--categoryExperimentalThirdParty=true"]
    }
  }
}
```

### 2. Turn off usage statistics

Chrome DevTools MCP collects usage statistics unless you opt out. Add `--no-usage-statistics`, or set `CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS`; setting `CI` also disables it. Performance tools may send trace URLs to Google's CrUX service, and `--no-performance-crux` stops that. We didn't capture network traffic, so "nothing was sent" is the option's promise, not our measurement.

### 3. Load the package before React

Install it with `npm install --save-dev react-devtools-cdt-mcp@0.1.0`. react.dev says it has to load before React, or the tools won't see your components. That's the JSX entry trap: a compiled JSX file imports React's JSX runtime, which can put React first. We didn't test what happens then; we kept `main.jsx` free of JSX and static React imports (trimmed, with our trial's URL switches removed):

```jsx
async function boot() {
  await import("react-devtools-cdt-mcp/register");
  const React = await import("react");
  const { createElement } = React;
  const { createRoot } = await import("react-dom/client");
  const { exposeToAgents } = await import("@n-uf/debugsy"); // only for the debugsy section below
  exposeToAgents(true);
  const mod = await import("./App.jsx");
  createRoot(document.getElementById("root")).render(createElement(mod.default));
}
boot();
```

This loads the package in every build; react.dev says to include it only in development builds (see what leaves your machine, below).

### 4. Pass the pageId

Chrome DevTools MCP 1.16.0 wants a `pageId` on every page tool. Without it our calls failed with `Input validation error: Invalid arguments for tool wait_for: pageId: Invalid input: expected number, received undefined`. `new_page` prints the id. React's tools are called through `execute_3p_developer_tool` with `pageId`, `toolName` and a JSON string of `params`.

## What we ran, and what we didn't

We called the tools directly with a small script, using the official MCP client SDK over stdio, and ran no AI model. The outputs are what an agent's client receives. Whether an agent finds the fix unaided is untested, and the token figures below are estimates from byte counts.

The app is 40 invoices, a search box and a "Clicked N times" button. `ResultList` is wrapped in `memo`, but `App` hands it a new object and a new function on every render, so each click re-renders the list:

```jsx
const ResultList = memo(function ResultList({ items, options, onSelect }) {
  useWhyDidYouUpdate("ResultList", { items, options, onSelect });
  // ...
});

// in App:
  // A new object and a new function on every render of App:
  const options = { dense: true, locale: "en", apiKey: FAKE_SECRET };
  const onSelect = (item) => setSelected(item);
```

We used Vite 8.4.2 and React 19.3.1 and clicked the counter three times.

## What Chrome DevTools MCP sees on its own

`take_snapshot` returns the accessibility tree: the heading, the textbox and 40 invoice buttons. The console held six messages after three clicks, none about renders (Vite, React's install hint, a favicon 404, debugsy's start-up line, a form-field warning). `evaluate_script` can run code in the page and read what it holds, but it can't see why a component rendered.

## What React's tools add

With the package loaded, the third-party list shows the `react_*` tools. On our app:

- `react_get_component_tree` returned 88 nodes. `react_find_components` with `ResultList` found `Memo(ResultList)`; the memo wrapper is part of the name.
- `react_get_component_by_uid` returned its props: the 40 items, `options` with its values, and `onSelect` as `[fn onSelect]`. The source tool's lines come from the dev server's transformed file, not your editor.
- Profiling around the three clicks reported `"commits": 3`, with a `renderDuration` of 7.2, 6.0 and 4.9 ms. In the first commit's report, `Memo(ResultList)` had an `actualDuration` of 5.6 ms of the 7.2.

That's a lead, not an explanation: in the first commit the list takes most of the time, on a click that has nothing to do with it, and the props show the object as it is now, not the one before. The overview's `componentsChanged` was 88 in every commit and 87 in the fixed app below, so we don't read it as a count of components that re-rendered.

| Question | Chrome DevTools MCP alone | React's tools | debugsy's tools |
|---|---|---|---|
| Which components exist? | DOM only | Tree and props | No |
| Where did the time go? | No | Profiler | No |
| Why did a component render? | Only through debugsy's console lines, below | No | Yes, for components with the hook |
| What did the app log? | Console tools | No | `debugsy_read_log` |

## Where debugsy comes in

debugsy is an in-process [React debug panel](/) by n-uf. Since 26.12.0 it has an experimental option for agents, off by default and development only. [Its README](https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/README.md) says it may change or go in any release, because Chrome DevTools MCP's page tools are experimental. `exposeToAgents(true)`, called in the entry file, as above, adds three read-only tools: `debugsy_why_rendered`, `debugsy_read_log` and `debugsy_status`.

You have to add the hook to a component first, as our app does, with debugsy's `dependencies` point on (we used `?debug=dependencies` in the URL). It compares from the component's second render. So when you don't know which component misbehaves, start with React's tools: the profiler tells you where to put the hook.

After three clicks, `debugsy_why_rendered` with `{"component":"ResultList"}` answered (newest record, trimmed):

```text
{
  "component": "ResultList",
  "records": [
    {
      "time": "2026-12-13T02:46:39.869Z",
      "why": "ResultList rendered with 2 passed values changed: options (new object, equal by value), onSelect (new function).",
      "renders": 1,
      "changes": {
        "options": {
          [... "from" and "to": the same three fields ...]
          "verdict": "same",
          "timesChanged": 3,
          "changesOften": true
        },
        "onSelect": {
          "from": "[Function: onSelect]",
          "to": "[Function: onSelect]",
          "verdict": "different",
          "timesChanged": 3,
          "changesOften": true
        }
      }
    },
    [... 2 more records ...]
```

Chrome DevTools MCP alone can already read debugsy's lines. With `?debug=dependencies` on, debugsy prints the same finding to the console. `list_console_messages` shows it as `[object Object]`, and `get_console_message` returns the full values, one call per message. No `exposeToAgents` needed. What the option adds is one call that returns a sentence and a verdict per value (`same`, `different` or `unknown`) for all recent renders. When a point is off, the answer says which one to turn on.

The verdict points at the fix: `options` is a new object equal by value, and `onSelect` is a new function, so `memo` never sees equal props.

```diff
-  const options = { dense: true, locale: "en", apiKey: FAKE_SECRET };
-  const onSelect = (item) => setSelected(item);
+  const options = useMemo(() => ({ dense: true, locale: "en", apiKey: FAKE_SECRET }), []);
+  const onSelect = useCallback((item) => setSelected(item), []);
```

After the same three clicks, `renderDuration` was 1.0, 0.4 and 0.4 ms, against 7.2, 6.0 and 4.9 before, and `Memo(ResultList)` was gone from the commit's component list. `debugsy_why_rendered` now answered that no render of `ResultList` is recorded, the same words it uses for a component that isn't tracked, so read it with `debugsy_status` (point on, no entries) and the profiler. That's one dev-server run, not a benchmark. If you only need to count renders, see how to check the [React render count](/use-cases/react-render-count) of a component. For when `useMemo` and `useCallback` are worth it at all, see how to [prevent re-renders in React](/blog/prevent-re-renders-react).

## What leaves your machine

Whatever a tool returns goes to the model behind your agent. We put a fake secret in `options` (`apiKey: "sk-FAKE-SECRET-4f9a1c-not-a-real-key"`) and searched every answer for it.

| Tool | Answers that contained it |
|---|---|
| `react_get_component_by_uid` | 5 of 5 (with hooks, also debugsy's saved previous props) |
| `debugsy_why_rendered` | 4 of 20 calls: every answer with records |
| `debugsy_read_log` | 1 of 7: the unfiltered one |
| `get_console_message` | 2 of 3: the lines that carry the data |
| Tree, find, commit report, profiling, source, stacks, snapshot, console list | 0 |

Nothing is redacted in any of them. debugsy's README says in bold not to log secrets on a page you expose. The `react-devtools-cdt-mcp` README says its tools can expose props and hook values, and to use them in trusted sessions. Chrome DevTools MCP's README says it exposes the browser's content to its client. react.dev's page for the package has no such warning in the text we read.

So use fake or test data on any page an agent opens, and leave the category flag off when you don't need it. debugsy's agent access is off by default, and `exposeToAgents(false)` switches it off again.

In a production build, debugsy's tools aren't there: `exposeToAgents` does nothing, and the built files held no `debugsy_` string. Two things still ship. `useWhyDidYouUpdate` keeps printing to the console whenever its `dependencies` point is on (for example with `?debug=dependencies` in the URL), values and the fake secret included, so guard it; the README describes a stub alias, and with it nothing was logged in our run. And `react-devtools-cdt-mcp/register`, if imported unconditionally, ships and answers: 17.7 KB gzipped in our app, with minified names and `null` timings.

## What does it cost?

Our token estimate is the answer's UTF-8 bytes divided by 4 (low) and by 3 (high): a rule of thumb, not a tokenizer count.

| What | Size | Tokens (estimate) |
|---|---|---|
| Chrome DevTools MCP tool list, 37 tools | 35.6 KB | 8.9k to 11.9k |
| `new_page` answer with React's tool list | 6.0 KB | 1.5k to 2.0k |
| Same with debugsy's list too | 9.1 KB | 2.3k to 3.0k |
| `react_get_component_tree`, 88 nodes | 14.4 KB | 3.6k to 4.8k |
| `react_get_commit_report`, one commit | 11.9 KB | 3.0k to 4.0k |
| `debugsy_why_rendered`, 3 renders | 2.6 KB | 0.6k to 0.9k |

The fixed costs dominate: the tool definitions (37.1 KB with the category on), and a third-party tool list that every `new_page`, `list_pages`, `navigate_page` and `select_page` answer repeats, 3.1 KB more with debugsy. A single debugsy answer ran 0.3 to 2.6 KB, and 5.2 KB for an unfiltered log of nine entries. The tree and commit report are large because they list DOM nodes and idle components; `react_find_components` returned 0.25 KB.

## Limits and status of React DevTools MCP

- **Experimental.** react.dev says the package is built on an experimental API in Chrome DevTools MCP, and that its tools and output may change between releases. The package README asks for Chrome DevTools MCP 1.3.0 or newer. Chrome's blog (June 18, 2026) says the feature is in Chrome DevTools for agents starting with version 0.25.0. We tried 1.16.0.
- **React versions.** react.dev's Experimental badge says the feature is in the latest Experimental version. Stable React 19.3.1 and 19.3.0-experimental-b5cdbc46-20261210 gave the same tools and values.
- **Development only.** react.dev says the data exists only in development builds and that the package slows your app.
- **Not tested:** a real agent, `npx` as clients start it, a visible (headed) Chrome, `claude mcp add`, Cursor, Windows, loading the package after React, Next.js, Storybook, other Chrome DevTools MCP versions, apps beyond 40 rows.

Install debugsy with `npm i @n-uf/debugsy`; it needs React 19 and is source-available under PolyForm Perimeter 1.0.1. For other tools, see [debugging tools for React](/blog/react-debugging-tools); for the hook on its own, how to [find what causes a re-render in React](/use-cases/why-did-this-component-render).

debugsy is independent and not affiliated with Meta or the React team (React DevTools, `react-devtools-cdt-mcp`), Google (Chrome DevTools MCP), Anthropic (Claude Code) or the makers of Cursor.
