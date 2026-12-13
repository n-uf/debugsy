---
title: "Cannot update a component while rendering: how to fix it"
description: "Cannot update a component while rendering a different component: which name in React's message holds the bad call, what causes it, and how to fix it."
h1: "Cannot update a component while rendering a different component"
mainKeyword: "cannot update a component while rendering a different component"
kind: how-to
published: 2026-12-28
updated: 2026-12-28
draft: true
author: n-uf
takeaways:
  - "In React's message, the first component name is the one whose state is being updated. The second is the component that was rendering when the update was made, and the one to inspect."
  - "react.dev allows a set call during rendering only for the component that is rendering, and calls setting another component's state there an error. In our run, a condition around that call didn't remove the message."
  - "In our React 19.3.1 runs, the production build printed nothing for this message, and a development build printed it once per rendering component, not once per render."
  - "The call can sit in a custom hook, a store, a state updater, a reducer or a useMemo calculation, so the line you need isn't always in the component's own body."
  - "To fix it, calculate the value during render, or make the update in the event handler that caused it. Use an effect when neither fits, such as keeping an outside store in step."
faq:
  - q: "Which component do I fix, the first or the second one in the warning?"
    a: "Start with the second. It was rendering when the update was made, and React's message says to locate the bad call inside it. The first name only tells you whose state changed. The fix can still touch both, for example when you move the calculation into the first component."
  - q: "Can I call a setState function during render?"
    a: "Only for the component that is rendering. react.dev's useState page allows that behind a condition that stops being true, and calls the pattern rarely needed. Calling another component's set function during render is an error. Wrapping that second call in a condition didn't remove the message in our run."
  - q: "Why did the warning show once and then stop?"
    a: "In our React 19.3.1 runs, React printed it once for each rendering component. A component that rendered five times produced one message, and so did two instances of it, while two different components produced two. Reload the page after a change, so that a quiet console means something."
  - q: "Does this warning appear in a production build?"
    a: "It didn't in ours. We ran every broken example here with React 19.3.1 and NODE_ENV set to production, and none printed this message, while the screen still showed the updated values. The code that triggers it is still there, so reproduce and fix it in a development build."
  - q: "Does setTimeout fix this warning?"
    a: "It only hides it. In our run, wrapping the parent's setter in setTimeout inside the child's body printed no message, but the component still scheduled a timer from render, and two callbacks ran. Move the update to an event handler or calculate the value instead. Use an effect when neither fits."
sources:
  - title: "React: useState (set functions, updater functions, setting state during render)"
    url: "https://react.dev/reference/react/useState"
    checked: 2026-11-29
  - title: "React: You Might Not Need an Effect"
    url: "https://react.dev/learn/you-might-not-need-an-effect"
    checked: 2026-11-29
  - title: "React: Keeping Components Pure"
    url: "https://react.dev/learn/keeping-components-pure"
    checked: 2026-11-29
  - title: "React: useEffect"
    url: "https://react.dev/reference/react/useEffect"
    checked: 2026-11-29
  - title: "React: useReducer"
    url: "https://react.dev/reference/react/useReducer"
    checked: 2026-11-29
  - title: "React: useMemo"
    url: "https://react.dev/reference/react/useMemo"
    checked: 2026-11-29
  - title: "React: useCallback"
    url: "https://react.dev/reference/react/useCallback"
    checked: 2026-11-29
  - title: "React: useSyncExternalStore"
    url: "https://react.dev/reference/react/useSyncExternalStore"
    checked: 2026-11-29
  - title: "React: StrictMode"
    url: "https://react.dev/reference/react/StrictMode"
    checked: 2026-11-29
  - title: "debugsy 26.11.7: package README"
    url: "https://github.com/n-uf/debugsy/blob/v26.11.7/packages/debugsy/README.md"
    checked: 2026-11-29
  - title: "debugsy 26.11.7: changelog"
    url: "https://github.com/n-uf/debugsy/blob/v26.11.7/packages/debugsy/CHANGELOG.md"
    checked: 2026-11-29
  - title: "debugsy 26.12.0: package README (owner stack of captured warnings)"
    url: "https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/README.md"
    checked: 2026-12-12
  - title: "debugsy 26.12.0: changelog"
    url: "https://github.com/n-uf/debugsy/blob/v26.12.0/packages/debugsy/CHANGELOG.md"
    checked: 2026-12-12
