/** What a library says it can do, checked before any agent hears of it: names, numbers, texts and schemas. */
import { bridgeError } from "./errors";
import { DEFAULT_BYTES, MAX_BYTES } from "./json";
import { cleanLine, cleanSchema } from "./schema";
import type { BridgeCallContext, BridgeNamespaceDef, BridgeToolSpec, JsonSchema, ToolTier } from "./types";

export const MAX_NAMESPACES = 16;
export const MAX_TOOLS = 32;
/** Characters of JSON, of all namespaces together: well under a frame of the broker's */
export const MAX_MANIFEST = 262_144;
export const MAX_CALL_MS = 30_000;

const NAMESPACE = /^[a-z][a-z0-9]{1,23}$/;
/** With the longest namespace before it, 64 characters: what agents allow a tool's name */
const TOOL = /^[a-z][a-z0-9_]{0,38}$/;
const RESERVED = ["bridge", "broker", "mcp", "system"];

export const TIERS = ["off", "read", "write", "control"] as const;

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
  readonly tier: ToolTier;
  /** Unless the caller asks for another size */
  readonly usualBytes: number;
  readonly maxBytes: number;
  readonly timeoutMs: number;
  handler(params: Record<string, unknown>, context: BridgeCallContext): unknown;
}

export interface Manifest {
  readonly version: string;
  readonly label: string;
  readonly tools: ReadonlyMap<string, Tool>;
}

export function checkNamespace(namespace: unknown): asserts namespace is string {
  if (typeof namespace !== "string" || !NAMESPACE.test(namespace)) {
    throw bridgeError("ERR_NAMESPACE_INVALID", "a namespace is 2 to 24 lower-case letters and digits, the first a letter");
  }
  if (RESERVED.includes(namespace)) throw bridgeError("ERR_NAMESPACE_RESERVED", `"${namespace}" is the bridge's own`);
}

/** A whole number from 1 to `max`, or `max` */
const upTo = (value: unknown, max: number): number =>
  typeof value === "number" && value >= 1 ? Math.min(max, Math.floor(value)) : max;

function toolOf(spec: BridgeToolSpec): Tool {
  const { name, description, inputSchema, tier, maxBytes, timeoutMs, handler } = spec;
  if (typeof name !== "string" || !TOOL.test(name)) {
    throw bridgeError("ERR_TOOL_INVALID", `"${cleanLine(name, 60)}": a tool's name is up to 39 lower-case letters, digits and _, the first a letter`);
  }
  if (typeof handler !== "function" || typeof description !== "string" || !cleanLine(description)) {
    throw bridgeError("ERR_TOOL_INVALID", `"${name}" needs a description and a handler`);
  }
  let schema: JsonSchema;
  try {
    schema = cleanSchema(inputSchema);
  } catch (error) {
    throw bridgeError("ERR_SCHEMA_INVALID", `"${name}": ${(error as Error).message}`);
  }
  const most = upTo(maxBytes, MAX_BYTES);
  return {
    name,
    description: cleanLine(description),
    inputSchema: schema,
    // Whatever isn't one of the two lower ones is the highest
    tier: tier === "read" || tier === "write" ? tier : "control",
    usualBytes: maxBytes === undefined ? DEFAULT_BYTES : most,
    maxBytes: most,
    timeoutMs: upTo(timeoutMs, MAX_CALL_MS),
    handler: (params, context) => handler.call(spec, params, context),
  };
}

/** Throws at what an agent must not see; texts that are too long are cut */
export function manifestOf({ version, label, tools }: Omit<BridgeNamespaceDef, "namespace">): Manifest {
  if (!Array.isArray(tools)) throw bridgeError("ERR_TOOL_INVALID", "tools must be a list");
  if (tools.length > MAX_TOOLS) throw bridgeError("ERR_MANIFEST_LIMIT", `at most ${MAX_TOOLS} tools in a namespace`);
  const byName = new Map<string, Tool>();
  for (const spec of tools as readonly BridgeToolSpec[]) {
    const tool = toolOf(spec);
    if (byName.has(tool.name)) throw bridgeError("ERR_TOOL_INVALID", `"${tool.name}" is there twice`);
    byName.set(tool.name, tool);
  }
  return { version: cleanLine(version ?? "", 32), label: cleanLine(label ?? "", 64), tools: byName };
}
