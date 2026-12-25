/**
 * What an agent can ask, and in which words. The page answers all of it but `debugsy_tabs`, which is the broker's.
 * These are debugsy's own tools, offered before any page is there. What other libraries on a page can be asked, the
 * page says itself: `./manifest`.
 */

/** No answer is longer, in UTF-8 bytes */
export const MAX_BYTES = 49_152;
export const MAX_WAIT_MS = 30_000;

export interface RpcError {
  readonly code: number;
  readonly message: string;
}
export type Reply = { readonly result: unknown } | { readonly error: RpcError };

export const ERRORS = {
  parse: -32700,
  invalidRequest: -32600,
  unknownMethod: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** The app doesn't grant agents this much */
  forbidden: -32001,
  /** Nobody to ask: no tab is connected, or it went away */
  noTab: -32002,
  timeout: -32004,
  /** There are tabs, but the one asked, or every one, is without that library */
  notMounted: -32005,
} as const;

export const failure = (code: number, message: string): Reply => ({ error: { code, message } });

export interface TabInfo {
  readonly tabId: string;
  /** New with every page load; a cursor is good for one */
  readonly bootEpoch: string;
  readonly url: string;
  readonly title: string;
  readonly focused: boolean;
  readonly errorCount: number;
  /** In debugsy's own log */
  readonly permission: string;
  /** The libraries on the page that answer agents, and what the app grants in each: `off`, `read`, `write` or `control` */
  readonly namespaces: readonly { readonly namespace: string; readonly label: string; readonly version: string; readonly permission: string }[];
  /** What of the page's list of tools was no good and left out */
  readonly problems?: readonly string[];
}

interface JsonSchema {
  readonly type: "object";
  readonly properties: Readonly<Record<string, object>>;
  readonly required?: readonly string[];
  readonly additionalProperties: boolean;
}

export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
}

const text = (description: string): object => ({ type: "string", description });
const flag = (description: string): object => ({ type: "boolean", description });
const list = (description: string): object => ({ type: "array", items: { type: "string" }, description });
const whole = (description: string, minimum = 0, maximum?: number): object => ({ type: "integer", minimum, maximum, description });
// What turns these schemas into a model's own often knows neither a list of types nor an enum without one
const oneOf = (values: readonly string[], description?: string): object => ({ type: "string", enum: values, description });
const seqOrMark = (description: string): object => ({ anyOf: [{ type: "integer", minimum: 0 }, { type: "string" }], description });

const tabId = text("The tab to ask, by its tabId or bootEpoch from debugsy_tabs. Default: the one in use last.");
const maxBytes = whole("Longest answer in UTF-8 bytes. Default 32768.", 256, MAX_BYTES);
const sinceSeq = whole("Only what came after this seq. Pass the nextSeq of the last answer.");
const bootEpoch = text("The bootEpoch the cursor is from. After a reload the answer starts over and says cursorReset.");

const LEVELS = ["debug", "info", "success", "warn", "error", "critical"];
const CURSORS =
  "Every nextSeq goes back in as sinceSeq. droppedCount says how many events after the cursor are gone; truncated means there is more: ask again.";

const tool = (name: string, description: string, properties: Record<string, object>, required?: string[]): ToolDefinition => ({
  name,
  description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
});

