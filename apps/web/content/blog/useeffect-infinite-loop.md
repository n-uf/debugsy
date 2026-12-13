---
title: "useEffect infinite loop: how to find it and stop it"
description: "A useEffect infinite loop can run with a silent console. See which loops React 19.3.1 reported in our runs, then fix the cause behind yours."
h1: "How to stop a useEffect infinite loop"
mainKeyword: "useeffect infinite loop"
kind: how-to
published: 2026-12-07
updated: 2026-12-12
draft: false
author: n-uf
takeaways:
  - "In our runs with React 19.3.1, loops kept going by a set call made directly in useEffect logged a console error in development and nothing in production."
  - "In the same runs, loops that set state after await, in .then(), in a timer or in an animation frame printed nothing and threw nothing, in both builds."
  - "With no dependency array an effect re-runs after every commit. With one, a loop means some dependency is different each time: often an object, a function, a default value or the state the effect sets."
  - "A cleanup flag ignores out-of-date responses, but by itself it didn't stop the loop in our run. The effect has to stop running or stop changing state."
  - "debugsy's useWhyDidYouUpdate names the values you pass that change, and useRenderTracker warns at a render count you set. Neither stops the loop."
faq:
  - q: "Why is there no error for my useEffect loop?"
    a: "Probably because of when the set call runs. In our runs with React 19.3.1, loops that set state after await, in .then() or in a timer printed nothing and threw nothing, in development and production. Loops kept going by a set call made directly in useEffect logged a console error, but only in development."
  - q: "Why does my useEffect keep calling the same API?"
    a: "Most likely the effect stores the response in state, and that update makes it run again. This happens with no dependency array, or when the array holds something new on every render. List the strings and numbers the request needs, build request objects inside the effect, and ignore out-of-date responses in cleanup."
  - q: "Does a cleanup function stop an infinite useEffect loop?"
    a: "No, not by itself. In our run, an effect with no dependency array and an ignore flag in its cleanup kept requesting until we cut it off. The flag drops out-of-date responses, which is how react.dev deals with race conditions. The loop ends when the effect stops re-running or stops changing state."
  - q: "Can setting the same value in useEffect cause a loop?"
    a: "Usually not with a string, number or boolean, because react.dev says React skips re-rendering when the new value is identical to the current one under Object.is. In our run, an effect with no array that kept setting the same string ran twice and stopped. A new object with equal contents isn't identical."
  - q: "How do I append to state in useEffect without looping?"
    a: "Pass an updater function, such as setMessages(prev => [...prev, ...next]). The effect then no longer reads messages, so you can remove it from the dependency array, much as react.dev's useEffect page does with a counter. Keep the values the request needs, such as roomId, and add a cleanup that ignores out-of-date responses."
sources:
  - title: "React: useEffect (reference and troubleshooting)"
    url: "https://react.dev/reference/react/useEffect"
    checked: 2026-11-29
  - title: "React: useState (set function caveats)"
    url: "https://react.dev/reference/react/useState"
    checked: 2026-11-29
  - title: "React: Synchronizing with Effects"
    url: "https://react.dev/learn/synchronizing-with-effects"
    checked: 2026-11-29
  - title: "React: Removing Effect Dependencies"
    url: "https://react.dev/learn/removing-effect-dependencies"
    checked: 2026-11-29
  - title: "React: You Might Not Need an Effect"
    url: "https://react.dev/learn/you-might-not-need-an-effect"
    checked: 2026-11-29
  - title: "React: useEffectEvent"
    url: "https://react.dev/reference/react/useEffectEvent"
    checked: 2026-11-29
  - title: "React: StrictMode"
    url: "https://react.dev/reference/react/StrictMode"
    checked: 2026-11-29
  - title: "debugsy 26.11.6: package README"
    url: "https://github.com/n-uf/debugsy/blob/v26.11.6/packages/debugsy/README.md"
    checked: 2026-11-29
  - title: "debugsy 26.11.6: changelog"
    url: "https://github.com/n-uf/debugsy/blob/v26.11.6/packages/debugsy/CHANGELOG.md"
    checked: 2026-11-29
  - title: "debugsy 26.12.0: package README"
    url: "https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/README.md"
    checked: 2026-12-12
  - title: "debugsy 26.12.0: changelog"
    url: "https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/CHANGELOG.md"
    checked: 2026-12-12
related:
  - /blog/maximum-update-depth-exceeded
  - /use-cases/useeffect-which-dependency-changed
  - /blog/useeffect-dependency-array
  - /blog/useeffect-missing-dependency
---

