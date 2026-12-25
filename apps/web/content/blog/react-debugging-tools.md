---
title: "React JS debugging tools, by the job you need done"
description: "React JS debugging tools sorted by job: components, renders, profiling, breakpoints, network, Next.js and logs, with where each one runs."
h1: "React JS debugging tools, sorted by what you need to see"
mainKeyword: "react js debugging tools"
kind: best-tools
published: 2026-11-12
updated: 2026-12-12
draft: false
author: n-uf
takeaways:
  - "No one tool covers every debugging job in a React app: React Developer Tools shows components, props and state, Chrome DevTools or VS Code handle breakpoints, and render tools like React Scan report re-renders."
  - "React Developer Tools runs as a browser extension for Chrome, Firefox and Edge, as a standalone app for Safari and other browsers, and as the built-in React Native DevTools in React Native."
  - "React Scan, why-did-you-render, React Render Tracker and debugsy all report re-renders, but they hook in differently: a script or extension, a patch of React, a script plus a UI, or a hook you call per component."
  - "Next.js documents debugging server and client code with VS Code, Chrome DevTools or Firefox DevTools, using a launch.json file or the --inspect flag."
  - "debugsy is one entry among these. It's a panel inside your app for React 19, its render lines cover only the components where you call its hooks, and it doesn't replace React DevTools."
faq:
  - q: "What is the best tool to debug React?"
    a: "There isn't one; it depends on the job. React's own page calls the React Developer Tools browser extension the easiest way to debug websites built with React, and it covers components, props and state. To step through code you set breakpoints in Chrome DevTools or VS Code, and for re-renders you add a render tool."
  - q: "Is there a React DevTools alternative?"
    a: "Not for the component tree, by the pages we read. React Developer Tools comes in three forms (browser extension, standalone app, React Native DevTools); use another if the extension isn't available. React Scan, why-did-you-render, React Render Tracker and debugsy each add render information, though React Render Tracker calls itself a complement to React DevTools and debugsy doesn't replace it."
  - q: "What is React Scan?"
    a: "React Scan automatically detects performance issues in a React app and highlights the components to optimize, says its README. You add it with a script tag, the react-scan package (npx -y react-scan@latest init sets it up) or a browser extension. It's MIT licensed; its README now opens with a note recommending React Doctor, a separate tool."
  - q: "What tools does Next.js recommend for debugging?"
    a: "Its debugging guide names the VS Code debugger, Chrome DevTools and Firefox DevTools, with full source maps for frontend and backend code, and says any debugger that can attach to Node.js works too. For VS Code it gives a .vscode/launch.json with server-side, client-side and full-stack configurations. For React-specific inspection it points to the React Developer Tools extension."
  - q: "Does React DevTools work in production builds?"
    a: "The extension still shows its tabs there, going by its own popup in React's repository: on a page using the production build of React, it says the Components and Profiler tabs will appear. React's DevTools page on react.dev doesn't cover production builds. React Render Tracker's README says, for its own tool, that a production build captures less data."
