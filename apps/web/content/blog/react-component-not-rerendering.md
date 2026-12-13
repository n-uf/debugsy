---
title: "React component not rerendering when state changes: fixes"
description: "React component not rerendering when state changes? Look for a mutated array or object, a ref, a copied prop, a memo comparison or a mutable store."
h1: "React component not rerendering when state changes: causes and fixes"
mainKeyword: "react component not rerendering when state changes"
kind: how-to
published: 2026-12-14
updated: 2026-12-14
draft: true
author: n-uf
takeaways:
  - "React ignores a state update when the next value equals the current one under Object.is, so an array, object, Map or Set that you mutate and pass back doesn't update the screen."
  - "Copying only the outer object renders the component, but a nested object you mutated keeps its identity, so a memo child that receives it can stay stale."
  - "Changing ref.current or a local variable never triggers a render. A value that the screen shows belongs in state."
  - "useState uses its argument only on the first render. A prop copied into state doesn't follow later values of the prop."
  - "memo with a custom comparison skips the render whenever that function returns true, so it has to compare every prop, functions included."
faq:
  - q: "Why is my array not updating in React after push?"
    a: "Because push changes the array already in state. Passing that array to the setter hands React the value it has, so the Object.is comparison finds no change. Build a new array instead, for example [...todos, item]. A later render for another reason can then show the pushed item, which hides the bug."
  - q: "How do I update a nested object in React state?"
    a: "Copy every level on the path to the field you change. For a city inside an address inside a user, create a new address with the new city, then a new user holding that address. The spread syntax copies only one level, so spreading just the user leaves the old address object in place."
  - q: "Why doesn't my child component update when the parent's data changes?"
    a: "Check whether the data was mutated. A memo child compares each prop with Object.is, so a mutated array or object looks unchanged and the child skips the render. Then check for a custom comparison that returns true too often, and for a copy of the prop kept in the child's own state."
  - q: "Why doesn't useState update when the prop changes?"
    a: "Because useState only uses its argument as the initial state, on the first render. Later values of the prop don't replace what's stored. If the component only displays the value, use the prop directly. If it keeps an editable copy that should start over for another record, give the component a different key."
  - q: "Does changing a useRef value re-render the component?"
    a: "No. A ref is a plain JavaScript object, so React doesn't know when you change its current property, and no render follows. A new value appears only if something else renders the component and the code reads the ref then. For anything shown on screen, use state; keep refs for values like timer IDs."
sources:
  - title: "useState (react.dev)"
    url: "https://react.dev/reference/react/useState"
    checked: 2026-11-29
  - title: "Updating Objects in State (react.dev)"
    url: "https://react.dev/learn/updating-objects-in-state"
    checked: 2026-11-29
  - title: "Updating Arrays in State (react.dev)"
    url: "https://react.dev/learn/updating-arrays-in-state"
    checked: 2026-11-29
  - title: "Choosing the State Structure (react.dev)"
    url: "https://react.dev/learn/choosing-the-state-structure"
    checked: 2026-11-29
  - title: "immutability lint rule (react.dev)"
    url: "https://react.dev/reference/eslint-plugin-react-hooks/lints/immutability"
    checked: 2026-11-29
  - title: "useContext (react.dev)"
    url: "https://react.dev/reference/react/useContext"
    checked: 2026-11-29
  - title: "useRef (react.dev)"
    url: "https://react.dev/reference/react/useRef"
    checked: 2026-11-29
  - title: "Referencing Values with Refs (react.dev)"
    url: "https://react.dev/learn/referencing-values-with-refs"
    checked: 2026-11-29
  - title: "State: A Component's Memory (react.dev)"
    url: "https://react.dev/learn/state-a-components-memory"
    checked: 2026-11-29
  - title: "You Might Not Need an Effect (react.dev)"
    url: "https://react.dev/learn/you-might-not-need-an-effect"
    checked: 2026-11-29
  - title: "memo (react.dev)"
    url: "https://react.dev/reference/react/memo"
    checked: 2026-11-29
  - title: "useSyncExternalStore (react.dev)"
    url: "https://react.dev/reference/react/useSyncExternalStore"
    checked: 2026-11-29
  - title: "Reusing Logic with Custom Hooks (react.dev)"
    url: "https://react.dev/learn/reusing-logic-with-custom-hooks"
    checked: 2026-11-29
  - title: "State as a Snapshot (react.dev)"
    url: "https://react.dev/learn/state-as-a-snapshot"
    checked: 2026-11-29
  - title: "React Developer Tools (react.dev)"
    url: "https://react.dev/learn/react-developer-tools"
    checked: 2026-11-29
  - title: "debugsy README, package README and changelog at v26.11.6 (GitHub)"
    url: "https://github.com/n-uf/debugsy/tree/v26.11.6"
    checked: 2026-11-29
  - title: "debugsy README and changelog at v26.12.0 (GitHub)"
    url: "https://github.com/n-uf/debugsy/tree/v26.12.0"
    checked: 2026-12-12
