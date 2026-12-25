# @n-uf/debugsy

Versions are calendar versions, `YY.M.R` (year, month of the release, counter
within the month), the same scheme as `@n-uf/hypr-tiling`.

## 27.1.0-next.1

A **prerelease published under the `next` dist-tag**:
`npm i @n-uf/debugsy@next` and `@n-uf/debugsy-mcp@next`. `@n-uf/debugsy`'s
`latest` stays on `26.12.1`, `@n-uf/debugsy-mcp`'s `latest` stays on its
`0.0.0-bootstrap` placeholder, and `debugsy.n-uf.com` stays on `26.12.1` until
the stable `27.1.0` release. The licence is unchanged: source-available under
PolyForm Perimeter 1.0.1.

### Added

- **6-tier strictly downward acyclic architecture (`L0`–`L5`)** with zero
  runtime dependencies on `@n-uf/debugsy`, `ws` only on `@n-uf/debugsy-mcp`, and
  `"sideEffects": false`:
  - New additive subpaths: `./core`, `./inspect`, `./bridge`, `./ui`,
    `./ui/dom`, and `./noop/{core,inspect,bridge,ui}` with bundler strip
    support.
- **Core extensibility (`./core`)**: `defineSlice`, `addRedactor`,
  `registerEventKind`, `emitCustomEvent` (with fail-closed `parseTrace`
  validation), `kernel.use()`, SSR startup redactor inheritance, and `v2 ↔ v3`
  dual-copy collector interop.
- **Framework-free inspection (`@n-uf/debugsy/inspect`)**: always-live
  `diffDebugValues`, `groupEvents`, `queryEvents`, `readHealthMetrics`,
  eviction-honest `diffTraces` / `diffMarks`, and storm-free
  `evaluateBudgets` / `assertBudget`.
- **Leaf-split `/collectors` & diagnostics**: `useEffectTracker`, `fanoutsIn`,
  `hydrationCollector`, and `createBatchSink`.
- **Zero-dep Shadow-DOM UI kit (`./ui/dom` and `./ui`)**: 8-seed `color-mix()`
  6-theme CSS (`2,600 B` gz), 4-edge docking, and headless `AGENT · PAIR · KILL`
  pill.
- **Plugin-based lazy panel shell (`DebugsyPanelPlugin`)**: lazy tabs with
  0-FOUC, shadow-scoped `⌘K` Command Palette, and `.debugsy.json` trace replay.
- **Neutral multi-namespace bridge (`@n-uf/debugsy/bridge`)**:
  `Symbol.for("n-uf.page-agent.v1")`, capability-locked prefixes, single-source
  Draft-2020-12 JSON Schemas, `read|write|control` grants, Layer-A egress
  redaction, and atomic cross-namespace `KILL`.
- **`@n-uf/debugsy-mcp` companion upgrades**: dynamic
  `notifications/tools/list_changed`, legacy `next.0` `hello` fallback, CLI
  `tools`, `inspect-trace --diff`, and `budgets` commands, and Playwright
  `diffMarks` / `assertBudgets` helpers.

### Changed

- **Breaking vs `27.1.0-next.0`**: `defaultLayout`, `DebugsyPanelLayout`, and
  the `Top`/`Side` layouts are replaced by `defaultEdge` and `DebugsyPanelEdge`;
  `/react`'s analysis functions (`diffDebugValues`, `analyzeChangeDelta`,
  `explainRender`, `configureDeps`, and the deps-control getters and
  subscribers) are now dev-only stubs in production — import them from
  `@n-uf/debugsy/inspect` for always-live production use.
- **Bundle size reductions**: prod-slimmed `/react` (`4,636 B` gz all / `243 B`
  hooks in production) and lazy `DebugsyPanelPlugin` static `--splitting` entry
  (`14,990 B` gz, −73% vs `27.1.0-next.0`, `CLS 0`).

### Fixed

- `27.1.0-next.0` follow-ups: real DevTools MCP JSON Schemas, `debugsy_react`
  empty hint, and the `system:react` README row.

## 27.1.0-next.0

A **prerelease of v2, published under the `next` dist-tag**:
`npm i @n-uf/debugsy@next`. `latest` stays on `26.12.1` until the stable
`27.1.0` and the switch of debugsy.n-uf.com, which still describes 26.12.1.

