# debugsy v2: architecture

For whoever changes the library. How to use it is in
[user-manual.md](./user-manual.md).

## Layers

```mermaid
flowchart TD
  panel["panel, panel/live<br/>UI in a shadow root"] --> react
  agent["agent<br/>DebugsyRPC v2"] --> react
  react["react<br/>hooks, errors, Fiber"] --> core
  collectors["collectors"] --> core
  node["node<br/>request scope"] --> core
  core["index<br/>store, redaction, snapshots, verdicts"]
  mcp["@n-uf/debugsy-mcp<br/>MCP, CLI, broker"] -. "WebSocket or event stream" .-> agent
  playwright["@n-uf/debugsy-mcp/playwright"] -. "page.evaluate" .-> agent
```

Entries import downward only. The core knows nothing of React, the panel or agents.
The panel reads the agent's state from the store and never imports `/agent`. For its
*Health* word it shares one module with `/collectors`, not that entry.
`scripts/check-dist.mjs` checks all of that on every build.

| Folder | Holds |
| --- | --- |
| `src/core` | the store and its ring, activation, redaction, snapshots, change verdicts, the API |
| `src/react` | `useWhyRendered`, `useRenderTracker`, the profiler, error and warning capture, Fiber inspection, the render flash, diffs and explanations of a change |
| `src/collectors` | breadcrumbs, performance entries, `wrapFetch`, store adapters, the health snapshot, the console commands |
| `src/panel` | the host element, the model, the chassis with its tray and action rail, the views, the filter, the settings, the picker, themes and styles |
| `src/panel-ux` | how the panel behaves, whatever it looks like: following the log, copying in steps, clearing in two, tags, the readout |
| `src/agent` | the permission and kill latch, the nine tools, overrides, the badge, the line to the broker |
| `src/bundler` | what the Vite, Next.js and webpack plugins share, and the development relay |

`panel-server.ts` is what `/panel` is under the `react-server` condition. The
`noop*.ts` files repeat each entry's names with nothing behind them, and import
only types.

## The store

All state is one plain object under
`Symbol.for("@n-uf/debugsy.store.v2")` on `globalThis`, so every copy of debugsy on
a page works on the same log. It's made on first use, never on import, which is
what lets the package say `"sideEffects": false`.

`currentStore()` finds the store for a call, in this order:

1. the scope of `runWithDebugsyScope`, from an `AsyncLocalStorage`;
2. on a page, the store on `globalThis`;
3. on a server, a stateless store that keeps settings and never an event.

`createDebugsy()` makes a store that is none of these and is reachable only from
the instance it returns.

## The path of an event

1. `isEnabled(store, point)`: off means nothing else runs. The longest matching
   pattern decides, and the answer is cached until the activation changes.
2. `snapshot(value)` makes a bounded, plain-JSON `DebugValue`. It reads property
   descriptors only, so no getter runs. Outside development and test it returns
   `{ $t: "hidden", shape }` and nothing of the value.
3. `emit(store, event)` is the only way in. It scrubs every string, freezes the
   event and gives it a `seq`.
4. The ring evicts from its head until both limits hold: 4,096 events, and about
   8 MB.
5. Subscribers and collectors hear of it once, a microtask later.

Event kinds: `log`, `span`, `render`, `error`, `store`, `mark`.

## Redaction and hiding

| Layer | Where | What |
| --- | --- | --- |
| A, secrets | every environment | a value under a secret's name becomes `{ $t: "redacted" }`; text that looks like a secret becomes `[REDACTED]` |
| B, values | anywhere but `NODE_ENV` `"development"` and `"test"` | a value becomes its type and size |

Layer B fails closed: an unset, unknown or unreadable `NODE_ENV` hides. No option
opens it; `valueMode: "types-only"` only closes it further. Both layers cover every
value, whether a hook found it or the app logged it. Message text and names pass
layer A only.

`computeChangeVerdict` works on the raw values before either layer, so a verdict is
the same in every environment. A pair it can't compare in full is never called
equal.

## React

- Hooks do their work in effects, so they count commits. A render that React throws
  away is never seen, and Strict Mode's second run isn't counted.
- `inspectFiberComponent` and `discoverReactRoots` only read, and give up after
  2 ms.
- `installEarlyReactHook` puts a `__REACT_DEVTOOLS_GLOBAL_HOOK__` in place, or
  listens to the one that's there. React looks for it once, as `react-dom` loads.
- `deps-control` keeps the settings and counts of `useWhyRendered` in the store. It
  runs no timer: start-up ends when the clock says so, the next time someone asks.
  A value's changes are counted by component and name, and rows that change together
  count once.
