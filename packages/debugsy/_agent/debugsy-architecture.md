# debugsy: architecture

For whoever changes the library. How to use it is in
[user-manual.md](./user-manual.md).

## Layers

Six tiers, and every import goes down. No layer knows of one above it.

```mermaid
flowchart TD
  mcp["L5 · @n-uf/debugsy-mcp<br/>MCP, CLI, broker, Playwright"]
  agent["L3 · agent<br/>debugsy's nine tools"]
  panel["L3 · panel<br/>the plugin shell"]
  node["L2 · node<br/>request scope"]
  collectors["L2 · collectors"]
  react["L2 · react<br/>hooks, errors, Fiber"]
  coreext["L1 · core-ext<br/>instances, collectors, stores, traces"]
  inspect["L1 · inspect<br/>diffs, budgets, queries"]
  bridge["L1 · bridge<br/>the page's door for agents"]
  uireact["L1 · ui-react<br/>the devtools kit in React"]
  kernel["L0 · kernel<br/>store, redaction, snapshots, extensions"]
  uidom["L0 · ui-dom<br/>shadow host, themes, the pill"]

  mcp -. "a protocol over WebSocket or event stream" .-> bridge
  agent --> bridge & react & inspect & coreext
  panel --> bridge & react & inspect & coreext & uireact
  node --> coreext
  collectors --> coreext & inspect
  react --> coreext & inspect
  coreext --> kernel
  inspect --> kernel
  bridge --> kernel & uidom
  uireact --> uidom
```

L4 is what an app's build uses: the Vite, Next.js and webpack plugins
(`src/bundler`, Node only) and the `noop*.ts` stubs, which repeat each entry's
names with nothing behind them and import only types. L5 is the other package: it
imports nothing of the library and speaks to a page by the protocol alone.

| Folder | Layer | May import | Holds |
| --- | --- | --- | --- |
| `src/kernel` | L0 | itself | the store and its ring, activation, redaction, snapshots, `dsy` and handles, the extension calls |
| `src/ui-dom` | L0 | itself | the shadow host, stylesheets and themes, keys, placement, the headless agent pill |
| `src/core-ext` | L1 | kernel | instances, collectors, attached stores, trace export and import, change verdicts |
| `src/inspect` | L1 | kernel | diffs of values, marks and traces, budgets, queries, groups, fan-out, health. No React, no DOM |
| `src/ui-react` | L1 | ui-dom, React | the shell, tray, tabs, virtual list, popover, command palette and their hooks. Nothing of the log |
| `src/bridge` | L1 | kernel, ui-dom | namespaces, permissions, KILL, redaction of answers, the line to the broker |
| `src/react` | L2 | L0, L1, React | hooks, profiler, error and warning capture, Fiber inspection, the render flash |
| `src/collectors` | L2 | L0, L1 | breadcrumbs, performance entries, `wrapFetch`, store adapters, console commands, batch sink |
| `node.ts` | L2 | L0, L1 | a log of its own for one server request |
| `src/agent` | L3 | L0–L2 | debugsy's tools as the `debugsy` namespace, the page's kernel over them, overrides |
| `src/panel` | L3 | L0–L2 but collectors | the panel: a small shell and lazy plugins |

The panel never imports `/agent` or `/collectors`, and reads the agent's state from
the bridge and the store. `eslint.config.js` enforces the full L0–L4 import graph
across every source folder and top-level entry (`src/kernel`, `src/ui-dom`,
`src/core-ext`, `src/inspect`, `src/bridge`, `src/ui-react`, `src/react`,
`src/collectors`, `node.ts`, `src/agent`, `src/panel`, `src/bundler`, `vite.ts`,
`next.ts`, `webpack.ts`, `noop*.ts`), and `scripts/check-dist.mjs` re-verifies all
L0–L4 source imports (dynamic imports and type imports included), guards retired
folders (`GONE = ["src/core", "src/panel-ux"]`), and checks which entries each built
entry loads.

**L5 (`@n-uf/debugsy-mcp`) boundary.** `packages/debugsy-mcp/scripts/check-dist.mjs`
enforces that L5 imports only `./*`, `node:*`, and `ws` (zero imports of
`@n-uf/debugsy`), and that `./playwright` and `./next-route` never pull `ws` or the
broker server into their closure.

`panel-server.ts` is what `/panel` is under the `react-server` condition.

## Canonical terms

