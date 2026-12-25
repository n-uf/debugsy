import type { BridgeError, BridgeErrorCode } from "./types";

/** What an agent's call may fail with */
export const ERRORS = {
  invalidParams: -32602,
  unknownMethod: -32601,
  internal: -32603,
  /** The host hasn't granted this */
  forbidden: -32001,
  /** A human has cut the agent off */
  killed: -32003,
  timeout: -32004,
} as const;

/** Thrown inside a call, and what the agent is told */
export interface Refusal {
  readonly refused: { readonly code: number; readonly message: string };
}
export const refuse = (code: number, message: string): Refusal => ({ refused: { code, message } });

/** For the developer who registers something */
export const bridgeError = (code: BridgeErrorCode, message: string): BridgeError =>
  Object.assign(new Error(`${code}: ${message}`), { code });
