---
title: "React stale closure: why a callback sees old state"
description: "A React stale closure is a callback that still reads values from an old render. See it in setInterval, listeners and async code, then pick a fix."
h1: "What is a React stale closure, and how do you fix it?"
mainKeyword: "react stale closure"
kind: what-is
published: 2027-03-01
updated: 2027-03-01
draft: true
author: n-uf
takeaways:
  - "Every render has its own state values and its own functions. A function kept from an earlier render goes on reading that render's values, however long ago it was."
  - "An updater such as setCount(c => c + 1) gets the pending state from React. It does nothing for the other values the callback reads, such as a step prop."
  - "Listing what an effect or useCallback reads in its dependency array gives you a new function when a value changes. For an effect, that also means cleanup and setup again."
  - "react.dev says to call an Effect Event, made with useEffectEvent, only from Effects or other Effect Events. For event handlers and child props it points to a regular function or useCallback."
  - "Changing ref.current takes effect at once and doesn't re-render. Write and read it in effects and event handlers, not during rendering."
faq:
  - q: "What is a stale closure in React?"
    a: "It's a function created during an earlier render that still reads that render's props or state after newer values exist. react.dev explains that each render gets its own snapshot of state, and functions inside it see that snapshot. The problem appears when an interval, listener, memoized callback or pending async function outlives its render."
  - q: "Why is my state not updating inside setInterval?"
    a: "Often the effect that started the interval has an empty dependency array, so the timer keeps calling a function from the first render. A call like setCount(count + 1) then sends the same number every tick. Pass an updater, setCount(c => c + 1), when the next value depends only on the previous one."
  - q: "Can useCallback cause a stale closure?"
    a: "Yes, if its dependency array leaves out a value the function reads. React hands back the function it stored earlier until a listed dependency changes, so that function keeps the old value. List every reactive value it reads. If you read state only to compute the next state, use an updater function and drop that dependency."
  - q: "Does useEffectEvent fix stale closures?"
    a: "It fixes one kind: a function called from an effect that needs current values without re-running the effect, such as a timer or listener callback. react.dev says its callback reads the latest committed values when called. It isn't for click handlers or props passed to children, and it shouldn't be used to hide a real dependency."
  - q: "Should I use a ref to avoid stale state?"
    a: "Use one when a long-lived callback must read the newest value and nothing should re-render or restart because of it. Keep the value in state if it appears on screen. Update the ref in an event handler or an effect and read it there. react.dev says not to read or write ref.current during rendering."
sources:
  - title: "React: State as a Snapshot"
    url: "https://react.dev/learn/state-as-a-snapshot"
    checked: 2026-11-29
  - title: "React: Queueing a Series of State Updates"
    url: "https://react.dev/learn/queueing-a-series-of-state-updates"
    checked: 2026-11-29
  - title: "React: useState"
    url: "https://react.dev/reference/react/useState"
    checked: 2026-11-29
  - title: "React: useEffect"
    url: "https://react.dev/reference/react/useEffect"
    checked: 2026-11-29
  - title: "React: useCallback"
    url: "https://react.dev/reference/react/useCallback"
    checked: 2026-11-29
  - title: "React: useEffectEvent"
    url: "https://react.dev/reference/react/useEffectEvent"
    checked: 2026-11-29
  - title: "React: Separating Events from Effects"
    url: "https://react.dev/learn/separating-events-from-effects"
    checked: 2026-11-29
  - title: "React 19.2 release post"
    url: "https://react.dev/blog/2025/10/01/react-19-2"
    checked: 2026-11-29
  - title: "React: useRef"
    url: "https://react.dev/reference/react/useRef"
    checked: 2026-11-29
  - title: "React: Referencing Values with Refs"
    url: "https://react.dev/learn/referencing-values-with-refs"
    checked: 2026-11-29
  - title: "React: exhaustive-deps (eslint-plugin-react-hooks)"
    url: "https://react.dev/reference/eslint-plugin-react-hooks/lints/exhaustive-deps"
    checked: 2026-11-29
  - title: "debugsy 0.0.0-v2: package README"
    url: "https://github.com/n-uf/debugsy/blob/v0.0.0-v2/packages/debugsy/README.md"
    checked: 2026-12-25
