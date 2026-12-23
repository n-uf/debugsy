import type { AgentStateSlice } from "../core/types";

export type AgentPermission = AgentStateSlice["permission"];

export interface AgentOptions {
  /** Default `read` */
  readonly mode?: Exclude<AgentPermission, "off">;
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

/** Also on the page as `globalThis.__DEBUGSY_AGENT__` */
export interface AgentKernel {
  readonly version: 2;
  readonly permission: AgentPermission;
  /** Answers in one line of JSON: the tool's result, or `{"error":{"code","message"}}`. Never rejects. */
  call(method: string, params?: unknown): Promise<string>;
  /** Cuts the agent off, undoes what it changed, and keeps it out of this tab until a human reconnects */
  kill(): void;
}
