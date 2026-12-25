---
title: "Debug a Next.js app: server, browser and VS Code"
description: "Debug a Next.js app with --inspect, Chrome DevTools or VS Code: server and browser breakpoints, where logs show up, and why breakpoints stay gray."
h1: "How to debug a Next.js app, server and browser"
mainKeyword: "debug next js app"
kind: how-to
published: 2026-11-30
updated: 2026-12-12
draft: false
author: n-uf
takeaways:
  - "Next.js's debugging guide (v16.4.5, last updated August 25, 2026) covers browser code in Chrome or Firefox DevTools, server code with the --inspect flag, and VS Code through a .vscode/launch.json file."
  - "For server code, start the dev server with npm run dev -- --inspect, open chrome://inspect and click inspect under Remote Target. --inspect-brk and --inspect-wait have to go through NODE_OPTIONS instead."
  - "A Client Component renders on the server and again in the browser on a direct visit, so its console.log appears in both the terminal and the browser console."
  - "Next.js turns source maps on in development and off for the browser in production builds unless productionBrowserSourceMaps is true. Production builds also omit server source maps."
  - "debugsy's panel runs in the browser and shows what Client Components log there. A dsy call during a server render is dropped, unless runWithDebugsyScope or a collector takes it."
faq:
  - q: "How do I debug a Next.js app in VS Code?"
    a: "Create .vscode/launch.json at the project root with the configurations from Next.js's debugging guide, open the Debug panel, pick one such as \"Next.js: debug full stack\" and press F5. The server-side configuration runs npm run dev -- --inspect, and the client-side one opens http://localhost:3000 in Chrome. If your app runs on another port, replace 3000 in the url."
  - q: "How do I debug Next.js server-side code?"
    a: "Start the dev server with the --inspect flag (npm run dev -- --inspect), open chrome://inspect in Chrome, find your app under Remote Target and click inspect. In VS Code, the \"Next.js: debug server-side\" configuration starts the dev server with --inspect. Node.js's debugging guide says the inspector listens on 127.0.0.1:9229 by default."
  - q: "How do I run a Next.js app in debug mode?"
    a: "Pass --inspect to the dev server: npm run dev -- --inspect, or pnpm dev --inspect with pnpm. To pause before your code starts, use --inspect-brk, which Next.js's guide says has to be set through NODE_OPTIONS: NODE_OPTIONS=--inspect-brk next dev. The same goes for --inspect-wait."
  - q: "Why are my Next.js breakpoints not working?"
    a: "A gray, hollow breakpoint is unverified. VS Code says that happens when no source map exists or the map can't map between the source and the generated JavaScript. Hover it for the message, then run Debug: Diagnose Breakpoint Problems. Also check you're debugging next dev: Next.js disables browser source maps in production builds unless productionBrowserSourceMaps is on."
  - q: "How do I debug Next.js in the browser?"
    a: "Run next dev, open the app, open Chrome DevTools and go to the Sources tab. Code that reaches a debugger statement pauses there, or press Ctrl+P (⌘+P on a Mac) to find a file and set a breakpoint by hand. Your files appear under paths that start with webpack://_N_E/./."
