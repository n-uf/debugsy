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
  components. Keep it out of production builds by loading it only in
  development.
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
  that changed in that commit: `Card ×7 · onClick, items` (matched by name,
  so same-named instances that render together share the list). The outlines sit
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
  Thrown errors are read from React's default reports, so a root created
  with its own `onUncaughtError` or `onCaughtError` (some frameworks and
  error reporters set these) won't show them; the console warnings still
  show. Development only.
- **An ES module** with type definitions, for bundlers (Node 22.12+ can also
  `require()` it). The package exports its root, `/core` (logging without
  the panel) and `/styles` (an empty file kept for older setups).

```tsx
import { useRenderTracker, useWhyDidYouUpdate } from "@n-uf/debugsy";

function Card(props: { items: string[]; onClick: () => void }) {
  useWhyDidYouUpdate("Card", props);
  const { highlightRef } = useRenderTracker("Card", { highlight: true });
  return <div ref={highlightRef} onClick={props.onClick}>{props.items.length}</div>;
}
```

Licence: PolyForm Perimeter 1.0.1 (source-available). Third-party notices:
THIRD_PARTY_NOTICES.md.
