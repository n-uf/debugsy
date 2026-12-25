pnpm + turbo monorepo for the **source-available** (`PolyForm Perimeter 1.0.1`) debugging suite:

- `@n-uf/debugsy` (`packages/debugsy`): 0 runtime deps, `"sideEffects": false`.
- `@n-uf/debugsy-mcp` (`packages/debugsy-mcp`): `ws`-only, L5 MCP server, CLI, broker and Playwright
  fixture.
- `apps/web` (`debugsy.n-uf.com`): showcase and SEO content.
- Technical design authority: `packages/debugsy/_agent/debugsy-architecture.md`. Usage guides:
  `packages/debugsy/_agent/README.md`.

## Package & layer contract (L0–L5)

Strictly downward DAG — no layer knows of or imports one above it:

- `L0` (`src/kernel`, `src/ui-dom`) <- `L1` (`src/core-ext`, `src/inspect`, `src/bridge`,
  `src/ui-react`) <- `L2` (`src/react`, `src/collectors`, `node.ts`) <- `L3` (`src/agent`,
  `src/panel`) <- `L4` (`src/bundler`, `noop*.ts`) <- `L5` (`@n-uf/debugsy-mcp`, wire-protocol
  only, zero imports of `@n-uf/debugsy`).
- Expose only top-level package entries (`index.ts`, `core.ts`, `inspect.ts`, `react.ts`,
  `collectors.ts`, `panel.ts`, `panel-live.ts`, `panel-server.ts`, `ui.ts`, `ui-dom.ts`,
  `bridge.ts`, `agent.ts`, `node.ts`, `vite.ts`, `next.ts`, `webpack.ts`, `noop*.ts`); never add
  `./src/*` exports.
- Import siblings by relative path, never by package name. Every new export goes into its matching
  `noop*.ts` file too.
- Enforced mechanically by `packages/debugsy/eslint.config.js`,
  `packages/debugsy/scripts/check-dist.mjs` (incl. `GONE = ["src/core", "src/panel-ux"]` and
  decimal-byte G2 gzip ceilings), `packages/debugsy-mcp/scripts/check-dist.mjs`, and
  `packages/debugsy/test/r3`–`r23`.

## Canonical terms

Full definitions live in `packages/debugsy/_agent/debugsy-architecture.md`:

- **License & product wording**: always **source-available** (`PolyForm Perimeter 1.0.1`), never
  "open source".
- **Panel & UI**: `mode` (`none` | `tray` | `full`), `edge` (`bottom` | `right` | `left` | `top`
  via `defaultEdge`; legacy `defaultLayout` / `Top` / `Side` are retired), `tray` / vertical
  `rail`, `shell` + lazy `DebugsyPanelPlugin`, `<debugsy-host>` open Shadow DOM, headless
  `agent pill`, 8-seed `color-mix()` tokens.
- **Data & security**: `Layer A` (secret redaction in all envs; `ext:*` top-level fields scrubbed),
  `Layer B` (fail-closed value hiding outside `development`/`test`), `KILL`
  (`sessionStorage["debugsy:agent-killed"]` latch before teardown),
  `Symbol.for("@n-uf/debugsy.store.v2")`, `Symbol.for("n-uf.page-agent.v1")`, `DebugsyRPC v2`,
  bridge `protocol: 3`, capability grants (`read` | `write` | `control`).

## Versions, releases & site boundaries

- Calendar versions `YY.M.R` via `pnpm version:bump` + `packages/debugsy/CHANGELOG.md`; never
  hand-type or reuse a burned version. Never publish from a laptop: merging to `main` triggers
  `.github/workflows/release.yml` OIDC trusted publishing to npmjs + GitHub Packages mirror.
- CalVer dependency ranges use `>=` or exact pins, never `^`. Lockfiles resolve `@n-uf/*` from
  `https://registry.npmjs.org/` only; never point `publishConfig.registry` at GitHub Packages.
- Deploy only via the Vercel Git connection (root `apps/web`); never `vercel deploy`.
  `apps/web/vercel.json` gates deploys (`ignoreCommand` + `git.deploymentEnabled`) to `main`, `v2`,
  `promote/**`, `release/**`; PRs targeting `main` must use `release/**` or `promote/**` so the
  required `Vercel` check runs. Batch pushes to save Vercel Pro build minutes.
- Never edit SEO-owned site files (`apps/web/content/**`, `apps/web/app/home-meta.ts`,
  `apps/web/app/_data/home-faq.ts`, `apps/web/app/llms.txt/route.ts`, structured data) without SEO
  hub coordination.

## Where checks run

- Fast targeted local checks run serially (one heavy job at a time) via
  `~/.claude/bin/heavy.sh --short --label "<what>" --`: changed-package `lint`, `check-types`,
  `build`, or a single Vitest file.
- Full test suites, browser smoke, and agent E2E run on `$0` `free-only` `nuf` burst
  (`/opt/projects/.nuf/nuf`, `requires: { capabilities: ["free-only"] }`, sets in `nuf.yaml`:
  `quick`, `full`, `browser`, `agent-e2e`; `settings: "base"` for `main` sets, `"pinned"` on
  `v2`/feature branches).
- Never use `git stash` in shared checkouts; Git over HTTPS only; one logical change per commit.
