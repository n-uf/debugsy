/**
 * How a command line, an MCP server or a development server finds the broker and proves itself: a file only this
 * user can read, in the user's cache folder. Never in a project, where it could be committed.
 * `@n-uf/debugsy/vite` reads these files too, by the same rules.
 */
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, type Stats, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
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

/** An empty or relative path would lead into the folder the program was started in: a project */
const absolute = (path: string | undefined): string | undefined => (path !== undefined && isAbsolute(path) ? path : undefined);

export function sessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  const own = absolute(env.DEBUGSY_CACHE_DIR);
  if (own) return own;
  const local = process.platform === "win32" ? absolute(env.LOCALAPPDATA) : undefined;
  // `homedir` is what `HOME` says, which may be no better; `userInfo` asks the system
  const cache = absolute(env.XDG_CACHE_HOME) ?? local ?? join(absolute(homedir()) ?? userInfo().homedir, ".cache");
  return join(cache, "debugsy", "sessions");
}

/** Windows has neither these owners nor these rights */
const isOwn = ({ uid }: Stats): boolean => process.platform === "win32" || uid === process.getuid?.();

/** This user's, and closed to all others. A link is neither a folder nor a file here: `lstat` doesn't follow it. */
function isPrivate(path: string, kind: "isDirectory" | "isFile"): boolean {
  const stat = lstatSync(path);
  return stat[kind]() && isOwn(stat) && (process.platform === "win32" || (stat.mode & 0o077) === 0);
}

/** Written beside and moved into place, so that a reader never sees half of it */
export function writeSession(name: string, session: BrokerSession, dir = sessionsDir()): string {
  // Without a slash at the end, which would make `lstat` follow a link
  const folder = resolve(dir);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const stat = lstatSync(folder);
  // It may have been there already, with other rights
  if (stat.isDirectory() && isOwn(stat)) chmodSync(folder, 0o700);
  if (!isPrivate(folder, "isDirectory")) throw new Error(`${folder} must be a folder of your own that others can't read, and no link`);
  const file = join(folder, `${name}.json`);
  const next = join(folder, `${name}.tmp`);
  try {
    writeFileSync(next, JSON.stringify(session), { flag: "wx", mode: 0o600 });
    renameSync(next, file);
  } catch (error) {
    rmSync(next, { force: true });
    throw error;
  }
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
  if (!isPrivate(file, "isFile")) return null;
  const session: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(session)) return null;
  const { pid, port, browserNonce, agentToken, createdAt } = session;
  const whole = [pid, port, createdAt].every(Number.isInteger) && [browserNonce, agentToken].every((s) => typeof s === "string");
  // `kill` takes 0 and less for groups of processes
  const inRange = (pid as number) > 0 && (port as number) >= 1 && (port as number) <= 65_535;
  return whole && inRange ? (session as unknown as BrokerSession) : null;
}

/** The brokers running now, oldest first: that one everybody agrees on. Files of ones that crashed are removed. */
export function readSessions(dir = sessionsDir()): BrokerSession[] {
  const folder = resolve(dir);
  let names: string[] = [];
  try {
    if (isPrivate(folder, "isDirectory")) names = readdirSync(folder).filter((name) => name.endsWith(".json"));
  } catch {
    // none has ever run
  }
  const sessions: BrokerSession[] = [];
  for (const name of names) {
    const file = join(folder, name);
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