related:
  - /blog/useeffect-missing-dependency
  - /blog/useeffect-dependency-array
  - /blog/react-state-not-updating
  - /blog/react-logging-library
---

A React stale closure is a function created during an earlier render that still reads that render's props and state. You run into it when something holds on to the function after React has rendered again: an interval, an event listener, a memoized callback or an async handler that's still waiting. To fix it, stop reading the old value, let the function be replaced when the value changes, or read the latest value on purpose through an Effect Event or a ref.

The examples are React 19 and TypeScript, and the React rules come from react.dev, read on 2026-11-29. Unless another date is given, we ran the examples with React 19.3.1 that day, with shorter timers and stand-ins for your own functions.

## Why does a callback keep the old value?

React calls your component to render it, and that call gets its own state. react.dev calls this a snapshot: props, local variables and event handlers are all calculated from the state of that render, and a state variable never changes within it, even in asynchronous code. The next render makes new variables and new functions. It doesn't reach into the old ones, whatever [made React render again](/blog/when-does-react-re-render).

Usually you don't notice, because each render returns JSX with a fresh set of event handlers. The `useState` page adds that a click handler doesn't start out with stale state: React makes sure state is updated before the next intentional click. Trouble starts when code outside that cycle keeps an older function. A log on the line right after a setter is a simpler case, covered under [the old value right after a state update](/blog/react-state-not-updating).

react.dev also treats the fixed value as useful. In its example, a message is sent after a five-second delay, and the alert names the person who was selected when you pressed Send, even if you changed the "To" field since. Before you fix anything, decide which value the callback is supposed to see.

## Why does setInterval keep seeing the same state?

An interval shows the React hooks stale closure most plainly. This counter should go up by `step` every second:

```tsx
import { useEffect, useState } from "react";

function Counter({ step }: { step: number }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      console.log("tick sees", count);
      setCount(count + step);
    }, 1000);
    return () => clearInterval(id);
  }, []); // count and step are missing

  return <p>{count}</p>;
}
```

With `step` set to 1, the screen goes from 0 to 1 and stays there, while every tick logs `tick sees 0`. The empty array means the effect isn't set up again after later renders, so the timer keeps calling the arrow function from the first one. There `count` is 0, and each tick asks for `0 + 1`. A changed `step` doesn't reach it either.

From the screen, it looks like React state isn't updating inside setInterval. It did update, once. The callback is what stayed behind.

The page for the `exhaustive-deps` lint rule says a missing dependency causes stale closures. If your editor is already complaining, start with the [fixes for the missing dependency warning](/blog/useeffect-missing-dependency).

## Where else do stale closures show up?

Look for any place that stores a function or pauses in the middle of one.

| What you see | What holds the old function or value | Try first |
|---|---|---|
| A timer repeats the same number | An interval started by an effect with `[]` | Updater function |
| A window listener ignores new state | A listener added once | List the dependency |
| A memoized child sends an old value | `useCallback` with a short array | List the dependency |
| A count is wrong after `await` | The handler that started before the wait | Updater function |
| A request is sent with old input after `await` | The same handler | Decide which value you meant; a ref for the latest |

### An event listener that doesn't see new state

A listener you add to `window` in an effect doesn't come from the newest render. With `[]`, the effect is set up only after the first commit, so the listener is that render's function. This one should save the draft on Ctrl+Enter:

```tsx
import { useEffect, useState } from "react";

function Editor({ save }: { save: (text: string) => void }) {
  const [draft, setDraft] = useState("");

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey && e.key === "Enter") save(draft);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []); // the listener keeps the first draft

  return <textarea value={draft} onChange={(e) => setDraft(e.target.value)} />;
}
```

Type as much as you like: `save` receives an empty string. When a React event listener's state isn't updating like this, the direct fix is to change `[]` to `[draft, save]`. The listener is then removed and added again when either changes, which with this draft means on each edit. That's often acceptable. The Effect Event below avoids it.

### A memoized callback with old state

`useCallback` returns the function you pass on the first render. After that it gives you the same one until a dependency changes. With a `memo` child, this shows up as stale state in a callback:

