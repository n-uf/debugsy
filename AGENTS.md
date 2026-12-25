# Agent instructions for `n-uf/debugsy`

Read `CLAUDE.md` first and `packages/debugsy/_agent/debugsy-architecture.md` as the technical design
authority (`packages/debugsy/_agent/README.md` for usage guides).

- **Layer DAG (`L0`–`L5`, downward only)**: `L0` (`src/kernel`, `src/ui-dom`) <- `L1` (`src/core-ext`,
  `src/inspect`, `src/bridge`, `src/ui-react`) <- `L2` (`src/react`, `src/collectors`, `node.ts`) <-
  `L3` (`src/agent`, `src/panel`) <- `L4` (`src/bundler`, `noop*.ts`) <- `L5` (`@n-uf/debugsy-mcp`,
  wire-protocol only, zero `@n-uf/debugsy` imports). Enforced by `packages/debugsy/eslint.config.js`
  and both `scripts/check-dist.mjs`; import siblings relatively, expose only top-level entries, mirror
  new exports in `noop*.ts`.
- **Zero deps & wording**: `@n-uf/debugsy` has 0 runtime deps (`"sideEffects": false`);
  `@n-uf/debugsy-mcp` is `ws`-only. Product is **source-available** (`PolyForm Perimeter 1.0.1`),
  never "open source".
- **Check routing**: targeted local checks (`lint`, `check-types`, `build`, single Vitest file) run
  serially via `~/.claude/bin/heavy.sh --short --label "<what>" --`; full suites, browser smoke and
  agent E2E run on `$0` `free-only` `nuf` burst (`nuf.yaml` sets `quick`, `full`, `browser`,
  `agent-e2e`).
- **Release, SEO & git**: CalVer `YY.M.R` via `pnpm version:bump` + `CHANGELOG.md`; never publish
  locally or run `vercel deploy`; never edit SEO-owned files (`apps/web/content/**`, `home-meta.ts`,
  `home-faq.ts`, `llms.txt/route.ts`, structured data) without SEO hub coordination; never use
  `git stash`; Git over HTTPS only.