related:
  - /blog/when-does-react-re-render
  - /use-cases/react-debug-state-changes
  - /blog/how-to-use-react-devtools
  - /use-cases/why-did-this-component-render
---

For a React component not rerendering when state changes, first ask whether React could see a change at all. It can't if the code mutated an array or object and passed the same one back, or if the value lives in a ref or a plain variable, which triggers nothing. When a prop seems stuck, look for a copy of it in state, a `memo` comparison that hides the difference, or data that was mutated higher up or in a store.

Each cause below has broken and fixed code. The React rules come from react.dev pages checked on 2026-11-29. Where we say "in our run", we ran the case ourselves that day with React 19.3.1 in a simulated DOM (happy-dom).

## Why is a React component not rerendering when state changes?

Start from what you see on screen.

| What you see | Likely cause | What to check |
|---|---|---|
| Nothing changes on click, then the new value appears after some other update | Mutated state | `push`, `sort`, `add`, `set` or `obj.x =` on a value held in state |
| One part of the screen updates and a child doesn't | A nested value or a prop was mutated | Whether the child's prop is the same object as before |
| A counter or label never moves | A ref or a local variable | Where the displayed value is declared |
| A child keeps the first value of a prop | The prop was copied into state | `useState(props.something)` |
| A `memo` component ignores some updates | Its comparison function | What `arePropsEqual` leaves out |
| A store changes and the screen doesn't | The store mutates its data | What `getSnapshot` returns before and after |
| One component updates and its twin doesn't | Separate state | Whether each one calls the hook or `useState` itself |

If your problem is the reverse, a component that renders when you didn't expect it, you want to [trace what caused a render](/use-cases/why-did-this-component-render) instead.

## Why doesn't React re-render when you mutate state directly?

Because React compares the next state with the current one using `Object.is`, and a mutated object is still the same object. The `useState` page says React ignores the update if the two are equal. Your data changed, but the identity React compares didn't.

Without a set call it's even simpler. Assigning `position.x = 5` tells React nothing, as the Updating Objects in State page explains.

### Array state not updating after push or sort

This is the usual shape of a React array state not updating:

```tsx
import { useState } from "react";

export function Todos() {
  const [todos, setTodos] = useState(["milk"]);
  const [dark, setDark] = useState(false);

  function addBroken() {
    todos.push("eggs");
    setTodos(todos); // 🚩 the same array
  }

  function addFixed() {
    setTodos([...todos, "eggs"]); // ✅ a new array
  }

  return (
    <>
      <button onClick={addBroken}>Add</button>
      <button onClick={() => setDark(!dark)}>Theme</button>
      <ul className={dark ? "dark" : "light"}>
        {todos.map((todo, i) => (
          <li key={i}>{todo}</li>
        ))}
      </ul>
    </>
  );
}
```

In our run, **Add** left the list showing only "milk". **Theme** then showed "eggs" as well, because that render read the mutated array. This is why mutation can look like a delay, or seem to work in one screen and fail in another. With `addFixed` wired to the button, the item appeared on the click.

`sort` and `reverse` are easy to miss. They change the array in place, so `setTodos(todos.sort())` passes the old array back. Copy first.

| To do this | Avoid (changes the array) | Use (returns a new one) |
|---|---|---|
| Add | `push`, `unshift` | `[...items, item]`, `concat` |
| Remove | `pop`, `shift`, `splice` | `filter`, `slice` |
| Replace | `items[0] = x`, `splice` | `map` |
| Sort or reverse | `items.sort()`, `items.reverse()` | `[...items].sort()`, `[...items].reverse()` |

