/**
 * `@n-uf/debugsy/bridge`: lets any library on the page answer coding agents, over the one connection, pairing code and
 * KILL that debugsy has, with or without debugsy itself. No React, and nothing of debugsy's log.
 * Development and test only, on this machine only; in a production bundle all of it is gone.
 */
import { pageAgentBridge, register } from "./src/bridge/kernel";

export type {
  AgentGrant,
  BridgeCallContext,
  BridgeError,
  BridgeErrorCode,
  BridgeNamespaceDef,
  BridgeNamespaceHandle,
  BridgeToolInfo,
  BridgeToolSpec,
  JsonSchema,
  PageAgentBridge,
  PageAgentOptions,
  PageAgentState,
  ToolTier,
} from "./src/bridge/types";

/**
 * Offers a library's tools to agents, as `<namespace>_<name>`. Throws `ERR_NAMESPACE_TAKEN` where another has the name:
 * only the handle changes it. Agents get nothing until the app lets them in, by `enableAgent` or `enable` of the bridge.
 */
export const registerAgentNamespace: typeof register =
  process.env.NODE_ENV === "production" ? () => ({ update() {}, unregister() {} }) : register;

/** The page's one bridge. Null on a server, and always in production */
export const getPageAgentBridge: typeof pageAgentBridge = process.env.NODE_ENV === "production" ? () => null : pageAgentBridge;