related:
  - /blog/too-many-re-renders
  - /blog/maximum-update-depth-exceeded
  - /blog/how-to-debug-react-app
---

If React logs "Cannot update a component while rendering a different component", one component's render has set state that belongs to another. The real message names both. The first name is the component being updated, and the second is the one that was rendering, so look for the call inside the second. Then calculate the value during render, or make the update in the event handler that caused it. When neither fits, use an effect.

The rule is on react.dev. Its useState page allows a set call during rendering only from the component that is rendering, and says that calling another component's set function there is an error. So you can't update a component from inside the function body of a different component, even through a prop or a store.

The console text and behavior below come from our own runs with React 19.3.1 on 2026-11-29, in Node with a simulated DOM (happy-dom).

## What does the warning say?

Here it is from a development build, where a `Cart` component called a function that set state in its parent, `CheckoutPage`:

```text
Cannot update a component (`CheckoutPage`) while rendering a different component (`Cart`). To locate the bad setState() call inside `Cart`, follow the stack trace as described in https://react.dev/link/setstate-in-render
```

It arrived through `console.error`, though it's usually called a warning. React passed four arguments: a template with three `%s` slots, then `CheckoutPage`, `Cart` and `Cart` again. No stack was among them. If your error logger keeps only the first argument, you'll see the slots and no names.

| Where the name appears | What it is | What to do with it |
|---|---|---|
| First, after "update a component" | The component whose state is being updated | Find which of its set functions, or which store it reads, is involved |
| Second, after "different component" | The component that was rendering | Look for the call here, and in what it calls |
| Third, after "call inside" | The second name again | Same place |

Your message might name `App`, `Router` or `BrowserRouter`. Read those the same way. A familiar name in the first slot says whose state changed, not who made the mistake.

## Which line made the bad call?

The message tells you to follow the stack trace. We captured a JavaScript stack at the moment of the `console.error` call. React DOM's own frames were on top, ending in `dispatchSetState`, and the next frame was `Cart`, at the line that made the call. So skip past the `react-dom` entries to the first lines from your own files.

That first line isn't always in the component's body:

| How the call was made | Your frames in our run, nearest first | Second name in the message |
|---|---|---|
| Directly in the body | `Cart` | `Cart` |
| In a custom hook | `useReportError`, then `EmailField` | `EmailField` |
| Through a store | The store's own `set` code, then `SettingsPage` | `SettingsPage` |
| Inside a state updater | The updater's line only, with no `AddTag` frame | `AddTag` |
| Inside `useMemo` | The calculation, then `Results` | `Results` |
| A `renderRow` function passed as a prop | `renderRow`, then `Table` | `Table` |

The last row is easy to misread. `renderRow` was written in `ReportPage` and set that component's state, but it ran while `Table` rendered. The message named `ReportPage` first and `Table` second, although the line to change was in `ReportPage`'s own code. For breakpoints and the rest of the routine, see how to [debug a React app](/blog/how-to-debug-react-app).

## What causes "Cannot update a component while rendering"?

The snippets are React 19, mostly without imports, and we ran `createElement` versions of them. In development, the broken ones printed the message except where noted. The fixes printed nothing, also under Strict Mode.