A useEffect infinite loop happens when an effect updates state, and the render that follows makes the effect run again. To stop it, find why it re-runs: there's no dependency array, a dependency is new on every render, or the effect changes a value it depends on. Don't wait for React to tell you. It may log a [Maximum update depth exceeded](/blog/maximum-update-depth-exceeded) message, but in our runs with React 19.3.1 a loop that waited for a promise or a timer before setting state printed nothing at all.

## Does React warn you about an endless effect?

It depends on where the set call runs. We ran each shape with React 19.3.1 on 2026-11-29, under happy-dom in Node, starting the loop both at first render and from a click. We ran development and production builds, and cut each loop off after 400 effect runs. Four of the silent shapes stayed silent when we let them run to 2,000.

| Where the looping set call runs | Development | Production build |
|---|---|---|
| Directly in `useEffect` | Console error; the loop goes on | Nothing; the loop goes on |
| After `await` or in `.then()`, even on an already resolved promise | Nothing; the loop goes on | Nothing; the loop goes on |
| In a `setTimeout` or `requestAnimationFrame` callback | Nothing; the loop goes on | Nothing; the loop goes on |
| Directly in `useLayoutEffect` | Error thrown; the loop ends | Error thrown; the loop ends |

The same held in development under Strict Mode, which we ran from first render. For the exact text of both messages and the limit behind them, read the guide to [that error and its production form](/blog/maximum-update-depth-exceeded).

So a quiet console proves nothing. A set call made directly in the effect didn't bring the message back either, when the loop itself went through a request. We gave an effect an object dependency that was new each render, had it call `setLoading(true)` right away and store the data after the request, and it looped without a message.

## Which kind of loop do you have?

| What you see | What it suggests | Check first |
|---|---|---|
| A console error about update depth, in development | A set call running directly in an effect | The effect's array, and what it sets |
| The same request again and again in the Network tab | State stored after a response re-runs the effect | A missing array, or a new object or function in it |
| A list that keeps growing | The effect appends to state it depends on | The state variable in the array |
| An error thrown during render or from a layout effect | A different path from a plain `useEffect` loop | The message itself |

react.dev's useEffect page says an effect in an infinite cycle needs two things to be true: it updates some state, and that state leads to a re-render that changes the effect's dependencies. With no array there are no dependencies to compare: the effect runs after every commit, so any update that renders the component brings it back. So `setState` in `useEffect` isn't the bug by itself. The bug is that nothing ends the cycle.

For a quick test, put `console.count("orders effect")` on the first line of the suspect effect and leave the page alone. A number that keeps climbing is your loop.

## What causes useEffect to loop, and how do you fix it?

The four shapes below fetch data. `fetchUser`, `fetchOrders` and `fetchMessages` stand for your own functions, and each returns a promise for a new object or array. We ran every pair in both builds. The broken versions printed nothing and were still requesting when we cut them off at 150 requests. Each fixed version made one request, then one more after we changed its ID prop.

### No dependency array: fetch, then set state

```jsx
function Profile({ userId }) {
  const [user, setUser] = useState(null);

  useEffect(() => {
    fetchUser(userId).then(setUser); // 🚩 no array
  });

  return <p>{user?.name}</p>;
}
```

By default an effect runs after every render. react.dev's Synchronizing with Effects page shows an effect with no array that calls `setCount(count + 1)` as code that will produce an infinite loop. Here the response is a new object, so storing it renders `Profile` again.

```jsx
useEffect(() => {
  let ignore = false;
  fetchUser(userId).then((data) => {
    if (!ignore) setUser(data);
  });
  return () => {
    ignore = true;
  };
}, [userId]); // ✅ runs again when userId changes
```

The array is what ends the loop. The `ignore` flag solves another problem: responses can arrive out of order, and react.dev uses it to drop the out-of-date ones. We also tried the flag without the array, and that version kept requesting.

### An object dependency

```jsx
function Orders({ userId }) {
  const [orders, setOrders] = useState([]);
  const options = { userId, limit: 20 }; // 🚩 new on every render

  useEffect(() => {
    async function load() {
      const data = await fetchOrders(options);
      setOrders(data);
    }
    load();
  }, [options]); // 🚩 different every time

  return <p>{orders.length} orders</p>;
}
```

The array is there and it doesn't help. A newly created object is never the same as the one before it, whatever it holds (see [how React compares each dependency](/blog/useeffect-dependency-array)). Build it inside the effect and depend on what goes into it:

```jsx
useEffect(() => {
  let ignore = false;
  async function load() {
    const data = await fetchOrders({ userId, limit: 20 });
    if (!ignore) setOrders(data);
  }
  load();
  return () => {
    ignore = true;
  };
}, [userId]); // ✅
```

