/**
 * The debugsy of the page under test, through the kernel `enableAgent()` puts on it: no broker and no port. The
 * types here are the parts of Playwright's that are used, so that this loads without it.
 */
import { writeFile } from "node:fs/promises";
import { isRecord } from "../protocol";
import { readTrace, type Trace } from "../trace";
import { type BudgetReport, type BudgetSpec, diffWindow, evaluateBudgets, seqOf, type Window, type WindowDiff } from "../trace-diff";

export interface PageLike {
  evaluate<R, A>(run: (argument: A) => R | Promise<R>, argument: A): Promise<R>;
}

export interface TestInfoLike {
  readonly status?: string;
  readonly expectedStatus?: string;
  outputPath(...segments: string[]): string;
  attach(name: string, options: { path: string; contentType: string }): Promise<void>;
}

export interface DebugsyPage {
  /** Whether the page has called `enableAgent()`, and nobody has cut agents off since */
  isAvailable(): Promise<boolean>;
  /** Any `debugsy_*` tool but `debugsy_tabs`. Rejects with the page's reason when it refuses. */
  call(tool: string, params?: object): Promise<Record<string, unknown>>;
  mark(label: string, data?: unknown): Promise<{ markId: string; seq: number }>;
  diff(since: number | string): Promise<Record<string, unknown>>;
  waitFor(match: object, options?: { timeoutMs?: number; sinceSeq?: number }): Promise<Record<string, unknown>>;
  /**
   * What happened between two marks. `incompleteWindow` says that some of it is gone from the log, by eviction, by
   * `clear()` or by a reload, and `reasons` say why: every count may then be too low.
   */
  diffMarks(fromMarkId: string, toMarkId: string): Promise<WindowDiff>;
  /**
   * Rejects, with each budget that is broken, when the log goes over one, or when it is incomplete and can't tell.
   * Counts from the page's load, or between marks.
   */
  assertBudgets(budgets: BudgetSpec, options?: BudgetOptions): Promise<BudgetReport>;
  /** The page's log as the text of a `.debugsy.json` file. Null when the page has none to give. */
  exportTrace(): Promise<string | null>;
}

export interface BudgetOptions {
  readonly fromMarkId?: string;
  readonly toMarkId?: string;
  /** Lets a log with a hole in it pass; the report still says so. Default false */
  readonly allowIncomplete?: boolean;
}

interface PageGlobals {
  __DEBUGSY_AGENT__?: { call(method: string, params: unknown): Promise<string> };
}

/** More pages than the largest log has, at one event each */
const MAX_PAGES = 5000;
const NO_AGENT = "No debugsy agent on this page: call enableAgent() from @n-uf/debugsy/agent in development or test";

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

