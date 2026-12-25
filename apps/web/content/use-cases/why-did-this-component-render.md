---
title: "Find what causes a re-render in React (3 ways)"
description: "Three ways to find what causes a re-render in React: the DevTools Profiler, a small hook you paste in, and debugsy's useWhyRendered."
h1: "How to find what's causing a React component to re-render"
mainKeyword: "react find what causes re render"
kind: use-case
published: 2026-11-03
updated: 2026-12-12
author: n-uf
takeaways:
  - "A React component renders again when its own state changes, when a parent renders, or when a context it reads changes."
  - "memo compares props, and hooks compare dependencies and context values, with Object.is, so a new object or function counts as a change even when its contents are the same."
  - "The React DevTools Profiler can record why each component rendered, but only for a session you record, and it doesn't show where the new value was created."
  - "debugsy's useWhyRendered logs which of the values you pass changed between commits, and marks a new object or array with the old contents equal-recreated. It sees only the values you pass in."
faq:
  - q: "Why did my component render again?"
    a: "Its own or an ancestor's state was updated, or a context it reads got a different value. React's Render and Commit page names the state update as the trigger; by default React then renders every component nested inside the updated one. The useContext page adds that components reading a context re-render when the provider's value changes, compared with Object.is."
  - q: "Does a component re-render when its parent re-renders?"
    a: "Yes, by default. React renders everything nested inside the component whose state changed, whether or not the props changed. Wrapping a child in memo lets it skip when its props are equal under Object.is, though React's memo page calls this a performance optimization, not a guarantee. The child still re-renders for its own state or a context it uses."
  - q: "Why does my component render twice in development?"
    a: "Most likely Strict Mode. React's StrictMode page says it calls your component function twice in development to help you find impure code, and runs one extra setup and cleanup cycle for every Effect. These checks are development-only. The hook on this page ignores the first render and an effect that Strict Mode re-runs for the same render."
  - q: "How do I see re-renders in React DevTools?"
    a: "Turn on \"Highlight updates when components render\" in the DevTools settings to see components as they render. For the reason, tick \"Record why each component rendered while profiling\" in the Profiler settings, record a session, and select the component to read its \"Why did this render?\" section. The labels are taken from the DevTools source on GitHub (checked 2026-11-03)."
  - q: "Can I leave the re-render tracking in production?"
    a: "It depends on the tool. debugsy's useWhyRendered does nothing in a production build, and the panel imported from /panel renders nothing there. The why-did-you-render README says it should never be used in production. A hook you wrote yourself stays in your bundle, logging, until you delete it."
sources:
  - title: "React Developer Tools (react.dev)"
    url: "https://react.dev/learn/react-developer-tools"
    checked: 2026-11-03
  - title: "Render and Commit (react.dev)"
    url: "https://react.dev/learn/render-and-commit"
    checked: 2026-11-03
  - title: "memo (react.dev)"
    url: "https://react.dev/reference/react/memo"
    checked: 2026-11-03
  - title: "useCallback (react.dev)"
    url: "https://react.dev/reference/react/useCallback"
    checked: 2026-11-03
  - title: "useMemo (react.dev)"
    url: "https://react.dev/reference/react/useMemo"
    checked: 2026-11-03
  - title: "useContext (react.dev)"
    url: "https://react.dev/reference/react/useContext"
    checked: 2026-11-03
  - title: "StrictMode (react.dev)"
    url: "https://react.dev/reference/react/StrictMode"
    checked: 2026-11-03
  - title: "why-did-you-render README (GitHub)"
    url: "https://github.com/welldone-software/why-did-you-render"
    checked: 2026-11-03
  - title: "React DevTools source: ProfilerSettings.js (setting label)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Settings/ProfilerSettings.js"
    checked: 2026-11-03
  - title: "React DevTools source: GeneralSettings.js (setting label)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Settings/GeneralSettings.js"
    checked: 2026-11-03
  - title: "React DevTools source: WhatChanged.js (\"Why did this render?\" messages)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Profiler/WhatChanged.js"
    checked: 2026-11-03
  - title: "React DevTools source: SidebarSelectedFiberInfo.js (where the section is shown)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Profiler/SidebarSelectedFiberInfo.js"
    checked: 2026-11-03
  - title: "React DevTools source: HookChangeSummary.js (how changed hooks are listed)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Profiler/HookChangeSummary.js"
    checked: 2026-11-03
  - title: "React DevTools changelog (GitHub)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools/CHANGELOG.md"
    checked: 2026-11-03
  - title: "debugsy 0.0.0-v2: package README"
    url: "https://github.com/n-uf/debugsy/blob/v0.0.0-v2/packages/debugsy/README.md"
    checked: 2026-12-25