If the object comes in as a prop, react.dev suggests reading the primitive values out of it outside the effect and listing those. Our article on the [useEffect dependency array](/blog/useeffect-dependency-array) goes through each option.

### A function dependency

A function declared in the component body is also new on every render.

```jsx
const loadOrders = () => fetchOrders({ userId }); // 🚩

useEffect(() => {
  loadOrders().then(setOrders);
}, [loadOrders]);
```

Move it into the effect:

```jsx
useEffect(() => {
  let ignore = false;
  function loadOrders() {
    return fetchOrders({ userId });
  }
  loadOrders().then((data) => {
    if (!ignore) setOrders(data);
  });
  return () => {
    ignore = true;
  };
}, [userId]); // ✅
```

A helper that reads no props or state can live outside the component instead. react.dev treats `useMemo` and `useCallback` as the last resort here, after these moves.

### Setting the value the effect depends on

```jsx
useEffect(() => {
  fetchMessages(roomId).then((next) => {
    setMessages([...messages, ...next]); // 🚩 changes messages
  });
}, [roomId, messages]); // 🚩 so it runs again
```

The linter is right to want `messages` here, because the effect reads it. Our list grew with every request. Change the code so it stops reading the value:

```jsx
useEffect(() => {
  let ignore = false;
  fetchMessages(roomId).then((next) => {
    if (!ignore) setMessages((prev) => [...prev, ...next]);
  });
  return () => {
    ignore = true;
  };
}, [roomId]); // ✅
```

Removing `messages` from the array without that change leaves the effect with an old copy, and the lint rule reports [React Hook useEffect has a missing dependency](/blog/useeffect-missing-dependency).

## A useEffect infinite loop even with dependencies

An array only limits an effect if its items stay the same between renders. When you have one and the effect still loops, react.dev says one of the dependencies is different on every re-render. Besides objects and functions, look here.

### A default value that's new each time

```jsx
function TagList({ tags = [] }) { // 🚩 a new [] whenever tags is missing
  const [sorted, setSorted] = useState([]);

  useEffect(() => {
    setSorted([...tags].sort());
  }, [tags]);

  return <p>{sorted.join(", ")}</p>;
}
```