sources:
  - title: "How to use debugging tools with Next.js (nextjs.org, v16.4.5, last updated August 25, 2026)"
    url: "https://nextjs.org/docs/app/guides/debugging"
    checked: 2026-11-03
  - title: "The Server and Client Boundary (nextjs.org)"
    url: "https://nextjs.org/docs/app/guides/server-and-client-boundary"
    checked: 2026-11-03
  - title: "Server and Client Components (nextjs.org)"
    url: "https://nextjs.org/docs/app/getting-started/server-and-client-components"
    checked: 2026-11-03
  - title: "Layouts and Pages (nextjs.org)"
    url: "https://nextjs.org/docs/app/getting-started/layouts-and-pages"
    checked: 2026-11-03
  - title: "logging (next.config.js, nextjs.org)"
    url: "https://nextjs.org/docs/app/api-reference/config/next-config-js/logging"
    checked: 2026-11-03
  - title: "productionBrowserSourceMaps (nextjs.org)"
    url: "https://nextjs.org/docs/app/api-reference/config/next-config-js/productionBrowserSourceMaps"
    checked: 2026-11-03
  - title: "reactStrictMode (nextjs.org)"
    url: "https://nextjs.org/docs/app/api-reference/config/next-config-js/reactStrictMode"
    checked: 2026-11-03
  - title: "Building your application: debug prerender errors (nextjs.org)"
    url: "https://nextjs.org/docs/app/guides/building"
    checked: 2026-11-03
  - title: "Debugging Node.js (nodejs.org)"
    url: "https://nodejs.org/learn/getting-started/debugging"
    checked: 2026-11-03
  - title: "Browser debugging in VS Code"
    url: "https://code.visualstudio.com/docs/nodejs/browser-debugging"
    checked: 2026-11-03
  - title: "Node.js debugging in VS Code: source maps and breakpoint tips"
    url: "https://code.visualstudio.com/docs/nodejs/nodejs-debugging"
    checked: 2026-11-03
  - title: "Using React in Visual Studio Code"
    url: "https://code.visualstudio.com/docs/nodejs/reactjs-tutorial"
    checked: 2026-11-03
  - title: "Debug your original code instead of deployed with source maps (Chrome DevTools)"
    url: "https://developer.chrome.com/docs/devtools/javascript/source-maps"
    checked: 2026-11-03
  - title: "StrictMode (react.dev)"
    url: "https://react.dev/reference/react/StrictMode"
    checked: 2026-11-03
  - title: "debugsy 0.0.0-v2: package README"
    url: "https://github.com/n-uf/debugsy/blob/v0.0.0-v2/packages/debugsy/README.md"
    checked: 2026-12-25
related:
  - /blog/how-to-debug-react-app
  - /blog/react-debugging-tools
  - /
---

To debug a Next.js app, first work out where the code runs. Browser code is debugged in the browser, in the Sources tab of Chrome or Firefox DevTools or from a VS Code launch configuration. Server code needs the dev server started with `--inspect` and a debugger attached to it, from `chrome://inspect` or VS Code. Next.js's own debugging guide covers both and says frontend and backend code get full source maps. We follow that guide (v16.4.5 on the page we read, last updated August 25, 2026) and add what other Next.js pages say about logs and source maps.

## Where does your Next.js code run?

Next.js's Server and Client Boundary page answers this with a table: a Server Component runs on the server and not in the browser, and a Client Component runs in both. On a direct visit, a Client Component renders on the server and again in the browser during hydration. On a client-side navigation the server sends the RSC Payload, and the component renders in the browser without server-rendered HTML.

| Code | Where it runs | Debug it with |
|---|---|---|
| Server Component | Server only | `--inspect`, from Chrome or VS Code |
| Client Component, direct visit | Server, then the browser | `--inspect` for the server render, browser DevTools for the browser |
| Client Component, client-side navigation | Browser | Browser DevTools, or a VS Code `chrome` configuration |

So a bug in a Client Component can sit in either place. If it shows up only after a client-side navigation, start with the browser.

## Debug Next.js server-side code with --inspect

The guide says to pass `--inspect` to the dev server:

```bash
pnpm dev --inspect      # pnpm
npm run dev -- --inspect  # npm
yarn dev --inspect      # yarn
bun run dev --inspect   # bun
```

The flag's value goes to the underlying Node.js process, and the output starts with a line like this one from the guide:

```text
Debugger listening on ws://127.0.0.1:9229/0cf90313-350d-4466-a748-cd60f4e47c95
```

Node.js's debugging guide says `--inspect` listens on `127.0.0.1:9229` by default. To attach from Chrome, the Next.js guide has four steps:

1. Open a new tab and visit `chrome://inspect`.
2. Look for your Next.js application in the **Remote Target** section.
3. Click **inspect** to open a separate DevTools window.
4. Go to the **Sources** tab.

In Firefox, go to `about:debugging`, click **This Firefox**, find the app under **Remote Targets** and click **Inspect**.

To set a breakpoint, press `Ctrl+P` (`⌘+P` on a Mac) and search for the file. Server files have paths that start with `webpack://{application-name}/./`, where the name comes from your `package.json`.

### Pause before the app code runs

The guide says `--inspect-brk` and `--inspect-wait` have to be set through `NODE_OPTIONS`:

```bash
NODE_OPTIONS=--inspect-brk next dev
```

