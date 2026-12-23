/** `debugsy`: the same questions as the MCP tools, for a shell. One line of JSON per answer; errors go to stderr. */
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs, type ParseArgsConfig } from "node:util";
import type { BrokerLink } from "../broker/link";
import { isRecord } from "../protocol";
import { readTrace, summarize } from "../trace";

export const HELP = `debugsy: asks a page that uses @n-uf/debugsy what it logged

  debugsy tabs                         the connected tabs, and the pairing code
  debugsy overview                     the page, its errors and its busiest components
  debugsy status                       points, watches, and how full the log is
  debugsy tail [--since <seq>]         the newest log lines, or those after a seq
          [--point <p>] [--level <l>] [--text <words>] [--limit <n>]
  debugsy watch [the same filters]     prints new log lines as they come, until Ctrl-C
  debugsy why [component]              why it rendered; without a name, what renders most
  debugsy diff --since <seq|mark>      what happened since
  debugsy mark <label>                 puts a mark in the log
  debugsy control [--enable <p>] [--disable <p>] [--watch <component>] [--unwatch <component>]
          [--ttl <ms>] [--highlight | --no-highlight] [--clear]
  debugsy call <tool> [json]           any debugsy_* tool, with its parameters as JSON
  debugsy inspect-trace <file>         sums up a .debugsy.json file; needs no page
  debugsy serve                        runs the broker, where no MCP server does

  --tab <id>   the tab to ask, by its tabId; default: the one in use last
`;

export interface CliContext {
  readonly link: BrokerLink;
  /** Prints one line */
  print(line: string): void;
  fail(line: string): void;
  /** Ends `watch` and `serve` */
  readonly signal: AbortSignal;
}

const OPTIONS = {
  tab: { type: "string" },
  since: { type: "string" },
  point: { type: "string", multiple: true },
  level: { type: "string", multiple: true },
  text: { type: "string" },
  limit: { type: "string" },
  enable: { type: "string", multiple: true },
  disable: { type: "string", multiple: true },
  watch: { type: "string", multiple: true },
  unwatch: { type: "string", multiple: true },
  ttl: { type: "string" },
  highlight: { type: "boolean" },
  clear: { type: "boolean" },
} as const satisfies ParseArgsConfig["options"];

const wholeOf = (name: string, value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) throw new Error(`--${name} must be a whole number`);
  return Number(value);
};
/** A seq, or a mark's id as it is */
const positionOf = (value: string | undefined): number | string | undefined =>
  value !== undefined && /^\d+$/.test(value) ? Number(value) : value;

/** Returns the exit code */
export async function runCli(args: readonly string[], context: CliContext): Promise<number> {
  const { link, print, fail, signal } = context;
  try {
    const { values, positionals } = parseArgs({ args: [...args], options: OPTIONS, allowPositionals: true, allowNegative: true });
    const [command, ...rest] = positionals;
    const most = ["why", "mark", "inspect-trace"].includes(command!) ? 1 : command === "call" ? 2 : 0;
    if (rest.length > most) throw new Error(`Too many arguments. Quote one that holds spaces: ${rest.join(" ")}`);

    const ask = async (tool: string, params: object): Promise<Record<string, unknown>> => {
      const reply = await link.call(tool, { tabId: values.tab, ...params });
      if ("error" in reply) throw new Error(reply.error.message);
      return isRecord(reply.result) ? reply.result : {};
    };
    const show = async (tool: string, params: object = {}): Promise<number> => {
      print(JSON.stringify(await ask(tool, params)));
      return 0;
    };
    const filters = { points: values.point, levels: values.level, text: values.text };

    switch (command) {
      case undefined:
      case "help":
        print(HELP);
        return command ? 0 : 1;
      case "tabs":
      case "overview":
      case "status":
        return await show(`debugsy_${command}`);
      case "tail":
        return await show("debugsy_logs", { ...filters, sinceSeq: wholeOf("since", values.since), limit: wholeOf("limit", values.limit) });
      case "watch":
        await watch(ask, { filters, since: wholeOf("since", values.since), print, signal });
        return 0;
      case "why":
        return await show("debugsy_react", rest[0] ? { mode: "renders", component: rest[0] } : { mode: "hotspots" });
      case "diff":
        if (values.since === undefined) throw new Error("diff needs --since <seq|mark>");
        return await show("debugsy_diff", { since: positionOf(values.since) });
      case "mark":
        if (!rest[0]) throw new Error("mark needs a label");
        return await show("debugsy_mark", { label: rest[0] });
      case "control":
        return await show("debugsy_control", {
          enable: values.enable,
          disable: values.disable,
          watchComponents: values.watch,
          unwatchComponents: values.unwatch,
          ttlMs: wholeOf("ttl", values.ttl),
          highlight: values.highlight,
          clear: values.clear,
        });
      case "call": {
        if (!rest[0]) throw new Error("call needs a tool's name");
        const params: unknown = JSON.parse(rest[1] ?? "{}");
        if (!isRecord(params)) throw new Error("The parameters must be a JSON object");
        return await show(rest[0], params);
      }
      case "inspect-trace":
        if (!rest[0]) throw new Error("inspect-trace needs a file");
        print(JSON.stringify(summarize(readTrace(await readFile(rest[0], "utf8")))));
        return 0;
      case "serve": {
        await link.ready();
        await show("debugsy_tabs");
        await new Promise<void>((resolve) => (signal.aborted ? resolve() : signal.addEventListener("abort", () => resolve())));
        return 0;
      }
      default:
        throw new Error(`There is no command "${command}". See debugsy help`);
    }
  } catch (error) {
    fail(`debugsy: ${error instanceof Error ? error.message : "failed"}`);
    return 1;
  }
}

interface WatchOptions {
  readonly filters: object;
  readonly since: number | undefined;
  readonly signal: AbortSignal;
  print(line: string): void;
}

/** `watch` gives a tab that went away this many seconds to come back */
const MAX_FAILURES = 30;

/** One item per line. Between items it sits in `debugsy_wait`: the page answers when something is logged. */
async function watch(
  ask: (tool: string, params: object) => Promise<Record<string, unknown>>,
  { filters, since, signal, print }: WatchOptions,
): Promise<void> {
  let cursor: unknown = since;
  let bootEpoch: unknown;
  const stopped = new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null)));
  let failures = 0;
  const next = async (): Promise<void> => {
    const page = await ask("debugsy_logs", { ...filters, sinceSeq: cursor, bootEpoch });
    if (signal.aborted) return;
    // Without a cursor only what comes from now on is new
    const isNew = cursor !== undefined;
    if (isNew && Array.isArray(page.items)) for (const item of page.items) print(JSON.stringify(item));
    ({ nextSeq: cursor, bootEpoch } = page);
    failures = 0;
    if (isNew && page.truncated === true) return;
    await ask("debugsy_wait", { sinceSeq: cursor, bootEpoch, timeoutMs: 30_000 });
  };
  while (!signal.aborted) {
    try {
      await Promise.race([stopped, next()]);
    } catch (error) {
      // What fails as it is stopped is no error. What fails later the race has taken, and nobody hears of it.
      if (signal.aborted) return;
      // A reload takes the tab away for a moment. One that was never there is an error.
      if (bootEpoch === undefined || ++failures > MAX_FAILURES) throw error;
      await Promise.race([stopped, sleep(1000)]);
    }
  }
}
