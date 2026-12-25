import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDebugsy, redactString, snapshotValue } from "../index";
import type { DebugEvent } from "../src/kernel/types";
import { freshPage, NODE_ENVS, settled, withNodeEnv } from "./helpers";

beforeEach(() => freshPage());

const chars = (alphabet: string, min: number, max = min + 20): fc.Arbitrary<string> =>
  fc.array(fc.constantFrom(...alphabet), { minLength: min, maxLength: max }).map((c) => c.join(""));
const LOWER = "abcdefghijklmnopqrstuvwxyz";
const WORD = `${LOWER}${LOWER.toUpperCase()}0123456789`;
const body = chars(WORD, 16);

/** The whole secret, and the part of it that must not show */
const token: fc.Arbitrary<string> = fc.oneof(
  fc.tuple(body, body, body).map(([a, b, c]) => `eyJ${a}.eyJ${b}.${c}`),
  body.map((b) => `Bearer ${b}`),
  body.map((b) => `Basic ${b}==`),
  fc.tuple(fc.constantFrom("sk-", "sk-proj-", "sk_live_", "pk_live_", "ghp_", "github_pat_", "AKIA", "AIza", "xoxb-", "xoxp-"), body).map(([p, b]) => p + b),
  body.map((b) => `-----BEGIN RSA PRIVATE KEY-----\n${b}\n${b}\n-----END RSA PRIVATE KEY-----`),
);
/** What identifies it: any run of ten characters of its random part would do harm */
const cores = (secret: string): string[] => secret.match(/[A-Za-z0-9]{16,}/g) ?? [];

const KEYS = [
  ...["password", "passwd", "secret", "token", "apikey", "api_key", "authorization", "cookie", "set-cookie", "session"],
  ...["jwt", "bearer", "private_key", "credential", "cvv", "ssn", "access_key", "refresh_token", "client_secret"],
  ...["PASSWORD", "apiKey", "X-Api-Key", "accessToken", "userPassword", "Set-Cookie", "userSsn", "cardCVV", "sessionId", "privateKey"],
];

/** Hides a value somewhere in a graph, under innocent names */
const nest = (value: unknown, path: readonly number[]): unknown =>
  path.reduce<unknown>((inner, kind) => {
    if (kind === 0) return { deep: inner };
    if (kind === 1) return [1, inner];
    if (kind === 2) return new Map([["entry", inner]]);
    if (kind === 3) return new Set([inner]);
    return new Error("wrapped", { cause: inner });
  }, value);
const path = fc.array(fc.nat(4), { maxLength: 4 });

