import type { AgentGrant } from "../bridge/types";

export type AgentPermission = AgentGrant;

export interface AgentOptions {
  /** What agents may do in every namespace that `namespacePermissions` doesn't name. Default `read` */
  readonly mode?: Exclude<AgentPermission, "off">;
  /** For debugsy and other libraries on the page by name: `{ debugsy: "read", doodl: "write" }` */
  readonly namespacePermissions?: Readonly<Record<string, AgentPermission>>;
  /** Both filled in by the bundler plugins in development */
  readonly bridgeUrl?: string;
  readonly pairingNonce?: string;
  /** One exact origin besides loopback; never a wildcard */
  readonly allowRemoteDevOrigin?: string;
  /** Default false */
  readonly enableDevToolsMcpAdapter?: boolean;
  /** Default true, unless a browser is driven by automation */
  readonly headlessBadge?: boolean;
}

/** Also on the page as `globalThis.__DEBUGSY_AGENT__`: debugsy's own tools by themselves, whatever else is on the bridge */
export interface AgentKernel {
  readonly version: 2;
  /** In debugsy's log, which has nothing that `write` would add to `read` */
  readonly permission: AgentPermission;
  /** Answers in one line of JSON: the tool's result, or `{"error":{"code","message"}}`. Never rejects. */
  call(method: string, params?: unknown): Promise<string>;
  /** Cuts the agent off, undoes what it changed, and keeps it out of this tab until a human reconnects */
  kill(): void;
}
