---
title: "useEffect not running? Check the render, then the array"
description: "useEffect not running? Find out whether it never ran or stopped after a change, then check the render, the dependency array, mutations and refs."
h1: "useEffect not running: how to find the reason"
mainKeyword: "useeffect not running"
kind: how-to
published: 2026-12-10
updated: 2026-12-12
draft: false
author: n-uf
takeaways:
  - "React runs an effect after a commit. A component that never renders in the browser, or whose first render never commits, doesn't run its effects."
  - "Effects only run on the client. Server rendering can produce your component's HTML without running any of its effects."
  - "When a mounted component updates, an effect with a dependency array runs again only if a dependency differs by Object.is in the committed render."
  - "Pushing into an array or editing an object keeps the same reference, so an effect that depends on it is skipped even if a later render shows the new contents."
  - "Changing ref.current or a module-level variable doesn't render anything, so listing it as a dependency can't make the effect run at the moment it changes."
faq:
  - q: "Why is my useEffect not firing at all?"
    a: "If it never ran, even on mount, check that its component finished a render in the browser. A condition may leave it out, the code may run only on the server, rendering may throw or suspend, or the component may start inside a hidden Activity. Log in the component body and inside the effect."
  - q: "Why does my useEffect only run after some other update?"
    a: "Because the value changed without a render. Setting ref.current, a module-level variable or a field of an object you edited in place tells React nothing, so nothing renders and no effect runs. When something else renders the component, React finds the new value and runs the effect then. Keep the value in state and replace objects, don't edit them."
  - q: "Does useEffect run during server-side rendering?"
    a: "No. React's useEffect reference says effects run only on the client and don't run during server rendering. The server calls your component to produce HTML, so a log in the component body can appear there. The effect waits until React renders or hydrates that component in the browser."
  - q: "Does useEffect run if the component returns null?"
    a: "Yes, as long as the effect is declared before the return. In our run with React 19.3.1, a component that returned null still ran its effect after mounting. Leaving the component out of the tree is different: then it never renders, so its effects never run either."
  - q: "Can useEffect go after an early return?"
    a: "No. React's Rules of Hooks say to call Hooks at the top level, before any early return. In our run with React 19.3.1, the effect never ran while the component returned early, and when the data arrived React threw \"Rendered more hooks than during the previous render.\" Call every hook first and put the condition inside the effect."
sources:
  - title: "useEffect (react.dev)"
    url: "https://react.dev/reference/react/useEffect"
    checked: 2026-11-29
  - title: "Synchronizing with Effects (react.dev)"
    url: "https://react.dev/learn/synchronizing-with-effects"
    checked: 2026-11-29
  - title: "Lifecycle of Reactive Effects (react.dev)"
    url: "https://react.dev/learn/lifecycle-of-reactive-effects"
    checked: 2026-11-29
  - title: "Referencing Values with Refs (react.dev)"
    url: "https://react.dev/learn/referencing-values-with-refs"
    checked: 2026-11-29
  - title: "useState (react.dev)"
    url: "https://react.dev/reference/react/useState"
    checked: 2026-11-29
  - title: "Updating Arrays in State (react.dev)"
    url: "https://react.dev/learn/updating-arrays-in-state"
    checked: 2026-11-29
  - title: "Updating Objects in State (react.dev)"
    url: "https://react.dev/learn/updating-objects-in-state"
    checked: 2026-11-29
  - title: "Your First Component (react.dev)"
    url: "https://react.dev/learn/your-first-component"
    checked: 2026-11-29
  - title: "Conditional Rendering (react.dev)"
    url: "https://react.dev/learn/conditional-rendering"
    checked: 2026-11-29
  - title: "Server Components (react.dev)"
    url: "https://react.dev/reference/rsc/server-components"
    checked: 2026-11-29
  - title: "'use client' directive (react.dev)"
    url: "https://react.dev/reference/rsc/use-client"
    checked: 2026-11-29
  - title: "hydrateRoot (react.dev)"
    url: "https://react.dev/reference/react-dom/client/hydrateRoot"
    checked: 2026-11-29
  - title: "Component: error boundaries (react.dev)"
    url: "https://react.dev/reference/react/Component"
    checked: 2026-11-29
  - title: "Activity (react.dev)"
    url: "https://react.dev/reference/react/Activity"
    checked: 2026-11-29
  - title: "Suspense (react.dev)"
    url: "https://react.dev/reference/react/Suspense"
    checked: 2026-11-29
  - title: "Render and Commit (react.dev)"
    url: "https://react.dev/learn/render-and-commit"
    checked: 2026-11-29
  - title: "Rules of Hooks (react.dev)"
    url: "https://react.dev/reference/rules/rules-of-hooks"
    checked: 2026-11-29
  - title: "debugsy README, package README and changelog at v26.11.6 (GitHub)"
    url: "https://github.com/n-uf/debugsy/tree/v26.11.6"
    checked: 2026-11-29
  - title: "debugsy README and changelog at v26.12.0 (GitHub)"
    url: "https://github.com/n-uf/debugsy/tree/v26.12.0"
    checked: 2026-12-12
