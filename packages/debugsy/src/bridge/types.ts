/** What a library says to let agents ask it things, and what it gets back. Types only. */

/** What a tool may do: look, change what its own library keeps, or change how the page is instrumented */
export type ToolTier = "read" | "write" | "control";
export type AgentGrant = "off" | ToolTier;

/**
 * The part of JSON Schema (draft 2020-12) that is understood here, and nothing outside it: a schema with any other
 * keyword, `$ref` among them, is refused. An object that doesn't say `additionalProperties` takes no others.
 */
export interface JsonSchema {
  readonly type?: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
  readonly title?: string;
  readonly description?: string;
  readonly default?: string | number | boolean | null;
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly items?: JsonSchema;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly enum?: readonly (string | number | boolean | null)[];
  readonly const?: string | number | boolean | null;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  /** Short and without nested repetition, since it runs on what an agent sends */
  readonly pattern?: string;
  readonly anyOf?: readonly JsonSchema[];
}

export interface BridgeCallContext {
  /** Aborted when the call's time is up, the agent is cut off or the namespace goes */
  readonly signal: AbortSignal;
  /** What the host lets agents do in this namespace, which may be more than the tool needs */
  readonly grantedTier: ToolTier;
  readonly namespace: string;
  /** The longest answer that will get through whole, in UTF-8 bytes of JSON */
  readonly maxBytes: number;
}

export interface BridgeToolSpec<TParams = Record<string, unknown>, TResult = unknown> {
  /** Without the namespace: agents call `list_notes` of `doodl` by the name `doodl_list_notes` */
  readonly name: string;
  /** At most 512 characters reach an agent; control and invisible ones are taken out */
  readonly description: string;
  /** Of an object. Calls that don't fit it never reach the handler. */
  readonly inputSchema: JsonSchema;
  /** Default `control`, the one that is granted least */
  readonly tier?: ToolTier;
  /** Default 32,768, at most 49,152. A caller may ask for less, or for more up to that, with `maxBytes`. */
  readonly maxBytes?: number;
  /** Default and at most 30,000 */
  readonly timeoutMs?: number;
  /**
   * What it returns is redacted and cut to size before an agent sees it. `{ error: { code, message } }` tells the agent
   * that it failed; of anything thrown, the agent hears only that something was.
   */
  handler(params: TParams, context: BridgeCallContext): TResult | Promise<TResult>;
}

export interface BridgeNamespaceDef {
  /** 2 to 24 lower-case letters and digits, the first a letter */
  readonly namespace: string;
  readonly version: string;
  /** What a human calls it */
  readonly label: string;
  readonly tools: readonly BridgeToolSpec[];
  /** The agent was cut off by a human. Calls under way have been aborted already. */
  onKill?(): void;
  /** The line to the broker went down */
  onDisconnect?(): void;
}

/** The only way to change or give up a namespace once it is taken */
export interface BridgeNamespaceHandle {
  /** For a hot reload: the new definition in place of the old one. Throws, and changes nothing, when it is no good. */
  update(def: Omit<BridgeNamespaceDef, "namespace">): void;
  unregister(): void;
}

export interface PageAgentOptions {
  /**
   * What agents may do in every namespace that `namespacePermissions` doesn't name. Default `read`; with
   * `namespacePermissions` given, no namespace but those.
   */
  readonly mode?: ToolTier;
  /** By namespace. Where two hosts on one page differ, the lower one counts. */
  readonly namespacePermissions?: Readonly<Record<string, AgentGrant>>;
  /** Both filled in by debugsy's bundler plugins in development */
  readonly bridgeUrl?: string;
  readonly pairingNonce?: string;
  /** One exact origin besides loopback; never a wildcard */
  readonly allowRemoteDevOrigin?: string;
  /** `AGENT · PAIR · KILL` where no host shows its own. Default true, unless a browser is driven by automation */
  readonly headlessPill?: boolean;
}

export interface BridgeToolInfo {
  /** As an agent calls it: `doodl_list_notes` */
  readonly name: string;
  readonly namespace: string;
  readonly description: string;
  readonly inputSchema: JsonSchema;
  readonly tier: ToolTier;
  /** Whether agents may call it now */
  readonly allowed: boolean;
}

export interface PageAgentState {
  /** Whether agents may ask anything at all */
  readonly active: boolean;
  /** A human has cut agents off in this tab */
  readonly killed: boolean;
  /** A broker on this machine has accepted the tab */
  readonly connected: boolean;
  /** `null`: the broker needs its code, by `submitPairingCode`. Otherwise the one last submitted, if any */
  readonly pairingCode?: string | null;
  /** Whether there is a broker to submit a code to */
  readonly canPair: boolean;
  /** Something on the page shows the agent's state and a KILL of its own */
  readonly hostOwned: boolean;
  readonly namespaces: readonly { readonly namespace: string; readonly label: string; readonly version: string; readonly permission: AgentGrant }[];
}

/** One for the page, whatever number of copies of this module it has: `globalThis[Symbol.for("n-uf.page-agent.v1")]` */
export interface PageAgentBridge {
  readonly version: 1;
  /** `registerAgentNamespace` */
  register(def: BridgeNamespaceDef): BridgeNamespaceHandle;
  /** Lets agents in, on this machine's addresses only. Returns the call that takes this permission back. */
  enable(options?: PageAgentOptions): () => void;
  listTools(): readonly BridgeToolInfo[];
  /** Answers in one line of JSON: the tool's result, or `{"error":{"code","message"}}`. Never rejects. */
  call(method: string, params?: unknown): Promise<string>;
  /** `true` from a host that shows the agent's state itself: the headless pill goes */
  setHostOwner(owned: boolean): void;
  /** Cuts agents off in every namespace, and keeps them out of this tab until a human reconnects */
  kill(): void;
  /** Lifts the kill latch. For a human's click only */
  reconnect(): void;
  submitPairingCode(code: string): void;
  getState(): PageAgentState;
  subscribe(listener: (state: PageAgentState) => void): () => void;
}

/** `code` of what `register` and `update` throw */
export type BridgeErrorCode =
  | "ERR_NAMESPACE_INVALID"
  | "ERR_NAMESPACE_RESERVED"
  | "ERR_NAMESPACE_TAKEN"
  | "ERR_NAMESPACE_GONE"
  | "ERR_MANIFEST_LIMIT"
  | "ERR_TOOL_INVALID"
  | "ERR_SCHEMA_INVALID";
export interface BridgeError extends Error {
  readonly code: BridgeErrorCode;
}
