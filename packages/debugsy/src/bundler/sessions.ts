/** Finds the brokers of `@n-uf/debugsy-mcp` running on this machine. That package writes these files, by the same rules. */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

export interface BrokerSession {
  readonly port: number;
  readonly browserNonce: string;
  readonly createdAt: number;
}

/** An empty or relative path would lead into the folder the server was started in: a project */
const absolute = (path: string | undefined): string | undefined => (path !== undefined && isAbsolute(path) ? path : undefined);

export function sessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  const own = absolute(env.DEBUGSY_CACHE_DIR);
  if (own) return own;
  const local = process.platform === "win32" ? absolute(env.LOCALAPPDATA) : undefined;
  // `homedir` is what `HOME` says, which may be no better; `userInfo` asks the system
  const cache = absolute(env.XDG_CACHE_HOME) ?? local ?? join(absolute(homedir()) ?? userInfo().homedir, ".cache");
  return join(cache, "debugsy", "sessions");
}

/**
 * This user's, and closed to all others. A link is neither a folder nor a file here: `lstat` doesn't follow it.
 * Windows has neither these owners nor these rights.
 */
function isPrivate(path: string, kind: "isDirectory" | "isFile"): boolean {
  const stat = lstatSync(path);
  return stat[kind]() && (process.platform === "win32" || (stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0));
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Null for a file others can read, which is no secret, and for one whose broker crashed: its port may be another's now */
function readSession(file: string): BrokerSession | null {
  if (!isPrivate(file, "isFile")) return null;
  const { pid, port, browserNonce, createdAt } = JSON.parse(readFileSync(file, "utf8")) as BrokerSession & { pid: number };
  if (![pid, port, createdAt].every(Number.isInteger) || typeof browserNonce !== "string") return null;
  // `kill` takes 0 and less for groups of processes
  return pid > 0 && port >= 1 && port <= 65_535 && isAlive(pid) ? { port, browserNonce, createdAt } : null;
}

/** The brokers running now, the oldest first: that one everybody agrees on */
export function readSessions(dir = sessionsDir()): BrokerSession[] {
  // Without a slash at the end, which would make `lstat` follow a link
  const folder = resolve(dir);
  let names: string[] = [];
  try {
    if (isPrivate(folder, "isDirectory")) names = readdirSync(folder).filter((name) => name.endsWith(".json"));
  } catch {
    // no broker has ever run
  }
  return names
    .flatMap((name): BrokerSession[] => {
      try {
        const session = readSession(join(folder, name));
        return session ? [session] : [];
      } catch {
        return []; // gone again, or not ours
      }
    })
    .sort((a, b) => a.createdAt - b.createdAt);
}