related:
  - /blog/useeffect-dependency-array
  - /use-cases/useeffect-which-dependency-changed
  - /blog/useeffect-infinite-loop
  - /blog/debug-next-js-app
---

With a useEffect not running, you have one of two problems. If it never ran, its component didn't finish a render in the browser: it wasn't in the tree, it ran only on the server, or the render threw or was held back. If it ran once and then ignored a change, either React didn't render again or every item in the dependency array looked the same as before. Find out which one you have before you edit anything.

The React behaviour here comes from react.dev, read on 2026-11-29. Where we say "in our run", we tested it that day with React 19.3.1 in a simulated DOM (happy-dom).

## Why is your useEffect not running? Start with two logs

Put one log in the component body and another on the first line of the effect, above any `if`:

```tsx
import { useEffect } from "react";

export function Profile({ userId }: { userId: string }) {
  console.log("render", userId);

  useEffect(() => {
    console.log("effect", userId);
    // your code
  }, [userId]);

  return <h2>User {userId}</h2>;
}
```

On a normal mount, `render` prints first and `effect` follows, because React runs the setup after the component commits (puts its output on the page). Development with Strict Mode adds extra lines. Reload the page, make the change you expect the effect to react to, and read the browser console against this table.

| What you see | Likely reason | What to check |
|---|---|---|
| Neither log on page load | The component didn't render in the browser | Conditions around it, the component's name, server rendering |
| `render` but no `effect` on load | That render didn't commit, or its output is hidden | Console errors, a Suspense fallback, `<Activity>` |
| An error once data arrives | A hook sits below an early return | The order of hooks and `return` statements |
| Works in production, undone in development | A ref guard blocks the second setup | Refs that remember "already ran" |
| No logs after the change | No render happened | How the value is updated |
| `render` but no `effect` after the change | No dependency differs | The array, mutations, copied props |
| `effect` prints, then nothing happens | The effect ran and your code left early | `if` guards and errors inside the effect |

The last row isn't a useEffect problem. In `if (!data) return;`, React has called your function and the function chose to stop.

## useEffect not running on page load

If the effect is not called on the first render, follow the component and not the array. The dependency array doesn't switch off the first run: with `[]`, `[userId]` or no array at all, React still runs the setup after the component mounts.

### The component never rendered

The plainest reason for a useEffect not being called is that its component never rendered. With `{isOpen && <ChatPanel />}`, nothing inside `ChatPanel`, effects included, happens while `isOpen` is false. Check the conditions in each parent, and check that the file you're editing is the one the app imports.

Check the name too. react.dev says component names must start with a capital letter or they won't work: React reads a lowercase tag such as `<profile />` as an HTML tag.

Returning `null` is different. In our run, a component that returned `null` rendered nothing visible and still ran its effect.

