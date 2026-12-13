---
title: "Highlight updates when components render in React DevTools"
description: "Where to find Highlight updates when components render in React DevTools, what to check when nothing is highlighted, and other ways to see re-renders."
h1: "Highlight updates when components render, and what to do next"
mainKeyword: "highlight updates when components render"
kind: how-to
published: 2027-01-04
updated: 2027-01-04
draft: true
author: n-uf
takeaways:
  - "\"Highlight updates when components render\" is a setting on the General tab of the React DevTools settings. The label is from the DevTools source; react.dev's DevTools page doesn't mention it."
  - "A render is React calling your component, and React changes DOM nodes only where the result differs. In our run, a child rendered five times with no DOM change."
  - "Setting state to an identical value, or mutating an array and setting it again, is skipped or ignored by React, so check that a render happened before blaming the highlighter."
  - "React Performance tracks put component render durations on the browser's Performance panel. react.dev says they work only in development and profiling builds."
  - "In development, debugsy 26.11.7 outlines components that carry its ref, labelled with a render count. With useWhyDidYouUpdate under the same name, the label adds changed props; since 26.12.0, a new object with equal contents is marked \"same value\"."
faq:
  - q: "Does a highlighted re-render mean the DOM changed?"
    a: "Don't assume it does. The setting's label is about components rendering, and react.dev defines rendering as React calling your components. React changes DOM nodes only where the new result differs from the last one. To check what the browser repainted, Chrome has a separate option on its Rendering tab, called paint flashing."
  - q: "Why is nothing highlighted when I click or type?"
    a: "First check that a component rendered at all. React skips an update when the new state is identical under Object.is, including an array you mutated and set again, and memo can skip a child whose props didn't change. Also check that the Components and Profiler panels appear, which shows DevTools found React."
  - q: "Can React Performance tracks show why a component re-rendered?"
    a: "Partly. react.dev says the Scheduler track's Update phase is what caused a new render pass, and that in development builds React can show which component scheduled an update. Clicking a component's render entry on the Components track lets you inspect potential changes in props. The page describes this for props only."
  - q: "Do React Performance tracks work in a production build?"
    a: "Not by default. react.dev says the tracks exist only in development and profiling builds, and that production builds leave the instrumentation off because it adds overhead. For a profiling build you use react-dom/profiling instead of react-dom/client, and only the Scheduler tracks are on by default there."