| Area | Term | Meaning / rule |
| --- | --- | --- |
| Layers | `L0`–`L5` | Strictly downward DAG: `L0` (`kernel`, `ui-dom`) <- `L1` (`core-ext`, `inspect`, `bridge`, `ui-react`) <- `L2` (`react`, `collectors`, `node`) <- `L3` (`agent`, `panel`) <- `L4` (`bundler`, `noop*`) <- `L5` (`@n-uf/debugsy-mcp`, wire-protocol only) |
| Panel & UI | `mode` | `none` \| `tray` \| `full` |
| Panel & UI | `edge` | `bottom` \| `right` \| `left` \| `top` via `defaultEdge`; legacy `defaultLayout` / `Top` / `Side` are retired |
| Panel & UI | `tray` / `rail` | Compact live bar along `bottom`/`top` (`tray`) or vertical `rail` along `right`/`left` |
| Panel & UI | `shell` + `DebugsyPanelPlugin` | Eager shell + lazy plugin chunks fetched on first open |
| Panel & UI | `<debugsy-host>` | Manual top-layer popover with an open Shadow DOM root |
| Panel & UI | `agent pill` | Headless `L0/ui-dom` status/KILL indicator shown when no panel owns the host mark |
| Panel & UI | 8-seed `color-mix()` tokens | Theme tokens derived from 8 CSS seed colors (`--dbg-*` overridable from the host page) |
| Data & Security | `Layer A` | Secret redaction in every environment; `ext:*` top-level fields scrubbed |
| Data & Security | `Layer B` | Fail-closed value hiding outside `NODE_ENV` `"development"` / `"test"` |
| Data & Security | `KILL` | Sets `sessionStorage["debugsy:agent-killed"]` latch before teardown; lifted only by `reconnect()` |
| Data & Security | Global symbols | `Symbol.for("@n-uf/debugsy.store.v2")` (store), `Symbol.for("n-uf.page-agent.v1")` (bridge) |
| Data & Security | Wire & grants | `DebugsyRPC v2`, bridge `protocol: 3`, capability grants `read` \| `write` \| `control` |
| Packaging & License | License | **source-available** (`PolyForm Perimeter 1.0.1`), never "open source" |
| Packaging & License | Release & shape | CalVer `YY.M.R`, `0` runtime deps (`@n-uf/debugsy`) / `ws`-only (`@n-uf/debugsy-mcp`), `"sideEffects": false`, `G2` decimal-byte gzip ceilings |

## Why these boundaries exist (load-bearing invariants)

1. **Zero runtime deps + lazy store init.** Keeping `L0/kernel` dependency-free and allocating the store on first call lets the package stay `"sideEffects": false` and tree-shake cleanly.
2. **React-free `L0/ui-dom`.** Keeping `<debugsy-host>`, stylesheets, and the headless `agent pill` (with `containEvents` isolation) out of React holds `mountHeadlessAgentPill` under the `1,650 B` gzip G2 ceiling.
3. **Pure `L1/inspect` + prod-collapsed `/react` stubs.** Keeping diff, query, budget, and health logic free of React and DOM allows Node and browser reuse while `react/inspect-in-dev.ts` collapses dev-only React helpers in production.
4. **`L3/panel` isolation + `--splitting` chunks for `CLS = 0`.** Blocking `/panel` from importing `/agent` or `/collectors` and splitting the shell, tray, and lazy `DebugsyPanelPlugin` chunks keeps first-paint geometry stable and within the shell/tray/lazy G2 budgets.
5. **Dual-copy canonicality + SSR isolation.** Sharing state via `Symbol.for("@n-uf/debugsy.store.v2")` (with `v2 <-> v3` compat flush) unifies multiple copies on a page, while `node.ts` gives each `AsyncLocalStorage` request scope its own store with shallow-snapshot-copied startup redactors.
6. **Fail-closed `Layer B` + `Layer A` egress defense.** Unset or unknown `NODE_ENV` always hides values, every `ext:*` event's top-level fields are scrubbed, and `bridge/egress.ts` redacts third-party namespace answers whole before they cross to an agent.
7. **`KILL` latches before teardown.** Writing `sessionStorage["debugsy:agent-killed"]` first guarantees that a crash, reload, or repeated `enableAgent()` cannot re-open agent access until `reconnect()` is called explicitly.
8. **Bounded ReDoS validation across L1 and L5.** `src/inspect/query.ts` enforces 256-char / 256-combination regex bounds (tested in `test/r20`), while `src/bridge/schema.ts` and `packages/debugsy-mcp/src/manifest.ts` share the identical 200-char / 1,024-way / no-lookaround validator (kept in lockstep by `test/r21`).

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