### The code only ran on the server

The `useEffect` reference is direct: effects only run on the client, not during server rendering. In our run, `renderToString` called the component and produced its HTML, but the effect never ran. Putting that HTML into a page did nothing more. The effect ran after `hydrateRoot` attached React to it.

So visible markup doesn't prove your component is running in the browser. Look for hydration or script errors in the console, and check that the client code loaded.

With React Server Components, react.dev says Server Components aren't sent to the browser and can't use most hooks. Move the effect into a Client Component, in a module marked `'use client'` or imported by one. If your terminal and browser show different logs, the guide on how to [debug a Next.js app](/blog/debug-next-js-app) explains which code runs where.

### The render threw, suspended or is hidden

React can call your component and still never run its effect.

- **An error.** By default, an error thrown during rendering makes React remove its UI from the screen. In our run, a component's effect didn't run when its sibling threw during the first render. With both of them inside an error boundary it still didn't run, while a component outside the boundary ran its own. Fix the first error in the console.
- **Suspense.** In our run, a component that shared a Suspense boundary with a suspended one rendered, but its effect waited until the fallback was gone. If a spinner never leaves, find what it's waiting for.
- **A hidden `<Activity>`.** react.dev says children of a boundary that is hidden on its first render are still rendered, without mounting their effects. Hiding it later cleans their effects up, and showing it creates them again.

### A hook sits below an early return

react.dev's Rules of Hooks say to call Hooks at the top level, before any early return. An early `return` above `useEffect` makes the call conditional:

```tsx
import { useEffect, useState } from "react";

type User = { name: string };

// Broken: while user is null, React never reaches useEffect
export function BrokenTitle({ user }: { user: User | null }) {
  const [prefix] = useState("Profile: ");
  if (!user) return <p>Loading…</p>;

  useEffect(() => {
    document.title = prefix + user.name;
  }, [prefix, user]);

  return <h2>{user.name}</h2>;
}

// Fixed: both hooks always run, and the condition is inside the effect
export function FixedTitle({ user }: { user: User | null }) {
  const [prefix] = useState("Profile: ");
  useEffect(() => {
    if (!user) return;
    document.title = prefix + user.name;
  }, [prefix, user]);

  if (!user) return <p>Loading…</p>;

  return <h2>{user.name}</h2>;
}
```

In our run, the broken version showed the loading text without ever reaching `useEffect`. When `user` arrived, React's development build threw "Rendered more hooks than during the previous render." and, with no error boundary, the screen went empty. The fixed one set the title.

### A ref guard undoes it in development

This one looks like an effect that works only in production:

```tsx
const started = useRef(false);

useEffect(() => {
  if (started.current) return; // delete this guard
  started.current = true; // and this line

  const connection = createConnection();
  connection.connect();
  return () => connection.disconnect();
}, []);
```

`createConnection` stands for your own client. In development, Strict Mode runs setup, cleanup and setup again while keeping the component's state. The ref survives, so the second setup returns early and nothing restores what the cleanup removed. In our run with a stand-in client, the guarded version ended with no open connection in development and one in production. react.dev warns against using refs to stop effects from firing. Delete the guard and keep the cleanup. If the extra call is what bothered you, here's why [useEffect runs twice](/blog/useeffect-runs-twice).

## Why is useEffect not triggering on state change?

After mount, an effect with an array runs for a change only when two things happen. React commits a new render, and at least one dependency differs from its previous value under `Object.is`. How that comparison treats each kind of value is covered in the guide to the [useEffect dependency array](/blog/useeffect-dependency-array). When your useEffect is not working after a dependency value changed, go through these cases in order.

### The value isn't in the array

With `[]`, an effect that reads `count` runs after the initial commit and isn't run again when `count` changes. In our run the screen moved from 0 to 1 while the effect had only ever seen 0. A list such as `[userId]` has the same gap if the effect also reads `filter`.