```tsx
import { memo, useCallback, useState } from "react";

const SendButton = memo(function SendButton({ onSend }: { onSend: () => void }) {
  return <button onClick={onSend}>Send</button>;
});

function Composer({ send }: { send: (text: string) => void }) {
  const [text, setText] = useState("");

  const handleSend = useCallback(() => {
    send(text);
  }, []); // should be [text, send]

  return (
    <>
      <input value={text} onChange={(e) => setText(e.target.value)} />
      <SendButton onSend={handleSend} />
    </>
  );
}
```

Type `hello`, click Send, and `send` gets `""`. The button never received a newer function. With `[text, send]` it gets `"hello"`, and the button re-renders when the function changes. If that cost matters, the guide on how to [prevent re-renders in React](/blog/prevent-re-renders-react) has other options.

### An async handler after await

No hook is needed for this one. A handler that awaits keeps the variables it started with:

```tsx
const [uploading, setUploading] = useState(0);

async function handleUpload(file: File) {
  setUploading(uploading + 1);
  await upload(file); // your own request
  setUploading(uploading - 1); // the value from before the click
}
```

Start at 0 with one file. The first call sets 1. After the wait, `uploading` in this function is still 0, so the last line sets -1. Updaters fix it, because each one works on the state as it is when React processes the update:

```tsx
async function handleUpload(file: File) {
  setUploading((n) => n + 1);
  await upload(file);
  setUploading((n) => n - 1);
}
```

## How to confirm a callback is stale

Log the value in two places: in an effect that runs after each render, and inside the suspect callback. If the first moves on and the second doesn't, you've found it. `console.log` can do this. If you'd like named channels you can switch off, we compare the options in our [React logging library](/blog/react-logging-library) article.

debugsy, our in-app [React debug panel](/), puts both lines in one ordered log. You declare a point once, switch it on and log through it:

```tsx
import { useEffect, useState } from "react";
import { defineModule, dsy } from "@n-uf/debugsy";

const timer = defineModule("timer", {
  label: "Timer",
  description: "Interval values",
  points: {
    ticker: { label: "Ticker", description: "Render and tick values" },
  },
});
dsy.enable("timer:ticker");

function Ticker() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    timer.ticker.info("after render", { count });
  });

  useEffect(() => {
    const id = setInterval(() => {
      timer.ticker.info("inside interval", { count });
      setCount(count + 1);
    }, 1000);
    return () => clearInterval(id);
  }, []);

  return <p>{count}</p>;
}
```

**Still on debugsy 26.12.x or older?** There it's `registerModule` and `dsy.log("ticker", …)` from `@n-uf/debugsy/core`, `<DebugsyLook />`, and `useWhyDidYouUpdate` with the `dependencies` point. None of that works in the new version; see the [migration notes](https://github.com/n-uf/debugsy/blob/v0.0.0-v2/packages/debugsy/README.md#migrating-from-v1).

In our run with React 19.3.1 and debugsy 0.0.0-v2 on 2026-12-25, without Strict Mode, the first entries were these, shown as message and data:

```text
after render     {"count":0}
inside interval  {"count":0}
after render     {"count":1}
inside interval  {"count":0}
inside interval  {"count":0}
```

The third line has the new state. The lines after it come from a callback that still holds 0.

debugsy can't detect a React stale closure by itself. It records what you pass to it. We also called `useWhyRendered("Ticker", { count })` from `@n-uf/debugsy/react` with the `perf:renders` point on: it logged one change, from 0 to 1, and nothing on later ticks. That tells you about the values you passed in at render, not about what an old callback holds.

Install debugsy with `npm i @n-uf/debugsy`. Mount `<DebugsyPanel />` from `@n-uf/debugsy/panel` once to see the log. In a production build it renders nothing. The `timer.ticker` calls stay, with values shown only as type and size. debugsy is independent and not affiliated with Meta or the React team.

## How to fix a React stale closure

Take these in order and stop at the first one that matches what the callback needs.

### 1. Pass an updater function

If you read state only to calculate its next value, don't read it:

```tsx
useEffect(() => {
  const id = setInterval(() => {
    setCount((c) => c + step); // c is current, step isn't
  }, 1000);
  return () => clearInterval(id);
}, []); // step is still missing
```