## Extensions

`src/kernel/extend.ts`, in `/core` and the root entry:

- `defineSlice` puts a named piece of state in the store, the same for every copy of
  an extension. Its `maxBytes` comes off the ring's.
- `addRedactor` adds key names, patterns and a `transform` to what is redacted.
  Nothing in the settings lifts them. On a server outside a request they become
  what every later request starts with.
- `emitCustomEvent` records an `ext:…` event, its fields snapshotted, and every field of
  its own scrubbed by the app's patterns, also one named like a word of debugsy's
  (`source`, `orderId`);
  `registerEventKind` gives a kind its `validate`, by which `parseTrace` reads it
  back from a file.
- `use(plugin)` runs `setup(kernel)` and keeps everything it added, to take it out
  again, the last first.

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

Event kinds: `log`, `span`, `render`, `error`, `store`, `mark`, and `ext:…`.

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

## Analysis

`src/inspect` reads snapshots, events and traces, and logs nothing. It is the same
in every build; `/react` keeps the functions it had before `/inspect` as stubs in
production (`react/inspect-in-dev.ts`).

- A window of a log says whether it is whole (`window.ts`): a missing mark, a
  reload, a `clear`, an eviction, a gap or a stopped log each make it incomplete,
  and no budget passes over it.
- `diffTraces`, `diffMarks` and `diffEventWindows` list only what differs, the
  biggest first, and the same two windows always give the same lists.
- A query's `/pattern/` can't be stopped once it runs, so one that could take
  exponential time never starts (`query.ts`): a repeated group that repeats or
  offers a choice inside, more than three repeats that may differ by over 16, or
  more than 256 ways through short repeats, optional parts and choices together.
  The bridge's schemas are held to the same kind of rule (`bridge/schema.ts`, with
  room for 1,024 ways), and `packages/debugsy-mcp/src/manifest.ts` repeats it.

## React

- Hooks do their work in effects, so they count commits. A render that React throws
  away is never seen, and Strict Mode's second run isn't counted.
- `inspectFiberComponent` and `discoverReactRoots` only read, and give up after
  2 ms.
- `installEarlyReactHook` puts a `__REACT_DEVTOOLS_GLOBAL_HOOK__` in place, or
  listens to the one that's there. React looks for it once, as `react-dom` loads.
- `inspect/deps-control.ts` keeps the settings and counts of `useWhyRendered` in
  the store. It runs no timer: start-up ends when the clock says so, the next time
  someone asks. A value's changes are counted by component and name, and rows that
  change together count once.
- `diff` and `explain` read stored `DebugValue`s only, never the app's values. What a
  copy can't prove equal (a function, a cut or hidden value) counts as `unknown`.
- `/collectors` can't import `/react`, so `installDebugsyCli` is handed
  `configureDeps` and `getDepsControl`.
- In production each hook and switch is a constant that does nothing, chosen by
  `process.env.NODE_ENV` so that a bundler can drop the rest.

## The panel

`mountPanel` appends one `<debugsy-host>` to `<body>`, with an open shadow root and
a React root of its own, built on the kit of `ui-dom` and `ui-react`. The page has
one panel, found by a symbol on `document`. `<DebugsyPanel />` renders nothing where
it stands: it only keeps the panel mounted.

- **A shell and plugins.** What loads with the page is the kit's shell, the panel's
  state and, in development, the agent's light and KILL. Everything else is a
  `DebugsyPanelPlugin` behind a dynamic import, debugsy's own (`panel/built-ins.ts`)
  as an app's: the tray, the full view with the stream, the value inspector, the
  groups views, diff and budgets, the React tools, the agent drawer, replay,
  settings and help, and the command palette. A chunk is fetched when its part first
  shows: replay with the first trace file, the palette with the first ⌘K. Each sets
  its stylesheet into the shadow root before its view renders, and has an error
  boundary with a retry, so a chunk that fails takes only its own place. A
  `SettingsSection` has a boundary of its own, and a `badge` or `active` that throws
  counts as none and off.
- **The first paint.** An open panel takes no room of the page's until the tray is
  here, and in development waits up to 400 ms more for the React tools, so that
  nothing in it moves later. A tray that can't be fetched leaves a line with Retry
  and Close, and with the light and KILL while an agent may look.
