import type { BrokerOptions } from "./broker/broker";

/** `DEBUGSY_PORT`: a fixed port, for a page that has to be told an address. `DEBUGSY_ALLOW_ORIGIN`: exact origins, by comma. */
export function optionsFromEnv(env: NodeJS.ProcessEnv = process.env): BrokerOptions {
  const port = Number(env.DEBUGSY_PORT ?? 0);
  return {
    port: Number.isInteger(port) && port > 0 && port < 65_536 ? port : 0,
    allowOrigins: env.DEBUGSY_ALLOW_ORIGIN?.split(",").map((origin) => origin.trim()).filter(Boolean),
  };
}

/** Runs `stop` once, on Ctrl-C or when the process is asked to end */
export function onSignals(stop: () => void): void {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, stop);
}