sources:
  - title: "React Developer Tools (react.dev)"
    url: "https://react.dev/learn/react-developer-tools"
    checked: 2026-11-03
  - title: "react-devtools README (React repository on GitHub)"
    url: "https://github.com/facebook/react/tree/main/packages/react-devtools"
    checked: 2026-11-03
  - title: "React DevTools extension popup for production builds (React repository)"
    url: "https://github.com/facebook/react/blob/main/packages/react-devtools-extensions/popups/production.html"
    checked: 2026-11-03
  - title: "React DevTools source: GeneralSettings.js (setting label)"
    url: "https://github.com/facebook/react/blob/main/packages/react-devtools-shared/src/devtools/views/Settings/GeneralSettings.js"
    checked: 2026-11-03
  - title: "React DevTools source: ProfilerSettings.js (setting label)"
    url: "https://github.com/facebook/react/blob/main/packages/react-devtools-shared/src/devtools/views/Settings/ProfilerSettings.js"
    checked: 2026-11-03
  - title: "React DevTools source: WhatChanged.js (\"Why did this render?\")"
    url: "https://github.com/facebook/react/blob/main/packages/react-devtools-shared/src/devtools/views/Profiler/WhatChanged.js"
    checked: 2026-11-03
  - title: "Chrome DevTools overview (Chrome for Developers)"
    url: "https://developer.chrome.com/docs/devtools/overview"
    checked: 2026-11-03
  - title: "Debug JavaScript (Chrome for Developers)"
    url: "https://developer.chrome.com/docs/devtools/javascript"
    checked: 2026-11-03
  - title: "Inspect network activity (Chrome for Developers)"
    url: "https://developer.chrome.com/docs/devtools/network"
    checked: 2026-11-03
  - title: "React Scan README (GitHub)"
    url: "https://github.com/aidenybai/react-scan"
    checked: 2026-11-03
  - title: "why-did-you-render README (GitHub)"
    url: "https://github.com/welldone-software/why-did-you-render"
    checked: 2026-11-03
  - title: "React Render Tracker README (GitHub)"
    url: "https://github.com/lahmatiy/react-render-tracker"
    checked: 2026-11-03
  - title: "Browser debugging in VS Code"
    url: "https://code.visualstudio.com/docs/nodejs/browser-debugging"
    checked: 2026-11-03
  - title: "Using React in Visual Studio Code"
    url: "https://code.visualstudio.com/docs/nodejs/reactjs-tutorial"
    checked: 2026-11-03
  - title: "How to use debugging tools with Next.js (nextjs.org)"
    url: "https://nextjs.org/docs/app/guides/debugging"
    checked: 2026-11-03
  - title: "Reactotron README (GitHub)"
    url: "https://github.com/infinitered/reactotron"
    checked: 2026-11-03
  - title: "Reactotron quick start for React JS (Infinite Red docs)"
    url: "https://docs.infinite.red/reactotron/quick-start/react-js/"
    checked: 2026-11-03
  - title: "react-devtools on npm (registry data: licence)"
    url: "https://registry.npmjs.org/react-devtools/latest"
    checked: 2026-11-03
  - title: "react-scan on npm (registry data: licence, React peer range)"
    url: "https://registry.npmjs.org/react-scan/latest"
    checked: 2026-11-03
  - title: "@welldone-software/why-did-you-render on npm (registry data: licence, React peer range)"
    url: "https://registry.npmjs.org/@welldone-software/why-did-you-render/latest"
    checked: 2026-11-03
  - title: "react-render-tracker on npm (registry data: licence)"
    url: "https://registry.npmjs.org/react-render-tracker/latest"
    checked: 2026-11-03
  - title: "reactotron-react-js on npm (registry data: licence)"
    url: "https://registry.npmjs.org/reactotron-react-js/latest"
    checked: 2026-11-03
  - title: "debugsy 0.0.0-v2: package README"
    url: "https://github.com/n-uf/debugsy/blob/v0.0.0-v2/packages/debugsy/README.md"
    checked: 2026-12-25
related:
  - /blog/why-did-you-render-alternative
  - /use-cases/react-render-count
  - /
---

Most React JS debugging tools do one job, so pick them by the job in front of you. React Developer Tools shows the component tree with props and state. Chrome DevTools, or the debugger built into VS Code, sets breakpoints and shows network requests. React Scan, why-did-you-render, React Render Tracker and debugsy each report re-renders, in different ways. Reactotron is a desktop app for state and API calls, and Next.js has a debugging guide for its server and client code. Below: what each one is, where it runs and what it asks of you.

This isn't a ranking. What we say about another tool comes from its own README or docs page, read on 2026-11-03; where a page is silent, so are we. debugsy is made by n-uf, who publish this site. It gets one section here, and that section says what it doesn't do.

## The React debug tools at a glance

| Tool | Job | Where it runs | Setup | Licence or cost, as its pages say |
|---|---|---|---|---|
| Chrome DevTools | Breakpoints, console, network, performance | Built into Chrome | Open it | Not stated |
| React Developer Tools | Components, props, state, profiling | Browser extension, standalone app, React Native DevTools | Install the extension, or `react-devtools` | MIT (npm) |
| React Scan | Highlights renders and slow components | In the page: script tag, package or browser extension | `npx -y react-scan@latest init` | MIT |
| why-did-you-render | Logs potentially avoidable re-renders | In your app, patches React | Dev dependency, Babel `importSource`, `wdyr.js` | MIT |
| React Render Tracker | Component tree over time, update events | In the page, a browser devtools tab or another tab | One `<script>` tag | MIT |
| VS Code debugger | Breakpoints and stepping in the editor | Editor | `launch.json` | Not stated |
| Next.js debugging | Server and client code of a Next.js app | VS Code, Chrome or Firefox DevTools | `launch.json` or `--inspect` | Not stated |
| Reactotron | State, API requests, logs, benchmarks | Desktop app plus a dev dependency | Download the app, `reactotron-react-js` | Open source and free to use (README) |
| debugsy | Render and effect logs, errors, debug messages | Panel inside your app | Install from npm, mount, hooks | PolyForm Perimeter 1.0.1; no price published |

