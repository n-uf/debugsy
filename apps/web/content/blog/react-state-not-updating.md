---
title: "React state not updating immediately? Why, and the fix"
description: "React state not updating immediately means your code still reads this render's value, so keep the next value in a variable or use an updater."
h1: "Why is React state not updating immediately?"
mainKeyword: "react state not updating immediately"
kind: what-is
published: 2026-12-17
updated: 2026-12-17
draft: true
author: n-uf
takeaways:
  - "A set function changes state for the next render. Code that's already running, including its timeouts and the lines after an await, keeps the value from its own render."
  - "To use the new value in the same handler, compute it into a variable first, then pass that variable to the setter and to whatever else needs it."
  - "When several updates build on each other before one render, pass updater functions such as setCount(c => c + 1). They don't change the variable you're already holding."
  - "React batches updates and renders after your event handlers have run. flushSync can update the DOM earlier, but in our run the handler's variable stayed old."
  - "Don't add an effect only to catch the new value: calculate derived values during render, and run work caused by a click in the click handler."
faq:
  - q: "Is setState in React asynchronous?"
    a: "The update is applied later, and there's nothing to await. react.dev says set functions have no return value, and its flushSync page says React batches updates asynchronously. Even after an await, your variable keeps the value from its own render. If you need the next value now, compute it yourself and pass it to the setter."
  - q: "Why does calling setCount(count + 1) three times only add 1?"
    a: "All three calls read the same count. If it's 0, each one asks React to set 1, so the next render shows 1. Pass an updater function instead, setCount(c => c + 1). React queues the three functions and runs them in order during the next render, and each receives the previous result."
  - q: "How do I use the new state value right after setting it?"
    a: "Calculate it before you call the setter. Write const nextCount = count + 1, pass nextCount to setCount, and use the same variable in your request, log or helper function. If the code should run because the screen now shows the value, such as syncing an external widget, put it in an effect that depends on it."
  - q: "Does flushSync update the state variable immediately?"
    a: "No. flushSync makes React apply the update and change the DOM before the next line runs, but the variable in your handler still belongs to the old render. In our React 19.3.1 run, the DOM read 1 while count read 0. react.dev calls flushSync a last resort that can hurt performance."
  - q: "Why is setState not working in useEffect?"
    a: "It may be working. An effect also reads the values of the render it came from, so logging the state variable right after the setter prints the old value. Log the value you passed in instead. If the screen never changes or the effect never runs, you have a different problem from this one."
sources:
  - title: "State as a Snapshot (react.dev)"
    url: "https://react.dev/learn/state-as-a-snapshot"
    checked: 2026-11-29
  - title: "Queueing a Series of State Updates (react.dev)"
    url: "https://react.dev/learn/queueing-a-series-of-state-updates"
    checked: 2026-11-29
  - title: "useState (react.dev)"
    url: "https://react.dev/reference/react/useState"
    checked: 2026-11-29
  - title: "useEffect (react.dev)"
    url: "https://react.dev/reference/react/useEffect"
    checked: 2026-11-29
  - title: "You Might Not Need an Effect (react.dev)"
    url: "https://react.dev/learn/you-might-not-need-an-effect"
    checked: 2026-11-29
  - title: "flushSync (react.dev)"
    url: "https://react.dev/reference/react-dom/flushSync"
    checked: 2026-11-29
  - title: "debugsy package README at v26.11.6 (GitHub)"
    url: "https://github.com/n-uf/debugsy/blob/v26.11.6/packages/debugsy/README.md"
    checked: 2026-11-29
  - title: "debugsy 26.12.0: package README"
    url: "https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/README.md"
    checked: 2026-12-12
  - title: "debugsy 26.12.0: changelog"
    url: "https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/CHANGELOG.md"
    checked: 2026-12-12
related:
  - /use-cases/react-debug-state-changes
  - /blog/react-component-not-rerendering
  - /blog/when-does-react-re-render
---

React state not updating immediately after you call the setter is expected: the setter asks for a new render, and the variable your code is reading still belongs to the current one. A `console.log` on the next line prints the old value. The new value arrives when React calls your component again. If you need it sooner, store it in a variable of your own before you call the setter.