Node.js's flag table says `--inspect-brk` breaks before user code starts, and `--inspect-wait` waits for a debugger to be attached. Our advice: reach for one of them when the code you want to stop in runs once at start-up, which a debugger attached later would miss.

### Debugging a server in Docker

For a container, the guide suggests `--inspect=0.0.0.0`, which allows remote debugging access from outside localhost. Node.js's page spells out the cost: with the debugger bound to a public IP address or to `0.0.0.0`, any client that can reach it can connect without restriction and run arbitrary code. Put firewalls and access controls in front of it.

### Open the server inspector from the error overlay

On a server error, the error overlay shows a Node.js icon under the Next.js version indicator. Clicking it copies a DevTools URL to your clipboard; open that URL in a new tab to inspect the server process.

## Debug a Next.js app in the browser

Start the dev server as usual with `next dev` and open `http://localhost:3000`, or whatever URL you use. Open DevTools and go to the **Sources** tab in Chrome, or **Debugger** in Firefox.

When client code reaches a `debugger` statement, execution pauses and the file opens in the debug area. You can also press `Ctrl+P` (`⌘+P` on a Mac), find a file and click a line number to set a breakpoint. Your files have paths starting with `webpack://_N_E/./`.

For React itself, the guide points to the React Developer Tools browser extension, to inspect components, edit props and state and find performance problems. The guide on how to [debug a React app](/blog/how-to-debug-react-app) covers breakpoints, the Network panel and the extension, and the [React JS debugging tools](/blog/react-debugging-tools) comparison sets them next to the render tools.

## Debug Next.js in VS Code with launch.json

Create `.vscode/launch.json` at the project root with the guide's configurations:

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Next.js: debug server-side",
      "type": "node-terminal",
      "request": "launch",
      "command": "npm run dev -- --inspect"
    },
    {
      "name": "Next.js: debug client-side",
      "type": "chrome",
      "request": "launch",
      "url": "http://localhost:3000"
    },
    {
      "name": "Next.js: debug client-side (Firefox)",
      "type": "firefox",
      "request": "launch",
      "url": "http://localhost:3000",
      "reAttach": true,
      "pathMappings": [
        {
          "url": "webpack://_N_E",
          "path": "${workspaceFolder}"
        }
      ]
    },
    {
      "name": "Next.js: debug full stack",
      "type": "node",
      "request": "launch",
      "program": "${workspaceFolder}/node_modules/next/dist/bin/next",
      "runtimeArgs": ["--inspect"],
      "skipFiles": ["<node_internals>/**"],
      "serverReadyAction": {
        "action": "debugWithEdge",
        "killOnServerStop": true,
        "pattern": "- Local:.+(https?://.+)",
        "uriFormat": "%s",
        "webRoot": "${workspaceFolder}"
      }
    }
  ]
}
```

Open the Debug panel (`Ctrl+Shift+D` on Windows and Linux, `⇧+⌘+D` on a Mac), select a configuration and press `F5`, or run **Debug: Start Debugging** from the Command Palette.

Pick the entry by where the code runs. "Next.js: debug server-side" starts the dev server with `--inspect` in a terminal. "Next.js: debug client-side" launches Chrome at the URL. "Next.js: debug full stack" runs Next.js under the debugger and opens a browser once the server is ready. The Firefox entry needs the Firefox Debugger extension for VS Code.

{{live:/blog/debug-react-vscode}}For a plain React app with a Vite dev server, which has no server code to attach to, see how to [debug React in VS Code](/blog/debug-react-vscode) with a browser launch configuration.{{/live}}

The guide lists the edits you may need:

- `npm run dev` can be `yarn dev` or `pnpm dev`.
- In the full stack entry, `debugWithEdge` launches Edge. For Chrome, change it to `debugWithChrome`.
- If your app starts on another port, replace `3000` in `http://localhost:3000`.
- If you run Next.js from a directory other than the root, as in a Turborepo, add `cwd` to the server-side and full stack entries, for example `"cwd": "${workspaceFolder}/apps/web"`.

In JetBrains WebStorm, the guide has you create a **JavaScript Debug** configuration with `http://localhost:3000` as the URL and run it. You then have two applications in debug mode: the Next.js Node application and the browser application.

## Where do console.log calls show up?

