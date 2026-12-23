/**
 * How a command line, an MCP server or a development server finds the broker and proves itself: a file only this
 * user can read, in the user's cache folder. Never in a project, where it could be committed.
 * `@n-uf/debugsy/vite` reads these files too, by the same rules.
 */
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isRecord } from "../protocol";

export interface BrokerSession {
  readonly pid: number;
  readonly port: number;
  readonly host: "127.0.0.1";
  /** What a page proves itself with */
  readonly browserNonce: string;
  /** What a program on this machine proves itself with; no page ever gets it */
  readonly agentToken: string;
  readonly pairingCode: string;
  /** Milliseconds since the epoch */
  readonly createdAt: number;
}

export function sessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DEBUGSY_CACHE_DIR) return env.DEBUGSY_CACHE_DIR;
  const local = process.platform === "win32" ? env.LOCALAPPDATA : undefined;
  return join(env.XDG_CACHE_HOME ?? local ?? join(homedir(), ".cache"), "debugsy", "sessions");
}

/** Written beside and moved into place, so that a reader never sees half of it */
export function writeSession(name: string, session: BrokerSession, dir = sessionsDir()): string {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // It may have been there already, with other rights
  chmodSync(dir, 0o700);
  const file = join(dir, `${name}.json`);
  const next = join(dir, `${name}.tmp`);
  writeFileSync(next, JSON.stringify(session), { mode: 0o600 });
  chmodSync(next, 0o600);
  renameSync(next, file);
  return file;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readSession(file: string): BrokerSession | null {
  // A file others can read is no secret
  if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) return null;
  const session: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(session)) return null;
  const { pid, port, browserNonce, agentToken, createdAt } = session;
  const whole = [pid, port, createdAt].every(Number.isInteger) && [browserNonce, agentToken].every((s) => typeof s === "string");
  return whole ? (session as unknown as BrokerSession) : null;
}

/** The brokers running now, oldest first: that one everybody agrees on. Files of ones that crashed are removed. */
export function readSessions(dir = sessionsDir()): BrokerSession[] {
  let names: string[] = [];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".json"));
  } catch {
    // none has ever run
  }
  const sessions: BrokerSession[] = [];
  for (const name of names) {
    const file = join(dir, name);
    try {
      const session = readSession(file);
      if (!session) continue;
      if (isAlive(session.pid)) sessions.push(session);
      else rmSync(file, { force: true });
    } catch {
      // gone again, or not a session
    }
  }
  return sessions.sort((a, b) => a.createdAt - b.createdAt || a.pid - b.pid);
}
