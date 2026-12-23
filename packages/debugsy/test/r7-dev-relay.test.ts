// @vitest-environment node
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { type AddressInfo, connect, createServer, type Server } from "node:net";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addRelay, equal, readFirstFrame, RELAY_PATH, writeFrame } from "../src/bundler/relay";
import { readSessions, sessionsDir } from "../src/bundler/sessions";

const isWindows = process.platform === "win32";

let root: string;
let dir: string;
const cleanups: (() => unknown)[] = [];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "debugsy-relay-"));
  dir = join(root, "sessions");
  mkdirSync(dir, { mode: 0o700 });
});
afterEach(() => {
  for (const clean of cleanups.splice(0).reverse()) clean();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

const NONCE = "a".repeat(64);
const session = { pid: process.pid, port: 4000, browserNonce: "b".repeat(64), createdAt: 1 };
const write = (name: string, content: object, mode = 0o600, folder = dir): string => {
  const file = join(folder, name);
  writeFileSync(file, JSON.stringify(content), { mode });
  chmodSync(file, mode);
  return file;
};

function onPlatform(platform: NodeJS.Platform): void {
  const real = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...real, value: platform });
  cleanups.push(() => Object.defineProperty(process, "platform", real));
}

describe("R7: where the development server looks for brokers", () => {
  const usual = join(homedir(), ".cache", "debugsy", "sessions");

  it("is never the folder it was started in", () => {
    for (const env of [{}, { XDG_CACHE_HOME: "" }, { XDG_CACHE_HOME: "relative/dir" }, { DEBUGSY_CACHE_DIR: "" }, { DEBUGSY_CACHE_DIR: "./sessions" }]) {
      expect(sessionsDir(env as unknown as NodeJS.ProcessEnv), JSON.stringify(env)).toBe(usual);
    }
    expect(sessionsDir({ XDG_CACHE_HOME: root } as unknown as NodeJS.ProcessEnv)).toBe(join(root, "debugsy", "sessions"));
    expect(sessionsDir({ DEBUGSY_CACHE_DIR: dir, XDG_CACHE_HOME: "" } as unknown as NodeJS.ProcessEnv)).toBe(dir);
  });

  it.skipIf(isWindows)("nor where HOME leads, when that is no path", () => {
    for (const home of ["", "relative"]) {
      vi.stubEnv("HOME", home);
      expect(sessionsDir({} as NodeJS.ProcessEnv), home).toBe(join(userInfo().homedir, ".cache", "debugsy", "sessions"));
    }
  });

  it("nor is it on Windows", () => {
    onPlatform("win32");
    for (const env of [{ LOCALAPPDATA: "" }, { LOCALAPPDATA: "relative" }, { XDG_CACHE_HOME: "", LOCALAPPDATA: "" }]) {
      expect(sessionsDir(env as unknown as NodeJS.ProcessEnv), JSON.stringify(env)).toBe(usual);
    }
    expect(sessionsDir({ XDG_CACHE_HOME: "", LOCALAPPDATA: root } as unknown as NodeJS.ProcessEnv)).toBe(join(root, "debugsy", "sessions"));
  });
});

describe("R7: which brokers the development server believes in", () => {
  it("only ones that run, at a port there can be", () => {
    write("dead.json", { ...session, pid: 2 ** 30, createdAt: 0 });
    write("group.json", { ...session, pid: 0 });
    write("all.json", { ...session, pid: -1 });
    write("none.json", { ...session, pid: undefined });
    for (const port of [0, -1, 65_536, 1.5, "4000"]) write(`port${port}.json`, { ...session, port });
    expect(readSessions(dir)).toEqual([]);
    write("first.json", { ...session, port: 1 });
    write("last.json", { ...session, port: 65_535, createdAt: 2 });
    expect(readSessions(dir).map(({ port }) => port)).toEqual([1, 65_535]);
  });

  it.skipIf(isWindows)("no file that is a link, or that others can read", () => {
    const elsewhere = write("real.json", session, 0o600, root);
    symlinkSync(elsewhere, join(dir, "link.json"));
    write("group.json", session, 0o640);
    write("world.json", session, 0o604);
    expect(readSessions(dir)).toEqual([]);
    write("own.json", session);
    expect(readSessions(dir)).toHaveLength(1);
  });

  it.skipIf(isWindows)("no folder that is a link, or that others can read", () => {
    write("own.json", session);
    const link = join(root, "link");
    symlinkSync(dir, link);
    expect(readSessions(link)).toEqual([]);
    expect(readSessions(`${link}/`)).toEqual([]);
    for (const mode of [0o750, 0o705, 0o777]) {
      chmodSync(dir, mode);
      expect(readSessions(dir), mode.toString(8)).toEqual([]);
    }
    chmodSync(dir, 0o700);
    expect(readSessions(dir)).toHaveLength(1);
  });

  it.skipIf(isWindows)("nothing of another user", () => {
    write("own.json", session);
    const uid = process.getuid!();
    const asked = vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
    cleanups.push(() => asked.mockRestore());
    expect(readSessions(dir)).toEqual([]);
  });
});

describe("R7: the relay", () => {
  it("compares secrets by their bytes", () => {
    expect(equal(NONCE, NONCE)).toBe(true);
    // As many characters, and twice the bytes
    for (const given of ["é".repeat(64), "b".repeat(64), "a", "", undefined, [NONCE]]) expect(equal(given, NONCE)).toBe(false);
  });

  it("passes on a first frame that came along with the request", async () => {
    const listen = async (server: Server): Promise<number> => {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      cleanups.push(() => server.close());
      return (server.address() as AddressInfo).port;
    };
    let received = Buffer.alloc(0);
    const broker = createServer((socket) => {
      cleanups.push(() => socket.destroy());
      socket.on("data", (chunk: Buffer) => (received = Buffer.concat([received, chunk])));
    });
    const brokerPort = await listen(broker);
    const server = createHttpServer();
    addRelay(server, { nonce: NONCE, sessions: () => [{ ...session, port: brokerPort }] });
    const port = await listen(server);

    const heads: number[] = [];
    server.on("upgrade", (_request, _socket, head: Buffer) => heads.push(head.length));
    const hello = writeFrame(JSON.stringify({ type: "hello", tabId: "t", browserNonce: NONCE }));
    const page = connect(port, "127.0.0.1", () => {
      const lines = [
        `GET ${RELAY_PATH} HTTP/1.1`,
        `Host: localhost:${port}`,
        `Origin: http://localhost:${port}`,
        "Connection: Upgrade",
        "Upgrade: websocket",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version: 13",
      ];
      page.write(Buffer.concat([Buffer.from(`${lines.join("\r\n")}\r\n\r\n`), hello]));
    });
    cleanups.push(() => page.destroy());
    const frame = await vi.waitFor(() => {
      const found = readFirstFrame(received.subarray(received.indexOf("\r\n\r\n") + 4));
      expect(found).not.toBeNull();
      return found!;
    });
    expect(heads).toEqual([hello.length]);
    expect(JSON.parse(frame.text)).toEqual({ type: "hello", tabId: "t", browserNonce: session.browserNonce });
  });
});
