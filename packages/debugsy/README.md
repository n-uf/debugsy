# @n-uf/debugsy

> [!CAUTION]
> ## Not yet stable
>
> **debugsy is young and still changing. Its API, panel and log format are not final.**
>
> Version numbers are dates (YY.M.R), not semantic versions, so any release may break things, including
> the exports you call, the panel's controls and the shape of the log entries you read. Pin an exact version and read the
> [CHANGELOG](https://github.com/n-uf/debugsy/blob/main/packages/debugsy/CHANGELOG.md) before you upgrade. If you need a stable React debugging tool, use
> [React Developer Tools](https://react.dev/learn/react-developer-tools) for components and renders.

In-process React debugging panel: structured logs, render and dependency
tracking, module LEDs and a virtualised log view. https://debugsy.n-uf.com

```sh
npm i @n-uf/debugsy
```

Mount `<DebugsyLook />` from a client component. That's the whole setup: no
CSS import, no Tailwind, no bundler config.

```tsx
"use client";

import { DebugsyLook, dsy, registerModule } from "@n-uf/debugsy";

registerModule("auth", {
  label: "Auth",
  emoji: "🔐",
  description: "Sign-in and session state",
  points: {
    session: {
      emoji: "🔑",
      label: "Session",
      description: "Session refresh and expiry",
    },
  },
});

// Point keys are bare and shared by all modules: "session", not "auth.session".
dsy.warn("session", "Session expired", { ttlSeconds: 0 });

export function DebugPanel() {
  return <DebugsyLook />;
}
```

Press ⌘+D (Ctrl+D) to show the panel and again to expand it; Esc closes it.

A point logs nothing until it's on: its LED in the panel, `?debug=session` in
the URL, or `dsy.enable("session")`. In development, a call that names a point
no module registered warns once in the console.

- **React 19** (`react` and `react-dom` are peer dependencies). Works in the
  Next.js App Router, Vite and other React 19 apps.
- **Client only.** The package is marked `"use client"`: import it from client
  components. A development check around the JSX does not keep it out of a
  production build; see [Keeping it out of production](#keeping-it-out-of-production).
- **Styles itself.** The panel renders its own scoped stylesheet, so it looks
  the same in a Tailwind app and a plain one, and the app's CSS doesn't leak
  into it. To retune colours, override the `--dbg-*` tokens on `.dbg-root`.
- **Light or dark.** `<DebugsyLook theme="light" />`: `"dark"` (default),
  `"light"`, `"system"` (follows the OS), `"surface"` (cool grey), `"paper"`
  (warm) or `"contrast"` (black on white).
- **Logging without the panel.** Code that only logs (a library, a shared
  package) imports from `@n-uf/debugsy/core`: `dsy`, `registerModule`,
  `useDebugsy`, `useRenderTracker` and `useWhyDidYouUpdate`, with no UI. The
  app mounts `<DebugsyLook />` from the root as usual, and the two share one
  state, so the panel shows what the core logged.
- **Console command.** `window.debugsy` (`debugsy.help()` lists the commands)
  is there in development and left off in production builds, so a live site
  doesn't offer its log to every visitor's console. `exposeConsole(true)`
  puts it on, for example once your own debug gate lets someone in;
  `exposeConsole(false)` takes it off. Logging, the hooks and the panel work
  either way. It hides the log from casual reach only: the log stays in the
  page's memory, so don't log secrets in production.
- **Render highlight that says why.** `useRenderTracker(name, { highlight:
  true })` hands back `highlightRef`; put it on the component's element and
  each committed render flashes an outline there with the render count. When
  `useWhyDidYouUpdate` runs under the same name, the label names the props
  that changed in that commit: `Card ×7 · items (same value), onClick`
  (matched by name, so same-named instances that render together share the
  list). `same value` marks a new value that equals the old one by content;
  `Card ×7 · own state, context or parent` says that nothing you passed
  changed (see [Why a component rendered](#why-a-component-rendered)). The outlines sit
  in one click-through layer drawn once per frame, so the page itself isn't
  re-rendered or re-laid out to show them. `highlightRenders(false)` (or the
  panel's Flash word) turns all of them off; the choice is saved. Development
  only: in a production build the ref does nothing and no layer is made.
- **React's warnings in the panel.** `captureReactWarnings(true)` (or
  `<DebugsyLook captureReactWarnings />`) puts React's "Cannot update a
  component (`X`) while rendering a different component (`Y`)", "Too many
  re-renders" and "Maximum update depth exceeded" in the `react` point, with
  the components' names. A warning that repeats is one entry with a count.
  The `errors` point gets the page's uncaught errors and unhandled
  rejections. Both points turn on when you opt in. The console still prints
  everything first, unchanged; `captureReactWarnings(false)` puts it back.
  Where React gives one (development), an entry's data has `ownerStack`,
  the components that created the one concerned. To hear warnings from the
  first render too, see [Warnings from the first render](#warnings-from-the-first-render).
  Thrown errors are read from React's default reports, so a root created
  with its own `onUncaughtError` or `onCaughtError` (some frameworks and
  error reporters set these) won't show them; the console warnings still
  show. Development only.
- **An ES module** with type definitions, for bundlers (Node 22.12+ can also
  `require()` it). The package exports its root, `/core` (logging without
  the panel) and `/styles` (an empty file kept for older setups).

## Why a component rendered

```tsx
import { useRenderTracker, useWhyDidYouUpdate } from "@n-uf/debugsy";

function Card(props: { items: string[]; onClick: () => void }) {
  useWhyDidYouUpdate("Card", props);
  const { highlightRef } = useRenderTracker("Card", { highlight: true });
  return <div ref={highlightRef} onClick={props.onClick}>{props.items.length}</div>;
}
```

`useWhyDidYouUpdate(name, props)` compares each render with the one before it,
from the second on, and logs what changed in the `dependencies` point (turn
it on like any point). A value counts as changed when `Object.is` says so, as
in React. With the highlight on, the same finding is the label on the box:

- `Card ×7 · items (same value), onClick`: `items` is a new array that equals
  the old one by content, `onClick` is a new function. The log line for the
  array reads `📦 [Card] items: object changed (#5), same value`.
- When every changed value is equal by value, one more line follows:
  `♻️ [Card] Avoidable unless its own state or context changed: every changed
  value is equal by value`.
- When nothing you passed changed, the label reads
  `Card ×7 · own state, context or parent`, and the log says
  `🔁 [Card] Rendered with no passed value changed: own state, context or its
  parent`. At the Normal level only the first of a run is written; Verbose and
  Debug write every one, at most one per `throttleMs`.

debugsy sees only the values you pass in. It can't see a component's state or
context, so it never calls a render avoidable on its own: the line says
"unless its own state or context changed". To have state and context named,
pass them beside the props:

```tsx
import { useContext, useState } from "react";
import { useWhyDidYouUpdate } from "@n-uf/debugsy";

function Card(props: { items: string[] }) {
  const [open, setOpen] = useState(false);
  const theme = useContext(ThemeContext);
  useWhyDidYouUpdate("Card", { ...props, open, theme });
  return <button onClick={() => setOpen(!open)}>{props.items.length}</button>;
}
```

How far "equal by value" goes: arrays, plain objects, `Date`, `Map`, `Set` and
React elements are compared by content, up to 10 levels and 1,000 values per
changed key. Two different functions are always different, and no getter is
run. Class instances, DOM nodes and the like are equal only if they are the
same object; anything not fully compared, or past the limits, is left unmarked
rather than called equal.

Changes are never lost to `throttleMs`: it limits how often lines are
written, not what is compared. Changes inside the window are held, joined
into one line (`object changed (#5) in 3 renders`) and written when it ends.

A component that renders on every log entry (`useDebugSubscription`) and
passes values that change on every render keeps itself rendering, once per
`throttleMs`, because the lines it writes are log entries too.

## Keeping it out of production

The rule: only a dynamic `import()` behind the development check keeps the
panel's code out of a production build. The package has side effects, so a
static import stays in the build even when the JSX around it is dead code. In
gzip, measured on 26.12.0 over the same app without debugsy, `<DebugsyLook />`
behind a check but statically imported costs:

- Vite: about 31 KB more for visitors to download.
- Next.js 16.5.1 with Turbopack: up to about 57 KB more on the page from a
  Server Component, less from a `"use client"` file (about 41 KB against 54 KB
  from a Server Component when measured on 26.11.7).
- Next.js 16.5.1 with webpack, imported in a Server Component: the panel goes
  to a chunk the page never requests, so visitors download 0 bytes of it, but
  the build output still grows by about 62 KB. A `"use client"` file that
  imports it does send it to visitors.

Don't write `import.meta.env.DEV && <DebugsyLook />` or
`process.env.NODE_ENV === "development" && <DebugsyLook />` on a static
import.

Vite: load it lazily. This adds 18 bytes gzip to the production build.

```tsx
import { lazy, Suspense } from "react";

const DebugsyLook = import.meta.env.DEV
  ? lazy(() => import("@n-uf/debugsy").then((m) => ({ default: m.DebugsyLook })))
  : () => null;

export function DevPanel() {
  return <Suspense><DebugsyLook /></Suspense>;
}
```

Or mount it in its own root from `main.tsx`; the production output is then
byte for byte the app without debugsy:

```tsx
import { createRoot } from "react-dom/client";

if (import.meta.env.DEV) {
  import("@n-uf/debugsy").then(({ DebugsyLook }) =>
    createRoot(document.body.appendChild(document.createElement("div"))).render(<DebugsyLook />));
}
```

Next.js App Router: `await import()` in the Server Component `app/layout.tsx`.
Nothing reaches the browser in a production build (0 bytes, Turbopack and
webpack).

```tsx
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const DebugsyLook =
    process.env.NODE_ENV === "development" ? (await import("@n-uf/debugsy")).DebugsyLook : null;
  return (
    <html lang="en">
      <body>
        {children}
        {DebugsyLook && <DebugsyLook />}
      </body>
    </html>
  );
}
```

From a `"use client"` component use `React.lazy` as in the Vite snippet, with
`process.env.NODE_ENV === "development"` as the check. `next/dynamic` works
too, but its loader adds 1.2 to 1.4 KB gzip.

The hooks and `dsy` are different: you call them inside components, so no
check can hide them, and they ship to production. From `@n-uf/debugsy/core`
they add 19 to 20 KB gzip; from the root, 37 to 52 KB, because the root pulls
in the panel. Import them from `/core` in code that only logs. To ship
nothing, alias the package to a stub in production builds only. That adds
about 70 bytes gzip.

```ts
// src/debugsy-stub.ts: every name the app imports, with the shape it reads
const noop = () => {};
export const dsy: any = new Proxy({}, { get: () => noop });
export const useWhyDidYouUpdate = (_name: string, _props: unknown) => ({
  changesCount: 0,
  hasFrequentChanges: false,
  changeTypes: [],
  frequentChangeTypes: [],
});
export const useRenderTracker = (_name: string, _options?: unknown) =>
  ({ highlightRef: noop }) as any;
```

```ts
// vite.config.ts
import path from "node:path";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  resolve: {
    alias:
      mode === "production"
        ? [{ find: /^@n-uf\/debugsy(\/core)?$/, replacement: path.resolve("src/debugsy-stub.ts") }]
        : [],
  },
}));
```

In Next.js set the same alias only in the production build: under
`turbopack.resolveAlias` and in `webpack(config)` as
`config.resolve.alias["@n-uf/debugsy$"]` and `["@n-uf/debugsy/core$"]`. The
stub has to export every name the app imports (`registerModule`,
`useDebugsy` and so on need a line too): a missing one fails the Vite and
Turbopack builds, while webpack only warns and then fails at prerender. Types
need no stub.

`useWhyDidYouUpdate` logs wherever the `dependencies` point is on, production
builds included, and anyone can turn the point on for a live page by adding
`?debug=dependencies` to its address. So values show only when `NODE_ENV` is
`"development"` or `"test"`. In any other build, production included, its lines
name the changed props and their verdicts, and show each value as a type label
(`‹string›`, `‹number›`, `‹object›`, `‹array of 2›`). This depends on your
bundler setting `NODE_ENV`, the same switch React uses. What your app logs
itself with `dsy` shows in full, so don't log secrets. The highlight and its
labels, warning capture and the agent tools are development only.

## Warnings from the first render

`<DebugsyLook captureReactWarnings />` starts listening after the first
render, so a warning React gives during it is missed. To hear those too, call
`captureReactWarnings(true)` at module level in the entry file, before the
app renders:

```tsx
import { captureReactWarnings } from "@n-uf/debugsy";

captureReactWarnings(true);
```

This is a static import, so it ships with the app (see above); in an app that
must ship nothing, make the call inside a development-only dynamic import that
you await before the first render. That form wasn't measured. Captured
warnings carry React's owner stack (`ownerStack` in the entry's data) when
React gives one.

## Find a line

The panel's Find field filters the log as you type. A line stays when its
message, its point's name or one of its tags contains the text, ignoring case.
It is plain text, no patterns, and the lines' data isn't searched. Next to it,
All, Warnings and Errors keep every level, `warn` and worse, or `error` and
worse. Text, level, chosen tags and module apply together. The field also
narrows the tags on offer; tags are still picked by their chips.

Esc clears the text while the field has focus; with the field empty, Esc
closes the panel as before. Keys typed in the field aren't heard by the
panel's shortcuts or the app's, except ⌘/Ctrl+D and ⌘/Ctrl+K. When the filters
hide everything, Clear filters resets text, level and tags.

## Storybook

Tested on Storybook 11.0.5 with React and Vite. In `.storybook/preview.tsx`:

```tsx
import type { Preview } from "@storybook/react-vite";
import { captureReactWarnings, DebugsyLook } from "@n-uf/debugsy";

captureReactWarnings(true); // before the first story renders

const preview: Preview = {
  decorators: [
    (Story) => (
      <>
        <Story />
        <DebugsyLook />
      </>
    ),
  ],
};

export default preview;
```

The panel closes when you switch stories.

No lines about renders appear until the `dependencies` point is on: click
Deps in the panel, or add `&debug=dependencies` to the address of the preview
iframe (the manager's address doesn't pass it on). The first render after you
switch it on is the baseline, so there is nothing to compare it with yet.

A docs page renders several stories, and the decorator above puts one panel in
each story's block. To show the panel only in a story's own view, check
`context.viewMode === "story"` in the decorator.

`storybook build` ships the panel like any other production build. To leave it
out with the [stub alias](#keeping-it-out-of-production), the stub must also
export what the preview imports:

```ts
export const captureReactWarnings = (_on?: boolean) => {};
export const DebugsyLook = () => null;
```

## Next to React Developer Tools

Tested with the extension 8.0.0 (in Chrome for Testing 159, with React
19.3.1): the panel, the
highlights and the captured warnings work, and the console output is the same
with the extension as without. The extension's own Components panel wasn't
tested.

## Coding agents (experimental)

`exposeToAgents(true)` lets a coding agent read debugsy's log through
[Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp).
It is off by default and does nothing in a production build. It may change
or go in any release, because Chrome DevTools MCP's page tools are
experimental.

```tsx
import { exposeToAgents } from "@n-uf/debugsy";

exposeToAgents(true);
```

Start Chrome DevTools MCP with `--categoryExperimentalThirdParty=true` (tried
with 1.16.0). The page's tools then show up in the client's list of third-party
tools. There are three, all read-only; they change no setting and no entry:

- `debugsy_why_rendered`: why a component re-rendered. Give it the name
  passed to `useWhyDidYouUpdate`. It returns the newest records, each with a
  sentence, every changed value before and after, and its verdict. Use it when
  a component renders too often or when you don't expect it to.
- `debugsy_read_log`: the newest entries, filtered by `point`, `level` (the
  least severe to include) and `text` (as the Find field matches). Use it to
  see what the app did around a problem: its own lines, React's warnings,
  errors.
- `debugsy_status`: which points are on, how render tracking is set, whether
  warnings are captured and how many entries the log holds. Use it first,
  and when another tool finds nothing; a tool whose point is off says which to
  turn on.

There is no server and no network: the page answers when the client asks.
**What an agent reads goes to its model: messages, logged data and the
values passed to `useWhyDidYouUpdate`. Long values are cut, but nothing is
redacted, so don't log secrets on a page you expose.**
`exposeToAgents(false)` switches the tools off. It does not hide the log from
an agent that controls the browser: Chrome DevTools MCP reads console lines in
full (`get_console_message`) and can run scripts in the page.

Licence: PolyForm Perimeter 1.0.1 (source-available). Third-party notices:
THIRD_PARTY_NOTICES.md.
