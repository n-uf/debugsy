/** Finds the brokers of `@n-uf/debugsy-mcp` running on this machine. That package writes these files, by the same rules. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface BrokerSession {
  readonly port: number;
  readonly browserNonce: string;
  readonly createdAt: number;
}

export function sessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DEBUGSY_CACHE_DIR) return env.DEBUGSY_CACHE_DIR;
  const local = process.platform === "win32" ? env.LOCALAPPDATA : undefined;
  return join(env.XDG_CACHE_HOME ?? local ?? join(homedir(), ".cache"), "debugsy", "sessions");
}

/** The oldest first: that one everybody agrees on. A file others can read is no secret, and is left out. */
export function readSessions(dir = sessionsDir()): BrokerSession[] {
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".json"));
  } catch {
    // no broker has ever run
  }
  return names
    .flatMap((name): BrokerSession[] => {
      try {
        const file = join(dir, name);
        if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) return [];
        const { port, browserNonce, createdAt } = JSON.parse(readFileSync(file, "utf8")) as BrokerSession;
        return Number.isInteger(port) && typeof browserNonce === "string" ? [{ port, browserNonce, createdAt }] : [];
      } catch {
        return []; // gone again, or not ours
      }
    })
    .sort((a, b) => a.createdAt - b.createdAt);
}