An updater function doesn't make mutation safe. We ran one that pushed `"eggs"` into `prev` and returned `prev`. The screen didn't change, because the function returned the array it was given. Return `[...prev, "eggs"]`.

The same applies to objects inside a copied array. `[...todos]` is a new list of the old items, so `todos[0].done = true` still edits state. Replace the item with `map`: return `{ ...todo, done: true }` for the one that changes and `todo` for the rest.

### State object not updating, or only half of it

A flat React state object that's not updating has the same fix: `setForm({ ...form, name: "Ada" })`. Nested objects have a second trap, because spread copies one level only.

```tsx
import { memo, useState } from "react";

type Address = { city: string };

const AddressLine = memo(function AddressLine({ address }: { address: Address }) {
  return <p>{address.city}</p>;
});

export function Profile() {
  const [user, setUser] = useState({ name: "Ada", address: { city: "London" } });

  function moveBroken() {
    user.address.city = "Paris"; // 🚩 edits the nested object
    setUser({ ...user }); // new user, same address
  }

  function moveFixed() {
    setUser({ ...user, address: { ...user.address, city: "Paris" } }); // ✅
  }

  return (
    <>
      <button onClick={moveBroken}>Move</button>
      <h2>{user.address.city}</h2>
      <AddressLine address={user.address} />
    </>
  );
}
```

After one click in our run, the heading said Paris and the line under it still said London. `Profile` rendered because `user` was new. `AddressLine` is wrapped in `memo` and got the same `address` object, so it skipped. That's one way to end up with a React child component not re-rendering on a props change. With `moveFixed`, both said Paris.

### Map and Set

`add`, `delete` and `set` change the collection you call them on. In our run, calling any of the three on the stored collection and passing it back left the screen as it was. The copies updated it.

```tsx
// 🚩 the same Set goes back
selected.add(id);
setSelected(selected);

// ✅ copy, change the copy, set the copy
const next = new Set(selected);
next.add(id);
setSelected(next);

// ✅ the same idea for a Map
setPrices(new Map(prices).set(id, 12));
```

Context values are compared with `Object.is` too, according to the `useContext` page, so don't mutate the object you give a provider. Pass a new one. Our guide to [what a context change renders](/blog/react-context-re-render) has the rest.

react.dev also documents an `immutability` rule in `eslint-plugin-react-hooks`. It validates against mutating props and state, and its examples include `items.push` and `setItems(items.sort())`.

## Did the update run, and what did it pass?

Before you rewrite anything, check two facts: that your handler reached the set call, and that the value it passed is a different one. One line before the setter answers both. For an array or object, log `next === current`. If it prints `true`, you've found the problem.

`console.log` is enough for that. debugsy helps when you want the line in one list with what the component received afterwards. It's an in-process [React debug panel](/) that you mount in your own app. Install debugsy with `npm i @n-uf/debugsy`. It needs React 19, and it doesn't remove itself from production builds, so load the panel with a dynamic `import()` behind a development check. The logger and the hook still ship; the examples below import them from `/core`, which has no panel.

Declare a debug point, which is a named log channel, and switch it on together with the built-in `dependencies` point:

```ts
import { dsy, registerModule } from "@n-uf/debugsy/core";

registerModule("todos", {
  label: "Todos",
  emoji: "📝",
  description: "Todo list updates",
  points: {
    todoSave: {
      emoji: "💾",
      label: "Todo save",
      description: "What a handler passes to the setter",
    },
  },
});

dsy.enable("todoSave");
dsy.enable("dependencies");
```

Then log at the update with `dsy.log`, and give the same state to `useWhyDidYouUpdate`:

```tsx
import { useState } from "react";
import { dsy, useWhyDidYouUpdate } from "@n-uf/debugsy/core";
import "./todos-debug"; // the file above

export function Todos() {
  const [todos, setTodos] = useState(["milk"]);
  useWhyDidYouUpdate("Todos", { todos });

  function save(next: string[]) {
    dsy.log("todoSave", "calling setTodos", {
      sameArray: next === todos,
      length: next.length,
    });
    setTodos(next);
  }

  function addBroken() {
    todos.push("eggs");
    save(todos);
  }

  return (
    <>
      <button onClick={addBroken}>Add</button>
      <ul>
        {todos.map((todo, i) => (
          <li key={i}>{todo}</li>
        ))}
      </ul>
    </>
  );
}
```

