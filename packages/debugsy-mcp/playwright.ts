/** `@n-uf/debugsy-mcp/playwright`: `const test = base.extend<DebugsyFixtures>(debugsyFixtures)`. */
export {
  type BudgetOptions,
  type DebugsyFixtures,
  debugsyFixtures,
  type DebugsyPage,
  debugsyPage,
  type PageLike,
  type TestInfoLike,
} from "./src/playwright/fixture";
export type { BudgetReport, BudgetSpec, WindowDiff } from "./src/trace-diff";