- `diff` and `explain` read stored `DebugValue`s only, never the app's values. What a
  copy can't prove equal (a function, a cut or hidden value) counts as `unknown`.
- `/collectors` can't import `/react`, so `installDebugsyCli` is handed
  `configureDeps` and `getDepsControl`.
- In production each hook and switch is a constant that does nothing, chosen by
  `process.env.NODE_ENV` so that a bundler can drop the rest.

## The panel

`mountPanel` appends one `<debugsy-host>` to `<body>`, with an open shadow root and
a React root of its own. The page has one panel, found by a symbol on `document`.
`<DebugsyPanel />` renders nothing where it stands: it only keeps the panel mounted.

- **Crashes.** Once mounted, when the whole tree above `<DebugsyPanel />` goes,
  the panel is abandoned and not removed, so it can show errors recorded via
  `createReactErrorHandlers()` or `captureBoundaryError()`. (An initial-render
  throw before `<DebugsyPanel />` mounts never creates the panel unless
  `mountDebugsyPanel()` was called first.) The next one mounted takes it over.
- **Layers.** The host is a manual popover, in the browser's top layer.
- **Modals.** `inert` and `aria-hidden` that a dialog library puts on the host are
  taken off again, and focus and pointer events inside don't reach the page's own
  listeners.
- **Styles.** One constructed stylesheet, in fragments under `styles/`. `--dbg-*` on
  the page overrides a theme's colours: the sheet reads each as `--c-*`, which falls
  back to the theme's own.
- **Its own renders** are left out of inspection and commit observers.
- **State.** One immutable view in `model.ts`, outside React, refreshed at most once
  a frame. It holds the mode, or asks the app for one where the app passes `mode`.
- **Modes.** `none`, `tray` and `full`. Between `tray` and `full` the tray never moves:
  the log slides out from behind it by a transform, so nothing is laid out again on the
  way.
- **Edges.** `edge` is `bottom`, `right`, `left` or `top` (`data-edge` on the chassis),
  from the reader's kept choice, else `defaultEdge`, else `right` for
  `defaultDock="right"`, else `bottom`. A move keeps the same elements, so what is open
  stays open; each edge's slide has its own animation name, so the move plays it from
  the new side.
  - `bottom`, `top`: the tray is a row along the edge and the log is above or below it,
    with a height (`200`, `400`, `600`, max). On `top` the strips open under the tray,
    popovers open downward and the resize edge is at the log's foot.
  - `right`, `left` (`data-vertical`): the tray is a rail down the side (`--dbg-rail`,
    112px, 96px on a narrow window) and the log is beside it, with a width (`360`,
    `440`, `560`, max). Module points always open as a popover, and the dependency
    settings open as a flyout beside the rail.
  - `height` and `width` are kept apart in the view. Either is capped to the window
    less the resize edge and the measured tray.
- **Room.** While the panel or its tray is open, its size on its axis is on `<html>`:
  `--debugsy-panel-h` on `bottom` and `top`, `--debugsy-panel-w` on `right` and `left`,
  never both. It is given back as the panel starts to leave.
- `data-dock` on the host is the edge while the full panel shows, else `tray` or
  `hidden`. The chassis says the same.

### The log on screen

`use-log.ts` decides what the action rail, the views' bar, the tray and the list show. There is
one of three logs: the one held by *Pause*, else the snapshot taken where the reader
scrolled away, else the live one. The filters run on whichever it is; the tray's two
lines are always the live log's.

- `virtual-list.tsx` makes only the rows in sight, measures them, and keeps the first
  visible one in place by its `seq`. `newestFirst` turns it over; `row-layout.ts`
  reads the order off the rows.
- More than 72 px from the top the log freezes, and within it goes on again. The list
  doesn't report scrolls it makes itself, or a filter that shortens it would count
  as scrolling back.
- An opened row holds it without a scroll: `unpin` in `use-scroll-following.ts`.
- A notice above the rows takes its height from the list. Scrolled away the list
  gives way by as much, so no row moves.
- The readout shows what the word under the pointer does, else the last notice, else
  the log. Notices from outside React go through `model.note`.
- The core counts evictions over the page's life. The panel tells of those since the
  last clear.

### Replaying a trace file

`panel/replay.ts` reads a `.debugsy.json` that was dropped on the chassis or picked
by *Import trace*. The file is untrusted: at most 10 MB, parsed with the keys
`__proto__`, `constructor` and `prototype` left out, `schemaVersion` 2, at most
20,000 events in rising `seq`, and every field a view reads checked, `DebugValue`s
all the way down. What passes is a `RuntimeSnapshot` of its own, in `view.replay`.

