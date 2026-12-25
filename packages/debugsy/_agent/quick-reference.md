# debugsy v2: quick reference

## Imports

```ts
import {
  addCollector, attachStore, computeChangeVerdict, configureDebugsy, createDebugsy, defineModule,
  dsy, exportTrace, exposeConsole, parseTrace, redactString, snapshotValue,
} from "@n-uf/debugsy";
import {
  analyzeChangeDelta, captureBoundaryError, captureReactWarnings, configureDeps, createReactErrorHandlers,
  DebugsyProfiler, diffDebugValues, discoverReactRoots, explainRender, fanoutsIn, getDepsControl, highlightRenders,
  inspectFiberComponent, installEarlyReactHook, isHighlightOn, resetDepsControl, subscribeDepsControl,
  subscribeHighlight, useDebugsy, useEffectTracker, useRenderTracker, useWhyRendered,
} from "@n-uf/debugsy/react";
import {
  breadcrumbsCollector, captureHealthSnapshot, createBatchSink, createDebugsyCli, hydrationCollector,
  installDebugsyCli, longTasksCollector, resourceTimingCollector, tanStackQueryAdapter, wrapFetch, zustandAdapter,
} from "@n-uf/debugsy/collectors";
import { DebugsyPanel, mountDebugsyPanel } from "@n-uf/debugsy/panel"; // or /panel/live, in every build
import { disableAgent, enableAgent, getAgentKernel } from "@n-uf/debugsy/agent";
import { runWithDebugsyScope } from "@n-uf/debugsy/node";
import { debugsyVite } from "@n-uf/debugsy/vite";
import { withDebugsyNext } from "@n-uf/debugsy/next";
import { debugsyWebpack } from "@n-uf/debugsy/webpack";
```

`/noop`, `/noop/react`, `/noop/panel`, `/noop/agent` and `/noop/collectors` have
the same names with nothing behind them. `/styles` is deprecated and empty.

## Log

```ts
const auth = defineModule("auth", {
  label: "Auth",
  points: { session: { label: "Session", tags: ["sso"] } },
});

auth.session.warn("expired", { ttlSeconds: 0 }, { tags: ["sso"] });
auth.session.lazy("debug", () => ({ message: "state", data: build() }));
auth.session.isEnabled();

const span = auth.session.span("renew");
span.annotate({ attempt: 1 });
span.end({ status: "ok", data: { renewed: true } });

await auth.session.trace("renew", async (span) => renew(span)); // ends by itself
dsy.log("auth:session", "info", "without a handle");
```

Levels: `debug`, `info`, `success`, `warn`, `error`, `critical`.

## Points

| Pattern | Reaches |
| --- | --- |
| `auth:session` | one point |
| `auth:*` or `auth` | every point of a module |
| `*` or `all` | everything |

`dsy.enable(pattern)`, `dsy.disable(pattern)`, `dsy.isEnabled(point)`. The longest
matching pattern decides.

| Built in | Starts |
| --- | --- |
| `system:errors`, `system:react`, `system:stores`, `system:marks`, `system:network` | on |
| `perf:renders`, `perf:profiler`, `perf:longtasks`, `perf:resources` | off |

Also: `?debug=auth:*,perf:renders` in the address (development and test), and
`NEXT_PUBLIC_DEBUGSY` or `VITE_DEBUGSY` (not in production).

## `dsy`

`log`, `mark`, `enable`, `disable`, `isEnabled`, `clear`, `setConsole`,
`emergencyStop`, `getSnapshot`, `subscribe`.

In the browser console, after the app has called `exposeConsole()`:

```js
debugsy.enable("perf:renders");
debugsy.getSnapshot().events.at(-1);
debugsy.setConsole(true);
debugsy.emergencyStop(true); // records nothing until emergencyStop(false)
```

## Renders

```tsx
useWhyRendered("Card", { ...props, open }, { churnThreshold: 8, windowMs: 2000, throttleMs: 100, onChurn });
const { highlightRef } = useRenderTracker("Card", {
  maxRendersInWindow: 20, maxMountsInWindow: 4, windowMs: 1000, highlight: true, onExcessive,
});
<DebugsyProfiler id="Table">…</DebugsyProfiler>
inspectFiberComponent("Card"); // { name, key, parents, props, hooks, contexts } or null

configureDeps({ level: "normal", filter: "all", allowedComponents: null, excludedComponents: [], initPhaseMs: 5000 });
explainRender(event); // a sentence for a render event
diffDebugValues(change.from, change.to); // { entries, summary: "+2 -1 ~3", truncated, unknown, hidden? }
analyzeChangeDelta(change); // { kind, delta: "+3 keys", sizeDelta?, complexityDelta?, impact }
```

Levels: `silent`, `quiet`, `normal`, `verbose`. Filters: `all`, `functions-only`,
`objects-only`, `unstable-only`, `loop-risks`. An event from which they left changes
out has the tag `filtered`: don't call such a render avoidable.

The numbers are the defaults. `useWhyRendered` returns `void`.

```tsx
useEffectTracker("Card", [filters, onDone], { depNames: ["filters", "onDone"], burstLimit: 10, burstWindowMs: 1000 });
```

Give it the effect's own list. Lines: `perf:renders`, kind `log`, tag `effect` (and
`recreated` where a dependency was only made anew); `warn` on a loop. Not commits.

Fan-out: 3 or more components within 2 ms. The *Renders* view says so;
`fanoutsIn(events)` from `/react` is the same grouping.