sources:
  - title: "React Developer Tools (react.dev)"
    url: "https://react.dev/learn/react-developer-tools"
    checked: 2026-11-29
  - title: "React Performance tracks (react.dev)"
    url: "https://react.dev/reference/dev-tools/react-performance-tracks"
    checked: 2026-11-29
  - title: "React 19.2 (react.dev blog)"
    url: "https://react.dev/blog/2025/10/01/react-19-2"
    checked: 2026-11-29
  - title: "<Profiler> (react.dev)"
    url: "https://react.dev/reference/react/Profiler"
    checked: 2026-11-29
  - title: "Render and Commit (react.dev)"
    url: "https://react.dev/learn/render-and-commit"
    checked: 2026-11-29
  - title: "useState (react.dev)"
    url: "https://react.dev/reference/react/useState"
    checked: 2026-11-29
  - title: "memo (react.dev)"
    url: "https://react.dev/reference/react/memo"
    checked: 2026-11-29
  - title: "useContext (react.dev)"
    url: "https://react.dev/reference/react/useContext"
    checked: 2026-11-29
  - title: "react-devtools README (React repository on GitHub)"
    url: "https://github.com/facebook/react/blob/edae846a9a17442c00429f2b15375afbfa0376c9/packages/react-devtools/README.md"
    checked: 2026-11-29
  - title: "React DevTools source: GeneralSettings.js (setting label only)"
    url: "https://github.com/facebook/react/blob/edae846a9a17442c00429f2b15375afbfa0376c9/packages/react-devtools-shared/src/devtools/views/Settings/GeneralSettings.js"
    checked: 2026-11-29
  - title: "React DevTools source: SettingsModal.js (\"General\" tab label only)"
    url: "https://github.com/facebook/react/blob/edae846a9a17442c00429f2b15375afbfa0376c9/packages/react-devtools-shared/src/devtools/views/Settings/SettingsModal.js"
    checked: 2026-11-29
  - title: "React DevTools source: ProfilerSettings.js (setting label only)"
    url: "https://github.com/facebook/react/blob/edae846a9a17442c00429f2b15375afbfa0376c9/packages/react-devtools-shared/src/devtools/views/Settings/ProfilerSettings.js"
    checked: 2026-11-29
  - title: "React Scan README (GitHub)"
    url: "https://github.com/aidenybai/react-scan"
    checked: 2026-11-29
  - title: "React Render Tracker README (GitHub)"
    url: "https://github.com/lahmatiy/react-render-tracker"
    checked: 2026-11-29
  - title: "why-did-you-render README (GitHub)"
    url: "https://github.com/welldone-software/why-did-you-render"
    checked: 2026-11-29
  - title: "Rendering performance, DevTools Rendering tab (Chrome for Developers)"
    url: "https://developer.chrome.com/docs/devtools/rendering/performance"
    checked: 2026-11-29
  - title: "debugsy 26.11.7: package README"
    url: "https://github.com/n-uf/debugsy/blob/v26.11.7/packages/debugsy/README.md"
    checked: 2026-11-29
  - title: "debugsy 26.11.7: changelog"
    url: "https://github.com/n-uf/debugsy/blob/v26.11.7/packages/debugsy/CHANGELOG.md"
    checked: 2026-11-29
  - title: "debugsy 26.12.0: package README"
    url: "https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/README.md"
    checked: 2026-12-12
  - title: "debugsy 26.12.0: changelog"
    url: "https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/CHANGELOG.md"
    checked: 2026-12-12
related:
  - /blog/how-to-use-react-devtools
  - /use-cases/why-did-this-component-render
  - /use-cases/react-render-count
  - /blog/why-did-you-render-alternative
---

Highlight updates when components render is a setting on the General tab of the React DevTools settings. Install the React Developer Tools extension, open your browser's developer tools on a page built with React, open the React DevTools settings and switch it on under General. Then use the page one action at a time and watch what gets highlighted. The label says nothing about why a component rendered, or whether anything visible changed.

The setting's label and the tab's name come from the React DevTools source on GitHub. react.dev's DevTools page and the `react-devtools` README don't mention the setting (both read 2026-11-29). We didn't run the extension, so this page doesn't describe what the highlight looks like.

## Where is highlight updates when components render?