"Not stated" means the pages we read don't say. "MIT (npm)" comes from the package's npm registry data; the other licences are in the README.

## React debug tools in Chrome

Chrome's overview calls Chrome DevTools a set of web developer tools built directly into the browser. Each panel has a job: Elements for the DOM and CSS, Console for messages and running JavaScript, Sources for debugging JavaScript, Network for network activity, Performance for load and runtime performance, Memory for memory problems.

None of them knows about React components. That's what the React Developer Tools extension adds: on a site built with React, react.dev says, you get Components and Profiler panels. The extension is available for Chrome, Firefox and Edge.

## Inspect components, props and state

This is React Developer Tools' job. react.dev says to use it to inspect components, edit props and state, and identify performance problems, and calls the browser extension the easiest way to debug websites built with React.

For Safari and other browsers, react.dev has you install the `react-devtools` package, run `react-devtools` in a terminal and add `<script src="http://localhost:8097"></script>` at the start of your page's `<head>`. The package's README says to remove that line before you deploy to production. In React Native, react.dev points to React Native DevTools, the built-in debugger that integrates React Developer Tools.

{{live:/blog/how-to-use-react-devtools}}For a walk through the Components tab, the Profiler and the settings worth turning on, see the guide on [how to use React DevTools](/blog/how-to-use-react-devtools).{{/live}}

## See which components render, and why

React Developer Tools can show this without touching your code. Its General settings have "Highlight updates when components render", and its Profiler settings have "Record why each component rendered while profiling". Tick the second, record a session, select a component, and the "Why did this render?" section lists what changed, such as "The parent component rendered." (labels checked in the DevTools source on GitHub). You only get that for the sessions you record. {{live:/blog/highlight-react-re-renders}}For the first of those settings, our guide to [highlighting React re-renders](/blog/highlight-react-re-renders) covers what to check when nothing is highlighted, and other tools that show renders.{{/live}}

React Scan's README says it automatically detects performance issues in a React app, needs no code changes, and highlights the components you need to optimize, with a toolbar on the page. Setup is `npx -y react-scan@latest init`, or `npm install -D react-scan` plus a script tag. The README has examples for Next.js (App Router and Pages Router), Vite and Remix, and a guide to the browser extension. Its `dangerouslyForceRunInProduction` option defaults to `false` and is marked "not recommended". The README now opens with a note: you can still use React Scan, but the authors recommend React Doctor, which it describes as bringing React Scan's performance focus to coding agents.

why-did-you-render patches React to notify you about potentially avoidable re-renders. Its README says the latest version was tested with React 19 only (older readmes cover React 18 and 16–17), and that it should never be used in production, because it slows React down and patches it. Setup in Next.js and Vite, and the other options, are in the guide to a [why did you render alternative](/blog/why-did-you-render-alternative).

React Render Tracker shows the component tree over time and an event log for a selected component. Its README says it's not a replacement for React DevTools but a complement, and that it supports React 16.9+, fully only with a development build. You add one `<script>` before your app; `data-config="inpage:true"` opens its UI in the page.

debugsy works the other way round from a patch: you call a hook in the component you care about. More in its section below.

Sometimes you just want a number. A [React render count](/use-cases/react-render-count) is quicker to get than a cause. When you want the cause, the walkthrough on how to [find what causes a re-render in React](/use-cases/why-did-this-component-render) compares three ways.

## Profile what's slow

React Developer Tools has a Profiler panel. Chrome's Performance panel is for finding ways to improve load and runtime performance. The first looks at React's rendering, the second at the whole page.

Measure before you change code. The why-did-you-render README itself says not all re-renders are bad, that cutting them can have a negligible effect, and that you should measure with the React DevTools Profiler. debugsy has no flame charts and doesn't replace either one.

## Step through code

For a logic bug, set a breakpoint. Chrome's debugging tutorial says breakpoints can find bugs faster than `console.log`: a breakpoint pauses your code in the middle of its execution and shows the values of all variables at that moment, where `console.log` shows only the ones you thought to print. Open the Sources panel to set one. A `debugger` statement in client code pauses it too, as the Next.js guide notes.