| Cause | What gives it away | Fix |
|---|---|---|
| Parent's setter or callback in the child's body | A prop such as `onTotal(total)` outside any handler | Calculate in the parent, or call it from a handler |
| `onClick={onSelect("a")}` | A call where JSX needs a function | `onClick={() => onSelect("a")}` |
| Store write during render | First name is a component that reads the store | Write from a handler or an effect |
| Navigation during render | A `navigate(...)` call in the body | Navigate from an effect or a handler |
| Setter or callback in an updater or reducer | Stack points inside `setX(prev => ...)` or the reducer | Make both updates in the handler |
| Setter in `useMemo` or a `useState` initializer | Stack points inside the function you passed | Keep the function pure |

### A parent's setter or callback in the child's body

```jsx
function Cart({ items, onTotal }) {
  const total = items.reduce((sum, n) => sum + n, 0);
  onTotal(total); // 🚩 sets CheckoutPage's state while Cart renders
  return <p>cart</p>;
}

function CheckoutPage() {
  const [total, setTotal] = useState(0);
  return (
    <main>
      <Cart items={[20, 22]} onTotal={setTotal} />
      <output>{total}</output>
    </main>
  );
}
```

React still applied the update, and the page showed 42. A condition doesn't rescue it. We tried `if (saved !== total) onTotal(total)`, with `saved` passed down from the parent, and got the same message. The guarded pattern on react.dev is for a component's own state. Our guarded own-state example printed nothing, and without a working guard you get [too many re-renders in React](/blog/too-many-re-renders).

If the parent already has the data, it doesn't need that state:

```jsx
const ITEMS = [20, 22];

function CheckoutPage() {
  const total = ITEMS.reduce((sum, n) => sum + n, 0); // ✅ no state to sync
  return (
    <main>
      <Cart />
      <output>{total}</output>
    </main>
  );
}

function Cart() {
  return <p>cart</p>;
}
```

When the user's action changes the value, update everything in that event. react.dev's You Might Not Need an Effect page does this with a toggle and its parent, and says React batches the two updates into one render pass.

```jsx
function CartButton({ items, onItems }) {
  return <button onClick={() => onItems([...items, 22])}>Add</button>; // ✅
}

function CheckoutPage() {
  const [items, setItems] = useState([20]);
  const [saved, setSaved] = useState(20);

  function handleItems(next) {
    setItems(next);
    setSaved(next.reduce((sum, n) => sum + n, 0));
  }

  return (
    <main>
      <CartButton items={items} onItems={handleItems} />
      <output>{saved}</output>
    </main>
  );
}
```

A close relative is `onClick={onSelect("a")}`. The braces run the call during render, so a child with that line updates its parent before anyone clicks. In our run the parent already showed `a` on the first screen. Write `onClick={() => onSelect("a")}`.

An effect is the third choice. The same react.dev page warns against using one just to tell a parent that child state changed, because the parent's update then starts another render pass. If you do need it:

```jsx
function Cart({ items, onTotal }) {
  const total = items.reduce((sum, n) => sum + n, 0);
  useEffect(() => {
    onTotal(total); // ✅ runs after rendering
  }, [total, onTotal]);
  return <p>cart</p>;
}
```