## Collectors that are asked for

```ts
const stop = hydrationCollector({ level: "error", onMismatch }); // before hydrateRoot; system:errors, tag hydration
const sink = createBatchSink({ url: "/api/logs" }); // or send(batch); neither: does nothing
// maxBatchSize 50, flushIntervalMs 5000, maxQueueSize 500 (oldest dropped), maxRetries 3,
// retryDelayMs 1000 doubling to maxRetryDelayMs 30000; flushes on pagehide and hidden
await sink.flush();
sink.dispose();
```

Verdicts: `value-changed`, `fn-recreated`, `equal-recreated`, `type-changed`,
`added`, `removed`.

## Panel

| Key | Does |
| --- | --- |
| Alt+Shift+D | steps through none, tray, full, tray |
| `/` | goes to the find field, with the focus in the panel |
| Esc | clears the find field, then closes the innermost open thing (module points, dependency settings, drawer, panel), with the focus in the panel |
| Drop a `.debugsy.json` on the panel | replay mode: Stream, Timeline, Renders and Errors show the file until *Exit replay* (also *Settings* → *Import trace*; 10 MB, 20,000 events) |
| Cmd/Ctrl+A | selects the rows |
| `c` on a row, or holding it down | copies it |
| Alt+click on a module or a point | leaves only that on; again puts the others back |
| Click on a module | switches all its points |
| Holding a module down, or ↑ ↓ on it | opens and closes its points |

Filter: `point:auth:*  level:warn,error  kind:render  tag:sso  trace:1a2b  -tag:noise  words  "two words"  /pattern/`

```tsx
<DebugsyPanel
  defaultMode="tray" // "none" (default), "tray" or "full"; or hold it with mode and onModeChange
  defaultEdge="bottom" // or "right", "left", "top"
  defaultHeight={400} // on the bottom and the top; defaultWidth={440} on the sides
  closeOnClickOutside={false}
  extraActions={[{ id: "query", label: "Query", title: "Toggle the query devtools", active: open, tone: "led", onClick: toggle }]}
/>
```

More props: `theme`, `onThemeChange`, `defaultModuleNav` (`capsule`, `popover`,
`strip`), `shortcut`, `cspNonce`,
`stayInteractiveOverModals`, `captureReactWarnings`, `enableAgent`. `defaultVisible`
is short for `defaultMode="full"`, or `"tray"` with `defaultDock="pill"`.

| Word | Does |
| --- | --- |
| Depth | how deep a copy goes: `str`, `1`, `3`, `5`, `10` or `all` |
| Copy | the newest 50 lines, then all of them |
| Brief, Trace | a summary for a coding agent; the whole log as a `.debugsy.json` file |
| Pause, Resume | holds the view still, as scrolling away from the newest line does |
| Mark, Health | a line to find your place by; a snapshot of the page, its counts in the line |
| Help | what the last used control does, and what it is doing now |
| Pick, Highlight | the component behind an element; render-flash outlines on components wired with `useRenderTracker(..., { highlight: true })` + `highlightRef`. In development and test |
| Clear | the log; with a held view, a second press drops that too |
| Tags | `Clr`/`All`, `AND`/`OR`, `Rst`, and a tag on a row |
| Deps, Adv | `perf:renders`, its level, its filter, what it logged and the console commands |

## Agent tools (DebugsyRPC v2)

| Tool | Main parameters |
| --- | --- |
| `debugsy_overview` | none |
| `debugsy_status` | none |
| `debugsy_logs` | `sinceSeq`, `points`, `levels`, `tags`, `text`, `traceId`, `spanId`, `fromMark`, `toMark`, `limit`, `raw` |
| `debugsy_errors` | `sinceSeq`, `limit` |
| `debugsy_react` | `mode`: `hotspots`, `renders`, `tree` or `inspect`; `component`, `selector`, `target: "picked"`, `maxDepth` |
| `debugsy_mark` | `label`, `data` |
| `debugsy_diff` | `since`, `until`: a seq or a mark's id |
| `debugsy_wait` | `match: { kind, point, level, text, component }`, `sinceSeq`, `timeoutMs` (5,000; at most 30,000) |
| `debugsy_control` | `enable`, `disable`, `watchComponents`, `unwatchComponents`, `ttlMs`, `highlight`, `clear`; needs `mode: "control"` |

The page answers these nine. The MCP server adds `debugsy_tabs`, which the broker
answers, and a `tabId` parameter. Every tool takes `maxBytes` (32,768; at most
49,152) except `debugsy_mark` over MCP.

| Error | Means |
| --- | --- |
| -32001 | control was asked for, and the app allows reading only |
| -32002 | no tab is connected |
| -32003 | a person has cut the agent off |
| -32004 | no answer in time |
| -32601, -32602 | no such tool, or bad parameters |

## Shell

```sh
debugsy tabs | overview | status
debugsy tail --since 120 --level error
debugsy watch --point 'auth:*'
debugsy why Card
debugsy mark "before saving"
debugsy diff --since mark-131
debugsy control --watch Card --ttl 60000
debugsy inspect-trace trace.debugsy.json
debugsy serve
```

## Build

```ts
debugsyVite({ prodMode: "strip", agentBridge: true });
withDebugsyNext(nextConfig, { prodMode: "strip" });
debugsyWebpack(config, { prodMode: "strip" });
```

`prodMode` is `"keep"` by default: the core stays, with values hidden. `"strip"`
puts `/noop` in its place. `agentBridge` is for Vite only.