related:
  - /
  - /blog/maximum-update-depth-exceeded/
---

To find what causes a re-render in React, start from the three reasons a component renders again: its own state changed, its parent rendered, or a context it reads changed. To tell which one it was, compare the values the component gets on two renders, by reference, and look for the one that's new. This page shows three ways to do that: the React DevTools Profiler, a small hook you write yourself, and `useWhyRendered` from debugsy.

The examples use a checkout form that lags while you type.

## The React DevTools Profiler can say why a component rendered

Start here. It needs no change to your code. [React's DevTools page](https://react.dev/learn/react-developer-tools) links the extension for Chrome, Firefox and Edge, and the standalone `react-devtools` package for other browsers such as Safari.

Two settings matter (labels as they appear in the DevTools source on GitHub, checked 2026-11-03):

- In General settings, "Highlight updates when components render". It's the quickest way to see React re-renders at all: type, click or scroll, and watch which components light up. For a number instead of a flash, see how to [count a component's renders](/use-cases/react-render-count).
- In Profiler settings, "Record why each component rendered while profiling". Tick it before you record.

Open the Profiler, start recording, do the slow thing once (type one character) and stop. Select the component in a recorded commit. Its details have a "Why did this render?" section with one or more of these lines:

- "Props changed:" and the prop names
- "State changed:" and the state keys
- "Hook 2 changed" or similar: hooks are listed by number, and the full view can also try to parse their names
- "Context changed"
- "The parent component rendered." when none of the above applies
- "This is the first time the component rendered." on a mount

