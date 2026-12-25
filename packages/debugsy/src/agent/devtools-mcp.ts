/**
 * Chrome DevTools MCP, started with `--categoryExperimentalThirdParty=true`, asks a page for its tools by a
 * `devtoolstooldiscovery` event with a `respondWith`. This answers with the same nine, over the same kernel.
 */
import { LEVELS } from "../core/store";
import { MAX_BYTES } from "./json";
import type { AgentKernel } from "./types";

const MAX_WAIT_MS = 30_000;

interface JsonSchema {
  readonly type: "object";
  readonly properties: Readonly<Record<string, object>>;
  readonly required?: readonly string[];
  readonly additionalProperties: false;
}

interface PageToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
}

function pageToolDefinitions(): readonly PageToolDefinition[] {
  const text = (description: string): object => ({ type: "string", description });
  const flag = (description: string): object => ({ type: "boolean", description });
  const list = (description: string): object => ({ type: "array", items: { type: "string" }, description });
  const whole = (description: string, minimum = 0, maximum?: number): object => ({
    type: "integer",
    minimum,
    ...(maximum !== undefined && { maximum }),
    description,
  });
  const oneOf = (values: readonly string[], description?: string): object => ({
    type: "string",
    enum: values,
    ...(description !== undefined && { description }),
  });
  const seqOrMark = (description: string): object => ({
    anyOf: [{ type: "integer", minimum: 0 }, { type: "string" }],
    description,
  });

  const maxBytes = whole("Longest answer in UTF-8 bytes. Default 32768.", 256, MAX_BYTES);
  const sinceSeq = whole("Only what came after this seq. Pass the nextSeq of the last answer.");
  const bootEpoch = text("The bootEpoch the cursor is from. After a reload the answer starts over and says cursorReset.");
  const CURSORS =
    "Every nextSeq goes back in as sinceSeq. droppedCount says how many events after the cursor are gone; truncated means there is more: ask again.";

  const tool = (
    name: string,
    description: string,
    properties: Record<string, object>,
    required?: readonly string[],
  ): PageToolDefinition => ({
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      ...(required !== undefined && { required }),
      additionalProperties: false,
    },
  });

  return [
    tool(
      "debugsy_overview",
      "Start here. Under 2 KB: the page, its worst errors, the components that render most and in vain, slow commits, the points that log, and headSeq.",
      { maxBytes },
    ),
    tool(
      "debugsy_status",
      "Which debug points are on and off, running watches, how full the log is, and how much of React can be seen.",
      { maxBytes },
    ),
    tool(
      "debugsy_logs",
      `The log, filtered; a run of the same line is one item with repeatCount. Without a cursor, the newest. ${CURSORS}`,
      {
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
      },
    ),
    tool(
      "debugsy_errors",
      `Errors and React warnings, one item for each different one: count, component stack, owner stack and the user's last 5 actions. ${CURSORS}`,
      { sinceSeq, bootEpoch, limit: whole("Most items. Default 20.", 1, 200), maxBytes },
    ),
    tool(
      "debugsy_react",
      "hotspots: components by commits and avoidable commits. renders: why each commit happened. tree: an outline of the components. inspect: one live component's props, hooks and contexts, redacted.",
      {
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
      { label: text("What is about to happen."), data: { description: "Any JSON to keep with it." } },
      ["label"],
    ),
    tool(
      "debugsy_diff",
      "What happened between two moments: errors (isNew: not in the log before), renders and why, store changes, failed and slowest spans, log counts.",
      {
        since: seqOrMark("A seq or a markId."),
        until: seqOrMark("A seq or a markId. Default: now."),
        maxBytes,
      },
      ["since"],
    ),
    tool("debugsy_wait", "Waits until something matching is logged, and returns it at once. No need to poll.", {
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
}

export function answerDevToolsMcp(kernel: AgentKernel, ended: AbortSignal): void {
  const tools = pageToolDefinitions().map((definition) => ({
    ...definition,
    execute: async (args?: unknown): Promise<unknown> => JSON.parse(await kernel.call(definition.name, args)),
  }));
  const group = { name: "debugsy", description: "The debug log, renders and errors of this React page, redacted.", tools };
  window.addEventListener(
    "devtoolstooldiscovery",
    (event) => {
      const { respondWith } = event as Event & { respondWith?: unknown };
      if (typeof respondWith !== "function") return;
      try {
        Reflect.apply(respondWith, event, [group]);
      } catch {
        // the client's affair, not the page's
      }
    },
    { signal: ended },
  );
}