React queues the function and passes it the pending state, so `c` is never the first render's 0. The counter keeps going. But `step` is still read from the old closure: when we changed it from 1 to 10, the counter went on adding 1.

In `Counter`, the updater is only half the fix.

### 2. List the dependencies the code reads

```tsx
useEffect(() => {
  const id = setInterval(() => {
    setCount((c) => c + step);
  }, 1000);
  return () => clearInterval(id);
}, [step]);
```

Now a new `step` clears the old interval and starts one that sees it. Keeping the updater means `count` stays out of the array. With `setCount(count + step)` you'd have to list `count` too, and react.dev notes that listing `count` always resets the interval.

Start here for stale closures in useEffect when a restart is what you want. The page on the [useEffect dependency array](/blog/useeffect-dependency-array) explains what counts as a dependency and what to do when an object or function changes on every render. If the effect now re-runs and you can't see why, [find which useEffect dependency changed](/use-cases/useeffect-which-dependency-changed). If it never settles, you're in [an effect that keeps re-running](/blog/useeffect-infinite-loop). Each restart runs your cleanup first, so write one that fully undoes the setup, which is also what [Strict Mode's second effect run](/blog/useeffect-runs-twice) checks.

### 3. Use useEffectEvent for logic fired by an effect

Sometimes a restart is wrong. Here, changing `step` shouldn't reset the one-second clock, yet the next tick should use the new number. `useEffectEvent` is a React Hook that lets you separate that kind of event from the effect. It arrived in React 19.2, according to that version's release post, and on 2026-11-29 its reference page carried no Canary or experimental label.

```tsx
import { useEffect, useEffectEvent, useState } from "react";

function Counter({ step }: { step: number }) {
  const [count, setCount] = useState(0);

  const onTick = useEffectEvent(() => {
    setCount(count + step);
  });

  useEffect(() => {
    const id = setInterval(() => onTick(), 1000);
    return () => clearInterval(id);
  }, []);

  return <p>{count}</p>;
}
```

The reference says the callback gets the latest committed values from render at the time of the call. In our run the interval was set up once, and after `step` changed from 1 to 10 the counter rose by 10 a tick. The `keydown` listener works the same way: move `save(draft)` into an Effect Event and call that from the listener.

The rules on react.dev limit where it helps:

- Call the Hook at the top level of your component or custom Hook.
- Call the Effect Event only from effects (`useEffect`, `useLayoutEffect`, `useInsertionEffect`) or from other Effect Events in the same component, never during rendering.
- Don't pass it to another component or Hook.
- Leave it out of dependency arrays. Its identity changes on every render, on purpose.
- Don't use it to dodge a dependency that should re-run the effect.

So it doesn't fix `Composer` or the upload handler. For click handlers and child props, the reference points you to a regular function or `useCallback`. If your case is a callback prop that an effect calls, we walk through it under [a function that comes in as a prop](/blog/useeffect-missing-dependency).

### 4. Keep the latest value in a ref

A ref is an object React keeps between renders. Changing `ref.current` takes effect immediately, so an old function that reads it gets what's there now:

```tsx
const stepRef = useRef(step);

useEffect(() => {
  stepRef.current = step;
}, [step]);

useEffect(() => {
  const id = setInterval(() => {
    setCount((c) => c + stepRef.current);
  }, 1000);
  return () => clearInterval(id);
}, []);
```

Don't assign `stepRef.current = step` in the component body: react.dev says not to read or write `ref.current` during rendering, apart from initialization. A ref also doesn't re-render anything, so keep values you display in state.

Refs also cover a case an Effect Event can't, an async handler that needs the newest input after a wait. There you can write the ref in the change handler:

```tsx
const noteRef = useRef("");

async function handleSend(file: File) {
  await upload(file);
  send(noteRef.current); // the note as it is now
}

// <textarea onChange={(e) => { noteRef.current = e.target.value; }} />
```

## Which fix fits your callback?

Ask what the callback does with the old value. If it only computes the next state, use an updater. If a change should restart or replace the work, as a new room or URL would, list the dependency. If an effect fires the logic and a change shouldn't restart it, use an Effect Event. For a long-lived function that must read the newest value, or on a React version without `useEffectEvent`, a ref does the job.

And if it should see the value from the moment it was created, leave it alone.