That covers the case where the update does happen and your code reads it too early. If the screen doesn't change either, you're looking for the reasons a [React component isn't re-rendering when state changes](/blog/react-component-not-rerendering), such as an object mutated in place.

## Where does the old value come from?

Here's a counter with a log in each place you might try:

```tsx
import { useState } from "react";

export function Counter() {
  const [count, setCount] = useState(0);
  console.log("render count =", count);

  async function handleClick() {
    console.log("before", count);
    setCount(count + 1);
    console.log("right after", count);
    setTimeout(() => console.log("in a timeout", count), 20);
    await new Promise((resolve) => setTimeout(resolve, 40));
    console.log("after await", count);
  }

  return <button onClick={handleClick}>{count}</button>;
}
```

In our run with React 19.3.1 on 2026-11-29, one click printed:

```text
before 0
right after 0
render count = 1
in a timeout 0
after await 0
```

The component had already rendered with 1 when the last two lines ran, and they still said 0. So waiting longer isn't a fix.

React's [State as a Snapshot](https://react.dev/learn/state-as-a-snapshot) page explains why: "Setting state only changes it for the *next* render." Each time React calls your component, that call gets its own `count`, and the functions created during it see that one. The page says a state variable's value never changes within a render, even when the handler's code is asynchronous. The next render makes a new `count` and a new `handleClick`. Your old handler never gets either one.

## Cases of React state not updating immediately

The same rule shows up in several shapes.

| What you see | Why | What to do |
|---|---|---|
| A log right after the setter is old, the screen is right | The handler holds this render's value | Keep the next value in a variable |
| A function you call next gets the old value | It reads the same render's variable | Pass the next value as an argument |
| Three `+1` calls add only 1 | All three started from one value | Use updater functions |
| The second object update erases the first | Both copied the same old object | Use updater functions |
| State is still `null` right after setting it in an effect | The effect has its own render's value | Use the data you fetched |
| A timer or listener keeps the old value | It was created in an earlier render | Use an updater, or fix the effect's dependencies |
| The screen is old too | Something else | Check why nothing re-rendered |

## Why setState doesn't update immediately

The snapshot explains the old variable. Batching explains when the new render happens. React's [queueing page](https://react.dev/learn/queueing-a-series-of-state-updates) says React waits until all the code in the event handlers has run before it processes your state updates.

We ran a click handler that set a number, logged a line, then set a label. The log showed `between setters`, then `end of handler`, then a single render with both new values, never one with only one of them. The async counter is a little different: there, the render happened while the handler was still waiting at its `await`. For the other things that start a render, see the answer to [when does React re-render](/blog/when-does-react-re-render).

You might try to `await` the setter next. That gives you nothing: the [useState reference](https://react.dev/reference/react/useState) says set functions don't have a return value. In our run, `await setCount(count + 1)` got `undefined`, and `count` was still 0 on the next line.

## Use the next value in the same handler

You already know the next value, because you're the one passing it in. Give it a name. This also covers state that seems not to update in a function you call from the handler.

```tsx
import { useState } from "react";

declare function saveCart(items: string[]): void;

export function Cart() {
  const [items, setItems] = useState(["pen"]);

  // 🚩 Broken: syncCart reads this render's items
  function addMugBroken() {
    setItems([...items, "mug"]);
    syncCart();
  }

  function syncCart() {
    saveCart(items); // ["pen"]
  }

  // ✅ Fixed: one variable for the setter and the save
  function addMug() {
    const nextItems = [...items, "mug"];
    setItems(nextItems);
    saveCart(nextItems); // ["pen", "mug"]
  }

  return <button onClick={addMug}>{items.join(", ")}</button>;
}
```

In the broken version the screen shows `pen, mug` while the save receives only `["pen"]`. If `saveCart` writes to a server, the server stays one add behind.

The same goes for totals, validation and analytics calls. Calculate from `nextItems`, or give the helper a parameter, so it can't silently pick up the older list. React's useState page suggests exactly this: save the value in a variable before you pass it to the set function.

## Put the old and new value in one log

Scattered `console.log` calls make the order hard to follow: one line comes from the old render, the next from the new one. debugsy is an in-process [React debug panel](/) that you mount in your own app, and it keeps your handler's messages and a component's changed values in one ordered list.

Install debugsy with `npm i @n-uf/debugsy`. It needs React 19, and its panel stays in production builds unless you load it with a dynamic `import()` behind a development check. A static import leaves the panel in the build even when the mount is guarded. The logger and the hook ship either way. Import them from `/core`, as below, or they pull the panel back in.

Register a debug point, which is a named log channel. Then log in the handler and pass the state to `useWhyDidYouUpdate`.

```tsx
"use client";

import { useState } from "react";
import { dsy, registerModule, useWhyDidYouUpdate } from "@n-uf/debugsy/core";

registerModule("shop", {
  label: "Shop",
  emoji: "🛒",
  description: "cart",
  points: {
    basket: { emoji: "🧺", label: "Basket", description: "cart handlers" },
  },
});

export function CartButton() {
  const [count, setCount] = useState(0);
  useWhyDidYouUpdate("Cart", { count });

  function handleAdd() {
    const nextCount = count + 1;
    setCount(nextCount);
    dsy.log("basket", "add clicked", { count, nextCount });
  }

  return <button onClick={handleAdd}>Add {count}</button>;
}
```

Mount `<DebugsyLook />` once from a client component, and press ⌘+D (Ctrl+D) to show the panel. Switch on your Basket point and the `dependencies` point (Deps in the panel), or load the page with `?debug=basket,dependencies`. One click then logged these two entries in our run with debugsy 26.12.0 on 2026-12-12, shown as point, message and data (without the `tracking` field debugsy adds to each key):

```text
basket        add clicked
              {"count":0,"nextCount":1}
dependencies  🔄 [Cart] Dependencies changed:
              {"component":"Cart","renders":1,"changes":{"count":{"from":0,"to":1,"verdict":"different"}}}
```

The first entry is what the handler held and what it asked for. The second is the hook's from and to, logged after the render, under `changes` in the entry's data (`data.changes.count`).

In an earlier run with 26.11.6, the first render added no entry, and with the `dependencies` point off only the `basket` line appeared. Setting the current value again added no change line. That earlier run also lost a change: after a second click about 10 ms behind the first, no change line followed it, and the line for a later click read from 1 to 3. 26.12.0 doesn't lose it. A second click about 10 ms behind another got its own change line, `from` 2 `to` 3, written when the 100 ms window ended; clicks 300 ms apart each had theirs. If two changes of one key fall inside one window, they are joined into one line from the value before the first to the value after the last.

The hook sees only the values you pass in. We also gave it an object in the earlier run: the same object on the next render logged nothing, and a new object with equal contents counted as a change. In 26.12.0 that second case is marked `same value`, and a render where none of the passed values changed writes one line saying so (`Rendered with no passed value changed`) instead of nothing. For other ways to find when and where a value changed, read how to [debug state changes in React](/use-cases/react-debug-state-changes). debugsy is independent and not affiliated with Meta or the React team.

## When do you need an updater function?

Use one when an update has to build on another update that hasn't rendered yet. Instead of a value, you pass a function that receives the pending state and returns the next one.

```tsx
// 🚩 count is 0 in all three calls: the next render shows 1
setCount(count + 1);
setCount(count + 1);
setCount(count + 1);

// ✅ each function gets the previous result: the next render shows 3
setCount((c) => c + 1);
setCount((c) => c + 1);
setCount((c) => c + 1);
```

React queues the functions and runs them in order during the next render. Here's what three kinds of click handler left on screen in our run, each starting from 0:

| Calls in one click | Next render |
|---|---|
| `setCount(count + 1)` three times | 1 |
| `setCount((c) => c + 1)` three times | 3 |
| `setCount(count + 5)`, then `setCount((n) => n + 1)` | 6 |

Objects fail in a way that's easier to miss. With `form` starting as two empty strings, this keeps only the last name:

```tsx
// 🚩 the second spread copies the old form and drops first
setForm({ ...form, first: "Ada" });
setForm({ ...form, last: "Lovelace" });

// ✅ the second function receives the result of the first
setForm((f) => ({ ...f, first: "Ada" }));
setForm((f) => ({ ...f, last: "Lovelace" }));
```

When both fields change at the same moment, a single `setForm` call that spreads `form` once and sets both `first` and `last` works too.

An updater doesn't make your variable current. We logged `count` after the three functional calls and got 0. It also isn't a place to run side effects: react.dev says updaters must be pure, and that Strict Mode calls them twice in development. A request sent from inside one is in the wrong place.

## Why is setState not working in useEffect?

An effect plays by the same rule. Its function was created during one render and reads that render's values.

```tsx
const [user, setUser] = useState<User | null>(null);

useEffect(() => {
  let ignore = false;

  fetch(`/api/users/${userId}`)
    .then((res) => res.json())
    .then((data: User) => {
      if (ignore) return;
      setUser(data);
      console.log(user); // 🚩 null on the first load
      console.log(data); // ✅ the user you just fetched
    });

  return () => {
    ignore = true;
  };
}, [userId]);
```

We ran this with a stand-in `fetch`: the first log printed `null`, the second printed the user, and the following render had it in state. The state was fine. Only the first log was misleading.

Delete that log and `user` is no longer read inside the effect. Don't add `user` to the dependencies to make the log look right. This effect sets `user`, and each response is a new object, so the effect would re-run because of its own result. When we tried it, it kept fetching until our test's cap of 30 requests, which is a [useEffect infinite loop](/blog/useeffect-infinite-loop). If your effect reads state on purpose and the linter asks for it, work through the [missing dependency warning](/blog/useeffect-missing-dependency) rather than silencing it. And an [effect that never runs](/blog/useeffect-not-running) needs different checks.

## When an effect is the wrong answer

"Put it in an effect that depends on the state" is right for some jobs. If the document title or an external widget has to match what's on screen, an effect with `[count]` as its dependency receives the new value after React commits it. It also runs after the first commit, before anyone has clicked. What you put in the [dependency array](/blog/useeffect-dependency-array) decides when it runs again.

Work caused by a click is different. Moving `saveCart(items)` into an effect on `[items]` would also save on mount. [You Might Not Need an Effect](https://react.dev/learn/you-might-not-need-an-effect) puts the test as why the code needs to run. Code that runs because the user did something belongs in the event handler.

Values you can calculate don't need an effect or state at all.

```tsx
// 🚩 extra state, filled in one render late
const [fullName, setFullName] = useState("");
useEffect(() => {
  setFullName(`${firstName} Lovelace`);
}, [firstName]);

// ✅ calculated during render
const fullName = `${firstName} Lovelace`;
```

We changed `firstName` from Ada to Grace. The first version rendered once with `Grace` next to `Ada Lovelace`, then rendered again with the matching name. The second needed one render.

## Does flushSync make state update immediately?

It makes the screen update early. It doesn't change your variable.

```tsx
import { flushSync } from "react-dom";

// ref is attached to the button that shows count
function handleClick() {
  flushSync(() => {
    setCount(count + 1);
  });
  console.log(count); // 0
  console.log(ref.current?.textContent); // "1"
}
```

Those two comments are what our run printed. [React's flushSync page](https://react.dev/reference/react-dom/flushSync) says the DOM is updated by the next line, which helps when code outside React, such as a browser API, has to see it. The page also says it can significantly hurt performance and should be a last resort.

## What if a timer or listener still has the old value?

A callback keeps the values of the render that created it. In react.dev's snapshot example, a delayed alert shows the number from the time of the click, although the state stored in React has moved on. That turns into a bug when the callback lives on, like an interval started by an effect with an empty dependency array. In our test, an interval that called `setCount(count + 1)` left the screen at 1 after five ticks. With `setCount((c) => c + 1)`, the fix React's useEffect page shows, the same five ticks reached 5.

The updater only helps when the callback needs the pending number to calculate the next one. A timer or listener callback that reads the value for anything else is a stale closure, and that has fixes of its own. {{live:/blog/react-stale-closure}}The guide to the [React stale closure](/blog/react-stale-closure) covers them for timers, listeners and async handlers.{{/live}}

If none of this matches and what's on screen is old as well, stop looking at log timing. When the UI doesn't update at all, check something else first: whether you changed the existing object or array and passed it back. React compares with `Object.is` and ignores an update to the same value. The guide to [why a component stays unchanged on screen](/blog/react-component-not-rerendering) starts there and goes through the other causes.