Mount `<DebugsyLook />` from a client component near the root to read the log on the page. In our run, one click on **Add** logged `calling setTodos` with `sameArray: true` and `length: 2`, and nothing from the hook. With the handler changed to `save([...todos, "eggs"])`, the same line said `false`, followed by these two:

```text
🔄 [Todos] Dependencies changed:
📦 [Todos] todos: object changed (#1) 🚀
```

The log call passes a boolean and a number on purpose. When we logged the array itself and mutated it afterwards, the entry we read back from the log showed the later contents.

Don't read too much into the hook's silence. It reports after a render, so a component that didn't render adds nothing. A quiet hook doesn't prove that, though:

- In our run with 26.11.6 it compared by reference: a new array with equal contents was reported, and a mutated array wasn't, even after another update put the new item on screen. In 26.12.0 (run 2026-12-12) the copy with equal contents is reported too, and its line ends in `same value`, followed by a line saying the change is avoidable unless the component's own state or context changed. The mutated array still isn't reported.
- It had nothing to report when the component rendered and the values we passed were the same references.
- It stayed silent while the `dependencies` point was off. After a mount with the point off, the first render with it on only set the baseline.
- In 26.11.6, a second change made right after a logged one got no entry of its own. 26.12.0 doesn't lose it: in our run two clicks back to back each got an entry, and changes that fall inside one 100 ms window are joined into one line.

So treat silence as a clue and the `sameArray` line as the evidence. debugsy sees only what you pass it. It doesn't fix or detect mutation for you. For a longer setup, with actions and values side by side, see how to [follow a value from the action that changed it](/use-cases/react-debug-state-changes).

You can also look without adding code. react.dev says you can use React Developer Tools to inspect components and edit props and state, and our walkthrough of [how to use React DevTools](/blog/how-to-use-react-devtools) shows where they are. debugsy is independent and not affiliated with Meta or the React team.

## A ref or a plain variable used as state

If `useState` isn't triggering a re-render, first make sure the value on screen is the one in `useState`. Neither of these two is:

```tsx
import { useRef, useState } from "react";

export function RefLikes() {
  const likes = useRef(0);
  // 🚩 the count changes, nothing renders
  return <button onClick={() => likes.current++}>{likes.current} likes</button>;
}

export function PlainLikes() {
  let likes = 0;
  // 🚩 nothing renders, and a render starts again at 0
  return <button onClick={() => likes++}>{likes} likes</button>;
}

export function Likes() {
  const [likes, setLikes] = useState(0);
  return <button onClick={() => setLikes(likes + 1)}>{likes} likes</button>; // ✅
}
```

The `useRef` page says React doesn't re-render when you change `ref.current`. The State page says local variables don't persist between renders and changing them doesn't trigger one. In our run, two clicks left both broken buttons at 0. When their parent then rendered, the ref version jumped to 2 and the plain one stayed at 0.

Keep refs for values the screen doesn't depend on, such as a timer ID. react.dev also says not to read or write `ref.current` during rendering, apart from one-time initialization.

## A prop copied into state

A React component not rerendering when props change may be rendering fine and showing its own old copy.

```tsx
import { useState } from "react";

export function PriceBroken({ price }: { price: number }) {
  const [shown] = useState(price); // 🚩 keeps the first price
  return <p>{shown}</p>;
}

export function PriceFixed({ price }: { price: number }) {
  return <p>{price}</p>; // ✅ reads the current prop
}
```

React uses the argument of `useState` on the first render only. We changed `price` from 10 to 12: the first component still showed 10, the second showed 12. A derived value works the same way as `PriceFixed`. Calculate it during rendering instead of storing it.

An editable field is different, because you do want a local copy. If it should start over for another record, give it a `key` that identifies the record:

