---
title: "Debug state changes in React: 4 ways to see them"
description: "Debug a state change in React: see when a value changed, what it changed to and which action did it, with DevTools, a hook, or debugsy."
h1: "How to debug state changes in React"
mainKeyword: "react debug state change"
kind: use-case
published: 2026-11-23
updated: 2026-12-12
draft: false
author: n-uf
takeaways:
  - "To debug a state change you need three things: when the value changed, what it changed to, and which action caused it."
  - "React DevTools shows a component's current hooks and lets you edit them. A Profiler recording lists which hooks changed, by number, but not their values."
  - "An effect that depends on the value runs after each commit where it changed, so it can log the previous and next value. Log the action in the function that dispatches it, not in a reducer: in Strict Mode React calls reducers twice."
  - "debugsy keeps your action logs and the changed values in one ordered log: its points for what you write, useWhyRendered for the keys that changed between commits. The hook covers only components where you call it."
faq:
  - q: "How do I see when a state value changes in React?"
    a: "Log it from an effect that has the value as its dependency. React's useEffect page says an Effect with dependencies runs after the initial commit and after commits with changed dependencies, compared with Object.is. Keep the previous value in a ref and log both. Two updates inside one event handler show up as one change, because React batches them."
  - q: "Can I edit state in React DevTools?"
    a: "Yes. React's DevTools page says you can use it to inspect components and edit props and state. In the DevTools source (checked 2026-11-03), a function component's values sit under \"hooks\", numbered by position, and a class component's under \"state\". The source also says that, for the time being, only State and Reducer hooks support runtime overrides."
  - q: "Why does console.log in my reducer print twice?"
    a: "Most likely Strict Mode. React's useReducer page says that in Strict Mode React calls your reducer and initializer twice and uses the result of only one call, in development only. Event handlers are never called twice, so log the action where you dispatch it."
  - q: "Why does console.log show the old value right after I call the setter?"
    a: "Because setting state only changes it for the next render. React's State as a Snapshot page says a state variable's value never changes within a render. Log the next value in an effect, or compute it first and log that."
  - q: "Does debugsy track my state by itself?"
    a: "No. Its hooks log only for the components where you call them, and useWhyRendered only compares the values you pass in. Your own log calls go to a point you switch on. In a production build the panel and hooks do nothing; the log calls stay, with values shown only as type and size."
sources:
  - title: "React Developer Tools (react.dev)"
    url: "https://react.dev/learn/react-developer-tools"
    checked: 2026-11-03
  - title: "useEffect (react.dev)"
    url: "https://react.dev/reference/react/useEffect"
    checked: 2026-11-03
  - title: "useReducer (react.dev)"
    url: "https://react.dev/reference/react/useReducer"
    checked: 2026-11-03
  - title: "useState (react.dev)"
    url: "https://react.dev/reference/react/useState"
    checked: 2026-11-03
  - title: "State as a Snapshot (react.dev)"
    url: "https://react.dev/learn/state-as-a-snapshot"
    checked: 2026-11-03
  - title: "Queueing a Series of State Updates (react.dev)"
    url: "https://react.dev/learn/queueing-a-series-of-state-updates"
    checked: 2026-11-03
  - title: "React DevTools source: InspectedElementView.js (sidebar sections)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Components/InspectedElementView.js"
    checked: 2026-11-03
  - title: "React DevTools source: InspectedElementHooksTree.js (hooks section, numbering, \"State\")"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Components/InspectedElementHooksTree.js"
    checked: 2026-11-03
  - title: "React DevTools source: InspectedElementStateTree.js (state section)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Components/InspectedElementStateTree.js"
    checked: 2026-11-03
  - title: "React DevTools source: renderer.js (state shown for class components, hooks for function components)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/backend/fiber/renderer.js"
    checked: 2026-11-03
  - title: "React source: ReactDebugHooks.js (hook names \"State\" and \"Reducer\", which hooks can be edited)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-debug-tools/src/ReactDebugHooks.js"
    checked: 2026-11-03
  - title: "React DevTools source: ProfilerSettings.js (setting label)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Settings/ProfilerSettings.js"
    checked: 2026-11-03
  - title: "React DevTools source: WhatChanged.js (\"Why did this render?\" lines)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Profiler/WhatChanged.js"
    checked: 2026-11-03
  - title: "React DevTools source: HookChangeSummary.js (changed hooks by number)"
    url: "https://raw.githubusercontent.com/facebook/react/main/packages/react-devtools-shared/src/devtools/views/Profiler/HookChangeSummary.js"
    checked: 2026-11-03
  - title: "debugsy 0.0.0-v2: package README"
    url: "https://github.com/n-uf/debugsy/blob/v0.0.0-v2/packages/debugsy/README.md"
    checked: 2026-12-25