export function debugsyPage(page: PageLike): DebugsyPage {
  /** Runs in the page, so it can use nothing from here */
  const ask = (method: string, params: object): Promise<string | null> =>
    page.evaluate(
      ({ method, params }) => (globalThis as PageGlobals).__DEBUGSY_AGENT__?.call(method, params) ?? null,
      { method, params: { ...params } },
    );

  const call: DebugsyPage["call"] = async (tool, params = {}) => {
    const text = await ask(tool, params);
    if (text === null) throw new Error(NO_AGENT);
    const answer: unknown = JSON.parse(text);
    if (!isRecord(answer)) throw new Error(`${tool}: not an answer`);
    if (isRecord(answer.error)) throw new Error(`${tool}: ${String(answer.error.message)}`);
    return answer;
  };

  const isAvailable = (): Promise<boolean> => page.evaluate(() => !!(globalThis as PageGlobals).__DEBUGSY_AGENT__, undefined);

  /** The page load each mark was made in: a reload counts from 1 again, and the same id would be another moment */
  const madeIn = new Map<string, string>();
  const windowOf = (from?: string, to?: string): Window => ({
    from: from === undefined ? undefined : seqOf(from),
    to: to === undefined ? undefined : seqOf(to),
    bootEpochs: [from, to].flatMap((mark) => madeIn.get(mark ?? "") ?? []),
  });
  const readLog = async (): Promise<Trace> => {
    const text = await debugsy.exportTrace();
    if (text === null) throw new Error(NO_AGENT);
    return readTrace(text);
  };

  const debugsy: DebugsyPage = {
    isAvailable,
    call,
    mark: async (label, data) => {
      const made = (await call("debugsy_mark", { label, data })) as { markId: string; seq: number; bootEpoch: string };
      madeIn.set(made.markId, made.bootEpoch);
      return made;
    },
    diff: (since) => call("debugsy_diff", { since }),
    waitFor: (match, options = {}) => call("debugsy_wait", { match, ...options }),
    diffMarks: async (fromMarkId, toMarkId) => diffWindow(await readLog(), windowOf(fromMarkId, toMarkId)),
    async assertBudgets(budgets, { fromMarkId, toMarkId, allowIncomplete } = {}) {
      const report = evaluateBudgets(await readLog(), budgets, { ...windowOf(fromMarkId, toMarkId), allowIncomplete });
      if (report.passed) return report;
      const broken = report.checks.filter(({ passed }) => !passed).map(({ budget, limit, actual }) => `${budget}: ${actual}, over ${limit}`);
      if (report.incompleteWindow) broken.push(`the log is incomplete (${report.reasons.join(", ")}), so its counts may be too low`);
      throw new Error(`Over budget\n- ${broken.join("\n- ")}`);
    },
    async exportTrace() {
      if (!(await isAvailable())) return null;
      const { ring, points, tabId, bootEpoch } = await call("debugsy_status");
      const { oldestSeq, evictedCount, clearedBeforeSeq } = isRecord(ring) ? ring : {};
      const { active, inactive } = isRecord(points) ? points : {};
      const events: unknown[] = [];
      let cursor = 0;
      for (let i = 0; i < MAX_PAGES; i++) {
        const { items, nextSeq, truncated } = await call("debugsy_logs", { raw: true, sinceSeq: cursor, bootEpoch, limit: 1000, maxBytes: 49_152 });
        if (Array.isArray(items)) events.push(...(items as unknown[]));
        const isDone = truncated !== true || typeof nextSeq !== "number" || nextSeq <= cursor;
        if (typeof nextSeq === "number") cursor = nextSeq;
        if (isDone) break;
      }
      const modules: Record<string, { label: string; points: Record<string, { label: string }> }> = {};
      for (const id of [...listOf(active), ...listOf(inactive)]) {
        const at = id.indexOf(":");
        const [module, point] = [id.slice(0, at), id.slice(at + 1)];
        (modules[module] ??= { label: module, points: {} }).points[point] = { label: point };
      }
      return JSON.stringify({
        schemaVersion: 2,
        bootEpoch,
        tabId,
        revision: 0,
        nextSeq: cursor + 1,
        oldestSeq,
        evictedCount,
        clearedBeforeSeq,
        droppedCount: evictedCount,
        modules,
        activation: { mode: "selective", patterns: listOf(active), excluded: [] },
        events,
      });
    },
  };
  return debugsy;
}

export interface DebugsyFixtures {
  debugsy: DebugsyPage;
}

/**
 * For `test.extend`. It is on for every test: one that doesn't end as expected gets the page's log attached, as
 * `trace.debugsy.json`. Read it with `debugsy inspect-trace`.
 */
export const debugsyFixtures: {
  debugsy: [
    (fixtures: { page: PageLike }, use: (debugsy: DebugsyPage) => Promise<void>, testInfo: TestInfoLike) => Promise<void>,
    { auto: true },
  ];
} = {
  debugsy: [
    // Playwright reads the names of the fixtures it needs from this very pattern
    async ({ page }, use, testInfo) => {
      const debugsy = debugsyPage(page);
      await use(debugsy);
      if (testInfo.status === testInfo.expectedStatus) return;
      // The test has failed already, for a reason that this mustn't hide: the page may be closed or have crashed
      const trace = await debugsy.exportTrace().catch(() => null);
      if (trace === null) return;
      const path = testInfo.outputPath("trace.debugsy.json");
      await writeFile(path, trace);
      await testInfo.attach("trace.debugsy.json", { path, contentType: "application/json" });
    },
    { auto: true },
  ],
};