export const TOOLS: readonly ToolDefinition[] = [
  tool(
    "debugsy_tabs",
    "The browser tabs that can be asked. With none, it gives the pairing code a developer can enter in the debugsy panel's Agent drawer.",
    { maxBytes },
  ),
  tool(
    "debugsy_overview",
    "Start here. Under 2 KB: the page, its worst errors, the components that render most and in vain, slow commits, the points that log, and headSeq.",
    { tabId, maxBytes },
  ),
  tool("debugsy_status", "Which debug points are on and off, running watches, how full the log is, and how much of React can be seen.", {
    tabId,
    maxBytes,
  }),
  tool("debugsy_logs", `The log, filtered; a run of the same line is one item with repeatCount. Without a cursor, the newest. ${CURSORS}`, {
    tabId,
    sinceSeq,
    bootEpoch,
    fromMark: text("A markId: only what came after it."),
    toMark: text("A markId: nothing after it."),
    points: list("Points such as auth:session, or auth:* for a module."),
    levels: { type: "array", items: oneOf(LEVELS), description: "Exactly these levels." },
    tags: list("Any of these tags."),
    text: text("Words in the message or the data, in any case."),
    traceId: text("One trace."),
    spanId: text("One span and its direct children."),
    limit: whole("Most items. Default 100.", 1, 1000),
    raw: flag("Each event whole and by itself, values in debugsy's tagged form. For saving a trace."),
    maxBytes,
  }),
  tool(
    "debugsy_errors",
    `Errors and React warnings, one item for each different one: count, component stack, owner stack and the user's last 5 actions. ${CURSORS}`,
    { tabId, sinceSeq, bootEpoch, limit: whole("Most items. Default 20.", 1, 200), maxBytes },
  ),
  tool(
    "debugsy_react",
    "hotspots: components by commits and avoidable commits. renders: why each commit happened. tree: an outline of the components. inspect: one live component's props, hooks and contexts, redacted.",
    {
      tabId,
      mode: oneOf(["hotspots", "renders", "tree", "inspect"], "Default hotspots; inspect with a selector or target."),
      component: text("A component's name."),
      selector: text("A CSS selector: inspect the component that rendered that element."),
      target: oneOf(["picked"], "Inspect what the developer picked in the debugsy panel."),
      sinceSeq,
      bootEpoch,
      maxDepth: whole("How deep a tree or a value goes.", 1, 100),
      limit: whole("Most items of renders. Default 100.", 1, 1000),
      maxBytes,
    },
  ),
  tool(
    "debugsy_mark",
    "Puts a mark in the log. Mark, act on the page, then debugsy_diff since the mark.",
    { tabId, label: text("What is about to happen."), data: { description: "Any JSON to keep with it." } },
    ["label"],
  ),
  tool(
    "debugsy_diff",
    "What happened between two moments: errors (isNew: not in the log before), renders and why, store changes, failed and slowest spans, log counts.",
    {
      tabId,
      since: seqOrMark("A seq or a markId."),
      until: seqOrMark("A seq or a markId. Default: now."),
      maxBytes,
    },
    ["since"],
  ),
  tool("debugsy_wait", "Waits until something matching is logged, and returns it at once. No need to poll.", {
    tabId,
    sinceSeq: whole("Also count what came after this seq. Default: from now on."),
    bootEpoch,
    match: {
      type: "object",
      additionalProperties: false,
      description: "All of these must hold. Empty: anything.",
      properties: {
        kind: oneOf(["log", "span", "render", "error", "store", "mark"]),
        point: text("A point, or auth:*."),
        level: oneOf(LEVELS, "This level or a more severe one."),
        text: text("Words in the message or the data."),
        component: text("The component that rendered."),
      },
    },
    timeoutMs: whole("Default 5000.", 0, MAX_WAIT_MS),
    maxBytes,
  }),
  tool(
    "debugsy_control",
    'Changes what is logged, never the app. Only where the app calls enableAgent({ mode: "control" }). A developer can undo all of it with one click.',
    {
      tabId,
      enable: list("Points to turn on: auth:session, auth:* or *."),
      disable: list("Points to turn off."),
      watchComponents: list("Log why these components render, without changing their code. Ends after ttlMs."),
      unwatchComponents: list("Watches to end now."),
      highlight: flag("Flash an outline on components as they render."),
      clear: flag("Empty the log. Cursors stay good."),
      ttlMs: whole("How long a watch lasts. Default 60000.", 1000, 300_000),
      maxBytes,
    },
  ),
];

export const isTool = (name: unknown): name is string => TOOLS.some((known) => known.name === name);

/** The broker's list of all tools of all tabs, for programs: `{ since }` waits up to `timeoutMs` for another `revision` */
export const LIST_TOOLS = "broker_tools";

/** A tool as `broker_tools` lists it, its name and schema as an agent uses them */
export interface ListedTool extends ToolDefinition {
  readonly namespace: string;
  /** What the app has to grant for it: `read`, `write` or `control` */
  readonly tier: string;
  /** The tabs that have it */
  readonly tabs: readonly string[];
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
