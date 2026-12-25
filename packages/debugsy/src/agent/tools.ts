/**
 * debugsy's nine tools, said once: the page checks calls by these schemas, and Chrome DevTools MCP and the broker's
 * `hello` hand them on. `packages/debugsy-mcp/src/protocol.ts` offers the same nine before any page is there, plus the
 * broker's own `tabId`; r7 and r21 hold the two together.
 */
import { MAX_BYTES } from "../bridge/json";
import type { JsonSchema, ToolTier } from "../bridge/types";
import { LEVELS } from "../kernel/store";

export interface DebugsyTool {
  /** `overview` is `debugsy_overview` to an agent */
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
  readonly tier: ToolTier;
}

const text = (description: string): JsonSchema => ({ type: "string", description });
const flag = (description: string): JsonSchema => ({ type: "boolean", description });
const list = (description: string): JsonSchema => ({ type: "array", items: { type: "string" }, description });
const whole = (description: string, minimum = 0, maximum?: number): JsonSchema => ({
  type: "integer",
  minimum,
  ...(maximum !== undefined && { maximum }),
  description,
});
const oneOf = (values: readonly string[], description?: string): JsonSchema => ({
  type: "string",
  enum: values,
  ...(description !== undefined && { description }),
});
const seqOrMark = (description: string): JsonSchema => ({ anyOf: [{ type: "integer", minimum: 0 }, { type: "string" }], description });

const CURSORS =
  "Every nextSeq goes back in as sinceSeq. droppedCount says how many events after the cursor are gone; truncated means there is more: ask again.";

const tool = (
  name: string,
  description: string,
  properties: Readonly<Record<string, JsonSchema>>,
  required?: readonly string[],
  tier: ToolTier = "read",
): DebugsyTool => ({
  name,
  description,
  inputSchema: { type: "object", properties, ...(required && { required }), additionalProperties: false },
  tier,
});

function make(): readonly DebugsyTool[] {
  const maxBytes = whole("Longest answer in UTF-8 bytes. Default 32768.", 256, MAX_BYTES);
  const sinceSeq = whole("Only what came after this seq. Pass the nextSeq of the last answer.");
  const bootEpoch = text("The bootEpoch the cursor is from. After a reload the answer starts over and says cursorReset.");
  return [
    tool(
      "overview",
      "Start here. Under 2 KB: the page, its worst errors, the components that render most and in vain, slow commits, the points that log, and headSeq.",
      { maxBytes },
    ),
    tool("status", "Which debug points are on and off, running watches, how full the log is, and how much of React can be seen.", { maxBytes }),
    tool("logs", `The log, filtered; a run of the same line is one item with repeatCount. Without a cursor, the newest. ${CURSORS}`, {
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
      "errors",
      `Errors and React warnings, one item for each different one: count, component stack, owner stack and the user's last 5 actions. ${CURSORS}`,
      { sinceSeq, bootEpoch, limit: whole("Most items. Default 20.", 1, 200), maxBytes },
    ),
    tool(
      "react",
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
    // Writes to the log and still only reads the app: with `read` alone an agent marks, acts and asks for the diff
    tool(
      "mark",
      "Puts a mark in the log. Mark, act on the page, then debugsy_diff since the mark.",
      { label: text("What is about to happen."), data: { description: "Any JSON to keep with it." } },
      ["label"],
    ),
    tool(
      "diff",
      "What happened between two moments: errors (isNew: not in the log before), renders and why, store changes, failed and slowest spans, log counts.",
      { since: seqOrMark("A seq or a markId."), until: seqOrMark("A seq or a markId. Default: now."), maxBytes },
      ["since"],
    ),
    tool("wait", "Waits until something matching is logged, and returns it at once. No need to poll.", {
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
      timeoutMs: whole("Default 5000.", 0, 30_000),
      maxBytes,
    }),
    tool(
      "control",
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
      undefined,
      "control",
    ),
  ];
}

export const DEBUGSY_TOOLS: readonly DebugsyTool[] = /* @__PURE__ */ make();

/**
 * A question made to fit its schema where debugsy has always been lenient: a parameter that is `null` or unknown
 * doesn't count, a number is rounded down and kept within its limits, and one string stands for a list of it. Whatever
 * is wrong after that is for the schema to refuse.
 */
export function fitTo(schema: JsonSchema, value: unknown): unknown {
  const { type, properties, items, anyOf, minimum = -Infinity, maximum = Infinity } = schema;
  if (typeof value === "number") {
    const isWhole = type === "integer" || anyOf?.some((one) => one.type === "integer");
    const least = anyOf ? 0 : minimum;
    if (isWhole) return Math.min(maximum, Math.max(least, Math.floor(value)));
  }
  if (type === "array" && items) return (Array.isArray(value) ? value : [value]).map((item) => fitTo(items, item));
  if (type !== "object" || !properties || typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const kept = Object.entries(value).filter(
    // A parameter of any type may well be null
    ([name, item]) => Object.hasOwn(properties, name) && (item !== null || (!properties[name]!.type && !properties[name]!.anyOf)),
  );
  return Object.fromEntries(kept.map(([name, item]) => [name, fitTo(properties[name]!, item)]));
}