```tsx
// Broken: filter is read but not listed
useEffect(() => {
  loadOrders(userId, filter);
}, [userId]);

// Fixed
useEffect(() => {
  loadOrders(userId, filter);
}, [userId, filter]);
```

`loadOrders` is your own function; add a cleanup if a late response could overwrite a newer one. Keep React's lint rule on. If it reports a [missing dependency](/blog/useeffect-missing-dependency), don't silence it to control when the effect runs.

### You mutated the array or object

This is the one that fools people, because the screen can show the new value while the effect stays quiet.

```tsx
import { useEffect, useState } from "react";

export function TagList() {
  const [tags, setTags] = useState(["react"]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    console.log("tags effect:", tags.join(", "));
  }, [tags]);

  function addBroken() {
    tags.push("hooks");
    setTags(tags); // the same array
  }

  function addFixed() {
    setTags([...tags, "effects"]); // a new array
  }

  return (
    <>
      <p>{tags.join(", ")}</p>
      <button onClick={addBroken}>Add (broken)</button>
      <button onClick={addFixed}>Add (fixed)</button>
      <button onClick={() => setOpen(!open)}>Details</button>
    </>
  );
}
```

In our run, `addBroken` did nothing visible and logged nothing: React ignores an update when the next state is identical to the current one. Then we clicked **Details**. That unrelated state change rendered the component, and "hooks" appeared on screen. The effect still didn't run, because `tags` was the same array as before. `addFixed` ran it.

Treat arrays and objects in state as read-only. For an object, set a copy: `setUser({ ...user, name: "Grace" })`. A spread copies one level, so if the effect depends on something nested, such as `[user.address]`, copy that object too when you change it.

Listing a primitive field behaves differently. After we mutated `user.name`, an effect on `[user]` stayed skipped, but one on `[user.name]` ran on the next unrelated render, since the string differed. Don't use that as the fix. It still depends on something else causing a render.

### See which values changed with debugsy

