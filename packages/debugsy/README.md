# @n-uf/debugsy

> [!CAUTION]
> ## Not yet stable
>
> **debugsy is young and still changing. Its API, panel and log format are not final.**
>
> Version numbers are dates (YY.M.R), not semantic versions, so any release may break things, including
> the exports you call, the panel's controls and the shape of the events you read. Pin an exact version and read the
> [CHANGELOG](https://github.com/n-uf/debugsy/blob/main/packages/debugsy/CHANGELOG.md) before you upgrade. If you need a stable React debugging tool, use
> [React Developer Tools](https://react.dev/learn/react-developer-tools) for components and renders.

In-process React debugging: typed debug points, spans, render tracking and
error capture in one bounded, redacted log, with a panel for people and an RPC
for coding agents. The log's analysis, a devtools UI kit and the door for agents
are entries of their own, for other tools to build on. No dependencies.
https://debugsy.n-uf.com

```sh
npm i @n-uf/debugsy
```

## Start

Mount the panel once. There is no CSS to import and nothing to configure.

```tsx
// app/layout.tsx: a Server Component is fine, and so is any client component
import { DebugsyPanel } from "@n-uf/debugsy/panel";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <DebugsyPanel />
      </body>
    </html>
  );
}
```

Define a module of debug points, and log through the handles you get back:

```ts
// debug.ts
import { defineModule } from "@n-uf/debugsy";

export const auth = defineModule("auth", {
  label: "Auth",
  description: "Sign-in and session state",
  points: {
    session: { label: "Session", description: "Session refresh and expiry", tags: ["sso"] },
    refresh: { label: "Refresh" },
  },
});

auth.session.warn("expired", { ttlSeconds: 0 }, { tags: ["sso"] });
```

Press **Alt+Shift+D** (⌥⇧D on a Mac) for the panel's tray, and once more for the
full log above it; use **Close** (or Esc while the panel has focus) to hide it.

The points of your own modules start switched off, and log nothing until one of
these turns them on:

- a click on the module in the panel's tray (switches all of its points), or a
  hold (or ↑/↓) to open and toggle individual points;
- `?debug=auth:session` in the address, or `?debug=auth:*`, or several with
  commas (development and test only);
- `dsy.enable("auth:*")` in code;
- `NEXT_PUBLIC_DEBUGSY` or `VITE_DEBUGSY` in the environment, with the same
  patterns (not in production).

What you switch in the panel or by `dsy` is remembered in localStorage
(`debugsy:v2`). debugsy's own `system:*` points (`errors`, `react`, `stores`,
`marks`, `network`) start on. Its `perf:*` points (`renders`, `profiler`,
`longtasks`, `resources`) start off.

## The entries

| Entry | What's in it |
| --- | --- |
| `@n-uf/debugsy` | The core: `defineModule`, `dsy`, `createDebugsy`, `configureDebugsy`, `addCollector`, `attachStore`, `exportTrace`, `parseTrace`, `snapshotValue`, `redactString`, `computeChangeVerdict`, `exposeConsole`, and everything in `/core`. No React, safe on a server |
| `/core` | The smallest debugsy, on the same log: `dsy`, `defineModule`, and what [extensions](#building-on-the-core) build on: `defineSlice`, `addRedactor`, `emitCustomEvent`, `registerEventKind`, `usePlugin`, `getKernel` |
| `/inspect` | The [analysis](#reading-the-log-in-code): diffs of marks and traces, budgets, queries, groups, health. No React, no DOM, the same in every build |
| `/react` | `useWhyRendered`, `useRenderTracker`, `useEffectTracker`, `useDebugsy`, `<DebugsyProfiler>`, `createReactErrorHandlers`, `captureBoundaryError`, `captureReactWarnings`, `highlightRenders`, `isHighlightOn`, `subscribeHighlight`, `inspectFiberComponent`, `discoverReactRoots`, `installEarlyReactHook`, `configureDeps`, `getDepsControl`, `resetDepsControl`, `subscribeDepsControl`, `explainRender`, `diffDebugValues`, `analyzeChangeDelta`, `fanoutsIn` |
| `/collectors` | `breadcrumbsCollector`, `longTasksCollector`, `resourceTimingCollector`, `wrapFetch`, `zustandAdapter`, `tanStackQueryAdapter`, `captureHealthSnapshot`, `installDebugsyCli`, `createDebugsyCli`, `hydrationCollector`, `createBatchSink` |
| `/panel` | `<DebugsyPanel />`, `mountDebugsyPanel()`, `lazyPanelPlugin` and `registerPanelPlugin`, development only |
| `/panel/live` | The same, in every build |
| `/ui`, `/ui/dom` | The [UI kit](#the-ui-kit) for devtools of your own: in React, and the part that needs none |
| `/bridge` | `registerAgentNamespace`, `getPageAgentBridge`: [agent tools of any library](#tools-of-your-own-library), development and test only |
| `/agent` | `enableAgent`, `disableAgent`, `getAgentKernel`, development and test only |
| `/vite`, `/next`, `/webpack` | `debugsyVite`, `withDebugsyNext`, `debugsyWebpack` |
| `/node` | `runWithDebugsyScope`, a log of its own for one server request |
| `/noop`, `/noop/core`, `/noop/inspect`, `/noop/react`, `/noop/panel`, `/noop/ui`, `/noop/bridge`, `/noop/agent`, `/noop/collectors` | The same names with nothing behind them |
| `/styles` | Deprecated: an empty file, kept so an old `@import` doesn't fail |

The package is ES modules with type definitions and `"sideEffects": false`. It
does nothing when it's imported. React 19 and `react-dom` are optional peer
dependencies: the hooks, panel, `/ui` and agent entries need them; the core,
`/inspect`, `/ui/dom` and `/bridge` don't.

## Logging

```ts
import { dsy } from "@n-uf/debugsy";
import { auth } from "./debug";

auth.session.info("synced", { userId: 42 });
auth.session.lazy("debug", () => ({ message: "state", data: expensiveState() })); // built only when the point is on

// A span that ends when the promise settles, as `ok` or `error`
const user = await auth.refresh.trace("refresh", async (span) => {
  span.annotate({ attempt: 1 });
  return fetchUser();
});

dsy.log("auth:session", "warn", "expired"); // without a handle
dsy.mark("before saving"); // a line to find your place by
```

- **Levels**: `debug`, `info`, `success`, `warn`, `error`, `critical`.
- **Bounded**: the log keeps the newest 4,096 events or about 8 MB, whichever
  comes first. `configureDebugsy({ maxEvents, maxBytes })` changes that.
- **Copied**: a value is copied to plain JSON when it's logged, up to a depth
  and size. No getter is run, and the log never holds on to your objects.
- **One log per page**, however many copies of debugsy are bundled.
  `createDebugsy()` makes a separate one with every point on, for a test.
- **On a server** nothing is kept, because every request would share it. Wrap
  a request in `runWithDebugsyScope((debugsy) => …)` from `/node` to give it a
  log of its own, or send events out with `addCollector`.

`addCollector` hands redacted events to your code in batches:

```ts
import { addCollector } from "@n-uf/debugsy";

const remove = addCollector({
  id: "errors-to-console",
  minLevel: "error",
  onBatch: (events) => console.table(events),
});
```

`dsy.emergencyStop(true)` stops all recording, `dsy.setConsole(true)` repeats
the log in the browser console, and `exposeConsole()` puts `dsy` on the page as
`window.debugsy`. Without an argument it does that in development and test only.

### Sending the log on

`createBatchSink` from `/collectors` sends redacted events to your own endpoint in
batches. Nothing makes one for you, and without a `send` or a `url` it does
nothing.

```ts
import { createBatchSink } from "@n-uf/debugsy/collectors";

const sink = createBatchSink({ url: "/api/logs" }); // or { send: (batch) => client.post(batch) }
await sink.flush(); // send what waits now
sink.dispose(); // stop listening and drop what waits
```

A batch goes when it has `maxBatchSize` events (50), or `flushIntervalMs` (5000)
after the first. At most `maxQueueSize` (500) wait, and the oldest go first. A
failed batch is tried `maxRetries` (3) more times, after `retryDelayMs` (1000),
twice that, and so on up to `maxRetryDelayMs` (30000), then given up. What waits
also goes when the page is hidden or closed: to a `url` by `sendBeacon` or a
`fetch` with `keepalive`. It gets the points that are on, as every collector does,
and values show in it only where they show in the log.

## Why a component rendered

```tsx
import { useRenderTracker, useWhyRendered } from "@n-uf/debugsy/react";

function Card(props: { items: string[]; onClick: () => void }) {
  useWhyRendered("Card", { ...props });
  const { highlightRef } = useRenderTracker("Card", { highlight: true });
  return <div ref={highlightRef} onClick={props.onClick}>{props.items.length}</div>;
}
```

Turn `perf:renders` on to see the lines. `useWhyRendered(name, values, options?)`
returns nothing. After each commit from the second on, it logs which of the
values changed, each with a verdict:

| Verdict | Meaning |
| --- | --- |
| `value-changed` | a different value |
| `equal-recreated` | a new object with the same content: `useMemo` would have kept it |
| `fn-recreated` | a new function: `useCallback` would have kept it |
| `type-changed`, `added`, `removed` | another type, a new key, a key that's gone |

When nothing you passed changed, the line says `no passed value changed (own
state, context or parent)`. debugsy sees only what you pass, so add state and
context beside the props to have them named.

- **`useWhyRendered` options**: `throttleMs` (100) limits how often a line is
  written, and joins what changes in between. `churnThreshold` (8) commits with
  a change within `windowMs` (2000) log a warning and call `onChurn(report)`.
- **`useRenderTracker` options**: more than `maxRendersInWindow` (20) commits or
  `maxMountsInWindow` (4) mounts within `windowMs` (1000) log a warning and call
  `onExcessive(report)`. With `highlight: true`, the element that has
  `highlightRef` flashes an outline at each commit. Its label counts the commits
  and, with `useWhyRendered` under the same name, says what changed:
  `Card ×7 · items (same value), onClick`. `highlightRenders(false)` turns every
  flash off, also after a reload.
- **`<DebugsyProfiler id="Table">`** logs how long React took to render what's
  inside it, in `perf:profiler`.
- **`inspectFiberComponent(target)`** takes a component's name, a DOM element or
  a Fiber, and returns its props, hook states and contexts, redacted.

None of these stops a render, and in a production build none of them does
anything. `<DebugsyProfiler>` is then just its children.

### Effects that run too often

```tsx
import { useEffectTracker } from "@n-uf/debugsy/react";

useEffect(() => subscribe(filters, onDone), [filters, onDone]);
useEffectTracker("Card", [filters, onDone], { depNames: ["filters", "onDone"] });
```

Give it the effect's own list. With `perf:renders` on it logs the mount, each
further run with the dependencies that changed (`filters equal-recreated, onDone
fn-recreated`) and the cleanup on unmount, with the counts in the line's data.
Every run is tagged `effect`, and also tagged `recreated` whenever any changed
dependency is a recreated reference (`equal-recreated` or `fn-recreated`). A run
caused only by recreated references is logged at `info`; mixed runs that also
include a real value change stay at `debug`. `burstLimit` (10) runs within
`burstWindowMs` (1000) log a warning.
Strict Mode's second run isn't counted, and in a production build it does nothing.

### One change, many renders

Three or more components whose lines land within 2 ms of each other are a
fan-out, the usual sign of one context or store value that reaches too far. The
*Renders* view says `Fan-out: N components in 1 tick`, with the values that two or
more of them saw change.

### Less noise

`configureDeps` sets what `useWhyRendered` logs, until the page reloads:

```ts
import { configureDeps } from "@n-uf/debugsy/react";

configureDeps({ level: "quiet", filter: "loop-risks", excludedComponents: ["Clock"] });
```

- **`level`**: `silent`, `quiet` (warnings, and values that keep changing once the
  page has started up), `normal` (the default) or `verbose` (each commit on its
  own line).
- **`filter`**: `all`, `functions-only`, `objects-only`, `unstable-only` (values
  that keep changing) or `loop-risks` (those, and what was only made anew).
- **`allowedComponents`, `excludedComponents`**: by the name given to the hook.

Each change in the log has its `count`, whether it's `frequent`, and its `phase`.
A value is frequent when three changes in a row came quickly after one another;
`thresholds` has the limits by type and phase. The phase is `init` until no
tracked component has mounted or changed for `initPhaseMs` (5000), and `runtime`
from then on.

### Reading a change

These three work on events from the log, redacted already:

- `explainRender(event)` puts a render event in a sentence: `Card rendered with 1
  passed value changed: items (new array, equal by value). Avoidable unless own
  state or context changed: every changed value is equal by value.`
- `diffDebugValues(change.from, change.to)` lists the entries that differ, one
  level deep, with a `summary` such as `+2 -1 ~3`.
- `analyzeChangeDelta(change)` gives a short `delta` (`+3 keys`, `fn recreated`)
  and an `impact`: `low`, `medium` or `high`.

## Errors and warnings

```tsx
import { createRoot } from "react-dom/client";
import { createReactErrorHandlers } from "@n-uf/debugsy/react";

createRoot(document.getElementById("root")!, createReactErrorHandlers()).render(<App />);
```

`createReactErrorHandlers` logs what React reports (uncaught, caught and
recoverable errors) with the component and owner stacks, then calls the handlers
you pass it, or does what React would have done. In an error boundary, call
`captureBoundaryError(error, info)` from `componentDidCatch`.

While the panel is mounted it also captures React's development warnings and the
page's uncaught errors and unhandled rejections. The console still prints
everything first. Turn that off with `<DebugsyPanel captureReactWarnings={false} />`,
or call `captureReactWarnings(true)` in your entry file to hear warnings from the
first render on.

`breadcrumbsCollector()` from `/collectors` remembers the user's last clicks and
navigations, and each error takes the last five along. It only listens: no
function of the page is patched. `longTasksCollector()` and
`resourceTimingCollector()` do the same for slow tasks and loaded resources.

```ts
import { attachStore } from "@n-uf/debugsy";
import { breadcrumbsCollector, wrapFetch, zustandAdapter } from "@n-uf/debugsy/collectors";

breadcrumbsCollector();
attachStore(zustandAdapter(useCart, { name: "cart" })); // logs which fields changed
export const loggedFetch = wrapFetch(fetch); // the global one stays as it is
```

### Hydration mismatches

```ts
import { hydrationCollector } from "@n-uf/debugsy/collectors";

const stop = hydrationCollector(); // before hydrateRoot
```

It logs each mismatch React 18 or 19 reports in `system:errors`, tagged
`hydration`: what differed (text, attribute or element) and in which element, with
what the server and the client had in the data, which shows in development and
test only. Unlike the other collectors it wraps `console.error` and
`console.warn`, only while it is on: your call runs first, unchanged, and `stop()`
puts the originals back. `onMismatch` hands you each one.

It overlaps `<DebugsyPanel />` on purpose. The panel captures React's warnings and
the page's uncaught errors by default, so while both are on, one mismatch can show
twice: as the collector's line, tagged `hydration`, and as the panel's own
(`system:react` for a printed warning, `system:errors` for a reported error). If
you want hydration errors from the collector only, in `system:errors`, pass
`<DebugsyPanel captureReactWarnings={false} />`; that turns off the rest of the
panel's capture too.

## In the console

```ts
import { installDebugsyCli } from "@n-uf/debugsy/collectors";
import { configureDeps, getDepsControl } from "@n-uf/debugsy/react";

installDebugsyCli(undefined, { deps: { configureDeps, getDepsControl } });
```

Then `debugsy.help()` lists the commands: `debugsy.status.summary()`,
`debugsy.deps.quiet()`, `debugsy.health()`, `debugsy.stop()` and more, next to the
methods of `dsy`. Without the first argument they go on `window` in development
and test only; name it and they are there in production too.

`captureHealthSnapshot()` returns memory, viewport, DOM size and the state of the
log as plain JSON, and logs it in `system:health`.

## Reading the log in code

`/inspect` works on snapshots, events and traces, which are redacted already. It
logs nothing, and works the same in development, in production, in Node and in a
test.

```ts
import { dsy, parseTrace } from "@n-uf/debugsy";
import { assertBudget, diffMarks, diffTraces, evaluateBudgets } from "@n-uf/debugsy/inspect";

const before = dsy.mark("before save");
await save();
const after = dsy.mark("saved");

// What happened between the two marks: errors, points, renders, spans
const { changes } = diffMarks(dsy.getSnapshot(), before.markId, after.markId);

// Two `.debugsy.json` files, such as one of the last release and one of this change
const difference = diffTraces(parseTrace(oldFile), parseTrace(newFile));

const report = evaluateBudgets(dsy.getSnapshot(), { maxErrors: 0, maxRenders: 50 }); // { pass, verdicts, … }
assertBudget(dsy.getSnapshot(), { maxSpanDurationMs: 200 }, { fromMarkId: before.markId }); // throws BudgetError
```

| Function | Answers |
| --- | --- |
| `diffMarks(snapshot, fromMarkId, toMarkId)` | what happened between two marks of one page load, in `changes` |
| `diffTraces(before, after)`, `diffEventWindows(a, b)` | what differs between two traces, or two lists of events |
| `evaluateBudgets(snapshot, budgets, window?)` | a verdict for each budget |
| `assertBudget(snapshot, budgets, options?)` | throws when a budget is broken, or events are missing (unless `allowIncomplete`) |
| `queryEvents(events, input, regex?)`, `parseQuery` | the panel's filter syntax; a pattern that could take exponential time is refused |
| `groupEvents`, `dedupErrors`, `summarizeOverview` | renders by component, each different error once, the log in short |
| `readHealthMetrics({ page: window })` | memory, viewport, DOM size and the state of the log; without `page` the log alone |

The budgets are `maxErrors`, `maxRenders`, `maxRendersByComponent`,
`maxAvoidableRenderRatio`, `maxProfilerActualMs`, `maxSpanDurationMs`,
`maxLongTaskMs`, `maxFanouts` and `maxStoreChanges`. A log is a ring, so an
answer about a stretch of it says whether that stretch is whole:
`incompleteWindow`, with the reasons (`evicted`, `cleared`, `boot-changed`, …).
A budget never passes over a hole.

`diffDebugValues`, `analyzeChangeDelta`, `explainRender`, `fanoutsIn` and the
`configureDeps` functions are here too. `/react` still exports them, but there
they are stubs in a production build; from `/inspect` they work everywhere.

## Building on the core

`@n-uf/debugsy/core` is what an extension needs, and works on the same log as the
root entry.

```ts
import { defineSlice, getKernel, type DebugsyPlugin } from "@n-uf/debugsy/core";

// State of your own in the log's store: one for every copy of your extension
const totals = defineSlice({ id: "cart", init: () => ({ added: 0 }), onClear: (state) => void (state.added = 0) });

export const cartPlugin: DebugsyPlugin = {
  id: "cart",
  setup(kernel) {
    kernel.addRedactor({ id: "cart", keys: ["iban"], patterns: [/CARD-\d+/] });
    // So that `parseTrace` can read these events back from a file
    kernel.registerEventKind({ kind: "ext:cart", validate: (raw) => ({ sku: String(raw.sku) }) });
  },
};

const remove = getKernel().use(cartPlugin); // takes out all it added
getKernel().emitCustomEvent("ext:cart", { point: "cart:total", sku: "A1" });
```

- **`emitCustomEvent(kind, payload)`** records an event of a kind of yours,
  `ext:…`, while its `point` is on. Its fields are snapshots, redacted like any
  logged data. To type a kind, add it to `DebugsyEventKindMap` by declaration
  merging.
- **`addRedactor`** adds to what is redacted in every environment: key names,
  patterns, and in development and test a `transform` that takes a value out.
  Nothing lifts what it adds.
- **`defineSlice`** names a piece of state. It's taken off the ring's `maxBytes`
  (`maxBytes`, default 65,536), and hears of `clear()` and the emergency stop.
- **`use(plugin)`** (also `usePlugin`) runs `setup(kernel)` and returns the call
  that removes the plugin.

## The panel

- **Isolated.** It lives in a shadow root and a React root of its own, inside
  one `<debugsy-host>` element. Your CSS doesn't reach it and its CSS doesn't
  reach your app.
- **It outlives a crash.** Once mounted, the panel stays on the page if your
  app's tree crashes (call `mountDebugsyPanel()` before `createRoot` if you also
  want it present when the initial render throws). Pass
  `createReactErrorHandlers()` to `createRoot` — or call `captureBoundaryError()`
  in an error boundary — so the crash error and its component and owner stacks
  are recorded in `system:errors`.
- **Above your dialogs.** It sits in the browser's top layer and stays usable
  while a modal is open (`stayInteractiveOverModals`).
- **Safe to import from a Server Component.** Under the `react-server` condition
  `/panel` resolves to a small module that loads the client panel in development
  and renders nothing in production.

It docks to an edge of the window, the bottom unless you choose another, in one of
three modes:

| Mode | Shows |
| --- | --- |
| `none` | nothing, or an agent's light with *Kill* while an agent may look |
| `tray` | the points of your modules, the dependency words, and the two newest lines |
| `full` | the log beside the tray, with the views' bar above it and a column of actions |

**Views**: Stream (the log with the newest line at the top, as a list or a
timeline), Renders (by component) and Errors (each different one once). Every
group has a *Copy for Agent* button. A changed value opens to what in it differs,
and says how much that matters. *Help* tells what the control you last used does
and what it is doing now.

**Dock**: `Bottom` (the default), `Right`, `Left` or `Top`, chosen in *Settings*
under *Theme*. On the bottom and the top the tray is a row along that edge, the log
opens beyond it, and you set its *Height* (200, 400, 600 or Max). On the right and
the left the tray is a vertical rail down that side, the log opens beside it, into
the page, and you set its *Width* (360, 440, 560 or Max). Either way, drag the
log's inner edge, or focus it and use the arrow keys, to size it. The size never
passes what the window leaves room for, on a phone too.

**Keys**: Alt+Shift+D steps through none, tray, full, tray. With the focus in the
panel, `/` goes to the find field, Cmd/Ctrl+A selects the rows, `c` copies one,
⌘K or Ctrl+K opens the command palette, and Esc clears the field, then closes the
innermost thing that's open: the palette, a module's points, the dependency
settings, the drawer, then the panel. The palette finds debugsy's commands and
your plugins'. Its keys count only while the focus is in the panel, so your app's
own ⌘K is untouched.

**Points**: a click on a module switches all its points, holding it down (or ↑ or ↓
on it) opens them, and Alt+click leaves only that one on. They open as a capsule
beside the other modules, a popover beside the module or a strip across the panel:
choose under *Theme*. In the rail on the right or the left they always open as a
popover.

**Filter**: `point:auth:* level:warn,error kind:render tag:sso -tag:noise`, plus
words, `"quoted words"` and `/patterns/`. The *Tags* under *Filters*, and those on
a row, choose lines by all (`AND`) or any (`OR`) of them.

**Holding the log still**: scroll away from the newest line and the view stays as
it was while logging goes on; a notice says how much came since and takes you back.
*Pause* does the same by hand. Filters go on working on what is held. *Clear*
empties the log, and a second press drops what is held as well.

**Copying**: *Copy* takes the newest 50 lines, then all of them. Hold a row down to
copy that one, or a value's own *Copy* for just that value. *Depth* sets how deep
the values go. *Brief* copies a summary for a coding agent, and *Trace* saves the
whole log as a `.debugsy.json` file.

**Dependencies**: *Deps* turns `perf:renders` on, the word beside it steps through
`quiet`, `normal` and `verbose`, and *Adv* opens a strip with the filter, what was
logged and the console commands.

**Also**: *Mark* puts a line into the log and *Health* a snapshot of the page. In
development *Pick* shows the component behind an element, and *Highlight* toggles
render-flash outlines for components using `useRenderTracker(name, { highlight: true })`
with its `highlightRef`.

**Reading a trace back**: drop a `.debugsy.json` file on the open panel, or use
*Import trace* in *Settings*. The panel then says `Viewing trace (name, N events)`,
and Stream, Timeline, Renders and Errors show the file until *Exit replay*. Your
app's log goes on beside it and is never changed: *Pause*, *Mark*, *Health* and
*Clear* wait until you leave. An event that can't be read (of a kind the page
doesn't know, with a field of the wrong type, or at a time no date can hold) is
left out, and the tray says how many were. A file is refused, with the reason in the
tray, when it isn't a debugsy v2 trace, is over 10 MB, has more than 20,000 events
or has none that can be read.

| Prop | Default | |
| --- | --- | --- |
| `defaultMode` | `"none"` | the mode it starts in: `"none"`, `"tray"` or `"full"` |
| `mode`, `onModeChange` | | set `mode` to hold it yourself; the panel then asks through `onModeChange` |
| `theme`, `onThemeChange` | `"dark"` | `"dark"`, `"light"`, `"system"`, `"surface"`, `"paper"` or `"contrast"` |
| `defaultEdge` | `"bottom"` | the edge it docks to: `"bottom"`, `"right"`, `"left"` or `"top"` |
| `defaultHeight` | `400` | the log's height in px, on the bottom and the top |
| `defaultWidth` | `440` | the log's width in px, on the right and the left |
| `defaultModuleNav` | `"capsule"` | how a module's points open: `"capsule"`, `"popover"` or `"strip"`. In development the reader's own choice of this and of the edge is kept, unless `persistKey` is `false` |
| `closeOnClickOutside` | `false` | a press on the page closes the full panel |
| `extraActions` | | words of your own in the tray: `[{ id, label, title?, active?, tone?, onClick }]` |
| `plugins` | | [tabs, tray words, commands, row renderers and copy formats](#panel-plugins) of your own, for this panel |
| `budgets` | | limits as `/inspect` takes them; while one is broken the tray says so |
| `shortcut` | Alt+Shift+D | `{ code: "KeyD", alt: true, shift: true }`, or `false` for none |
| `defaultVisible`, `defaultDock` | `false`, `"bottom"` | short for `defaultMode="full"`, or `"tray"` with `defaultDock="pill"`; `defaultDock="pill"` alone starts in the tray too, unless `defaultVisible={false}`. `defaultDock="right"` also docks to the right, where `defaultEdge` doesn't say otherwise |
| `captureReactWarnings` | `true` | see above |
| `stayInteractiveOverModals` | `true` | |
| `cspNonce` | | for your `style-src`, in browsers without constructable stylesheets |
| `enableAgent` | `false` | reconnects agent tools your app has already set up; it doesn't load them |

To change a colour, set its `--dbg-*` property on the page, for example
`:root { --dbg-accent: #0a6478; }`. While the panel or its tray is open, the room
it takes is on the `<html>` element: its height in `--debugsy-panel-h` on the bottom
and the top, its width in `--debugsy-panel-w` on the right and the left. Only one of
the two is set at a time, so a page that lets the reader move the panel can make
room on each side:

```css
body {
  padding-bottom: var(--debugsy-panel-h, 0px); /* docked to the bottom */
  padding-right: var(--debugsy-panel-w, 0px); /* docked to the right */
}
```

`data-dock` on `<debugsy-host>` is the edge (`bottom`, `right`, `left` or `top`)
while the full panel shows, else `tray` or `hidden`.

Without JSX, `mountDebugsyPanel(props)` mounts it and returns the call that takes
it down.

### Budgets

```tsx
<DebugsyPanel budgets={{ maxErrors: 0, maxRendersByComponent: { InvoiceTable: 20 } }} />
```

The panel checks them against the log while the page is idle, at most every
250 ms, and says in its tray while one is broken. Without the prop it costs
nothing.

### Panel plugins

The panel is made of plugins, its own included: a few words that are there from
the start, and the rest fetched when it's first shown.

```tsx
// cart-plugin.ts
import { lazyPanelPlugin } from "@n-uf/debugsy/panel";

export const cartPanel = lazyPanelPlugin(
  {
    id: "cart",
    tabs: [{ id: "cart", label: "Cart" }],
    commands: [
      {
        id: "show",
        label: "Show the cart",
        group: "Cart",
        run: (ctx) => {
          ctx.setTab("cart");
          ctx.setMode("full");
        },
      },
    ],
  },
  () => import("./cart-views").then((module) => module.cartViews),
);
```

```tsx
// cart-views.tsx
import type { LoadedPanelPlugin } from "@n-uf/debugsy/panel";

export const cartViews: LoadedPanelPlugin = {
  views: {
    cart: ({ ctx }) => <p>{ctx.snapshot.events.filter((event) => event.point.startsWith("cart:")).length} lines</p>,
  },
};
```

```tsx
<DebugsyPanel plugins={[cartPanel]} />   // for this panel
registerPanelPlugin(cartPanel);          // or for every panel; returns the call that takes it out
```

A plugin says at once what it has (`id`, `tabs`, `trayActions`, `commands`).
`load()` brings the rest, once: `views` by a tab's `id`, `rowRenderers` by an
event's kind (`ext:cart`) or point (`cart:total`), a `SettingsSection`,
`copyFormatters` and `css` for the panel's shadow root, which is in force before
the first view shows. A view gets the context: the `snapshot` on screen, `mode`,
`edge`, `activeTab`, `query`, and `setTab`, `setQuery`, `setMode`, `openPalette`
and `announce`. A plugin that can't be fetched, or fails, takes only its own place
in the panel, with a way to try again. Plugins are known by their `id`, so a list
written inline in JSX loads nothing twice, even where its `load` is a new function
at each render. `registerPanelPlugin` with an `id` that is there already and another
`load` replaces that plugin, and what was fetched of it. debugsy's own can't be
replaced.

## Coding agents

```ts
import { enableAgent } from "@n-uf/debugsy/agent";

enableAgent(); // read only
```

That lets a coding agent ask the page nine things (DebugsyRPC v2):
`debugsy_overview`, `debugsy_status`, `debugsy_logs`, `debugsy_errors`,
`debugsy_react`, `debugsy_mark`, `debugsy_diff`, `debugsy_wait` and
`debugsy_control`. There are three ways in:

- **[`@n-uf/debugsy-mcp`](https://www.npmjs.com/package/@n-uf/debugsy-mcp)**: an
  MCP server over stdio for Claude Code, Codex, Cursor and others, a `debugsy`
  command line, and a Playwright fixture that attaches the page's log to a
  failed test. It adds a tenth tool, `debugsy_tabs`, for choosing the tab.
- **`globalThis.__DEBUGSY_AGENT__.call(tool, params)`**, for a tool that can
  evaluate code in the page.
- **[Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp)**,
  with `enableAgent({ enableDevToolsMcpAdapter: true })` and the server started
  with `--categoryExperimentalThirdParty=true`.

What an agent can and can't do:

- It gets in only after your app calls `enableAgent()`, only in development and
  test, and only on a page served from this machine. `allowRemoteDevOrigin` adds
  one exact origin.
- By default it only reads. `enableAgent({ mode: "control" })` also lets it turn
  points on and off, watch components by name for a limited time, flash renders
  and clear the log. It never changes your app, runs code in it, or reads its
  cookies or storage. Call it before `react-dom` is imported, because React looks
  for the hook that watches need only once.
- While an agent may look, the page says so: an `AGENT` light in the panel, cyan
  for reading and amber for control, or a small badge when there's no panel.
- **KILL** cuts it off in that tab at once and undoes its changes to points,
  watches and highlighting. It stays out, across reloads, until someone clicks
  **Reconnect** in the panel's Agent drawer.

What an agent reads goes to its model. What looks like a secret is redacted as below, but other
values are not, so think about what the page holds before you let one in.

### Tools of your own library

The nine tools are one namespace, `debugsy`, on the page's **bridge**. Any library
can put tools of its own beside them with `@n-uf/debugsy/bridge`, over the same
connection, pairing code and KILL, with or without debugsy's log:

```ts
import { registerAgentNamespace } from "@n-uf/debugsy/bridge";

const notes = registerAgentNamespace({
  namespace: "doodl",
  version: "1.0.0",
  label: "Doodl notes",
  tools: [
    {
      name: "list_notes", // agents call it `doodl_list_notes`
      tier: "read",
      description: "The notes on this page.",
      inputSchema: { type: "object", properties: {} },
      handler: () => ({ notes: store.all() }),
    },
    {
      name: "wait_next_note",
      tier: "read",
      description: "Waits for the next note.",
      inputSchema: { type: "object", properties: {} },
      handler: (_params, { signal }) => store.next(signal), // aborted at KILL or time-out
    },
    {
      name: "mark_note_done",
      tier: "write",
      description: "Marks a note as done.",
      inputSchema: { type: "object", properties: { id: { type: "string", maxLength: 40 } }, required: ["id"] },
      handler: ({ id }) => store.done(String(id)),
    },
  ],
  onKill: () => store.stopWaiting(),
});

notes.unregister(); // or notes.update(…) after a hot reload
```

Nobody gets in until the app lets them. With debugsy's agent tools, name the
library; without them, let agents in through the bridge itself:

```ts
enableAgent({ namespacePermissions: { doodl: "write" } }); // debugsy stays at "read"

getPageAgentBridge()?.enable({ namespacePermissions: { doodl: "write" }, bridgeUrl: "ws://127.0.0.1:4777/ws" });
```

- **Tiers** go `read` < `write` < `control`. A tool without one is `control`.
  `mode` is what every namespace gets that `namespacePermissions` doesn't name;
  with `namespacePermissions` and no `mode`, the bridge's `enable` lets agents
  into the named ones only. Where two hosts differ, the lower one counts.
- **Answers** are redacted and cut to size like debugsy's own, whatever the
  handler returns. `{ error: { code, message } }` tells the agent that it failed;
  of anything thrown it hears only that something was.
- **Schemas** are a small part of JSON Schema, with no `$ref`; `tabId` is taken. A
  call that doesn't fit never reaches the handler.
- **Limits**: 16 namespaces of 32 tools; a namespace is 2 to 24 lower-case letters
  and digits (`debugsy`, `bridge`, `broker`, `mcp` and `system` are taken), a
  tool's name up to 39; a handler has at most 30 s.
- **The pill.** While agents may look and no panel is on the page, a small
  `AGENT · PAIR · KILL` pill says so (`headlessPill: false` turns it off; a browser
  under automation shows none). A host with a mark of its own calls
  `setHostOwner(true)`.
- **KILL** cuts off every namespace at once, aborts the calls under way and calls
  each `onKill`. Only `reconnect()`, for a human's click, lifts it.

In a production build all of this is gone: `registerAgentNamespace` does nothing
and `getPageAgentBridge()` is null. `getPageAgentBridge()?.listTools()` shows what
is on the page.

## The UI kit

`@n-uf/debugsy/ui` is what a devtool of your own is built from, in React and in a
shadow root: `DevtoolsShell`, `TrayBar`, `TabStrip`, `VirtualList`, `Popover`,
`CommandPalette` and the hooks behind them (following a log, copying in steps,
long press, a readout). `@n-uf/debugsy/ui/dom` is the part that needs no React:
`mountShadowHost`, its stylesheets and six themes, shortcuts, placement of
floating boxes and `mountHeadlessAgentPill`. Neither knows anything of debugsy's
log.

## What is hidden, and where

**Secrets, in every environment.** They're redacted before an event reaches the
log, the console, a collector or an agent:

- a value whose key names a secret: password, secret, token, API, access or
  private key, credential, authorization, cookie, session, bearer, jwt, cvv, ssn;
- text that looks like one: JWTs, `Bearer …`, known API key prefixes, private
  keys, `Cookie:` and `Authorization:` lines, `password=…`.

Add your own with `configureDebugsy({ redactKeys, redactPatterns })`. A harmless
key that sounds like a secret, such as `sessionCount`, is let through with
`redactAllowKeys`. This works by names and patterns, so it can't catch a secret
that looks like ordinary text under an ordinary name.

**Values, outside development and test.** This table is about everything else you
log or inspect:

| `NODE_ENV` | What a value becomes in the log |
| --- | --- |
| `"development"`, `"test"` | the value, with what looks like a secret redacted as above |
| `"staging"`, any other name, or unset | its type and size, such as `string(12)` or `object(3)` |
| `"production"` | the same type and size. `useWhyRendered` logs nothing at all, and `inspectFiberComponent` returns `null` |

It covers the data you pass to `dsy.log` and to the handles, not only what the
hooks find, and no setting lifts it. `valueMode: "types-only"` hides values in
development and test too. What stays readable everywhere, with what looks like a secret redacted,
is text: a message, a prop's name, a span's name. Put data in the second argument
and not in the message.

**The address bar, in production.** `?debug=` is ignored there unless you set
`allowUrlActivationInProduction`.

## Production builds and size

`<DebugsyPanel />` from `/panel` renders nothing in a production build, and your
bundler drops its code. You don't need a dynamic import or a check around it. The
hooks and the agent entry fold away the same way. The core stays, so `dsy` and
your handles keep working with values hidden.

Bytes your production bundle gets, minified and gzipped without React, as
`scripts/check-dist.mjs` measures them at every build:

| Import | Size | The build fails over |
| --- | --- | --- |
| `defineModule` and `dsy` from `@n-uf/debugsy` | about 4.1 KB | 4,150 bytes |
| `@n-uf/debugsy/core`, every export | about 4.9 KB | 5,000 bytes |
| `@n-uf/debugsy`, every export | about 7.3 KB | 7,350 bytes |
| `/react`, every export | about 4.6 KB | 4,850 bytes |
| `useWhyRendered`, `useRenderTracker` and `<DebugsyProfiler>` | about 240 bytes | 300 bytes |
| one export of `/collectors` | 0.1 to 5.1 KB | 4,600 bytes (2,200 and 5,200 for some) |
| `/panel` | about 132 bytes | 150 bytes |
| `/panel` from a Server Component | about 62 bytes | |
| `/agent` | about 94 bytes | 150 bytes |
| `/bridge` | about 112 bytes | 150 bytes |
| the headless pill from `/ui/dom` | about 1.6 KB | 1,650 bytes |
| `/panel/live`, with the page | about 15.0 KB | 15,000 bytes |
| `/panel/live`, with the tray open | about 29.7 KB, and 49.1 KB with the full log | 31,000 bytes with the tray |
| `/panel/live`, all it can fetch after the page's part | about 58.2 KB, as views first open | 60,000 bytes |
| each `/noop` entry, unused | 20 bytes | 100 bytes |

To leave out the core too, let a plugin put `/noop` in its place in production
builds. Your own code still runs: `trace` calls its function, and a wrapped
`fetch` is your `fetch`.

```ts
// vite.config.ts
import { debugsyVite } from "@n-uf/debugsy/vite";

export default defineConfig({ plugins: [debugsyVite({ prodMode: "strip" })] });
```

```ts
// next.config.ts, for Turbopack and webpack
import { withDebugsyNext } from "@n-uf/debugsy/next";

export default withDebugsyNext(nextConfig, { prodMode: "strip" });
```

```js
// webpack.config.js
import { debugsyWebpack } from "@n-uf/debugsy/webpack";

export default debugsyWebpack(config, { prodMode: "strip" });
```

For a staging site, an internal tool or a demo that should have the panel, import
it from `/panel/live`. Anyone who opens the page can open it, and `strip` doesn't
remove it. Outside development its values stay hidden.

## Storybook

```tsx
// .storybook/preview.tsx
import type { Preview } from "@storybook/react-vite";
import { DebugsyPanel } from "@n-uf/debugsy/panel";

const preview: Preview = {
  decorators: [
    (Story) => (
      <>
        <Story />
        <DebugsyPanel />
      </>
    ),
  ],
};

export default preview;
```

A docs page renders several stories and still gets one panel. `storybook build`
is a production build, so it leaves the panel out unless you import it from
`/panel/live`.

## Migrating from v1

For apps on v1, up to 26.12.1. Versions before 26.12.1 are deprecated on npm. v2 is
a rewrite, and no v1 log, setting or point name carries over.

| In v1 | In v2 |
| --- | --- |
| `<DebugsyLook />` from the package root | `<DebugsyPanel />` from `@n-uf/debugsy/panel` |
| A dynamic import behind a development check, to keep the panel out of production | A plain import. For a panel in production, `/panel/live` |
| ⌘D (Ctrl+D) | Alt+Shift+D, or the `shortcut` prop |
| `useWhyDidYouUpdate`, which returned change counts | `useWhyRendered` from `/react`. It returns `void`; use `onChurn` to react to it |
| `useRenderTracker` with `renderThreshold`, `onExcessiveRenders` | From `/react`, with `maxRendersInWindow`, `onExcessive` |
| `@n-uf/debugsy/core` | The package root is the core, and the hooks are in `/react`. Today's `/core` is another thing: `dsy`, module handles and the extension calls, without stores, collectors or traces |
| `captureHealthSnapshot()` | The same name from `/collectors`, with other fields. `dsy.getSnapshot()` for the log and settings, `exportTrace()` for a file |
| `debugsy.deps`, `debugsy.status` in the console | After `installDebugsyCli()` from `/collectors`. `emergency.activate()` is `stop()` |
| The `UnifiedSurfaceDebug` type | `DebugsyGlobal`, the type of `dsy` |
| `registerModule` and bare point names, `"session"` | `defineModule`, and `module:point`, `"auth:session"` |
| `dsy.warn("session", …)`, `getDebugsy()` | `auth.session.warn(…)`, or `dsy.log("auth:session", "warn", …)` |
| The `dependencies` point | `perf:renders` |
| The `react` point | `system:react` |
| `window.debugsy`, always there in development | Only after you call `exposeConsole()` |
| `exposeToAgents(true)`, with three tools | `enableAgent()` from `/agent`, with nine |
| `captureReactWarnings`, `highlightRenders` from the root | From `/react`. The panel captures warnings by default |
| `superjson` and `react18-json-view` as dependencies | Dropped: debugsy has no dependencies |
| A crash of the app took the panel with it | Once mounted, the panel has its own root in `<debugsy-host>` and stays (use `mountDebugsyPanel()` + `createReactErrorHandlers()` to catch an initial-render throw too) |
| `/styles` | Empty: remove the import |

## Licence

Source-available under PolyForm Perimeter 1.0.1
(`LicenseRef-PolyForm-Perimeter-1.0.1`); see [LICENSE](LICENSE). Third-party
notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