- **Another plugin under the same `id`.** Registered with another `load`, it takes the
  place of the first: its sheet, views, rows and formats go, and are fetched anew
  (`stale` in the panel's state). A list in the props never does that to itself, since
  one written inline has a new `load` at each render.
- **The palette** (⌘K or Ctrl+K) listens only while the focus is in the shadow
  root, stops the key there, and Esc gives the focus back.
- **Budgets.** With the `budgets` prop they are checked in idle time, at most every
  250 ms, never counting the point `system:budgets`; without it nothing runs.
- **The pill.** While mounted, the panel tells the bridge it shows the agent's
  state itself (`setHostOwner(true)`), and gives that back as it goes.
- **Crashes.** Once mounted, when the whole tree above `<DebugsyPanel />` goes,
  the panel is abandoned and not removed, so it can show errors recorded via
  `createReactErrorHandlers()` or `captureBoundaryError()`. (An initial-render
  throw before `<DebugsyPanel />` mounts never creates the panel unless
  `mountDebugsyPanel()` was called first.) The next one mounted takes it over.
- **Layers.** The host is a manual popover, in the browser's top layer.
- **Modals.** `inert` and `aria-hidden` that a dialog library puts on the host are
  taken off again, and focus and pointer events inside don't reach the page's own
  listeners.
- **Styles.** Constructed stylesheets in the shadow root. `--dbg-*` on the page
  overrides a theme's colours.
- **Its own renders** are left out of inspection and commit observers.
- **Modes.** `none`, `tray` and `full`. Between `tray` and `full` the tray never moves:
  the log slides out from behind it by a transform, so nothing is laid out again on the
  way.
- **Edges.** `edge` is `bottom`, `right`, `left` or `top` (`data-edge` on the chassis),
  from the reader's kept choice, else `defaultEdge`, else `right` for
  `defaultDock="right"`, else `bottom`. A move keeps the same elements, so what is open
  stays open. On `bottom` and `top` the tray is a row along the edge and the log has a
  height (`200`, `400`, `600`, max); on `right` and `left` the tray is a rail and the
  log has a width (`360`, `440`, `560`, max), and module points open as a popover.
- **Room.** While the panel or its tray is open, its size on its axis is on `<html>`:
  `--debugsy-panel-h` on `bottom` and `top`, `--debugsy-panel-w` on `right` and `left`,
  never both.
- `data-dock` on the host is the edge while the full panel shows, else `tray` or
  `hidden`. The chassis says the same.

### The log on screen

There is one of three logs on screen: the one held by *Pause*, else the snapshot
taken where the reader scrolled away, else the live one. The filters run on
whichever it is; the tray's two lines are always the live log's.

- The list makes only the rows in sight and keeps the first visible one in place by
  its `seq`.
- More than 72 px from the top the log freezes, and within it goes on again.
- A replayed `.debugsy.json` comes before the three: the views read it and nothing
  else does. The store is never written, and *Pause*, *Mark* and *Health* wait. The
  file is untrusted and bounded (10 MB, 20,000 events). An event that can't be read is
  left out and counted, and a file with none that can is refused.
- Fan-out (`inspect/fanout.ts`) groups render events whose `monoMs` is within 2 ms
  of the first, without warnings and mounts, and keeps groups of 3 or more
  components.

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

The **bridge** (`src/bridge`) is the page's one door:
`globalThis[Symbol.for("n-uf.page-agent.v1")]`, the same for every copy, made on
first use, never in production. `enable()` decides in one place whether agents may
look: a page, in development or test, on a loopback address or the one allowed
origin, in a tab where nobody has clicked KILL.

- **Namespaces.** A library registers tools under a name (`register`), and only its
  handle changes them. debugsy's nine are the namespace `debugsy`, taken by
  `/agent` through a way in of its own. Agents call `<namespace>_<tool>`.
- **One path for every call** (`kernel.ts`): permission, the tool's schema, a time
  limit and an abort signal, then `egress.ts`, which redacts and cuts the answer.
  Another library's answer is redacted whole. debugsy's log was redacted as it was
  logged, so only today's text rules run over it again; its own ids and words are
  left alone by their whole names, and nothing inside the app's values counts as
  one of them.
- **Schemas** (`schema.ts`) are a closed subset of JSON Schema. An `anyOf` form that
  only says `required` is checked against the properties of the object around it.
  The broker reads the same subset (`manifest.ts`); r21 holds the two together.
- **KILL** sets `sessionStorage["debugsy:agent-killed"]` first, then aborts the calls
  under way, calls each `onKill` and closes the line. Only `reconnect()` lifts it,
  so calling `enableAgent()` again doesn't.
- **The line** (`transport.ts`) goes to an address on this machine, the page's own
  origin or the allowed one. The first frame carries the credential, a nonce or the
  pairing code, and lists the namespaces (`protocol: 3`); `tools_changed` lists them
  again. An earlier broker reads past both and asks for debugsy's nine.
- **The pill** (`ui-dom/agent-pill.ts`) shows while agents may look, no host shows
  its own mark and the browser isn't under automation.
- `globalThis.__DEBUGSY_AGENT__` (`/agent`) is the page's kernel over debugsy's
  tools: `{ version: 2, permission, call, kill }`. `call` answers in one line of
  JSON and never rejects.
- **Control** (`agent/overrides.ts`) changes what debugsy looks at and nothing of
  the app's. An agent's changes are kept apart from the person's, aren't saved, and
  are undone by `kill` and `disableAgent`.
- **Answers** are at most 32 KB by default and 48 KB at most. `debugsy_overview`
  stays under 2 KB.

`debugsyVite({ agentBridge: true })` relays `/_debugsy/ws` to the broker and swaps
the page's nonce for the broker's, which no page sees.

The broker (`@n-uf/debugsy-mcp`) adds `debugsy_tabs`, lists each tab's tools, tells
MCP clients when they change, and checks every manifest a page sends.

## Size

Production bundles in bytes, minified and gzipped without React, as
`check-dist.mjs` limits them, and as they were when v3's layers came together:

| Bundle | Limit | Then |
| --- | --- | --- |
| `core`, every export | 5,000 | 4,931 |
| root: `defineModule` and `dsy` | 4,150 | 4,126 |
| root, every export | 7,350 | 7,317 |
| `react`, every export | 4,850 | 4,636 |
| `react`: the two render hooks and the profiler | 300 | 243 |
| `bridge`, every export | 150 | 112 |
| `ui-dom`: `mountHeadlessAgentPill` | 1,650 | 1,647 |
| `ui-dom`: `HOST_CSS` and `UI_CSS`, the CSS alone | 2,650 | 2,600 |
| one export of `collectors`, by itself | 4,600 (`breadcrumbsCollector`, `createBatchSink` 2,200; `installDebugsyCli` 5,200) | up to 4,506 (1,815, 2,065; 5,075) |
| `panel`, `agent` | 150 | 132, 94 |
| `panel-server` | must be `() => null` | 62 |
| `panel-live`: what loads with it (`--splitting`) | 15,000 | 14,990 |
| `panel-live`: that and what an open tray fetches | 31,000 | 29,676 |
| `panel-live`: its lazy chunks together | 60,000 | 58,244 |
| each `noop*` entry, unused | 100 (`noop-panel`, `noop-agent` with every export too) | 20 (100, 94) |

An open tray is what most readers pay for, so it has a limit of its own. With the
full log open too it was 49,077.

Some have a few bytes to spare, so a feature that isn't essential goes in another
entry or a lazy chunk.

## Rules for a change

1. Nothing runs on import, and there are no runtime dependencies.
2. Never call the app's code while reading its values: descriptors only.
3. Every string goes through the redactor before it's stored, and every value
   through `snapshot`.
4. An app callback runs inside `guard`, so a throw never reaches the app.
5. Anything that listens returns the call that stops it, and every collection has a
   bound.
6. A new export goes into the matching `noop` file too.
7. Import siblings by relative path, never by the package's name, and only downward.

## Tests

`test/r*` each hold one requirement: `r3` value hiding, `r4` secrets, `r7` the agent
RPC and relay, `r8` the panel's isolation, `r9` what production bundles leave out,
`r12` the panel and agent together, `r13` diffs, explanations, deps control,
highlight labels, health and the console commands, `r14` how the panel behaves,
`r15` its modes, the held log, copies, tags and the dependency strip, `r16` the
modules' panes, the views' bar, Help and the rail's actions, and docking to each
edge, `r17` the effect tracker, fan-out, hydration capture, trace replay and the
batch sink, `r18` the extension calls, `r19` the UI kit, `r20` `/inspect` and its
budgets, `r21` the bridge, `r22` the panel's plugins, `r23` what a review left to
do. `scripts/browser-smoke.mjs` and `scripts/agent-e2e.mjs` run real browsers and
processes. Run `pnpm --filter @n-uf/debugsy test`, `lint`, `check-types` and
`build`.