"Why did this render? The parent component rendered." means the component's own props, state, hooks and context were all the same, so the render came from above. React's [Render and Commit](https://react.dev/learn/render-and-commit) page explains it: a state update in a component, or in one of its ancestors, renders everything nested inside it by default.

The Profiler names the prop, not the line where the new value was created. It covers only the session you recorded, and the DevTools changelog says recording the reasons adds a small amount of overhead. {{live:/blog/highlight-react-re-renders}}To look at renders outside a recording, start with [Highlight updates when components render](/blog/highlight-react-re-renders) and the other views beside it.{{/live}}

## A hook of your own that logs the changed keys

To trace why a React component is re-rendering in one place, paste this. It keeps the previous values in a ref and, after every render, logs the keys that differ under `Object.is`, the same comparison `memo` uses for props and hooks use for dependencies.

```tsx
import { useEffect, useRef } from "react";

export function useChangedProps(name: string, values: Record<string, unknown>) {
  const previous = useRef<Record<string, unknown> | null>(null);

  useEffect(() => {
    const before = previous.current;
    previous.current = values;
    // first render, or Strict Mode re-running the effect for the same render
    if (before === null || before === values) return;

    const changed: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of Object.keys({ ...before, ...values })) {
      if (!Object.is(before[key], values[key])) {
        changed[key] = { from: before[key], to: values[key] };
      }
    }

    if (Object.keys(changed).length > 0) {
      console.log(`[${name}] changed:`, changed);
    } else {
      console.log(`[${name}] rendered, nothing watched changed`);
    }
  }); // no dependency array: runs after every render
}
```

Call it with what you suspect: `useChangedProps("CheckoutForm", { values, errors, onSubmit })`. A function or object that shows up as changed while its contents look identical is an unstable reference. If nothing you watched changed, the cause is something you didn't pass in: the parent, a context, or other state.

It compares by reference only. You add it to each component by hand and take it out again when you're done.

## Find what causes a re-render in React with debugsy

debugsy is an in-process [React debug panel](/): a component you mount in your own app that shows one ordered log of debug messages, render counts and dependency changes. Its `useWhyRendered` hook does the same job as the hook above, and the results land in that log, so you can debug a component re-render without leaving the page. The source is on [GitHub](https://github.com/n-uf/debugsy).

Install debugsy with `npm i @n-uf/debugsy`. It needs React 19. The [home page](/) has the mount steps.

**Still on debugsy 26.12.x or older?** There the hook is `useWhyDidYouUpdate` from `@n-uf/debugsy/core`, the panel is `<DebugsyLook />`, and the point is `dependencies`. None of these names work in the new version; the [migration notes](https://github.com/n-uf/debugsy/blob/v0.0.0-v2/packages/debugsy/README.md#migrating-from-v1) list them all.

Mount the panel once near the root, then call the hook in the component you're chasing.

```tsx
import { useWhyRendered } from "@n-uf/debugsy/react";

// <DebugsyPanel /> from "@n-uf/debugsy/panel" is mounted once, near the app root

// inside the component
function CheckoutForm({ values, errors, onSubmit }: Props) {
  useWhyRendered("CheckoutForm", { values, errors, onSubmit });
  // ...
}
```

### Turn dependency tracking on

The hook logs nothing until the `perf:renders` debug point is on. Press Alt+Shift+D (⌥⇧D on a Mac) for the panel's tray and click **Deps**. In development or test you can also add `?debug=perf:renders` to the address, or call this in code:

```ts
import { dsy } from "@n-uf/debugsy";

dsy.enable("perf:renders");
```

A choice made in the panel or with `dsy` is kept in `localStorage` (`debugsy:v2`). The component's first commit is the baseline, so lines start with the second.

### Read the log

After each commit, the hook compares every value you passed with the one from the commit before and says what kind of change it is. In our run with debugsy 0.0.0-v2 (React 19.3.1, 2026-12-25) the page passed `values: { name }`, `errors: {}` and an inline `onSubmit`, and the name changed three times. The third change wrote this line:

```text
CheckoutForm: values value-changed, errors equal-recreated, onSubmit fn-recreated
```

`value-changed` is a different value. `equal-recreated` is a new object with the same contents: `errors` was rebuilt as an empty object on every render, which is the kind of change you can fix. `fn-recreated` is a new function. `type-changed`, `added` and `removed` cover the rest. Contents are compared only a few levels deep and up to fixed limits, and what debugsy can't compare in full is never called equal.

Open a row in the panel to see each value's old and new contents. The event itself also has, per key, a `count` of its changes, whether it's `frequent` (three changes in quick succession) and its `phase` (`init` while the page starts up, then `runtime`), for code that reads the log.

`explainRender`, which the panel uses when you open a row, puts a line into a sentence. In another run, where only `errors` was rebuilt, it gave:

```text
CheckoutForm rendered with 1 passed value changed: errors (new object, equal by value). Avoidable unless own state or context changed: every changed value is equal by value.
```

It says "unless" because debugsy sees only the values you pass. Pass state and context beside the props to have them named: `{ ...props, open, theme }`.

Lines are written at most once per `throttleMs`, 100 ms by default, and what changes in between is joined into one line. A commit where none of the passed values changed writes this:

```text
CheckoutForm: no passed value changed (own state, context or parent)
```

If the form keeps rendering and that is all you see, the cause is something you didn't pass in: the component's own state, a context, or a parent that rendered.

When 8 commits with a change land within 2 seconds, debugsy also warns that the component churns, and calls `onChurn` if you pass it in the options, the third argument: `{ onChurn }`. `values` changing on every keystroke is expected. A key you didn't expect to change, like `onSubmit`, is the one to chase.

The hook sees only the components where you call it and only the values you pass. It doesn't read React's internals or trace context on its own. To check a context, pass it in: `{ auth: useContext(AuthContext) }`. If a component re-renders in a loop until React gives up, the article on [maximum update depth exceeded](/blog/maximum-update-depth-exceeded/) covers that case.

## What the usual culprits look like, and the fix for each

Most of them come back to one fact: a new object or function is never equal to the old one under `Object.is`, even with the same contents. {{live:/blog/when-does-react-re-render}}The guide to [what triggers a React re-render](/blog/when-does-react-re-render) has the rules behind each case, including what `memo` and context change.{{/live}}

### A function created in render

An inline handler is a new function on every render. The log shows it as `fn-recreated`.

```tsx
// before
<ShippingForm onSubmit={(order) => post("/buy", { productId, order })} />

// after
const onSubmit = useCallback((order) => post("/buy", { productId, order }), [productId]);
<ShippingForm onSubmit={onSubmit} />
```

[`useCallback`](https://react.dev/reference/react/useCallback) returns the same function until a dependency changes.

### An object or array created in render

`{ theme, locale }` written in JSX is a new object each time (`equal-recreated` in the log while the contents stay the same).

```tsx
// before
<Chart options={{ theme, locale }} />

// after
const options = useMemo(() => ({ theme, locale }), [theme, locale]);
<Chart options={options} />
// or skip the object: <Chart theme={theme} locale={locale} />
```

[`useMemo`](https://react.dev/reference/react/useMemo) returns the value it already calculated until a dependency changes. The `memo` page also suggests passing individual values instead of a whole object.

### A context provider with a new value each render

Every component that reads the context re-renders when the provider's `value` is a different object. In the Profiler this is "Context changed".

```tsx
// before
<AuthContext value={{ currentUser, login }}>

// after (login wrapped in useCallback)
const value = useMemo(() => ({ currentUser, login }), [currentUser, login]);
<AuthContext value={value}>
```

The [`useContext`](https://react.dev/reference/react/useContext) page uses the same fix. It also says that in smaller apps these extra renders aren't a problem.

### A parent that renders while the child isn't memoized

When a parent renders, its children render too. [`memo`](https://react.dev/reference/react/memo) lets a child skip that when its props are equal.

```tsx
const ShippingForm = memo(function ShippingForm({ onSubmit }: Props) {
  // ...
});
```

`memo` only helps once the props are stable, so fix the first two culprits first. It doesn't stop a render caused by the component's own state or a context it uses.

## Which tool to use when

| | React DevTools Profiler | why-did-you-render | Hook you write | debugsy |
|---|---|---|---|---|
| Runs | Browser extension or standalone app | Library that patches React in your app | Your component code | Panel in your app |
| Setup | Install, tick the setting, record | Dev dependency, JSX `importSource` in Babel, `wdyr.js` as the first import | Paste, call per component | Install from npm, mount, call the hook, switch on Deps |
| Shows | Props, state, hooks or context changed, or the parent rendered | Re-renders it flags as potentially avoidable | Changed keys you pass | From and to per value you pass, with a verdict; a churn warning |
| React | Not stated on react.dev's DevTools page | Latest version tested with React 19 only; React 18 uses its v8 readme, 16 and 17 v7 | Whatever your app runs | 19 |
| In production | Nothing in your code | README says never | Stays until deleted | Hook and `/panel` do nothing |

The why-did-you-render cells come from its README, checked 2026-11-03. {{live:/blog/why-did-you-render-alternative}}Its setup in Next.js and Vite, and two more tools, React Scan and React Render Tracker, are in [this comparison of the alternatives](/blog/why-did-you-render-alternative).{{/live}}

Use DevTools first when you don't know what's causing a React component to re-render. It needs no code change and covers the whole tree. why-did-you-render makes more sense when you want every `memo` or pure component watched without a hook call in each one (its README describes `trackAllPureComponents` for that), or when you're on React Native, which its README says it supports and debugsy doesn't. A hand-written hook is enough for a one-off. debugsy fits when the cause comes and goes, you want it in the same ordered log as your own debug messages, and you don't mind a hook call in each component you care about. {{live:/blog/react-devtools-mcp}}To let a coding agent read your component tree and profiler, see what [React DevTools MCP](/blog/react-devtools-mcp) can and can't tell it.{{/live}} {{live:/blog/react-component-not-rerendering}}For the opposite problem, a [component that won't re-render](/blog/react-component-not-rerendering) after you change something, start with the value you passed to the setter.{{/live}}

debugsy is independent. It isn't affiliated with Meta, the React team or the authors of why-did-you-render.