You can do the same from the editor. VS Code's page says it includes a built-in debugger for Edge and Chrome. Create `.vscode/launch.json` and press F5:

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "type": "msedge",
      "request": "launch",
      "name": "Launch Edge against localhost",
      "url": "http://localhost:3000",
      "webRoot": "${workspaceFolder}"
    }
  ]
}
```

Put your dev server's port in `url`, and replace `msedge` with `chrome` to debug in Chrome. VS Code's React tutorial then has you click the gutter to set a breakpoint, step with F10, and inspect variables and the call stack.

A breakpoint shows one moment. "This renders more than I expect" needs something that records over time.

{{live:/blog/how-to-debug-react-app}}[A walkthrough of debugging a React app](/blog/how-to-debug-react-app) shows where breakpoints fit alongside reading the error, React DevTools, logging and production builds.{{/live}}

## Watch network requests and app state

Chrome's Network panel is for checking that resources download or upload as expected, and for inspecting one request's headers, content and size.

Reactotron is a different shape: a desktop app (macOS, Linux and Windows builds on its releases page) that your app connects to. Its README lists viewing application state, showing API requests and responses, quick performance benchmarks and messages similar to `console.log`. It says you plug it in as a dev dependency, so it adds nothing to your production builds. For React on the web, the quick start installs `reactotron-react-js` and calls `Reactotron.configure().connect()`. The same page admits that on its own this is a complicated version of `console.log`, and that Reactotron shines once you plug in Redux, global error tracking and network watching. Neither page says which React versions it supports.

## Log what happened

Chrome's Console panel shows messages and runs JavaScript. Reactotron has `Reactotron.log`. {{live:/blog/react-logging-library}}To pick a logger for the browser, our [React logging library](/blog/react-logging-library) comparison covers `debug`, `loglevel`, `pino`, `consola` and debugsy.{{/live}} debugsy has named debug points, next.

## Where debugsy fits, and what it doesn't do

debugsy is an in-process [React debug panel](/) by n-uf: a component you mount in your own app that shows one ordered log of structured debug messages, errors and what changed between renders. The source is on [GitHub](https://github.com/n-uf/debugsy).

```tsx
import { defineModule } from "@n-uf/debugsy";
import { useWhyRendered } from "@n-uf/debugsy/react";

// <DebugsyPanel /> from "@n-uf/debugsy/panel" is mounted once, near the app root

const auth = defineModule("auth", {
  label: "Auth",
  description: "Sign-in and session",
  points: {
    session: { label: "Session", description: "Session lifecycle" },
  },
});

auth.session.warn("expired", { ttl: 3600 });