1. Install the extension. [react.dev's DevTools page](https://react.dev/learn/react-developer-tools) links it for Chrome, Firefox and Edge.
2. Open a page built with React, then your browser's developer tools. react.dev says you'll see the Components and Profiler panels.
3. Open the React DevTools settings, choose General and switch on "Highlight updates when components render".
4. Type a single character or click one button, and watch. With one action at a time, you can tie what you see to its cause.

For Safari and other browsers, react.dev has you install the `react-devtools` package, run `react-devtools` and connect your page with a script tag at the start of `<head>`. The pages we read don't say how the highlight behaves in that standalone window. For the connection steps and the rest of the panels, see [how to use React DevTools](/blog/how-to-use-react-devtools).

## What do the highlights tell you?

Read the label literally: it's about components rendering. React's [Render and Commit](https://react.dev/learn/render-and-commit) page says rendering is React calling your components. Changing the page is a later step, the commit, and React changes DOM nodes only if there's a difference between renders.

So "this component rendered" and "this part of the page changed" are separate statements. Here's a case where they split. `PriceTag` is wrapped in `memo`, but its parent builds a new `format` object each time it renders:

```tsx
import { memo, useState } from "react";

type Props = { amount: number; format: Intl.NumberFormatOptions };

const PriceTag = memo(function PriceTag({ amount, format }: Props) {
  return <b>{new Intl.NumberFormat("en-US", format).format(amount)}</b>;
});

// broken: every keystroke makes a new format object
export function CouponForm() {
  const [code, setCode] = useState("");

  return (
    <>
      <input value={code} onChange={(e) => setCode(e.target.value)} />
      <PriceTag amount={49} format={{ style: "currency", currency: "USD" }} />
    </>
  );
}
```

The fix moves the object out of the component, so every render passes the same one:

```tsx
// fixed: one object for the life of the module
const USD: Intl.NumberFormatOptions = { style: "currency", currency: "USD" };

export function CouponForm() {
  const [code, setCode] = useState("");

  return (
    <>
      <input value={code} onChange={(e) => setCode(e.target.value)} />
      <PriceTag amount={49} format={USD} />
    </>
  );
}
```

We ran both with React 19.3.1 on 2026-11-29, in happy-dom without Strict Mode, with a `MutationObserver` on the `<b>` element and five input events:

| Version | `PriceTag` calls after mount | DOM changes recorded on `<b>` |
|---|---|---|
| Inline `format` object | 5 | 0 |
| Constant `USD` | 0 | 0 |

The price read `$49.00` throughout. As a check on the observer, changing the amount to 59 recorded one change in each version. This run had no browser and no DevTools, so it shows what React did, not what the highlighter draws.

Chrome has a different visual aid that's easy to mix up with this one. Its [Rendering tab docs](https://developer.chrome.com/docs/devtools/rendering/performance) say that with paint flashing on, Chrome flashes the screen green whenever repainting happens. That's about what the browser paints, while the DevTools setting is named after React renders.

## When nothing is highlighted

Work from the top: first whether DevTools reaches your app, then whether anything rendered.

| What you see | What to check |
|---|---|
| No Components or Profiler panel | Whether DevTools can see React on this page |
| A `file://` page in Chrome | "Allow access to file URLs" for the extension |
| The app runs inside an iframe or another unusual setup | The standalone `react-devtools` app |
| Panels work, but you haven't proved a render | A `console.log` in the component body, or a Profiler recording |
| State "changed" but the screen didn't | Same value or a mutated object |
| The parent renders but this child may not | `memo` with unchanged props |

The first three rows come from the [react-devtools README](https://github.com/facebook/react/blob/edae846a9a17442c00429f2b15375afbfa0376c9/packages/react-devtools/README.md): the React tab won't show if the site doesn't use React or React can't communicate with the devtools, local files need that Chrome option, and for an iframe, a Chrome extension or another unusual environment it suggests the standalone version.

### Did a render happen at all?

A click doesn't guarantee one. The [`useState` page](https://react.dev/reference/react/useState) says that if the new value is identical to the current one under `Object.is`, React skips re-rendering the component and its children, though it may still call the component in some cases. It also says React ignores the update when you change an object or array in state directly and set it again.

```tsx
// ignored: it's still the same array
tags.push("sale");
setTags(tags);

// renders: a new array
setTags([...tags, "sale"]);
```

In our run with React 19.3.1 on 2026-11-29, the first version didn't call the component, and the screen didn't show the new tag. Passing a new array rendered it once. Setting a boolean to the value it already had, before any other update, didn't call it either. If that's your bug, the guide to a [React component that won't re-render](/blog/react-component-not-rerendering) goes through more causes.

A memoized child is the other quiet case. [`memo`](https://react.dev/reference/react/memo) lets React skip a child whose props are unchanged. In the same run, a parent rendered once while its three `memo` rows, with the same props, weren't called. The child's own state can still render it, and so can a [React context re-render](/blog/react-context-re-render): `useContext` says `memo` doesn't stop a component from receiving fresh context values.

If the log in the body does print, the panels are there and you still see no highlight, none of the sources we read explains it. Use one of the views below. In development, remember that Strict Mode calls component functions twice, so don't read the number of log lines as a [React render count](/use-cases/react-render-count) without allowing for that.

## Other ways to visualize re-renders in React

DevTools' isn't the only React re-render visualizer. Some tools also highlight in the page; others show a recording, a timeline or a tree.

| Tool | Where you look | What its source says you get | Setup |
|---|---|---|---|
| DevTools highlight | The sources we read don't say | Updates highlighted when components render, going by its label | Extension, one setting |
| React DevTools Profiler | DevTools | An interactive profiler; a setting to record why components rendered | Extension, record a session |
| React Performance tracks | Browser's Performance panel | Render durations on a timeline | Development or profiling build, record a trace |
| React Scan | Your page, with a toolbar | Highlights of components to optimize | `init` command or script tag |
| React Render Tracker | In-page UI, devtools tab or another tab | Component tree over time and an event log | One script before the app |
| debugsy | Your page and a panel in your app | Flashing outlines on components given its ref; a log of changed values | Install from npm, mount, add hooks and a ref; the log needs its point on |

### The React DevTools Profiler

react.dev's [`<Profiler>` page](https://react.dev/reference/react/Profiler) sends you to the Profiler tab if you want an interactive profiler. React DevTools also has a setting labelled "Record why each component rendered while profiling". The recording steps and how to read the result are in [the Profiler walkthrough](/blog/how-to-use-react-devtools).

### React Performance tracks

React 19.2 added these [custom entries on the Performance panel](https://react.dev/reference/dev-tools/react-performance-tracks). If enabled, they should appear automatically in traces you record with the Performance panel, in browsers that provide the extensibility APIs.

The Components track is a flamegraph: each entry is how long a component's render took, including its descendants. In development builds you can click a render entry and inspect potential changes in props, which react.dev says helps identify unnecessary renders. The Scheduler track shows work by priority and the phases of each render pass.

If the tracks or your component are missing, check the build. They exist only in development builds, where they're on by default, and profiling builds. A profiling build enables only the Scheduler tracks by default, and its Components track lists only components under `<Profiler>`, unless you have the React DevTools extension enabled. Production builds leave this instrumentation off by default.

### React Scan

[React Scan's README](https://github.com/aidenybai/react-scan) says it automatically detects performance issues, requires no code changes, highlights the components you need to optimize and keeps a toolbar on the page. Start with:

```sh
npx -y react-scan@latest init
```

For manual setup you install `react-scan` as a dev dependency and add a script tag before any other scripts; the README has versions for Next.js, Vite and Remix, and links a browser extension guide. Its `log` option, off by default, logs renders to the console, and `enabled` is true by default. For production builds, `dangerouslyForceRunInProduction` is false by default and marked not recommended.

It makes sense when you want highlights across the page from a setup that lives in your project. The README now opens with a note that you can still use React Scan, but its authors recommend React Doctor.

### React Render Tracker and why-did-you-render

[React Render Tracker](https://github.com/lahmatiy/react-render-tracker) shows the component tree over time, with update counts, and an event log with changes in context, state and props. Add its script before your React app; `data-config="inpage:true"` opens the UI in the page. Its README says it supports React 16.9 and later, fully in a development build, with some data missing in profiling and production builds. Multiple React instances on one page aren't supported yet. Pick it when you care about the sequence of mounts, updates and unmounts.

[why-did-you-render](https://github.com/welldone-software/why-did-you-render) is a different sort of tool: its README says it patches React to notify you about potentially avoidable re-renders. If you're weighing it up, we cover [choosing a why did you render alternative](/blog/why-did-you-render-alternative) separately.

### debugsy's render highlight

debugsy is an in-process [React debug panel](/) by n-uf that you mount inside your app. Since 26.11.7 it can also outline components in your page. Here's `PriceTag` with two hooks and a ref:

```tsx
// the PriceTag from above, watched by debugsy
import { useRenderTracker, useWhyDidYouUpdate } from "@n-uf/debugsy/core";

const PriceTag = memo(function PriceTag({ amount, format }: Props) {
  useWhyDidYouUpdate("PriceTag", { amount, format });
  const { highlightRef } = useRenderTracker("PriceTag", { highlight: true });
  return <b ref={highlightRef}>{new Intl.NumberFormat("en-US", format).format(amount)}</b>;
});
```

Put `highlightRef` on the component's element. Each committed render flashes an outline there with that instance's render count. With `useWhyDidYouUpdate` under the same name, the label also names the changed props, as in the README's `Card ×7 · onClick, items`.

With the broken parent, our run's label read `PriceTag ×1` at mount, then `×2 · format` through `×4 · format` over three input events, with no DOM change on `<b>`. With 26.12.0 (run 2026-12-12) the same labels read `PriceTag ×2 · format (same value)` through `×4`: `(same value)` marks a prop that is a new object equal to the old one by content. With `USD`, no new label followed the mount. The label named `format` with the `dependencies` debug point off and no panel mounted. We read the labels from the DOM in happy-dom, which does no layout, so we gave elements a made-up size; we didn't try a browser. `highlightRenders(false)` or the panel's **Flash** word turns highlights off.

With the extension, the DevTools setting needs no code change, so it's the simpler first look. debugsy needs `useRenderTracker` and the ref in each component you choose; without the ref there's no outline, and the label can't name a prop you didn't pass to `useWhyDidYouUpdate`. Changed props are matched by component name, so same-named instances that render together share them: when one of three `Row`s changed, all three labels named its prop. The highlight is development only: our production-build run made no highlight layer.

## Which value changed?

For a changed prop's from and to values, switch on the `dependencies` debug point, and `useWhyDidYouUpdate` writes to debugsy's log. With the broken parent and debugsy 26.12.0, three input events spaced 150 ms apart logged these six lines for the first two changes, and a similar three for the third:

```text
🔄 [PriceTag] Dependencies changed:
📦 [PriceTag] format: object changed (#1), same value 🚀
♻️ [PriceTag] Avoidable unless its own state or context changed: every changed value is equal by value
🔄 [PriceTag] Dependencies changed:
📦 [PriceTag] format: object changed (#2), same value 🚀 📋 INIT
♻️ [PriceTag] Avoidable unless its own state or context changed: every changed value is equal by value
```

`amount` isn't listed because it stayed 49. `format` is listed although its contents matched each time: the object was new, and the line now says so. The `♻️` line is there because every changed value is equal by content; it says "unless" because debugsy can't see state or context. The mount wrote no change line. With the constant `USD`, nothing was logged. In the same run, the labels named `format` with the `dependencies` point off too, though nothing was written to the log.

Install debugsy with `npm i @n-uf/debugsy`. It needs React 19. Mount `<DebugsyLook />` from a client component, press ⌘+D (Ctrl+D) to show the panel, and switch the point on with `dsy.enable("dependencies")` in code; in development you can also run `window.debugsy.enable("dependencies")` in the console. To keep the panel out of production builds, load it with a dynamic `import()` behind a development check; a static import leaves the panel in the build even when the mount is guarded. The hooks still ship; keep them on the `/core` import shown above, because the root entry brings the panel with it. For other ways to get this answer, including DevTools alone, see how to [find what causes a re-render in React](/use-cases/why-did-this-component-render).

## Is every highlighted component a problem?

No. A highlight by itself doesn't tell you that a render cost anything. React's [memo page](https://react.dev/reference/react/memo) says optimizing with `memo` is valuable only when a component often re-renders with the same props and its rendering logic is expensive. If there's no perceptible lag, `memo` is unnecessary.

Look closer when the page feels slow, or when something far from your action keeps rendering and that render does real work. Then measure with the Profiler or the Performance panel, change one thing and measure the same action again. The guide on how to [prevent re-renders in React](/blog/prevent-re-renders-react) orders the fixes.

The same page calls `memo` completely useless when a prop is always different, such as an object created during rendering. That's the broken `CouponForm`.

## Which re-render tool to start with

- You want a quick look and no code change: the DevTools highlight.
- You want to study one recorded session: the Profiler, with the "why" setting on.
- You want to know how long React's work took, beside everything else the browser did: React Performance tracks.
- You want on-page highlights set up in the project, with a toolbar: React Scan.
- You want to replay what mounted, updated and unmounted: React Render Tracker.
- You want outlines that name changed props on chosen components, with from and to values in a log: debugsy.

For breakpoints, network panels and the rest, see our list of [debugging tools for React](/blog/react-debugging-tools).

debugsy is independent and not affiliated with Meta or the React team (React and React DevTools), Aiden Bai or Million Software (React Scan), the authors of React Render Tracker, Welldone Software (why-did-you-render) or Google (Chrome).