```tsx
import { useState } from "react";

function NameForm({ initialName }: { initialName: string }) {
  const [name, setName] = useState(initialName);
  return <input value={name} onChange={(e) => setName(e.target.value)} />;
}

export function EditUser({ user }: { user: { id: string; name: string } }) {
  return <NameForm key={user.id} initialName={user.name} />;
}
```

A new `key` makes React recreate `NameForm`, state included. A new name under the same `id` leaves the field as it was, which the `initial` prefix is there to announce. react.dev suggests that prefix, or `default`, when ignoring later values is intentional.

You might reach for an effect that copies the prop into state. The You Might Not Need an Effect page advises against it for resetting state: the component first renders with the stale value and then again. If you already have such an effect and it never fires, see our checks for [useEffect not running](/blog/useeffect-not-running).

## A memo component that skips the render

`memo` skips a render when it decides the props are equal. By default it compares each prop with `Object.is`, which is right as long as nobody mutates props.

### A mutated prop looks unchanged

Say a parent runs `todos.push("eggs")`, then updates some other state so that it renders. We passed that array to two children. The plain one showed the new item. The one wrapped in `memo` didn't, because its prop was the same array. The fix belongs where the data changes: create a new array there. Removing `memo` only hides the mutation until something else relies on identity.

### A custom comparison that hides a change

The second argument to `memo` replaces the default check. Return `true` and React treats the props as equal and skips.

```tsx
import { memo } from "react";

type User = { id: string; name: string };

export const Badge = memo(
  function Badge({ user }: { user: User }) {
    return <span>{user.name}</span>;
  },
  (prev, next) => prev.user.id === next.user.id, // 🚩 a rename counts as equal
);
```

In our run, renaming the user under the same `id` left the old name on screen. Delete the second argument, or compare everything the component uses:

```ts
(prev, next) => prev.user.id === next.user.id && prev.user.name === next.user.name
```

The `memo` page says a custom comparison must compare every prop, functions included. Skip a new `onClick`, and the old handler can keep seeing props and state from an earlier render. For the cases where `memo` is meant to skip, see how to [cut extra re-renders in React](/blog/prevent-re-renders-react) without hiding updates.

## A store that mutates its data

With `useSyncExternalStore`, React renders again when the snapshot from `getSnapshot` differs under `Object.is`. A store that pushes into its array and then notifies subscribers returns the same array as before.

```ts
let todos = ["milk"];
const listeners = new Set<() => void>();

export const todoStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => todos,
  addBroken(todo: string) {
    todos.push(todo); // 🚩 same snapshot
    listeners.forEach((listener) => listener());
  },
  addFixed(todo: string) {
    todos = [...todos, todo]; // ✅ new snapshot
    listeners.forEach((listener) => listener());
  },
};
```

Read it with `useSyncExternalStore`, passing `todoStore.subscribe` first and `todoStore.getSnapshot` second. In our run, `addBroken` notified the subscriber and the screen stayed the same. `addFixed` updated it.

Don't fix this by building a fresh array inside `getSnapshot`. The page says repeated calls must return the same value while the store is unchanged, or you get a loop. Create the new value when the data changes. And a module variable that a component reads with no subscription at all won't render anything when it changes.

## If none of these match

Check that the component you're watching reads the state that changed. Two components calling the same custom hook don't share its state: the Reusing Logic with Custom Hooks page says hooks share stateful logic, not state itself. When both must show one value, move the state to a common parent and pass it down.

Check the value, too. Setting a number or string to what it already is changes nothing. The `useState` page notes React may still call your component before skipping its children, so a log in the component body can print even when the update is dropped.

Maybe the screen does update, and only a `console.log` right after the setter prints the old value. That isn't this bug. State is a snapshot for the length of a render, as react.dev's State as a Snapshot page describes. The short [answer on logging after a setter](/use-cases/react-debug-state-changes) shows where to log instead. {{live:/blog/react-state-not-updating}}The longer one explains [why React state isn't updating immediately](/blog/react-state-not-updating) and how to use the next value right away.{{/live}}

For the full set of triggers, read [when does React re-render](/blog/when-does-react-re-render). If the component you're fixing does render and still shows old data, a missing render isn't the problem. You can [check what each render received](/use-cases/why-did-this-component-render), then follow the old value upward until you find where it was copied or changed in place.
