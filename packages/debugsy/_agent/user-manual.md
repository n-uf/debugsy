# debugsy: user manual

1. [Set it up](#set-it-up)
2. [Log what your app does](#log-what-your-app-does)
3. [Find out why a component renders](#find-out-why-a-component-renders)
4. [Stop a render loop](#stop-a-render-loop)
5. [Catch errors](#catch-errors)
6. [Follow stores, requests and slow tasks](#follow-stores-requests-and-slow-tasks)
7. [Use the panel](#use-the-panel)
8. [Add a tab of your own](#add-a-tab-of-your-own)
9. [Let an agent in](#let-an-agent-in)
10. [Give your library tools of its own](#give-your-library-tools-of-its-own)
11. [Secrets and values](#secrets-and-values)
12. [Production, staging and servers](#production-staging-and-servers)
13. [Tests and traces](#tests-and-traces)
14. [Compare runs and keep within budgets](#compare-runs-and-keep-within-budgets)
15. [Troubleshooting](#troubleshooting)

Every option and default is in [quick-reference.md](./quick-reference.md) and
[the README](../README.md).

## Set it up

```sh
npm i @n-uf/debugsy
```

**Next.js.** Mount the panel in `app/layout.tsx`. It can stay a Server Component:

```tsx
import { DebugsyPanel } from "@n-uf/debugsy/panel";

<body>
  {children}
  <DebugsyPanel />
</body>
```

**Vite and others.** Render `<DebugsyPanel />` once, next to the app, or call
`mountDebugsyPanel()` from the entry file.

There is one panel per page, however often it's mounted, and the latest props
count. Nothing else is needed: no CSS, no provider, no environment check.

## Log what your app does

Define modules once, in a file of their own, and import the handles:

```ts
import { defineModule } from "@n-uf/debugsy";

export const cart = defineModule("cart", {
  label: "Cart",
  points: {
    sync: { label: "Sync", description: "Saves to the server" },
    price: { label: "Price" },
  },
});
```

```ts
cart.sync.info("saved", { items: 3 });
cart.sync.error("save failed", { status: 503 }, { cause: error });
```

A handle is typed: a point or a tag that the module doesn't define is a type
error. Your points start off. Turn one on by its light in the panel, by
`?debug=cart:sync` in the address, or by `dsy.enable("cart:*")`.

For work that takes time use a span. `trace` ends it for you, as `ok` when the
function returns or its promise settles, and as `error` when it throws:

```ts
await cart.sync.trace("save", async (span) => {
  span.annotate({ items: 3 });
  await save();
});
```

A span that never ends is given up after five minutes, or when more than 256 are
open, and is logged as `expired`.

## Find out why a component renders

1. Pass what the component gets to `useWhyRendered`:

   ```tsx
   import { useWhyRendered } from "@n-uf/debugsy/react";

   function Card(props: CardProps) {
     const [open, setOpen] = useState(false);
     const theme = useContext(ThemeContext);
     useWhyRendered("Card", { ...props, open, theme });
     // …
   }
   ```

2. Turn `perf:renders` on.
3. Use the app, and open the Renders view.

| The line says | What to do |
| --- | --- |
| `items equal-recreated` | The parent makes a new object with the same content. Keep it with `useMemo`, or move it out of the component |
| `onClick fn-recreated` | The parent makes a new function. Keep it with `useCallback` |
| `items value-changed` | The value really changed. Follow it up to where it's set |
| `no passed value changed (own state, context or parent)` | Pass state and context too, to have them named. If nothing changed at all, the parent rendered: `memo` would skip it |

Memoised values help only when the component itself is skipped by `memo`, or when
the value is a dependency of an effect or another memo.

To look at a component without editing it, use the element picker in the panel,
`inspectFiberComponent("Card")`, or an agent's timed watch.

## Stop a render loop

React stops a loop itself with "Maximum update depth exceeded". With
`captureReactWarnings` (on by default while mounted) or
`createReactErrorHandlers()`, debugsy records that in `system:react` or
`system:errors`, and once mounted the panel stays on the page if the app crashes.
To find the cause:

1. Put `useWhyRendered` in the component the stack names, with its props, state
   and context, and turn `perf:renders` on.
2. Look for a value that is `equal-recreated` or `fn-recreated` at every commit
   and is a dependency of an effect that sets state. That's the loop.
3. Keep the value stable, or drop the state the effect sets.

A burst is reported as `Card churns: 8 commits with changes within 2000 ms`.
`onChurn` and `onExcessive` are called whether or not the point is on.

debugsy reports a loop and doesn't break it. If the log itself is in the way,
`dsy.emergencyStop(true)` records nothing more until you turn it off.

## Catch errors

```tsx
import { createReactErrorHandlers } from "@n-uf/debugsy/react";

createRoot(container, createReactErrorHandlers()).render(<App />);
```

Pass your own `onUncaughtError`, `onCaughtError` and `onRecoverableError` to
`createReactErrorHandlers` and they're called after the error is logged. In a
boundary of your own, call `captureBoundaryError(error, info)`.

The panel turns `captureReactWarnings` on while it's mounted. That wraps
`console.error`, always calls the original first, and reads only React's own
warnings. For warnings from the first render, call `captureReactWarnings(true)` in
the entry file, before the app renders.

`breadcrumbsCollector()` adds the user's last five clicks and navigations to every
error.

## Follow stores, requests and slow tasks

```ts
import { attachStore } from "@n-uf/debugsy";
import { longTasksCollector, tanStackQueryAdapter, wrapFetch, zustandAdapter } from "@n-uf/debugsy/collectors";

attachStore(zustandAdapter(useCart, { name: "cart", select: (state) => state.items }));
attachStore(tanStackQueryAdapter(queryClient));
export const api = wrapFetch(fetch);
longTasksCollector(); // and turn perf:longtasks on
```

Each returns the call that stops it, except `wrapFetch`, which returns a `fetch`
that logs. It records the method, address, status and time, and never a header or
a body. Any other store works with an object that has `name`, `subscribe` and
`getSnapshot`.

## Use the panel

Alt+Shift+D (⌥⇧D on a Mac) opens its tray along the bottom edge, then the full log
beyond it, then goes between the two. *Dock* under *Theme* moves the panel to the
right, the left or the top; on a side the tray is a vertical rail and the log opens
beside it. The keys go by their place on the keyboard, and
don't fire while you type in a field. For another combination pass
`shortcut={{ code: "KeyB", ctrl: true, shift: true }}`, or `false` for none. To start
in a mode, pass `defaultMode="tray"` or `"full"`.

- **The lights in the tray** are the modules. Click one to switch all its points.
  Hold it down, or press ↑ or ↓ on it, to open its points, and click a point to turn
  it on or off. Alt+click leaves only that one on, and again puts the others back.
  *Modules* under *Theme* picks how they open: capsule, popover or strip.
- **Stream** is the log, the newest line at the top. The find field takes fields,
  words and patterns, such as `point:cart:* level:warn,error -tag:noise`. A tag on a
  row or under *Filters* chooses the lines that have it. *Timeline* puts events and
  spans on one time axis.
- **Renders** gathers render events by component: commits, avoidable ones, slow
  ones, a sentence on the last change, and each changed value with what differs.
- **Errors** lists each different error or warning once, with its count, stacks
  and what the user did before it.
- **To read in peace** scroll down: the view stays as it is while logging goes on,
  until you scroll back or click the notice. *Pause* does it by hand.
- **To take something along**: *Copy* takes the newest 50 lines, then all; hold a row
  down for that one; point at a value for its own *Copy*. *Depth* sets how deep they
  go. *Trace* saves a `.debugsy.json` file. *Copy for Agent* copies a component, an
  error or a picked element as Markdown.
- **Deps** in the tray turns `perf:renders` on, with its level beside it. *Adv* has
  the filter, what was logged, and the same as console commands.
- **Pick** shows the component behind the element you click, with its props, hooks
  and contexts. *Mark* puts a line in the log, *Health* a snapshot of the page.
- **Settings** has the height (the width on a side), the theme, the edge the panel is
  docked to, the copy format, and whether the log is repeated in the console.
- **Help** explains the control you last used, and says what it is doing now.
- **⌘K** (Ctrl+K), with the focus in the panel, opens a palette of everything the
  panel and its plugins can do. Your app's own ⌘K is left alone.

## Add a tab of your own

A panel plugin says at once what it has, and fetches the rest when it's first
shown:

```tsx
import { lazyPanelPlugin } from "@n-uf/debugsy/panel";

const cartPanel = lazyPanelPlugin(
  { id: "cart", tabs: [{ id: "cart", label: "Cart" }] },
  () => import("./cart-views").then((module) => module.cartViews),
);

<DebugsyPanel plugins={[cartPanel]} />;
```

`cart-views.tsx` exports `{ views: { cart: ({ ctx }) => … } }`, where
`ctx.snapshot` is the log on screen. [The README](../README.md#panel-plugins) lists
the rest: tray words, commands, row renderers, copy formats, settings and styles.

To have the panel warn when the app goes over a limit, pass
`budgets={{ maxErrors: 0 }}`.

## Let an agent in

1. In the app: `enableAgent()` from `@n-uf/debugsy/agent`.
2. In the agent: `claude mcp add debugsy -- npx -y @n-uf/debugsy-mcp`.
3. Tell the page where the broker is:
   - **Vite**: `debugsyVite({ agentBridge: true })`. Nothing more to do.
   - **Next.js and others**: start the MCP server with `DEBUGSY_PORT=4777`, and
     call `enableAgent({ bridgeUrl: "ws://127.0.0.1:4777/ws" })`. The first time,
     enter the code that `debugsy_tabs` gives in the panel's Agent drawer.
   - **Next.js with `connect-src 'self'`**: use the route from
     `@n-uf/debugsy-mcp/next-route`.

By default an agent reads. `enableAgent({ mode: "control" })` also lets it change
what is logged: points, watches on up to 20 components for at most five minutes
each, the render flash, and clearing the log. It can't change the app, run code in
it or read its storage. Call it before `react-dom` is imported, or watches hear no
commits.

The page always shows when an agent may look: the `AGENT` light in the panel, or a
badge without one. **KILL** cuts it off in that tab, undoes its changes to points,
watches and the flash, and holds across reloads. **Reconnect** in the Agent drawer
lets it in again; nothing else does. `disableAgent()` turns access off from code.

## Give your library tools of its own

A library on the page can answer the same agent, with or without debugsy's log:

```ts
import { getPageAgentBridge, registerAgentNamespace } from "@n-uf/debugsy/bridge";

registerAgentNamespace({
  namespace: "doodl",
  version: "1.0.0",
  label: "Doodl notes",
  tools: [
    {
      name: "list_notes",
      tier: "read",
      description: "The notes on this page.",
      inputSchema: { type: "object", properties: {} },
      handler: () => ({ notes: store.all() }),
    },
  ],
});
```

An agent sees `doodl_list_notes` while a tab has it. The app says how much of the
library agents may use: `enableAgent({ namespacePermissions: { doodl: "write" } })`,
or, without debugsy's agent tools, `getPageAgentBridge()?.enable({ … })`. While
agents may look and no panel is on the page, a small `AGENT · PAIR · KILL` pill
says so, and its KILL cuts off every library at once. The
[README](../README.md#tools-of-your-own-library) has the tiers, limits and what is
redacted.

## Secrets and values

Two separate things happen to what you log:

1. **Secrets are redacted everywhere**, development included. A value goes when its
   key names a secret, and any text is scrubbed of what looks like one.
   `redactKeys` and `redactPatterns` add to that. `redactAllowKeys` lets a key's
   name off, and its text is still scrubbed.
2. **Values are hidden outside development and test.** With any other `NODE_ENV`,
   or none, a value becomes its type and size: `string(12)`, `object(3)`. That goes
   for the data of `dsy.log` as well. No setting turns values on there.

A message, a prop's name and a span's name are text, and stay readable everywhere
after secrets are redacted. So write `info("saved", { email })` and not
`` info(`saved ${email}`) ``.

An agent gets the same redacted log, and what it reads goes to its model.

## Production, staging and servers

In a production build `<DebugsyPanel />`, the hooks and `enableAgent` do nothing
and their code is dropped. The core stays, about 4.1 KB gzipped for `dsy` and
`defineModule`, with values hidden and `?debug=` ignored. `prodMode: "strip"` in a
bundler plugin takes the core out too.

A staging build with `NODE_ENV=production` behaves like production. For the panel
there, import it from `@n-uf/debugsy/panel/live`.

On a server the default log keeps nothing, because requests would share it. Give a
request its own:

```ts
import { runWithDebugsyScope } from "@n-uf/debugsy/node";

await runWithDebugsyScope(async (debugsy) => {
  await handle(request); // module handles write to this scope's log, across `await` too
  return debugsy.exportTrace();
});
```

## Tests and traces

In a unit test, `createDebugsy()` gives a log of its own with every point on:

```ts
const debugsy = createDebugsy();
const cart = debugsy.defineModule("cart", { label: "Cart", points: { sync: { label: "Sync" } } });
cart.sync.info("saved");
expect(debugsy.getSnapshot().events).toHaveLength(1);
```

In Playwright, the fixture from `@n-uf/debugsy-mcp/playwright` gives each test a
`debugsy` with `mark`, `diff`, `waitFor` and `exportTrace`, and attaches
`trace.debugsy.json` to a test that fails.

A trace is what Trace, `exportTrace()` and the fixture write. Read it with
`debugsy inspect-trace <file>` in a shell, or with `parseTrace(json)`.

## Compare runs and keep within budgets

To see what a change did, export a trace before and after it, and compare:

```sh
debugsy inspect-trace before.debugsy.json --diff after.debugsy.json
debugsy budgets after.debugsy.json --max-errors 0 --max-renders-by-component InvoiceTable=3
```

`budgets` exits 1 over a limit, and also when the log has lost events, since what
is gone might have broken it (`--allow-incomplete` lets that pass). In a
Playwright test, `debugsy.assertBudgets` does the same between two marks, and
`debugsy.diffMarks` says what happened between them. In code,
`@n-uf/debugsy/inspect` has `diffMarks`, `diffTraces`, `evaluateBudgets` and
`assertBudget`.

## Troubleshooting

| What you see | What to check |
| --- | --- |
| The panel doesn't open | Is it a production build? `/panel` renders nothing there. Is the focus in a text field? Did the app set `shortcut`? |
| A point logs nothing | Is it on: `dsy.isEnabled("cart:sync")`? Is the emergency stop on? On a server, is there a scope or a collector? |
| `useWhyRendered` logs nothing | Turn `perf:renders` on, and render at least twice |
| `<DebugsyProfiler>` logs nothing | Turn `perf:profiler` on |
| `window.debugsy` is undefined | Call `exposeConsole()` in the app |
| `?debug=` does nothing | It counts in development and test only, unless `allowUrlActivationInProduction` is set |
| Values read `‹object(3)›` | `NODE_ENV` isn't `"development"` or `"test"`, or `valueMode` is `"types-only"` |
| A harmless value is `‹redacted›` | Add its key to `redactAllowKeys` |
| Points come back after a reload | They're kept in localStorage under `debugsy:v2`. Use `persistKey: false` to stop that |
| Early events are gone | The log keeps the newest 4,096. Raise `maxEvents`, or send events out with `addCollector` |
| The page's CSP blocks the panel's styles | Only in browsers without constructable stylesheets: pass `cspNonce` |
| `debugsy_tabs` lists nothing | Did the page call `enableAgent()`? Is it on `localhost`? Does it know the broker, by `agentBridge` or `bridgeUrl`? |
| The agent gets -32001 | It asked for more than the app grants: `mode` for debugsy, `namespacePermissions` for another library |
| The agent gets -32003 | Someone clicked KILL. A person has to click Reconnect in the panel |
| A library's tools aren't listed | Did the page register them, and is its tab connected? `debugsy_tabs` says what was wrong with a namespace it left out |
| `ERR_NAMESPACE_TAKEN` | Two registrations of one name. Change a namespace by the handle of the first, as after a hot reload |
| Watches hear no commits | `enableAgent({ mode: "control" })` ran after `react-dom` loaded. `debugsy_react` with `mode: "inspect"` works regardless |