For a Client Component, the Server and Client Boundary page answers with an example. On a direct visit the log appears in the terminal and in the browser console, because the component renders in both places:

```tsx
'use client'

export default function Hello() {
  console.log('Hello rendered') // on a direct visit: server, then browser
  return <p>Hello</p>
}
```

After a client-side navigation, the page says, the component renders in the browser, so look for its log in the browser console. A Server Component doesn't run in the browser at all, so its logs won't be in the browser console. None of the Next.js pages we read says where a route handler's `console.log` goes. If you can't find the output, run with `--inspect` and read the value at a breakpoint in the handler.

The `logging` page in `next.config.js` covers what the terminal shows during development. Server Function calls are logged by default, with the function name, arguments and duration. `browserToTerminal` forwards browser console output to the terminal, which the page says is useful for debugging client-side code without checking the browser's developer tools:

```js
module.exports = {
  logging: {
    browserToTerminal: true,
  },
}
```

`true` forwards all console output, `'warn'` only warnings and errors (the page's table marks it as the default), `'error'` only errors, and `false` turns forwarding off. A `console.log('Hello World')` in a button's click handler in `app/page.tsx` then prints `[browser] Hello World (app/page.tsx:8:17)` in the terminal. The option was added in v16.2.0.

A log that appears twice is usually Strict Mode. Next.js's page says it has been `true` by default with the App Router since 13.5.1, and react.dev says it re-renders components and re-runs Effects an extra time in development. More on the extra render in [when React re-renders](/blog/when-does-react-re-render), and on the Effect in why [useEffect runs twice](/blog/useeffect-runs-twice).

## Why are my Next.js breakpoints not working in VS Code?

Each row comes from a Next.js, VS Code or Chrome page.

| What you see | What the docs say | Try |
|---|---|---|
| Gray, hollow breakpoint in VS Code | Unverified: no source map exists, or it can't map between the source and the generated JavaScript. The hover reads "Breakpoint ignored because generated code not found (source map problem?)" | Run **Debug: Diagnose Breakpoint Problems** while debugging. Check that `.js.map` files or inlined maps exist. Try a `debugger` statement |
| A Server Component breakpoint never hits in browser DevTools | A Server Component doesn't run in the browser | Attach with `--inspect`, or use the server-side entry |
| A breakpoint in start-up code doesn't hit | VS Code's React tutorial: that code ran before the debugger attached, so refresh the page | Refresh. For server start-up, `NODE_OPTIONS=--inspect-brk` |
| Works under `next dev`, not in a build | Browser source maps are off in production builds; server code is minified and its source maps omitted | Debug `next dev`. For prerender errors, `next build --debug-prerender` |
| App on another port, or in a monorepo subfolder | Replace `3000` in the `url`; add `cwd` to the server-side and full stack entries | Edit the entry |
| Chrome shows bundles, not your files | Make sure **JavaScript source maps** is checked under Settings > Preferences > Sources | Check it |

Two more details from VS Code's pages. Opening a folder with the wrong case, such as `code FOO` for a folder `foo/`, can stop source maps resolving. And `webRoot`, the root directory used for source map resolution in browser configurations, defaults to your workspace folder, so the guide's client-side entry gets that without setting it.

### Production builds

Next.js's `productionBrowserSourceMaps` page says browser source maps are disabled in production builds, to prevent leaking your source on the client, unless you set `productionBrowserSourceMaps: true`. That makes `next build` slower and use more memory. For server code, the building page offers `next build --debug-prerender`: it turns off server minification and turns on server source maps, for more detailed stack traces. Don't deploy builds made with it.

Decoding minified React errors and reporting what users hit are covered in [debugging a React app in production](/blog/how-to-debug-react-app).

## Log what a Client Component sees with debugsy

A breakpoint shows one moment. For "which value changed on which render", a log that stays in the page helps, and debugsy is one of several tools that keep one ([how they compare](/blog/react-debugging-tools)). It's an in-process [React debug panel](/) by n-uf, and the panel runs in the browser. It doesn't show what happens in Server Components, route handlers or Server Functions: on a server, a `dsy` call keeps nothing unless you wrap the request in `runWithDebugsyScope` from `@n-uf/debugsy/node`, and that log stays on the server. It doesn't replace `--inspect`, and it doesn't stop a render or a loop. It only logs.

Install debugsy with `npm i @n-uf/debugsy`. The panel and hooks need React 19.

**Still on debugsy 26.12.x or older?** There the panel is `<DebugsyLook />`, the hook is `useWhyDidYouUpdate` from `@n-uf/debugsy/core`, modules come from `registerModule`, and the hook's point is `dependencies`. The new version drops all of these, as the [migration notes](https://github.com/n-uf/debugsy/blob/v0.0.0-v2/packages/debugsy/README.md#migrating-from-v1) explain.

Import the panel from `/panel` and render it in the root layout, which can stay a Server Component:

```tsx
// app/layout.tsx
import type { ReactNode } from "react";
import { DebugsyPanel } from "@n-uf/debugsy/panel";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <DebugsyPanel />
      </body>
    </html>
  );
}
```

In a production build `/panel` renders nothing, so you don't need a dynamic `import()` or a `NODE_ENV` check around it. The same import works in a Client Component.

The panel starts hidden. Alt+Shift+D (⌥⇧D on a Mac) shows the tray, and a second press shows the full log, with a find field and filters. **Clear** empties the log and **Close** hides the panel.

Then log from the component you're chasing:

```tsx
"use client";

import { useEffect } from "react";
import { defineModule } from "@n-uf/debugsy";
import { useWhyRendered } from "@n-uf/debugsy/react";

const cart = defineModule("cart", {
  label: "Cart",
  description: "Cart state and totals",
  points: {
    totals: { label: "Totals", description: "Totals recomputed" },
  },
});

export function CartSummary({ items, coupon }: { items: string[]; coupon: string | null }) {
  useWhyRendered("CartSummary", { items, coupon });

  useEffect(() => {
    cart.totals.info("items changed", { count: items.length });
  }, [items]);

  return <p>{items.length} items</p>;
}
```

A point of your own is off until you switch it on, and a call to it before then is dropped. Switch `cart:totals` on in the panel, with `dsy.enable("cart:totals")` in code (`dsy` comes from `@n-uf/debugsy`), or with `?debug=cart:totals` in the address. The render lines have their own point, `perf:renders`: click Deps in the panel, or use `?debug=cart:totals,perf:renders` to get both. In our run under `next dev` (Next.js 16.5.3, debugsy 0.0.0-v2, 2026-12-25), adding an item and then applying a coupon logged these lines among the `cart:totals` ones:

```text
CartSummary: items value-changed
CartSummary: coupon type-changed
```

`coupon` went from `null` to a string, hence `type-changed`. A new array with the same content would read `equal-recreated`. [Finding what causes a re-render](/use-cases/why-did-this-component-render) goes further.

The log call sits in an effect on purpose. On a server debugsy keeps nothing, because every request would share the log, so a call in the component body would be dropped during the server render. On the first load you'll see `items changed` twice, which is Strict Mode. If the effect fires more often than you expect, see how to check [which dependency changed](/use-cases/useeffect-which-dependency-changed).

### What stays in a production build

`useWhyRendered` and `useRenderTracker` do nothing in a production build. The core stays: `dsy` and your modules keep working, logged values turn into their type and size, and `?debug=` is ignored by default. To take the core out too, let the Next.js plugin put a no-op version in its place:

```ts
// next.config.ts, for Turbopack and webpack
import type { NextConfig } from "next";
import { withDebugsyNext } from "@n-uf/debugsy/next";

const nextConfig: NextConfig = {};

export default withDebugsyNext(nextConfig, { prodMode: "strip" });
```

We built the layout and `CartSummary` above with Next.js 16.5.3 and debugsy 0.0.0-v2 on 2026-12-25, and compared the gzip level 9 size of the JavaScript the home page requests with the same page without debugsy. Without the plugin it grew by 3,434 bytes with Turbopack and 3,428 bytes with webpack. With `prodMode: "strip"` it grew by 343 and 347 bytes. Your app will measure differently.

debugsy itself sends no telemetry, and keeps what you switch on in `localStorage`. `useWhyRendered` sees only the components where you call it, and only the values you pass in. For plain logging in the browser, here's [how logging libraries for React compare](/blog/react-logging-library).

debugsy is independent and not affiliated with Vercel, the Next.js project, Microsoft, Google, Mozilla, JetBrains, the Node.js project or Meta.