function CheckoutForm({ values, errors, onSubmit }: Props) {
  useWhyRendered("CheckoutForm", { values, errors, onSubmit });
  // ...
}
```

**Still on debugsy 26.12.x or older?** There the panel is `<DebugsyLook />`, the hook is `useWhyDidYouUpdate` from `@n-uf/debugsy/core`, modules come from `registerModule`, and the hook's point is `dependencies`. The new version drops all of these; see the [migration notes](https://github.com/n-uf/debugsy/blob/v0.0.0-v2/packages/debugsy/README.md#migrating-from-v1).

A debug point is a named log channel, written `module:point`. The levels are `debug`, `info`, `success`, `warn`, `error` and `critical`. Your own points start off, and a message to a point that's off is dropped: switch one on in the panel, with `?debug=auth:session` in the address, or with `dsy.enable("auth:*")`, `dsy` being an export of the package root.

`useWhyRendered` compares the values you pass from one commit to the next and logs the ones that changed: a new object with the same content reads `equal-recreated`, a new function `fn-recreated`. Its lines need the `perf:renders` point, which starts off: click Deps in the panel. `useEffectTracker` logs an effect's runs the same way, with the dependencies that changed. `useRenderTracker` (more on [counting renders in React](/use-cases/react-render-count)) warns when a component commits more than 20 times, or mounts more than 4 times, within a second. The panel starts hidden. Alt+Shift+D (⌥⇧D on a Mac) shows the tray, a second press the full log, with a find field, filters and a view of renders by component. If a component loops until React throws, see the guide to [this React error](/blog/maximum-update-depth-exceeded).

What it doesn't do:

- It isn't a browser extension, a profiler with flame charts, or a replacement for React DevTools.
- Its render lines cover only the components where you call its hooks, and only the values you pass in. To have a state or context change named, pass that value too.
- It doesn't stop a render loop. `useRenderTracker` warns and calls your `onExcessive`.
- Its hooks and panel need React 19 and `react-dom`, so not React 18 or React Native.
- In a production build the panel from `/panel` renders nothing and the hooks do nothing. The core stays, `dsy` and your modules, with logged values shown as type and size, and a build plugin can strip it too. The package README gives about 4.1 KB (minified and gzipped, without React) for `defineModule` and `dsy`, about 7.3 KB for everything `@n-uf/debugsy` exports, about 240 bytes for `useWhyRendered`, `useRenderTracker` and `<DebugsyProfiler>` together and about 132 bytes for `/panel`.
- It sends no telemetry and has no hosted service. Log lines leave the page only if you set that up, with a collector, a batch sink or `enableAgent()` for a coding agent.

Install debugsy with `npm i @n-uf/debugsy`. The licence is PolyForm Perimeter 1.0.1: the source is public and any use is allowed except providing others a product that competes with debugsy. It isn't MIT, and no price is published. The mount steps are on the [home page](/).

## Next.js debugging tools

Next.js has its own debugging guide (v16.4.5 on the page we read, last updated August 25, 2026). It says you can debug frontend and backend code with full source maps using the VS Code debugger, Chrome DevTools or Firefox DevTools, and that any debugger that can attach to Node.js works too.

For VS Code, the guide gives a `.vscode/launch.json` with configurations named "Next.js: debug server-side" (it runs `npm run dev -- --inspect`), "Next.js: debug client-side" and "Next.js: debug full stack". For client code in Chrome, open the Sources tab; when you search, your files have paths starting with `webpack://_N_E/./`. For server code, start the dev server with `--inspect`, open `chrome://inspect` and pick your app under Remote Target. On a server error, the error overlay shows a Node.js icon; clicking it copies a DevTools URL you can open to inspect the server.

For React-specific inspection, the guide points to the React Developer Tools extension. The render tools above work in a Next.js app too: React Scan's README has App Router and Pages Router examples, and debugsy's panel can sit in the root layout, with its hooks in Client Components. {{live:/blog/debug-next-js-app}}Our walkthrough on how to [debug a Next.js app](/blog/debug-next-js-app) covers the server, browser and VS Code routes from that guide, and where logs show up.{{/live}}

## React DevTools alternatives

If "alternative" means another way to see the component tree, the pages we read name one tool in three forms: the browser extension, the standalone `react-devtools` app for Safari and other browsers, and React Native DevTools. That's the answer when the extension isn't available to you. It isn't a different product.

If it means other ways to see why something rendered, React Scan, why-did-you-render, React Render Tracker and debugsy all add render information beyond DevTools' update highlighting and recorded Profiler sessions. React Render Tracker calls itself a complement to React DevTools, and debugsy doesn't replace it either: it has no component tree. Reactotron is a second tool for state and network more than for components. The [why-did-you-render alternatives](/blog/why-did-you-render-alternative) guide compares the render tools in detail.

## Which React JS debugging tools to start with

Match the symptom to the tool:

- A component shows the wrong props or state: React Developer Tools, Components panel.
- A function returns the wrong value, or you need to step through it: breakpoints in Chrome's Sources panel or VS Code.
- A request fails or sends the wrong body: Chrome's Network panel, or Reactotron if you want API calls and state in a desktop app.
- The page feels slow and you don't know where: the Profiler for React work, the Performance panel for the whole page.
- Something re-renders and you don't know which component: React DevTools with "Record why each component rendered" first. Then React Scan or React Render Tracker to see it highlighted or tracked over time, why-did-you-render for console notices, or debugsy for a log in the page. The how-to on [why a component re-rendered](/use-cases/why-did-this-component-render) goes through the causes and fixes.
- The page freezes, or React reports "Maximum update depth exceeded": read the [fix for that error](/blog/maximum-update-depth-exceeded), then log which value changes on every render.
- A Next.js error appears on the server: `--inspect`, or the full stack launch configuration from the Next.js guide.

Whatever you pick, watch what reaches production. The why-did-you-render README says never to use it there. React Scan's README marks forcing it to run in production as not recommended, and React Render Tracker's says a production build captures less data. debugsy's panel and hooks do nothing there, while its core stays in the bundle.

debugsy is independent. It isn't affiliated with Meta, the React team, Google, Microsoft, Vercel or the authors of React Scan, why-did-you-render, React Render Tracker or Reactotron.