Now watch what the parent passes. A set function has a stable identity, as the useState page says, but an inline `onTotal={(t) => setSaved(t)}` is a new function on each parent render. With one, our effect ran twice on mount and again after an unrelated parent update. With the callback wrapped in `useCallback(..., [])`, it ran once in total. When the inline callback stored a new object each time, the run printed "Maximum update depth exceeded" and kept looping until our cap stopped it. That is a [useEffect infinite loop](/blog/useeffect-infinite-loop), a separate bug. The guide to [how React compares an effect's dependencies](/blog/useeffect-dependency-array) covers why functions count as new.

debugsy can keep React's warning in the [React debug panel](/), next to your own logs. Turn capture on at the top level of a module your app imports before its first render:

```tsx
"use client";

import { captureReactWarnings, DebugsyLook } from "@n-uf/debugsy";

captureReactWarnings(true);

export function DebugPanel() {
  return <DebugsyLook />;
}
```

With debugsy 26.11.7, the broken `Cart` produced one `warn` entry under the built-in `react` point, which opting in switches on. Its line is debugsy's short form:

```text
Cannot update CheckoutPage while rendering Cart
```

The entry's data holds both names, a count and React's full message. React's own `console.error` call still ran first, with the same four arguments, and debugsy then echoed its line with `console.log`.

A repeat with the same two names raises the count instead of adding an entry. React had printed the message once for `Cart` and didn't again, so the count stayed at 1 through more renders and a remount. When we sent the same arguments to `console.error` twice more ourselves, there was still one entry, now ending in `(×3)`.

React's message and its stack are still what find the bad call. debugsy decodes the names and groups repeats, and with 26.11.7 our entry held no stack. Since 26.12.0 the entry's data has an `ownerStack` field where React gives one in development: the components that created the one concerned. In a jsdom run of the broken `Cart` with 26.12.0 on 2026-12-12 it read `at CheckoutPage`, the component that rendered `Cart`; the same entry kept `kind`, both names and React's full message. That shows which components led to the warning, not the line of the bad call. Capture is development only: our `NODE_ENV=production` run logged no entry, while the same script in development logged one. The prop form, `<DebugsyLook captureReactWarnings />`, captures only while the panel is mounted. In our runs it caught the warning when the page rendered after the panel, even when an effect showed the page right after mount. It missed it when the panel and the broken page mounted in the same render, and since React didn't print the message again, later renders added no entry. That's why the snippet calls `captureReactWarnings(true)` at the top of the module.

debugsy also helps with the next question, why the new effect runs again. `useWhyDidYouUpdate` logs which of the values you pass it changed between renders. We passed `total` and `onTotal`, switched its point on with `dsy.enable("dependencies")`, and with the inline callback it listed `onTotal` as a changed function each time the parent rendered again. `total` got no line. Install debugsy with `npm i @n-uf/debugsy`. It needs React 19. The snippet above imports the panel statically, so it ships in a production build. To keep it out, import `captureReactWarnings` from `@n-uf/debugsy/core` and load `DebugsyLook` with a dynamic `import()` behind a development check. debugsy is independent and not affiliated with Meta or the React team.

### A store write during render

The set function doesn't have to be in sight. Here `createStore` is a few lines of our own: `set` saves a new value and calls each subscriber.

```jsx
const titleStore = createStore("Home");

function Header() {
  const title = useSyncExternalStore(titleStore.subscribe, titleStore.get);
  return <h1>{title}</h1>;
}

function SettingsPage() {
  titleStore.set("Settings"); // 🚩 updates Header while SettingsPage renders
  return <p>settings</p>;
}
```

When `SettingsPage` opened beside an already visible `Header`, the message named `Header` first. `Header` did nothing wrong. It subscribed, and that put its name in the message.

Timing matters here. When we rendered both for the first time together, nothing printed. The same line complained only when the page opened later, so a quiet first load doesn't clear a store write. Move it out of render. `useSyncExternalStore` is for stores outside React, and react.dev describes `useEffect` as the Hook for synchronizing with an external system, which fits here:

```jsx
function SettingsPage() {
  useEffect(() => {
    titleStore.set("Settings"); // ✅
  }, []);
  return <p>settings</p>;
}
```

If a click changes the title, write to the store in the click handler instead.

### Navigating during render

Redirects invite this: no user, so go to the login page right away. Our tiny router's `navigate` sets the path held by a `TinyRouter` component. It shows the pattern only, not how any published router behaves, so check your router's docs for its way to redirect.

```jsx
function AccountPage({ user }) {
  const navigate = useContext(NavContext);
  if (!user) navigate("/login"); // 🚩 sets TinyRouter's state during render
  return <p>account</p>;
}
```

The run named `TinyRouter` first and `AccountPage` second. The fix waits until after rendering and shows nothing in the meantime:

```jsx
function AccountPage({ user }) {
  const navigate = useContext(NavContext);
  useEffect(() => {
    if (!user) navigate("/login"); // ✅
  }, [user, navigate]);

  if (!user) return null;
  return <p>account of {user.name}</p>;
}
```

### Work inside an updater, reducer or useMemo

These look like part of an event, but react.dev asks for updaters, reducers and `useMemo` calculations to be pure, and says React calls queued updaters during the next render. Our reducer ran during render too.

```jsx
function AddTag({ onCount }) {
  const [tags, setTags] = useState([]);

  function handleClick() {
    setTags((prev) => {
      const next = [...prev, "t" + (prev.length + 1)];
      onCount(next.length); // 🚩 a parent's setter inside an updater
      return next;
    });
  }

  return <button onClick={handleClick}>{tags.length} tags</button>;
}
```

This one can pass a quick test. Without Strict Mode, our first click ran the updater during the event handler and printed nothing. On the second click it ran during render, and the message appeared, naming the parent `TagEditor` and then `AddTag`. With Strict Mode, which calls updaters twice in development, the second call of the first click happened during render, so the message came right away. Don't count on which click triggers it.

Take the side effect out and make both updates in the handler:

```jsx
function handleClick() {
  const next = [...tags, "t" + (tags.length + 1)];
  setTags(next);
  onCount(next.length); // ✅
}
```

This version builds `next` from the current render's `tags`, because [a new value isn't there right after the set call](/blog/react-state-not-updating). If one event has to add several times, build the whole list first, or move `tags` up into the parent.

