"use client";

/**
 * `@n-uf/debugsy/agent`. The types are final; the agent tools themselves aren't here yet, and until they are nothing
 * is ever handed to an agent.
 */
import type { AgentStateSlice } from "./src/core/types";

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

export interface AgentKernel {
  readonly permission: AgentPermission;
  /** Answers in one line of JSON */
  call(method: string, params?: unknown): Promise<string>;
  kill(): void;
}

/** Returns the call that turns it off again */
export const enableAgent = (_options?: AgentOptions): (() => void) => () => {};

export const disableAgent = (): void => {};

/** Null while no agent may look, and always in production */
export const getAgentKernel = (): AgentKernel | null => null;