/** Sends a value and a text through everything that lets data out of debugsy */
async function outputs(value: unknown, text: string): Promise<string> {
  const debugsy = createDebugsy({ console: true });
  const seen: unknown[] = [];
  const spies = (["debug", "info", "warn", "error"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation((...args) => void seen.push(args)),
  );
  debugsy.addCollector({ id: "r4", onBatch: (events) => void seen.push(events) });
  let state: unknown = null;
  let notify = (): void => {};
  debugsy.attachStore({ name: text, getSnapshot: () => state, subscribe: (l) => ((notify = l), () => {}) });
  for (state of [{ field: value }, { [text]: value }, value]) notify();
  const { b } = debugsy.defineModule("a", { label: "A", points: { b: { label: "B" } } });
  b.info(text, value, { tags: [text], cause: value });
  b.error(text, new Error(text, { cause: value }));
  debugsy.log(`a:${text}`, "critical", text, { [text]: text });
  debugsy.mark(text, value);
  const span = b.span(text, value);
  span.annotate({ value, text });
  span.child(text).end({ data: value });
  span.end({ status: "error", data: value });
  await Promise.resolve();
  await Promise.resolve();
  spies.forEach((spy) => spy.mockRestore());
  seen.push(debugsy.getSnapshot(), debugsy.exportTrace(), snapshotValue(value), redactString(text));
  return JSON.stringify(seen);
}

describe("R4: no secret gets out, in development neither", () => {
  it.each(NODE_ENVS)("scrubs recognisable secrets from every string (NODE_ENV %s)", async (env) => {
    vi.stubEnv("NODE_ENV", env);
    await fc.assert(
      fc.asyncProperty(token, path, fc.string(), fc.string(), async (secret, at, before, after) => {
        const text = `${before} ${secret} ${after}`;
        const out = await outputs(nest({ note: text }, at), text);
        for (const core of cores(secret)) expect(out).not.toContain(core);
      }),
      { numRuns: 60 },
    );
    vi.unstubAllEnvs();
  });

  it.each(NODE_ENVS)("redacts whatever sits under a secret name (NODE_ENV %s)", async (env) => {
    vi.stubEnv("NODE_ENV", env);
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...KEYS), body, path, async (key, secret, at) => {
        const out = await outputs(nest({ [key]: secret, inside: { [key]: { nested: [secret] } } }, at), "plain");
        expect(out).not.toContain(secret);
        expect(await outputs(new Map([[key, secret]]), "plain")).not.toContain(secret);
        expect(await outputs({ [key]: secret }, "plain")).not.toContain(secret);
      }),
      { numRuns: 60 },
    );
    vi.unstubAllEnvs();
  });

  it("scrubs secrets that only a label gives away", () => {
    fc.assert(
      fc.property(
        body,
        fc.constantFrom<(s: string) => string>(
          (s) => `https://x.dev/cb?token=${s}&page=1`,
          (s) => `https://x.dev/cb?a=1&key=${s}`,
          (s) => `https://x.dev/f?sig=${s}#top`,
          (s) => `/cb?code=${s}`,
          (s) => `/cb#access_token=${s}&type=x`,
          (s) => `/f?X-Amz-Signature=${s}`,
          (s) => `password=${s}`,
          (s) => `password: ${s}`,
          (s) => JSON.stringify({ apiKey: `${s} ${s}` }),
          (s) => JSON.stringify(JSON.stringify({ secret: `${s} ${s}` })),
          (s) => `Cookie: a=${s}; b=${s}`,
          (s) => `Authorization: Digest ${s}, x=${s}`,
          (s) => `{'client_secret': '${s}'}`,
        ),
        (secret, make) => {
          expect(redactString(make(secret))).not.toContain(secret);
        },
      ),
    );
  });

  it("leaves ordinary text alone", () => {
    for (const text of [
      "task-list-container rendered 12 times",
      "className=wide",
      "GET /users/42?page=3&sort=name",
      "Bearer token missing",
      "monkey=1",
      "The keyboard has 104 keys",
    ]) {
      expect(redactString(text)).toBe(text);
    }
    const plain = { className: "a", monkey: 1, author: "b", keys: [1], classNames: {}, assignment: "c" };
    expect(JSON.stringify(snapshotValue(plain))).not.toContain("redacted");
  });

  it("takes more names and patterns, and lets a name off but never a pattern", () => {
    const debugsy = createDebugsy({
      redactKeys: ["home-address"],
      redactPatterns: [/\d{4}-\d{4}/, /inner/gy],
      redactAllowKeys: ["tokenCount", "session"],
    });
    debugsy.log("a:b", "info", "card 1234-5678 and 8765-4321, inner inner", {
      homeAddress: "Main St",
      tokenCount: 7,
      session: "sk-abcdefghijklmnop",
      token: "gone",
    });
    const [event] = debugsy.getSnapshot().events;
    expect(event!.message).toBe("card [REDACTED] and [REDACTED], [REDACTED] [REDACTED]");
    expect(event!.data).toMatchObject({
      entries: [
        ["homeAddress", { $t: "redacted", reason: "key" }],
        ["tokenCount", 7],
        ["session", "[REDACTED]"],
        ["token", { $t: "redacted", reason: "key" }],
      ],
    });
  });

  it("keeps ids whole whatever the app's patterns say", () => {
    const debugsy = createDebugsy({ redactPatterns: [/[0-9a-f]/g] });
    const span = debugsy.defineModule("a", { label: "A", points: { b: { label: "B" } } }).b.span("x");
    span.end();
    debugsy.log("auth:token:refresh", "info", "x");
    expect(debugsy.getSnapshot().events[1]!.point).toBe("auth:token:refresh");
    expect(debugsy.getSnapshot().events[0]).toMatchObject({ spanId: span.spanId, traceId: span.traceId, point: "a:b" });
  });

  it.each([/[0-9a-f]/g, /[0-9a-f]{4,}/i, /[a-z$]+/gi])("keeps its own words whole whatever the app's patterns say (%s)", async (pattern) => {
    const debugsy = createDebugsy({ redactPatterns: [pattern], console: true });
    const received: DebugEvent[] = [];
    debugsy.addCollector({ id: "r4", minLevel: "debug", onBatch: (events) => void received.push(...events) });
    const printed = (["debug", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));

    const levels = ["debug", "info", "success", "warn", "error", "critical"] as const;
    for (const level of levels) debugsy.log("a:b", level, "feed", new Uint8Array([1]));
    const { b } = debugsy.defineModule("a", { label: "A", points: { b: { label: "B" } } });
    b.span("feed").end({ status: "error", data: { password: "x" } });
    let state = { feed: 1 };
    let notify = (): void => {};
    debugsy.attachStore({ name: "feed", getSnapshot: () => state, subscribe: (l) => ((notify = l), () => {}) });
    state = { feed: 2 };
    notify();
    withNodeEnv("production", () => debugsy.log("a:b", "info", "feed", "beef"));
    await settled();

    expect(received).toEqual(debugsy.getSnapshot().events);
    expect(received.slice(0, 6).map((e) => [e.kind, e.level, e.data])).toEqual(
      levels.map((level) => ["log", level, { $t: "bytes", type: "Uint8Array", byteLength: 1, preview: [1] }]),
    );
    expect(received.slice(6)).toMatchObject([
      { kind: "span", level: "error", status: "error", result: { $t: "object", entries: [[expect.any(String), { $t: "redacted", reason: "key" }]] } },
      { kind: "store", level: "debug", changes: [{ verdict: "value-changed" }] },
      { kind: "log", level: "info", data: { $t: "hidden", shape: "string(4)" } },
    ]);
    expect(printed.map((spy) => spy.mock.calls.length)).toEqual([2, 3, 1, 3]);
    // And what is the app's still goes
    expect(received.every((e) => e.message !== "feed")).toBe(true);
    printed.forEach((spy) => spy.mockRestore());
  });

  it("scrubs before it cuts, so no half secret is left at the end", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9000 }), body, (length, secret) => {
        const text = `${"x ".repeat(length / 2)}sk-${secret}${" y".repeat(4000)}`;
        const out = JSON.stringify(withNodeEnv("development", () => snapshotValue(text)));
        expect(out).not.toContain(secret.slice(0, 8));
      }),
      { numRuns: 200 },
    );
  });

  it("stays fast on text made to be slow", () => {
    for (const text of ["token".repeat(20_000), "?a_".repeat(30_000), "-----BEGIN PRIVATE KEY".repeat(5000), "password='\\".repeat(9000), "eyJ".repeat(30_000)]) {
      const start = performance.now();
      snapshotValue(text);
      expect(performance.now() - start).toBeLessThan(100);
    }
  });
});