A reducer that called a parent's callback printed the message on our first click. The fix has the same shape: keep the reducer to calculating state, and call `onStep(n + 1)` next to `dispatch` in the click handler.

`useMemo` runs its calculation during render by design, and so does a `useState` initializer. In our runs, a parent's setter inside either one printed the message on mount.

```jsx
// 🚩 inside Results
const matches = useMemo(() => {
  const found = rows.filter((r) => r > 10);
  onMatches(found.length);
  return found;
}, [rows, onMatches]);

// ✅ Results only calculates
const matches = useMemo(() => rows.filter((r) => r > 10), [rows]);
```

If the parent needs the count, let it calculate that from the same rows.

## Why setTimeout isn't a fix

Wrapping the call as `setTimeout(() => onTotal(42), 0)` in the body made our console go quiet. The render still had a side effect: it scheduled timers, and two callbacks ran in that small example. react.dev's Keeping Components Pure page puts side effects in event handlers, with an effect as the last resort.

A call that passes a new value on every render is worse. In our run, such a child kept rendering until our cap of 5,000 renders stopped it. The development build printed this message once. It also reported recoverable errors whose cause began "Maximum update depth exceeded", yet the rendering went on. There's a separate guide to [that update depth error](/blog/maximum-update-depth-exceeded).

## Does it show in production, and why only once?

In our production-build runs, none of the broken examples printed this message, and the screen showed the same values as in development. Find the bug in development.

In development, React printed the message once per rendering component. A `Reporter` that rendered five times produced one line. Two instances of it also produced one, while two different offending components produced two. After editing, reload the page before you treat a quiet console as proof. Then repeat the action, and open any screen that mounts the component later.

Strict Mode's double calls in development didn't double this message in our parent-setter run. What it does to effects is a separate matter: [why they run an extra time in development](/blog/useeffect-runs-twice).

## What if the component is setting its own state?

Then you're looking at a different problem, with a different message.

| | This message | "Too many re-renders" |
|---|---|---|
| Whose state is set during render | Another component's | The rendering component's own |
| Is a guard enough? | No | A condition that turns false is allowed |
| Where to look | The second name in the message, and its stack | The component that keeps setting state |

The guide to [fixing too many re-renders in React](/blog/too-many-re-renders) has that error's causes. And if nothing is printed but a component renders more often than you expect, start with [the rules for what triggers a render](/blog/when-does-react-re-render).