It comes before the three logs above, so the views read it and nothing else does:
the store is never written, scrolling takes no snapshot, and the tray's lines stay
the live log's. *Clear* only says to exit first; *Pause*, *Mark* and *Health* are
disabled.

### Fan-out

`react/fanout.ts` groups render events whose `monoMs` is within 2 ms of the first of
the group, without warnings and mounts, and keeps a group of 3 or more components.
A line whose clock stands before the group's first closes it: a replayed trace's
clock can step back. The Renders view shows the latest; `/react` and
`agent/analysis.ts` export the same function.

## Diagnostics that are asked for

- `useEffectTracker` (`react/effect-tracker.ts`) runs an effect on the app's own
  list. Its lines are `log` events in `perf:renders` with the tag `effect`, so they
  are never counted as commits. Strict Mode's replay is told apart by the render
  that made the effect; an unmount by a microtask that finds it not run again.
- `hydrationCollector` (`collectors/hydration.ts`) wraps `console.error` and
  `console.warn` once per page, however often it is asked, and hears `error` events,
  where React 19 reports. Messages hold no value; those are in `data`, under layer B.
- `createBatchSink` (`collectors/batch-sink.ts`) is a collector with a queue of its
  own. Without `send` or `url` it adds no collector and no listener.

## Agent access

`enable()` decides in one place whether an agent may look: a page, in development or
test, on a loopback address or the one allowed origin, in a tab where nobody has
clicked KILL.

- `globalThis.__DEBUGSY_AGENT__` is the kernel:
  `{ version: 2, permission, call, kill }`. `call` answers in one line of JSON and
  never rejects.
- **Nine tools**, in one closed list in `rpc.ts`. A tenth, `debugsy_tabs`, belongs
  to the broker in `@n-uf/debugsy-mcp`.
- **Answers** are at most 32 KB by default and 48 KB at most. `debugsy_overview`
  stays under 2 KB.
- **Control** (`overrides.ts`) changes what debugsy looks at and nothing of the
  app's. An agent's changes are kept apart from the person's, aren't saved, and are
  undone by `kill` and `disableAgent`. A cleared log isn't brought back.
- **KILL** sets `sessionStorage["debugsy:agent-killed"]` first, then stops. Only the
  panel's Reconnect lifts it, so calling `enableAgent()` again doesn't.
- **The line** (`bridge.ts`) goes to an address on this machine, the page's own
  origin or the allowed one. The first frame carries the credential, a nonce or the
  pairing code. It's never in an address.

`debugsyVite({ agentBridge: true })` relays `/_debugsy/ws` to the broker and swaps
the page's nonce for the broker's, which no page sees.

## Size

Production bundles in bytes, minified and gzipped without React, from
`check-dist.mjs`:

| Bundle | Size | Limit |
| --- | --- | --- |
| core, every export | 5,107 | 5,120 |
| `panel` | 80 | 150 |
| `panel-server` | 62 | must be `() => null` |
| `agent` | 94 | 150 |
| `react`: the two render hooks and the profiler | 243 | none |
| `panel-live` | 59,642 | 62,000 |
| each `noop*` entry, unused | 20 | 100 |

The core has 13 bytes to spare, so a feature that isn't essential belongs in another
entry.

## Rules for a change

1. Nothing runs on import, and there are no runtime dependencies.
2. Never call the app's code while reading its values: descriptors only.
3. Every string goes through the redactor before it's stored, and every value
   through `snapshot`.
4. An app callback runs inside `guard`, so a throw never reaches the app.
5. Anything that listens returns the call that stops it, and every collection has a
   bound.
6. A new export goes into the matching `noop` file too.
7. Import siblings by relative path, never by the package's name.

## Tests

`test/r1` to `test/r15` each hold one requirement: `r3` value hiding, `r4` secrets,
`r7` the agent RPC and relay, `r8` the panel's isolation, `r9` what production
bundles leave out, `r12` the panel and agent together, `r13` diffs, explanations,
deps control, highlight labels, health and the console commands, `r14` the hooks of
`src/panel-ux`, `r15` the panel's modes, the held log, copies, tags and the
dependency strip, `r16` the modules' panes, the views' bar, Help and the rail's
actions, and docking to each edge, `r17` the effect tracker, fan-out, hydration
capture, trace replay and the batch sink. Run `pnpm --filter @n-uf/debugsy test`,
`lint`, `check-types` and `build`.