v2 is a rewrite with no v1 aliases, and no v1 log, setting or point name
carries over. The README lists every replacement under
[Migrating from v1](README.md#migrating-from-v1). The licence is the same:
source-available under PolyForm Perimeter 1.0.1.

### Added

- A new SDK: `defineModule` declares typed debug points and returns their
  handles, `dsy` logs and controls, `createDebugsy` makes a separate log (for a
  test), and `exposeConsole()` puts `dsy` on the page as `window.debugsy`.
- Entries by purpose, with no dependencies, no import cycles between them and
  `"sideEffects": false`: `/react`, `/panel`, `/panel/live`, `/collectors`,
  `/agent`, `/noop` and `/noop/*`, `/vite`, `/next`, `/webpack` and `/node`.
- `<DebugsyPanel />` from `/panel`, in a shadow root and a React root of its
  own, so it stays up when the app's tree crashes. It sits along the bottom
  edge in one of three modes, `none`, `tray` or `full`, and **Alt+Shift+D** steps
  through them. Opening or folding the full log counts no layout shift. In a
  production build `/panel` renders nothing; `/panel/live` is the panel in every
  build.
- In the panel:
  - Stream (a list or a timeline, newest line first), Renders and Errors views,
    with a filter (`point:auth:* level:warn,error -tag:noise`) and tags. Scroll
    away from the newest line and the view holds still while logging goes on.
  - In the tray, a click on a module switches all its points; holding it, or ↑
    or ↓, opens them as a capsule, a popover or a strip.
  - Two layouts: `Top` (the default), a bar above the log, and `Side`, a sidebar.
  - A Help view that explains the control you last used.
  - An action column beside the log, with Depth, Copy, Brief, Trace, Pause, Mark
    and Health and, in development, Pick and Highlight. Groups have *Copy for
    Agent*.
  - An `AGENT` light while a coding agent may look; **Kill** cuts it off.
- `useWhyRendered` from `/react` tells a changed value from one that was only
  made anew. It does nothing in a production build.
- Render analysis: `configureDeps` sets how much is logged, and `explainRender`,
  `diffDebugValues` and `analyzeChangeDelta` read a change.
- `/collectors` has breadcrumbs, long tasks, resource timing, `fetch` and store
  adapters, `captureHealthSnapshot` and, with `installDebugsyCli`, console
  commands.
- A companion package, `@n-uf/debugsy-mcp`, released with this one under the
  same version: a broker that listens on this machine only, an MCP server over
  stdio (nine tools that ask the page, and `debugsy_tabs`), a `debugsy` command
  line, a route for Next.js development servers, and a Playwright fixture that
  attaches the log of a failed test as `trace.debugsy.json`. Until the stable
  `27.1.0`, install or run it as `@n-uf/debugsy-mcp@next`: `latest` there is
  only a placeholder.

### Changed

- What looks like a secret, by its key or by a pattern, is redacted in every
  environment. Outside `development` and `test`, every other value you log
  becomes a label of its type and size, such as `‹object(3)›` or
  `‹string(12)›`: the data passed to `dsy.log` and the handles, and the changes
  `useWhyRendered` finds where it runs. Message text stays readable, with what
  looks like a secret scrubbed, so put data in the second argument.
- `/styles` is an empty file, kept for one more release so an old `@import`
  doesn't fail.

### Removed

- `<DebugsyLook />`, `useWhyDidYouUpdate`, `@n-uf/debugsy/core` and the rest of
  the v1 API, and the `superjson` and `react18-json-view` dependencies.

### Deprecated versions

- Versions of `@n-uf/debugsy` before 26.12.1 are deprecated on npm: there
  `useWhyDidYouUpdate` showed prop values in the console of a production page
  opened with `?debug=dependencies`. 26.12.1 fixed it, and v2 doesn't have that
  hook.

## 26.12.1

### Fixed

- In a production build the lines of `useWhyDidYouUpdate` no longer hold the
  values passed to it. Anyone could add `?debug=dependencies` to a live page's
  address and read the old and new values of changed props in the console. A
  value now shows as a type label (`‹string›`, `‹number›`, `‹object›`,
  `‹array of 2›`), in the console, the log and the panel. Prop names, verdicts
  and counts stay. Values show only when `NODE_ENV` is `"development"` or
  `"test"`: an unset or `"staging"` one hides them too. Development builds, the
  hook's return value and what you log with `dsy` are unchanged. 26.12.0 and
  earlier log the values.
- Code that reads `from`/`to` from `getLogs()` or a subscriber in a production
  build now gets a label string, not the value.

### Changed

- README: browser agents can read the log with agent access off; what a
  statically imported panel costs per bundler; Storybook.

## 26.12.0

### Added

- `useWhyDidYouUpdate` says when a changed value is equal to the old one by
  content. The line in the log says `same value`
  (`📦 [Card] items: object changed (#5), same value`) and so does the
  highlight's label (`Card ×7 · items (same value), onClick`). When every
  changed value is, one more line follows (tag `avoidable`):
  `♻️ [Card] Avoidable unless its own state or context changed: every changed
  value is equal by value`. It is never a verdict on the render, because
  debugsy sees only the values you pass in: pass state and context too, to
  have them named. Each key of the log entry's data has a `verdict`: `same`,
  `different` or `unknown`.
- A render where none of the passed values changed says so: the label reads
  `Card ×7 · own state, context or parent` and the log (tag `no-prop-change`)
  `🔁 [Card] Rendered with no passed value changed: own state, context or its
  parent`. At Normal only the first of a run is written; at Verbose and Debug
  every one, at most one line per `throttleMs`; at Quiet none. Only with the
  dependencies filter at "all".
- The panel has a Find field and a level control (All, Warnings, Errors). The
  text keeps the lines whose message, point name or tag contains it, ignoring
  case: plain text, no patterns, entry data not searched. Warnings keeps
  `warn`, `error` and `critical`; Errors keeps `error` and `critical`. Text,
  level, chosen tags and module apply together, and the list, counts and the
  copy of the shown lines follow them; "Copy all" still copies every entry.
  When they hide everything, the empty state offers Clear filters. Esc clears
  the text first, and an empty field lets Esc close the panel as before.
  Typing in the field is not heard by the panel's shortcuts or the app's, but
  ⌘/Ctrl+D and ⌘/Ctrl+K work from it as elsewhere.
- Captured React warnings and uncaught errors carry `ownerStack` in their
  data, the components that created the one concerned, where React gives one
  (development). A repeat of a warning keeps the first
  stack it got.
- `exposeToAgents(on)`, from the root and `/core` (experimental, off by
  default, development only): a coding agent connected through Chrome DevTools
  MCP, started with `--categoryExperimentalThirdParty=true`, can read the log
  with three read-only tools. `debugsy_why_rendered` returns the newest change
  records of a component, with a sentence for each; `debugsy_read_log` returns
  entries by point, level and text; `debugsy_status` says which points are
  on, how render tracking is set and whether warnings are captured. When a
  point is off, the answer says which one to turn on. No dependency, no server,
  no network: the page answers when the client asks. Tried with Chrome DevTools
  MCP 1.16.0.
- README: why a component rendered, keeping debugsy out of production,
  warnings from the first render, Find, Storybook (tried on 11.0.5), React
  Developer Tools and coding agents.

### Changed

- The data of the `Dependencies changed` line is now
  `{ component, renders, changes }`. Before, it was the per-key record itself
  (`{ [key]: { from, to, tracking } }`); that record is now under `changes`,
  and each key has a `verdict`. Code that reads this entry with `getLogs()`
  or `useDebugSubscription` must read `data.changes[key]`. The `no-prop-change`
  line has the same shape, with `changes` empty.
- The panel's count of renders with changes adds up the renders each line
  stands for.
- The Find field replaces the tag box. The box was a text area that selected
  tags by name (`surf, broad` and Enter); that is gone. The field narrows the
  offered tags too, chosen tags always stay, and tags are picked by their
  chips.
- `onFrequentChanges` of `useWhyDidYouUpdate` is called after a commit, never
  from the timer that writes held lines, and at most once per `throttleMs` for
  each instance. It no longer waits for a line to be written. The returned
  info (`changesCount` and the rest) follows every changed commit, not only the
  logged ones.

### Fixed

- The log no longer loses changes. `throttleMs` used to skip the comparison as
  well as the line, so a change within 100 ms of the last one was missing from
  the log or blamed on a later render. Every commit is now compared with the
  one right before it. Changes inside the window are held and written when it
  ends, even if the component doesn't render again, or at once when it
  unmounts. Held changes of one key are joined into one line, from the value
  before the first to the value after the last (`object changed (#5) in 3
  renders`); the line says `same value` only if every joined change was.
- A change counts when `Object.is` says so, as in React: `NaN` to `NaN` is
  not a change, `0` to `-0` is.
- The panel no longer renders when the component around it re-renders with the
  same props. Before, `<DebugsyLook />` rendered with its parent.
- A React warning could be missed when React DevTools appended its component
  stack to the console call as an `Error`. That the real extension does this
  wasn't seen (see Notes); the case was reproduced by emulation. The appended
  stack no longer changes the kind, names or grouping of a warning, and stays
  in `reactMessage`.

### Notes

- What "same value" compares: arrays, plain objects, `Date`, `Map`, `Set` and
  React elements, by content, up to 10 levels and 1,000 values per key. Key
  order doesn't count; `{ a: undefined }` and `{}` are different. Two
  different functions are always different, and no getter is run. Class
  instances, DOM nodes, typed arrays and the like are equal only if they are
  the same object. A value past the limits, or one not fully compared, is left
  unmarked. An object with more than 1,000 own keys is told apart by its key
  count or left unmarked, and that prop isn't compared again until the next
  baseline (the log or the label switched on again).
- Accepted limit: a tracked component that also subscribes to the log
  (`useDebugSubscription`) re-renders on its own lines. With values that change
  on every render, it keeps itself rendering, about once per `throttleMs`; at
  Verbose it does so even with stable values, because of the no-change line.
- Where it runs hasn't changed: `useWhyDidYouUpdate` logs wherever the
  `dependencies` point is on, production builds included, with the new lines
  too; with the point off it keeps and compares nothing. The labels, the
  highlight, `ownerStack`, warning capture and the agent tools are development
  only.
- A static import of the panel behind a development check still ships it: the
  package keeps its side effects. Measured on 26.12.0, in gzip level 9 of the
  client JavaScript over the same app without debugsy: the panel behind such a
  check adds 31 to 57 KB in Vite and Next.js (Turbopack and webpack); the hooks
  and `dsy` add 19 to 20 KB from `/core` and 37 to 52 KB from the root. A
  dynamic `import()` behind the check adds 0 bytes in Vite and Next.js with
  `await import()` in a Server Component, and an alias of the hooks to a stub
  about 70 bytes. The README has the snippets. The hooks grew since 26.11.7,
  when they added 17 to 18 KB from `/core` and 35 to 48 KB from the root.
- Beside React Developer Tools 8.0.0 (Chrome for Testing 159, React 19.3.1,
  headless, 44 pairs of runs with and without the extension): the panel,
  highlights and captured warnings work, and the console output is unchanged.
  The extension appended no component stack there. Not tested: its Components
  panel, React before 19.3.1, other versions of the extension, a real stack
  appended to a warning.
- `captureReactWarnings(true)` at module level in the entry file hears warnings
  from the first render; `<DebugsyLook captureReactWarnings />` starts
  listening after it.
- With `exposeToAgents(true)`, what an agent reads goes to its model: messages,
  logged data and the values passed to `useWhyDidYouUpdate`. Long values are
  cut and nothing is redacted, so don't log secrets on a page you expose. `exposeConsole(false)`
  doesn't switch it off; `exposeToAgents(false)` does.
- Tags `avoidable` and `no-prop-change` are registered on the `dependencies`
  point.

## 26.11.7

### Added

- Render highlight. `useRenderTracker(name, { highlight: true })` now
  returns `highlightRef` (a stable callback ref; the options form only).
  Put it on the component's element: each committed render flashes an
  outline there, labelled with the instance's render count, and, when
  `useWhyDidYouUpdate` with the same name found changes in that commit, the
  props that changed (`Card ×7 · onClick, items`). A Strict Mode mount
  counts once. The outlines are one fixed, click-through layer on
  `document.body`, plain DOM, drawn in one animation frame per batch (every
  rect read, then every box written); nothing runs when nothing rendered.
- `highlightRenders(on)`, from the root and `/core`, turns every highlight
  on or off; the panel's new Flash word does the same. On by default in
  development. The choice is saved and holds through HMR and for every copy
  of debugsy on the page.
- `captureReactWarnings(on)`, from the root and `/core`, and
  `<DebugsyLook captureReactWarnings />` (while the panel is mounted): React's
  "Cannot update a component while rendering a different component" (both
  names), "Too many re-renders" and "Maximum update depth exceeded" (thrown,
  and the `useEffect` variant React logs) go to a new built-in `react` point,
  in the system module, tagged by kind. Thrown ones carry the component's
  name from React's own report. Repeats of a kind with the same names raise
  a count on one entry instead of adding lines, and one error seen by two
  routes (the window and an error boundary's report) counts once.
- The `errors` point now listens: while capture is on it logs the page's
  uncaught errors (`window` `error`) and unhandled rejections, grouped the
  same way. React's own errors go to `react` only.

### Notes

- Both features are development only (the check `exposeConsole` uses): in a
  production build `highlightRef` does nothing, `highlightRenders` and
  `captureReactWarnings` do nothing, and no layer, wrapper or listener is
  made.
- Capture wraps `console.error` and `console.warn`. The original is always
  called first with the same arguments; nothing is swallowed. Capture
  installs once per page, so HMR and a second copy of debugsy don't wrap
  twice; `captureReactWarnings(false)` restores both methods and removes the
  listeners (if something wrapped the console since, debugsy's wrapper stays
  in its chain as a pass-through; if something puts the original back, the
  next `captureReactWarnings(true)` wraps it again). Only calls whose text
  names one of the three messages, or that pass an `Error`, are read, and no
  argument is serialised.
- Thrown errors are read from React's default `onUncaughtError` and
  `onCaughtError` reports. A root created with its own handlers doesn't
  report them, so they aren't captured there; the console warnings still
  are.
- Opting in turns the `react` and `errors` points on once; turning capture
  off and on again leaves a point you switched off alone. A repeat of a
  warning whose point is off isn't counted.
- The highlight's changed props are matched by component name: instances
  with the same name that render in the same frame share the list.

## 26.11.6

### Changed

- The `debugsy` console command (`window.debugsy`) is no longer on the page
  in production builds, nor where the bundler provides no
  `process.env.NODE_ENV`. Before, every page that loaded debugsy put it
  there, so a visitor of a live site could read its log with
  `debugsy.getLogs()` in the console. In development it's on as before.
  Logging, the hooks and the panel don't depend on it. This keeps the log
  out of casual reach, not out of reach: the log is in the page's memory and
  under the shared `Symbol.for("@n-uf/debugsy")` key, so don't log secrets in
  production.
- The global's type is now `DebugsySpaceWithCLI | undefined`: code that calls
  `window.debugsy` directly needs a check, or use `dsy` / `getDebugsy()`.

### Added

- `exposeConsole(on)`, from the root and `/core`, puts the console command on
  the page or takes it off: for example on once an app's own debug gate lets
  someone in. The choice holds through HMR and for every copy of debugsy on
  the page.
- The page's debug space now lives under `Symbol.for("@n-uf/debugsy")`, so
  two copies of debugsy (both entries, a duplicate in another bundle) still
  share it, as they shared `globalThis.debugsy` before.

## 26.11.5

- `getLogs()` returns the log as it is now. Repeated reads within a frame
  (16 ms) still share one copy, but after a clear or a new line the next
  read copies again. Before, a read within 16 ms of the last one returned
  the old copy: a subscriber that re-rendered right after `clearLogs()`
  could still see the cleared lines, and a new line could be missing for
  a frame.

## 26.11.4

- New entry `@n-uf/debugsy/core`: logging without the panel. It has `dsy`,
  the module registry, `useDebugsy`, `useRenderTracker`,
  `useWhyDidYouUpdate` and the object-depth helpers: everything the root
  exports except `DebugsyLook`, `ModuleNav` and the theme type. Code that
  only logs imports it and never loads the panel or its UI kit. The root's
  API is unchanged, and both entries share one state, so a panel loaded
  from the root shows what was logged through the core.
- Quiet logs less than Normal. It keeps only warnings: functions and
  objects that keep changing (`⚠️ FREQUENT`) and the render and remount
  warnings of `useRenderTracker`. It leaves out each render's
  "Dependencies changed" line and the function and object lines that
  aren't frequent. Frequent changes warn only after start-up, which ends
  after 5 seconds with no tracked change, so a loop that never pauses
  shows nothing at Quiet. With the Functions or Objects filter, Quiet
  logs no changes; the panel says so. Before, Quiet logged exactly what
  Normal logged. The `silent` level, which only code can set, now logs
  nothing.
- `debugsy.deps` has console commands: `on()`, `off()`, `quiet()`,
  `normal()`, `verbose()`, `all()`, `functionsOnly()`, `objectsOnly()`,
  `unstableOnly()` and `reset()` (back to normal and all). Each but
  `off()` turns dependency tracking on, and an open panel follows. Before,
  `debugsy.deps` had only a `reset()` that did nothing.
- `debugsy.emergency.activate()` stops all logging until `deactivate()`.
  Before, it only set a flag nothing read.
- `debugsy.help()` lists only commands that exist, and the commands' own
  console text no longer points at missing ones (`debugsy.status()`,
  `debugsy.deps.initAware()`).
- The advanced strip's level hints say what each level logs. Its Console
  group names the `debugsy.deps` commands for the current on/off, level
  and filter, in place of `debugsy.enable/disable("dependencies")` and
  `debugsy.status.deps()`.

## 26.11.3

- The advanced dependency view (the tray's ADV) is a full-width strip above
  the tray instead of a column under the Deps words. Level and Changes are
  direct choices, each with a line on what it logs. Logged counts the
  dependency logs by kind. Console names only commands that exist:
  `debugsy.enable("dependencies")`, `debugsy.disable("dependencies")` and
  `debugsy.status.deps()`. It no longer names `surfaceDebug.deps.*`, which
  never existed in debugsy, and it drops the status lines that repeated the
  tray. The Deps word's tooltip names the same commands.
- Published to npmjs through trusted publishing (GitHub Actions OIDC): no
  stored token, provenance as before.

## 26.11.2

- First release on npmjs, public, with provenance: `npm i @n-uf/debugsy`
  needs no token and no `.npmrc`. Releases still go to GitHub Packages too.
- Install is `npm i @n-uf/debugsy` and mounting `<DebugsyLook />` from a
  client component. The package now ships one built ES module with type
  definitions and a `"use client"` directive, so Next.js needs no
  `transpilePackages` entry. `react18-json-view` is a dependency now, not a
  peer you install yourself.
- Works in Vite apps: reading `NEXT_PUBLIC_SURFACE_DEBUG` no longer assumes
  a `process` object in the browser. The JSON view also renders where Node
  loads `react18-json-view` itself (server rendering without a bundler,
  tests with external dependencies).
- The "Debugsy System initialized" console line only appears in
  development.
- HEALTH works: it prints a health report to the console, and logs it when
  the `health`, `performance` and `dependencies` points are on. It looked for
  a `surfaceDebug` global that no longer exists, and the snapshot itself
  read dependency settings from a field that had moved. Its runtime metrics
  now log to the built-in `health` point, not an unregistered one.
- The panel styles itself: no Tailwind, no stylesheet import, no
  `transpilePackages` entry for styles. Its CSS is a scoped `dbg-` stylesheet
  that `<DebugsyLook />` renders as a React 19 hoisted style, so it looks the
  same in a Tailwind app and in a plain one. `@n-uf/debugsy/styles` is now an
  empty file, kept so existing imports don't break; you can remove the import.
- A new look, from n-uf's kavun kit, in its dark theme: engraved monospace
  words instead of icon buttons, status lamps and LED segments, LED cyan for
  indicators and progress, caution pink for destructive and alert states,
  amber and red only for log levels. The panel no longer follows the host
  page's harbuz theme variables. An app can retune it by overriding the
  `--dbg-*` tokens on `.dbg-root`.
- The panel fits a phone-width window. Container queries follow the
  panel's width, not the viewport's. Below 720px the tray wraps into rows
  (point list, dependency words, readout) instead of cutting its words
  short; below 560px the sidebar moves under the logs; log rows drop their
  tags when the log list is under 440px wide. On a wider panel the tray
  stays one row; its readout takes a row of its own only when the words
  beside it would leave it under 240px (a module with many points), where
  it used to be squeezed. The height cap measures the tray, and the panel
  no longer grows past the viewport.
- The action rail shows COPY, PAUSE and HEALTH as words under a depth control;
  the tray's actions are EXPAND/COMPACT, CLEAR and CLOSE.
- `ModuleNav`'s `theme` prop takes a theme name (see below) for a
  `ModuleNav` used on its own; inside the panel it follows the panel. Any
  other value is ignored, so existing calls still compile.
- debugsy no longer depends on `@n-uf/harbuz`. The parts of the panel that
  came from it (terminal window, log rows, tray display, action toolbar,
  virtualized list and small hooks) are debugsy's own code. The tray display
  dropped harbuz's unused alert mode.
- Removed the unused dependencies `react-window`,
  `react-window-infinite-loader` and `@uidotdev/usehooks`, and the Tailwind
  helpers (`clsx`, `tailwind-merge`, `class-variance-authority`,
  `@radix-ui/react-slot`).
- Fixed: opening a module in the tray no longer logs React's "Cannot update a
  component while rendering a different component" error.
- Light mode and themes: `<DebugsyLook theme="light" />`. `theme` is
  `"dark"` (default, the look above), `"light"`, `"system"` (dark or light,
  following the OS's `prefers-color-scheme`), or one of three more light
  looks: `"surface"` (cool grey), `"paper"` (warm) and `"contrast"` (black
  on white). The `DebugsyTheme` type is exported. Every text colour, dim
  text included, keeps at least 4.5:1 on what it sits on, tinted rows and
  an accent's own wash (an active tag, a button) included; in the light
  themes that makes the accents darker than kavun's lamps. Five texts that
  were faded (point labels, the JSON view's item counts, placeholders,
  word counts, the DEPTH label) now use full colour, in dark too. The
  panel sets `color-scheme`, so its scrollbars and native controls follow
  its theme rather than the page's. Shadows are tokens now too (`--dbg-shadow`,
  `--dbg-shadow-compact`, `--dbg-recess`, `--dbg-well`), and the JSON view
  has its own (`--dbg-json-key`, `-number`, `-string`, `-literal`).
  `.dbg-root { --dbg-led: … }` still overrides a token in every theme;
  `.dbg-root[data-dbg-theme="light"] { … }` overrides it in one.

## 26.11.1

- `useRenderTracker(name, { … })` now counts renders and mounts. The options
  form left `trackRenders` and `trackMounts` undefined, so it counted nothing;
  both now default to `true`, as documented. Passing them is still fine.
- Remounts are counted per component name, so `mountThreshold` catches a
  component that keeps remounting (a changing `key`, a component re-created
  by its parent). The count used to live in the instance and started at 0
  on every remount. A remount is a new instance mounting within 5 seconds of
  an unmount of the same name, and the count starts again after 5 seconds
  without one (`DEPS_CONFIG_DEFAULTS.mountRateResetMs`). `mount.mountCount`
  now counts remounts: instances on screen together, Strict Mode's second
  mount and an `<Activity>` shown again don't add to it. Rows that other rows
  replace under one name (paging, filtering) do: name each row, or pass
  `trackMounts: false`.
- The default render threshold is 10 and comes from
  `DEPS_CONFIG_DEFAULTS.renderRateDefaultThreshold`, which said 3.
- In development, a log call to a point no module registered warns once in
  the console. Point keys are bare: `"session"`, not `"auth.session"`.
- The built-in Errors point is described as what it is, a point your app
  logs errors to; debugsy doesn't listen for uncaught errors.
- README: the example logs to a bare point key and gives `registerModule`
  the `description` fields it requires. The setup lists both packages for
  `transpilePackages` (`@n-uf/harbuz` ships TypeScript source too) and the
  Tailwind v4 stylesheet imports the panel needs.
- Tests: vitest, run in CI.

## 26.11.0

- First calendar-versioned release. Same code as 0.2.0.
- Licence: PolyForm Perimeter 1.0.1, as for hypr-tiling.

## 0.2.0

- New `@n-uf/debugsy/styles` entry: import it after `tailwindcss` so Tailwind
  v4 generates the classes debugsy's components use when the package is
  installed from the registry (node_modules is not scanned by default).

## 0.1.0

- Extracted from finfactory/pdf-n-uf (`packages/debugsy`) with its history.
- One entry point: everything public is exported from the package root.
