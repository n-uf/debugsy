<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/logo-light.svg">
    <img alt="debugsy by n-uf" src="docs/logo-light.svg" height="60">
  </picture>
</p>

# debugsy

> [!CAUTION]
> ## Not yet stable
>
> **debugsy is young and still changing. Its API, panel and log format are not final.**
>
> Version numbers are dates (YY.M.R), not semantic versions, so any release may break things, including
> the exports you call, the panel's controls and the shape of the events you read. Pin an exact version and read the
> [CHANGELOG](packages/debugsy/CHANGELOG.md) before you upgrade. If you need a stable React debugging tool, use
> [React Developer Tools](https://react.dev/learn/react-developer-tools) for components and renders.

In-process React debugging: typed debug points, spans, render tracking and
error capture in one bounded, redacted log. A person reads it in a panel inside
the app; a coding agent reads it over MCP.
Site: https://debugsy.n-uf.com

| Folder | What |
| --- | --- |
| [`packages/debugsy`](packages/debugsy/README.md) | `@n-uf/debugsy`, the library: core, analysis, React hooks, panel, UI kit, agent bridge and tools, and bundler plugins. No dependencies |
| [`packages/debugsy-mcp`](packages/debugsy-mcp/README.md) | `@n-uf/debugsy-mcp`, for coding agents: MCP server, `debugsy` command line, Playwright fixture and the local broker between them |
| `apps/web` | the showcase site (Next.js), debugsy.n-uf.com |
| `packages/eslint-config`, `packages/typescript-config` | internal shared configs |

Extracted from `finfactory/pdf-n-uf` (`packages/debugsy`, `apps/debugsy-app`)
with its history on 2026-11-02.

## Use it

```sh
npm i @n-uf/debugsy
```

No token, no `.npmrc`, no CSS import, no Tailwind and no bundler config. The
panel and the hooks need React 19; the core needs no React.

```tsx
// app/layout.tsx: a Server Component is fine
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

```ts
// debug.ts
import { defineModule } from "@n-uf/debugsy";

export const auth = defineModule("auth", {
  label: "Auth",
  points: {
    session: { label: "Session", description: "Session refresh and expiry" },
  },
});

auth.session.warn("expired", { ttlSeconds: 0 });
```

Press **Alt+Shift+D** (⌥⇧D on a Mac) to open the panel. A point of your own logs
nothing until it's on: its light in the panel, `?debug=auth:session` in the
address, or `dsy.enable("auth:*")`.

In a production build `<DebugsyPanel />` renders nothing and its code is dropped.

### What to import

| Entry | What it's for |
| --- | --- |
| `@n-uf/debugsy` | the core: `defineModule`, `dsy`, `createDebugsy`, collectors, traces |
| `@n-uf/debugsy/core` | `dsy`, module handles and the extension calls (`defineSlice`, `addRedactor`, `emitCustomEvent`, plugins) |
| `@n-uf/debugsy/inspect` | diffs of marks and traces, performance budgets, queries, groups, health; no React |
| `@n-uf/debugsy/react` | `useWhyRendered`, `useRenderTracker`, `<DebugsyProfiler>`, `createReactErrorHandlers`, `inspectFiberComponent` |
| `@n-uf/debugsy/panel` | `<DebugsyPanel />` and its plugins, development only |
| `@n-uf/debugsy/panel/live` | the same panel in every build |
| `@n-uf/debugsy/ui`, `/ui/dom` | a devtools UI kit, in React and without it |
| `@n-uf/debugsy/collectors` | breadcrumbs, long tasks, resource timing, `wrapFetch`, store adapters |
| `@n-uf/debugsy/bridge` | agent tools of any library on the page |
| `@n-uf/debugsy/agent` | `enableAgent`, `disableAgent` |
| `@n-uf/debugsy/vite`, `/next`, `/webpack` | bundler plugins |
| `@n-uf/debugsy/node` | `runWithDebugsyScope`, a log per server request |
| `@n-uf/debugsy/noop` and `/noop/*` | the same names with nothing behind them |
| `@n-uf/debugsy/styles` | deprecated and empty |

In a production bundle, gzipped and without React, `dsy` and `defineModule` are
about 4.1 KB, the whole root entry about 7.3 KB, `/panel` about 132 bytes (62 from
a Server Component) and `/agent` about 94 bytes. `/panel/live`, the panel in every
build, is about 15 KB with the page and 30 KB once its tray is open; each view is
fetched as it first opens.
More in [the package README](packages/debugsy/README.md).

The library is layered, and each layer imports only the ones below it: the store
and the DOM kit at the bottom; then extensions, analysis, the React kit and the
agent bridge; the hooks, collectors and server scope; the agent tools and the
panel; and the bundler plugins and stubs.
[The architecture](packages/debugsy/_agent/debugsy-architecture.md#layers) has the
picture.

## Let a coding agent read the log

```sh
claude mcp add debugsy -- npx -y @n-uf/debugsy-mcp
```

```ts
import { enableAgent } from "@n-uf/debugsy/agent";

enableAgent(); // read only; enableAgent({ mode: "control" }) lets it steer what is logged
```

In Vite add `debugsyVite({ agentBridge: true })`; for Next.js and others see
[the MCP package's README](packages/debugsy-mcp/README.md). Agent access is off
until the app calls `enableAgent()`, works in development and test only and on
this machine only. While an agent may look, the page shows an `AGENT` light and
a `KILL` button that cuts it off in that tab.

Other libraries on the page can offer the same agent their own tools
(`doodl_list_notes` and the like) with
[`@n-uf/debugsy/bridge`](packages/debugsy/README.md#tools-of-your-own-library),
under the same connection, permissions and KILL.

## What is never shown

- **Secrets, anywhere.** What a key's name or its own shape gives away as a
  password, token, key, cookie or authorization header is redacted as it is
  logged, in development too.
- **Values, outside development and test.** With any other `NODE_ENV`, staging
  and an unset one included, a value is stored as its type and size only, also
  the data you pass to `dsy.log`. Message text stays readable, with anything that looks like a secret
  redacted.

debugsy sends no telemetry. The library makes no network requests; with an agent
let in, the page talks to the broker on this machine.

## Migrating from v1

For apps on v1, up to 26.12.1. Versions before 26.12.1 are deprecated on npm.

| In v1 | In v2 |
| --- | --- |
| `<DebugsyLook />` | `<DebugsyPanel />` from `@n-uf/debugsy/panel` |
| `useWhyDidYouUpdate` | `useWhyRendered` from `@n-uf/debugsy/react`; it returns `void` |
| `@n-uf/debugsy/core` | the package root is the core. Today's `/core` is another thing: only `dsy`, handles and the extension calls |
| ⌘D (Ctrl+D) | Alt+Shift+D |
| `captureHealthSnapshot()` | `dsy.getSnapshot()` |
| The `UnifiedSurfaceDebug` type | `DebugsyGlobal` |
| The `dependencies` point | `perf:renders` |
| The `react` point | `system:react` |
| `superjson` and `react18-json-view` | dropped: no dependencies |
| A crash of the app took the panel with it | once mounted, the panel has its own root in `<debugsy-host>` and stays (add `createReactErrorHandlers()` to record the crash error) |

The rest, with modules, points and render tracking, is in
[the package README](packages/debugsy/README.md#migrating-from-v1).

## Develop

```sh
pnpm install              # everything comes from npmjs, no token
pnpm dev                  # the site on http://localhost:3004
pnpm turbo lint check-types build test
```

### Live editing from an app (HMR)

An app that uses `scripts/local-lib-links.mjs` (pdf-n-uf's web and admin) can
alias `@n-uf/debugsy` to this checkout's source,
so edits hot-reload in the app:

```sh
LOCAL_LIB_REPOS=/opt/projects/n-uf/debugsy pnpm --dir apps/web dev
```

## Versions and release

Calendar versions, `YY.M.R`, the same scheme as `@n-uf/hypr-tiling`. Both
packages carry the same version.

- `YY` the year, `M` the calendar month of the release (no leading zero),
  `R` a counter within that month that starts at 0.
- `pnpm release:next-version` prints the next version; `pnpm version:bump`
  writes it. Prefer them over a hand-typed version: `M` is always the release
  month, never "the last month + 1".
- A release PR bumps the version and adds an entry to
  `packages/debugsy/CHANGELOG.md`. Merging it to `main` publishes that version
  to npmjs (public, with provenance) and to GitHub Packages, and tags it
  `v<version>` (`.github/workflows/release.yml`); merges without a bump
  publish nothing. npmjs uses trusted publishing (no stored token): a
  package's Trusted Publisher on npmjs.com names this repo and `release.yml`.
- Never reuse a version number that was published and then removed; record it
  in `BURNED_VERSIONS` in `packages/debugsy/scripts/calendar-version-bump.mjs`.

Vercel deploys the site from `main` through its GitHub connection (root
`apps/web`).

## Licence

debugsy is source-available under PolyForm Perimeter 1.0.1
(`LicenseRef-PolyForm-Perimeter-1.0.1`), the same licence as hypr-tiling; see
[`LICENSE`](LICENSE).
