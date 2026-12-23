"use client";

/**
 * `@n-uf/debugsy/agent`: lets a coding agent read this page's debug log, and with `control` steer what is logged.
 * Development and test only, on this machine only; in a production bundle all of it is gone.
 *
 * It opens two ways in: `globalThis.__DEBUGSY_AGENT__` for a tool that can evaluate in the page (Playwright, a
 * preview pane), and a line to the `@n-uf/debugsy-mcp` broker when a bundler plugin or `bridgeUrl` says where it is.
 */
import { disable, enable, kernelOf } from "./src/agent/runtime";

export type { AgentKernel, AgentOptions, AgentPermission } from "./src/agent/types";

/** Returns the call that turns it off again */
export const enableAgent: typeof enable = process.env.NODE_ENV === "production" ? () => () => {} : enable;

/** Turns the agent's access off and undoes what it changed */
export const disableAgent: typeof disable = process.env.NODE_ENV === "production" ? () => {} : disable;

/** Null while no agent may look, and always in production */
export const getAgentKernel: typeof kernelOf = process.env.NODE_ENV === "production" ? () => null : kernelOf;