This one can hide. In our run, a parent that passed the same stored array didn't cause a loop. With `tags` left out, the component looped, with a console error in development and nothing in production. You don't need the state or the effect: [You Might Not Need an Effect](https://react.dev/learn/you-might-not-need-an-effect) says to calculate such values during rendering.

```jsx
function TagList({ tags = [] }) {
  const sorted = [...tags].sort(); // ✅
  return <p>{sorted.join(", ")}</p>;
}
```

When you do need the effect, declare `const NO_TAGS = []` outside the component and use it as the default.

### A guard that never turns false

```jsx
useEffect(() => {
  if (draft) {
    setDraft({ ...draft, seen: true }); // 🚩 draft is still truthy
  }
}, [draft]);
```

The condition has to be false after the update. Change it to `if (draft && !draft.seen)` and the effect sets state once.

### A callback from the parent

```jsx
function Page() {
  const [rows, setRows] = useState([]);
  return (
    <>
      <p>{rows.length} orders</p>
      <OrderLoader userId={1} onLoaded={(data) => setRows(data)} />
    </>
  );
}

function OrderLoader({ userId, onLoaded }) {
  useEffect(() => {
    fetchOrders({ userId }).then((data) => onLoaded(data));
  }, [userId, onLoaded]); // 🚩 a new onLoaded on each Page render
  return null;
}
```

The child's array looks fine. The loop goes through the parent: `onLoaded` stores rows, `Page` renders, and the child gets a new function. react.dev's `useEffectEvent` lets the effect call the latest callback without depending on it:

```jsx
import { useEffect, useEffectEvent } from "react";

function OrderLoader({ userId, onLoaded }) {
  const handleLoaded = useEffectEvent((data) => {
    onLoaded(data);
  });

  useEffect(() => {
    let ignore = false;
    fetchOrders({ userId }).then((data) => {
      if (!ignore) handleLoaded(data);
    });
    return () => {
      ignore = true;
    };
  }, [userId]); // ✅ Effect Events stay out of the array
  return null;
}
```

Use it for logic that really is an event fired from an effect. react.dev warns against using it to dodge dependencies, which hides bugs.

## Find the dependency that keeps changing

react.dev's recipe needs no library. Add `console.log([userId, options])` after the effect, with your own dependencies in it. In the browser console, right-click the arrays from two renders, choose "Store as a global variable" for each, then compare them item by item with `Object.is(temp1[0], temp2[0])`. A `false` marks a dependency that changed. For a version that does the comparing in code, see how to [check which useEffect dependency changed](/use-cases/useeffect-which-dependency-changed).

## How to debug a useEffect loop with debugsy

debugsy is a [React debug panel](/) that runs inside your app. When React says nothing about a loop, two of its hooks still report on it. One names the values that keep changing, and the other warns when the render count reaches your threshold. Install debugsy with `npm i @n-uf/debugsy`. It doesn't remove itself from production builds, so load the panel with a dynamic `import()` behind a development check. The hooks below still ship, but they come from `/core`, so they don't bring the panel along.

Add both hooks to the broken `Orders` component:

```jsx
import { useRenderTracker, useWhyDidYouUpdate } from "@n-uf/debugsy/core";

// inside Orders, after const options
useWhyDidYouUpdate("Orders", { userId, options, orders });
useRenderTracker("Orders", { renderThreshold: 20 });
```

Mount `<DebugsyLook />` from a client component and press ⌘+D (Ctrl+D) to show it. Both hooks stay silent until the `dependencies` debug point is on: call `dsy.enable("dependencies")` in your code or, in development, run `window.debugsy.enable("dependencies")` in the browser console.

We ran this again with debugsy 26.12.0 on 2026-12-12, with a stand-in request that took 150 ms and returned the same two rows each time, and cut the loop off after 40 requests. These are lines from that log:

```text
📦 [Orders] options: object changed (#40), same value 🚀 📋 INIT
📦 [Orders] orders: object changed (#40), same value 🚀 📋 INIT
♻️ [Orders] Avoidable unless its own state or context changed: every changed value is equal by value
⚠️ [Orders] Excessive render rate detected: 4.79 renders/sec (20 in 4179ms)
```

`userId` didn't change, and a changed number wouldn't get a line of its own at this level anyway: in another run it showed up only in the data of the `🔄 Dependencies changed` entry (`data.changes.userId`). `orders` is a new array on every response, and because the stand-in returns the same rows, debugsy marks it `same value` too (the very first change, from an empty array to the rows, isn't marked). `options` is the one to fix: it's why the effect runs again, and `orders` only changes because the effect sets it. The `♻️` line is the hook saying that, among the values you passed, nothing differs by content; it can't see the state update behind the render, which is why it says "unless". The hook compares with `Object.is`. In a second run with 26.12.0, `options` wrapped in `useMemo` logged one line for `orders` (the first response) and then stopped, with a single request. It sees the values you pass, not the effect's own array, so pass the same ones. The [walkthrough for an effect's dependencies](/use-cases/useeffect-which-dependency-changed) covers that setup in more detail.

`📋 INIT` doesn't mean the loop is harmless. The changelog says `⚠️ FREQUENT` warnings come only after a start-up phase. Our loop never paused, and its lines still said `📋 INIT` when we last read the log, 11.5 seconds in. A loop that starts on a click can look the same. In one run the loop began after 7 idle seconds with nothing tracked before it, and its lines still said `📋 INIT`. They ended in `⚠️ FREQUENT` only in a run where one tracked change came before those quiet seconds. That matters at the Quiet level, which keeps only warnings. With `window.debugsy.deps.quiet()` in development, the same loop logged no change lines. The render warnings from `useRenderTracker` still came through, three by that point.

Requests went on after the warnings. debugsy doesn't stop a loop; the fix is still the change to `Orders` shown earlier. debugsy is independent and not affiliated with Meta or the React team.

## When an extra run isn't a loop

An effect that runs a few times and then goes quiet isn't a useEffect infinite loop. With Strict Mode on, react.dev says React runs one extra setup and cleanup cycle in development. Our fixed fetches each ran twice on first render under it, then stopped. If that matches what you see, read about [the second run in development](/blog/useeffect-runs-twice).

Repeated updates with the same primitive end too. react.dev's useState page says React skips re-rendering the component and its children when the new value is identical to the current one, though it may still call your component first.

## Check the fix

Reload, leave the page alone and watch the `console.count` line or the Network tab. Activity should settle. Then change one input, such as the user ID, and check that the effect runs for the new value and settles again. Do this even if the console was clean before, since several loops above never wrote to it. Remove the counter when you're done.

If it still climbs, go through the effect once more:

1. Is there a dependency array at all?
2. Is any item an object, array or function made during render, including a default value in the props?
3. Does the effect change something the array lists, directly or through a parent's callback?
4. If a condition guards the set call, is it false after the update?
5. Does the effect need to exist? A value you can calculate from props or state belongs in render.