related:
  - /blog/react-logging-library
  - /use-cases/why-did-this-component-render
  - /
---

To debug state changes in React, you need three facts about the value: when it changed, what it changed to, and which action made it change. Log the previous and next value when it changes, log the action where you trigger it, and read the two together in order. This page shows four ways to get there: the React DevTools Components tab, a small hook of your own, a log in your dispatch function, and debugsy's debug points.

The examples use a shopping cart. Say the total looks wrong after you add a mug, apply a coupon and add the mug again, and you want to see what each step did.

## Inspect and edit state in the DevTools Components tab

This needs no change to your code, so try it first. [React's DevTools page](https://react.dev/learn/react-developer-tools) says you can use DevTools to inspect components and edit props and state, and links the extension for Chrome, Firefox and Edge.

Select `Cart` in the Components tab and look at the sidebar. In the DevTools source (checked 2026-11-03), a function component's values sit under "hooks", numbered by position. `useState` shows up as "State" and `useReducer` as "Reducer". A class component's values sit under "state" instead. Change a value there, say the coupon, and watch the total. A comment in React's source says that "for the time being, only State and Reducer hooks support runtime overrides".

The Profiler tells you which value changed, after the fact. Tick "Record why each component rendered while profiling" in the Profiler settings, record the clicks, and select `Cart` in a commit. Under "Why did this render?" a function component gets a line like "Hook 2 changed", by number. A class component gets "State changed:" and its keys. Neither source file (`WhatChanged.js`, `HookChangeSummary.js`) shows an old or a new value, only names.

The values before and after, and the action behind them, you log yourself. debugsy is independent and isn't affiliated with Meta or the React team.

## Track state changes with a hook of your own

An effect with the value as its dependency runs after the commits where that value changed. [React's useEffect page](https://react.dev/reference/react/useEffect) says React compares each dependency with its previous value using `Object.is`. Keep the previous value in a ref and you can log both.

```tsx
import { useEffect, useRef } from "react";

export function useLogChange<T>(name: string, value: T) {
  const previous = useRef(value);

  useEffect(() => {
    if (Object.is(previous.current, value)) return;
    console.log(`[${name}]`, { from: previous.current, to: value });
    previous.current = value;
  }, [name, value]);
}
```

Call it with each value you care about: `useLogChange("items", items)`. The extra development-only setup and cleanup cycle that the same page describes for Strict Mode is harmless here: on mount the value equals the ref, so nothing is logged.

The hook sees the value after each commit, so two updates in one handler count as one change. React's [queueing page](https://react.dev/learn/queueing-a-series-of-state-updates) says it waits until all the code in the event handlers has run before it processes your state updates. And the hook only says what changed, not which action changed it.

## Log the action where you dispatch it

The action is the missing piece, and the reducer is the wrong place to log it. [React's useReducer page](https://react.dev/reference/react/useReducer) says a reducer must be pure, and that in Strict Mode React calls it twice and ignores the result of one call. So in development a `console.log` in the reducer prints every action twice. The same page says event handlers don't need to be pure, so React never calls them twice. Log where you dispatch.

```tsx
import { useCallback, useReducer } from "react";
import { useLogChange } from "./use-log-change";

export type Item = { id: string; price: number; qty: number };
export type CartState = { items: Item[]; coupon: string | null };
export type Action =
  | { type: "add"; id: string; price: number }
  | { type: "remove"; id: string }
  | { type: "coupon"; code: string | null };

export function cartReducer(state: CartState, action: Action): CartState {
  switch (action.type) {
    case "add": {
      const found = state.items.some((item) => item.id === action.id);
      const items = found
        ? state.items.map((item) =>
            item.id === action.id ? { ...item, qty: item.qty + 1 } : item,
          )
        : [...state.items, { id: action.id, price: action.price, qty: 1 }];
      return { ...state, items };
    }
    case "remove":
      return {
        ...state,
        items: state.items.filter((item) => item.id !== action.id),
      };
    case "coupon":
      return { ...state, coupon: action.code };
  }
}

export function Cart() {
  const [{ items, coupon }, dispatch] = useReducer(cartReducer, {
    items: [],
    coupon: null,
  });
  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const total = Math.max(0, subtotal - (coupon === "SPRING" ? 2 : 0));

  useLogChange("items", items);
  useLogChange("total", total);

  const act = useCallback((action: Action) => {
    console.log("cart action", action);
    dispatch(action);
  }, []);

  return (
    <>
      <button onClick={() => act({ type: "add", id: "mug", price: 12 })}>
        Add mug
      </button>
      <button onClick={() => act({ type: "coupon", code: "SPRING" })}>
        Apply coupon
      </button>
      <button onClick={() => act({ type: "remove", id: "mug" })}>Remove mug</button>
      <p>
        {items.length} items, total {total}
      </p>
    </>
  );
}
```

With `useState` it's the same idea: log in the handler, then call the setter. Don't log the state variable right after the setter. [State as a Snapshot](https://react.dev/learn/state-as-a-snapshot) says setting state only changes it for the next render, so you'd print the old value. {{live:/blog/react-state-not-updating}}For the fixes in helper functions, effects and back-to-back updates, see [React state that doesn't update right away](/blog/react-state-not-updating).{{/live}}

We ran this in a jsdom test (React 19.3.1, 2026-11-03). Three clicks wrote these lines (printed as text here).

```text
cart action {"type":"add","id":"mug","price":12}
[items] {"from":[],"to":[{"id":"mug","price":12,"qty":1}]}
[total] {"from":0,"to":12}
cart action {"type":"coupon","code":"SPRING"}
[total] {"from":12,"to":10}
cart action {"type":"add","id":"mug","price":12}
[items] {"from":[{"id":"mug","price":12,"qty":1}],"to":[{"id":"mug","price":12,"qty":2}]}
[total] {"from":10,"to":22}
```

Now it reads as a story: the coupon changed only the total, and the second add raised `qty` to 2. The cost is `console.log` calls spread through your components, to delete when you're done. If you'd rather keep the calls and switch them on by name, the guide to choosing a [React logging library](/blog/react-logging-library) compares the options.

## Debug state changes in React with debugsy

debugsy is an in-process [React debug panel](/): a component you mount in your own app that shows one ordered log of debug messages, render warnings and changed values. Your action logs and the changed values land in one list, in order. The source is on [GitHub](https://github.com/n-uf/debugsy).

Install debugsy with `npm i @n-uf/debugsy`. Its hooks and panel need React 19.

**Still on debugsy 26.12.x or older?** There points are declared with `registerModule` from `@n-uf/debugsy/core`, the hook is `useWhyDidYouUpdate`, the panel is `<DebugsyLook />` and the point is `dependencies`. These forms don't work in the new version; the [migration notes](https://github.com/n-uf/debugsy/blob/v0.0.0-v2/packages/debugsy/README.md#migrating-from-v1) list them all.

### Declare a debug point for the feature

A debug point is a named log channel. Declare it once with `defineModule`, in a file such as `cart-debug.ts`.

```ts
import { defineModule } from "@n-uf/debugsy";

export const shop = defineModule("shop", {
  label: "Shop",
  description: "cart state and the actions behind it",
  points: {
    basket: { label: "Basket", description: "cart actions and state changes" },
  },
});
```

You get back a handle for each point, so you log with `shop.basket.info(…)`, and the point's full name is `shop:basket`. A call to a point that isn't switched on is dropped.

### Log the action, and let the hook watch the values

This is the `Cart` from before with two changes: `shop.basket.info` replaces `console.log` in the dispatch function, and one `useWhyRendered` call replaces the two `useLogChange` calls.

```tsx
import { useCallback, useReducer } from "react";
import { useWhyRendered } from "@n-uf/debugsy/react";
import { shop } from "./cart-debug"; // defines the "shop:basket" point
import { cartReducer, type Action } from "./cart";

export function Cart() {
  const [{ items, coupon }, dispatch] = useReducer(cartReducer, {
    items: [],
    coupon: null,
  });
  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const total = Math.max(0, subtotal - (coupon === "SPRING" ? 2 : 0));

  useWhyRendered("Cart", { items, coupon, total });

  const act = useCallback((action: Action) => {
    shop.basket.info(`action: ${action.type}`, action);
    dispatch(action);
  }, []);

  return (
    <>
      <button onClick={() => act({ type: "add", id: "mug", price: 12 })}>
        Add mug
      </button>
      <button onClick={() => act({ type: "coupon", code: "SPRING" })}>
        Apply coupon
      </button>
      <button onClick={() => act({ type: "remove", id: "mug" })}>Remove mug</button>
      <p>
        {items.length} items, total {total}
      </p>
    </>
  );
}
```

Without a handle, import `dsy` from `@n-uf/debugsy` and call `dsy.log("shop:basket", "info", message, data)`. If you'd rather write your own from and to, keep `useLogChange`, import `shop` there and swap its `console.log` line for this one:

```tsx
shop.basket.info(`${name} changed`, { from: previous.current, to: value });
```

The handle also works outside components, in a store or a fetch callback. Mount `<DebugsyPanel />` from `@n-uf/debugsy/panel` once near the app root; in Next.js the root layout can import it, even as a Server Component. It starts hidden: press Alt+Shift+D (⌥⇧D on a Mac), once for the tray and again for the full log.

### Switch the points on

Two points need to be on: your `shop:basket` point, and the built-in `perf:renders` point, because `useWhyRendered` writes no lines until it is. The quickest switch is the page URL, in development and test:

```text
http://localhost:3000/?debug=shop:basket,perf:renders
```

The panel's switches (the Shop module, and **Deps**) and `dsy.enable("shop:basket")` work too, and are remembered in `localStorage`.

### Read the log

In our run with debugsy 0.0.0-v2 (React 19.3.1, 2026-12-25), with the two points named in the URL, the panel's **Copy** gave these entries after the first two clicks, trimmed to point, message and data.

```text
shop:basket   action: add
              {"type":"add","id":"mug","price":12}
perf:renders  Cart: items value-changed, total value-changed
              {"component":"Cart","commits":1,"changes":[{"key":"items","verdict":"value-changed","from":[],"to":[{"id":"mug","price":12,"qty":1}]},{"key":"total","verdict":"value-changed","from":0,"to":12}]}
shop:basket   action: coupon
              {"type":"coupon","code":"SPRING"}
perf:renders  Cart: coupon type-changed, total value-changed
              {"component":"Cart","commits":1,"changes":[{"key":"coupon","verdict":"type-changed","from":null,"to":"SPRING"},{"key":"total","verdict":"value-changed","from":12,"to":10}]}
```

A `perf:renders` entry lists under `changes` each passed value that changed, with its `verdict`, `from` and `to`. `coupon` went from `null` to a string, so it says `type-changed`. An array rebuilt with the same content would say `equal-recreated`.

Two more things to know. A line is written at most every 100 ms (`throttleMs`), and changes in between are joined into one line, from the value before the first change to the value after the last; the [guide to finding what causes a re-render](/use-cases/why-did-this-component-render) has the detail. And the mount writes nothing: the first commit is the baseline.

In a long log, the panel's find field keeps the lines where the point, message, tags or a short preview of the logged data contain the text you type (`Cart`, `basket`), and `level:warn,error,critical` keeps warnings and errors. debugsy copies a value when you log it, so an entry doesn't change if the code mutates the object later. Nothing goes to the browser console unless you turn on **Console** in the panel's Settings or call `dsy.setConsole(true)`, and debugsy itself sends no telemetry. The [logging library comparison](/blog/react-logging-library) covers the rest of debugsy's logger.

## When the log doesn't show the change you expect

Look for a gap between the action and the change.

An action with no change entry after it means the state wasn't replaced. [React's useState page](https://react.dev/reference/react/useState) says React ignores an update when the next state equals the previous one under `Object.is`, and that this usually happens when you change an object or array in state directly and pass it back. React skips the re-render, so neither hook gets to log. Copy instead: `setItems([...items, item])`. {{live:/blog/react-component-not-rerendering}}For nested objects, Sets, Maps and stores that change their own data, see the fixes for a [component that doesn't re-render](/blog/react-component-not-rerendering).{{/live}}

One entry for two actions is batching, or the throttle above. Its `from` is the value before the first of them.

If a change follows the wrong action and nothing you dispatched sits right above it, look for an effect or a store that sets the value. And if the value changes over and over with no clicks at all, it's a loop; this guide to [stopping a render loop](/blog/maximum-update-depth-exceeded) covers that. {{live:/blog/useeffect-infinite-loop}}When an effect sets that value each time round, see [why the effect won't stop](/blog/useeffect-infinite-loop).{{/live}}

If the changed value is an effect's dependency, [see which dependency an effect reacted to](/use-cases/useeffect-which-dependency-changed). For what makes a component render at all, read [the rules for a re-render](/blog/when-does-react-re-render). For breakpoints and the rest of the toolbox, see how to [debug a React app](/blog/how-to-debug-react-app).

## Which method to use

| | DevTools | Hook with `console.log` | Log at dispatch | debugsy |
|---|---|---|---|---|
| Needs a code change | No | Yes, per value | Yes, per action | Yes: a point, a hook, a log call |
| Shows the old and new value | The current value; the Profiler names what changed | Yes | Only if you log them | Yes, in the `perf:renders` entry |
| Shows the action | No | No | Yes | Yes, with a log call |
| Keeps a history | A Profiler recording | The browser console | The browser console | An ordered log, up to 4,096 events or about 8 MB |
| Edit a value to test a guess | Yes; of hooks, State and Reducer only | No | No | No |
| In production | Nothing in your code | Stays until deleted | Stays until deleted | Panel and hook do nothing; log calls stay |

Use DevTools first, as your React state debugger, when you don't know where the state lives or you want to change a value and see what happens. A hook with `console.log` is enough for one value on one afternoon. Logging at dispatch answers "which action?" whichever tool you use. debugsy makes more sense when the bug takes several steps and you want them in one list with the changed values, switched on from a URL without a rebuild. The price is a hook call in each component you care about.

The hook sees only the values you pass in. debugsy never stops a render or an update. In a production build the panel and the hook do nothing, so a plain import is enough. Your log calls stay, and the values they log show only as type and size.