The two console logs from the start show that the effect stayed quiet, not which value React saw as new. debugsy, a debugging panel you mount inside your React app, puts the dependency changes and the effect's own messages in one ordered list. Install debugsy with `npm i @n-uf/debugsy`. It needs React 19 and doesn't remove itself from production builds, so load the panel with a dynamic `import()` behind a development check. `dsy` and the hook still ship; the example below imports them from `/core`, the part of the package with no panel. [debugsy's home page](/) shows the panel.

Mount `<DebugsyLook />` once from a client component, and press ⌘+D (Ctrl+D) to show it. Then pass the effect's dependencies to `useWhyDidYouUpdate`, along with any other value that helps you follow the renders, and log from inside the effect:

```tsx
import { useEffect, useState } from "react";
import { dsy, registerModule, useWhyDidYouUpdate } from "@n-uf/debugsy/core";

registerModule("tags", {
  label: "Tags",
  emoji: "🏷️",
  description: "Tag list",
  points: {
    tagsEffect: { emoji: "⚡", label: "Tags effect", description: "The effect ran" },
  },
});

dsy.enable("dependencies"); // needed by the hook
dsy.enable("tagsEffect");

export function TagList() {
  const [tags, setTags] = useState(["react"]);
  const [open, setOpen] = useState(false);

  useWhyDidYouUpdate("TagList", { tags, open });

  useEffect(() => {
    dsy.log("tagsEffect", "effect ran", { count: tags.length });
  }, [tags]);

  return (
    <>
      <p>{tags.join(", ")}</p>
      <button onClick={() => { tags.push("hooks"); setTags(tags); }}>Add (broken)</button>
      <button onClick={() => setTags([...tags, "effects"])}>Add (fixed)</button>
      <button onClick={() => setOpen(!open)}>Details</button>
    </>
  );
}
```

The hook and your point log nothing until they're switched on, which the two `dsy.enable` calls do here. Remove those calls and the hook once you've found the cause. In our run, we clicked the broken button, then **Details**. The entry's data (`data.changes`) listed `open` as changed and didn't mention `tags`, although the screen now showed the new tag. After the fixed button, we got:

```text
🔄 [TagList] Dependencies changed:
📦 [TagList] tags: object changed (#1) 🚀
effect ran
```

Our first run, with 26.11.6, showed the hook comparing by reference: a new object with the same contents counted as a change, the same object kept from one render to the next didn't, and the array we pushed into never showed up. We repeated the two clicks with 26.12.0 on 2026-12-12 and got the same lines as above. A copy of the array with equal contents is still reported, now with `same value` at the end of its line, and the pushed-into array still isn't.

Read its silence carefully. When the component wasn't rendered, the hook logged nothing at all. Its lines don't say whether the effect ran, either: after **Details** it reported a change, and React still skipped the effect. That's why the snippet also logs from inside. The hook reports only the values you pass, in the components where you call it. debugsy is independent and not affiliated with Meta, the React team or Vercel.

### A ref or outside variable is in the array

`[ref.current]` looks like it watches the ref. It doesn't. Setting a ref's `current` doesn't trigger a render, and react.dev says neither `ref.current` nor a mutable value such as `location.pathname` can be a dependency.

In our runs, changing a ref or a module-level variable ran nothing. At the next unrelated render, React found a different item in the array and ran the effect then. That delay makes the bug look random.

```tsx
// Broken: the click changes the ref, and nothing renders
const selectedRef = useRef("inbox");
useEffect(() => {
  loadFolder(selectedRef.current);
}, [selectedRef.current]);
// onClick={() => { selectedRef.current = "sent"; }}

// Fixed: the click updates state
const [selected, setSelected] = useState("inbox");
useEffect(() => {
  loadFolder(selected);
}, [selected]);
// onClick={() => setSelected("sent")}
```

`loadFolder` is yours. For a changing value that lives outside React, react.dev points to `useSyncExternalStore`, which lets a component read it and subscribe to it.

### React saw no change

A plain variable declared with `let` doesn't render anything when you assign to it. And a state setter given the current value lets React skip the update: in our run, `setCount(0)` while the count was 0 ran no effect. react.dev notes that React may sometimes still call your component before skipping its children, so a `render` log alone doesn't mean the effect should have run.

A change can also cancel itself. We called `setCount(1)` and then `setCount(0)` in the same timer callback. React rendered once with 0, and the effect on `[count]` didn't run. If something must happen on every click, even when the value stays put, call it from the click handler. For the other reasons a component does or doesn't update, see [what makes React render again](/blog/when-does-react-re-render). {{live:/blog/react-component-not-rerendering}}If it's the screen that stays old, work through the causes of a [React component not rerendering when state changes](/blog/react-component-not-rerendering).{{/live}}

### A prop was copied into state

For a useEffect not triggering on a prop change, look for `useState(props.something)`. React ignores that initial value after the first render, so the state keeps the old prop:

```tsx
// Broken: id keeps the first userId
const [id] = useState(userId);
useEffect(() => {
  loadProfile(id);
}, [id]);

// Fixed: depend on the prop
useEffect(() => {
  loadProfile(userId);
}, [userId]);
```

In our run, the parent changed `userId` from `"1"` to `"2"`. The effect on `[id]` stayed skipped, and the one on `[userId]` ran. `loadProfile` stands for your request code.

If the prop is an object the parent edits in place, you're back at the mutation case. Fix it in the parent, where the object changes.

## What if the effect runs, only not when you expect?

Then you have a different problem. To find the value behind a surprise run, [check which useEffect dependency changed](/use-cases/useeffect-which-dependency-changed). If the effect won't stop, because it sets state that feeds back into its own dependencies, follow the guide to a [useEffect infinite loop](/blog/useeffect-infinite-loop).

If the effect now runs correctly but the data is still wrong, the bug has moved on from the effect. The guide on [how to debug a React app](/blog/how-to-debug-react-app) starts from other symptoms.
