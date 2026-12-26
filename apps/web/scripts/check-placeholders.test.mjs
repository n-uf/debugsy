import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  DEFAULT_CONTENT_DIR,
  findPlaceholders,
  isStrictContext,
  runCheck,
} from "./check-placeholders.mjs";

function captureRun(opts) {
  const logs = [];
  const errors = [];
  const code = runCheck({
    ...opts,
    log: (msg) => logs.push(msg),
    error: (msg) => errors.push(msg),
  });
  return { code, logs, errors };
}

describe("isStrictContext", () => {
  it("returns true for production, main refs, and explicit strict override", () => {
    assert.equal(isStrictContext({ VERCEL_ENV: "production" }), true);
    assert.equal(isStrictContext({ GITHUB_REF: "refs/heads/main" }), true);
    assert.equal(isStrictContext({ GITHUB_BASE_REF: "main" }), true);
    assert.equal(isStrictContext({ DEBUGSY_FAIL_ON_PLACEHOLDERS: "1" }), true);
  });

  it("returns false for preview, v2, and empty env", () => {
    assert.equal(isStrictContext({ VERCEL_ENV: "preview" }), false);
    assert.equal(isStrictContext({ GITHUB_BASE_REF: "v2" }), false);
    assert.equal(isStrictContext({ GITHUB_REF: "refs/heads/v2" }), false);
    assert.equal(isStrictContext({}), false);
  });
});

describe("check-placeholders on a clean directory", () => {
  let cleanDir;

  before(() => {
    cleanDir = fs.mkdtempSync(path.join(os.tmpdir(), "check-placeholders-clean-"));
    fs.mkdirSync(path.join(cleanDir, "blog"), { recursive: true });
    fs.writeFileSync(path.join(cleanDir, "blog/post.md"), "# Release 2.0.0\n\nAll set.\n");
    fs.writeFileSync(path.join(cleanDir, "blog/guide.mdx"), "Install `@n-uf/debugsy@2.0.0`.\n");
  });

  after(() => {
    fs.rmSync(cleanDir, { recursive: true, force: true });
  });

  it("passes silently in both strict and non-strict modes", () => {
    assert.deepEqual(findPlaceholders(cleanDir), []);

    for (const env of [
      {},
      { VERCEL_ENV: "preview" },
      { VERCEL_ENV: "production" },
      { GITHUB_REF: "refs/heads/main" },
      { GITHUB_BASE_REF: "main" },
      { DEBUGSY_FAIL_ON_PLACEHOLDERS: "1" },
    ]) {
      const { code, logs, errors } = captureRun({ contentDir: cleanDir, env });
      assert.equal(code, 0);
      assert.deepEqual(logs, []);
      assert.deepEqual(errors, []);
    }
  });
});

describe("check-placeholders on a directory with 0.0.0-v2 placeholders", () => {
  let dirtyDir;

  before(() => {
    dirtyDir = fs.mkdtempSync(path.join(os.tmpdir(), "check-placeholders-dirty-"));
    fs.mkdirSync(path.join(dirtyDir, "blog"), { recursive: true });
    fs.mkdirSync(path.join(dirtyDir, "docs/nested"), { recursive: true });
    fs.writeFileSync(
      path.join(dirtyDir, "blog/release.md"),
      "line 1\nversion: 0.0.0-v2\nline 3\n",
    );
    fs.writeFileSync(
      path.join(dirtyDir, "docs/nested/install.mdx"),
      "npm i @n-uf/debugsy@0.0.0-v2\n",
    );
    // Non-markdown files are ignored.
    fs.writeFileSync(path.join(dirtyDir, "notes.txt"), "0.0.0-v2\n");
  });

  after(() => {
    fs.rmSync(dirtyDir, { recursive: true, force: true });
  });

  it("finds deterministic sorted hits across nested .md and .mdx files", () => {
    assert.deepEqual(findPlaceholders(dirtyDir), [
      { file: "blog/release.md", line: 2, text: "version: 0.0.0-v2" },
      { file: "docs/nested/install.mdx", line: 1, text: "npm i @n-uf/debugsy@0.0.0-v2" },
    ]);
  });

  it("fails (exit 1) under each strict context env var", () => {
    for (const env of [
      { VERCEL_ENV: "production" },
      { GITHUB_REF: "refs/heads/main" },
      { GITHUB_BASE_REF: "main" },
      { DEBUGSY_FAIL_ON_PLACEHOLDERS: "1" },
    ]) {
      const { code, logs, errors } = captureRun({ contentDir: dirtyDir, env });
      assert.equal(code, 1);
      assert.deepEqual(logs, []);
      assert.equal(errors.length, 1);
      assert.match(errors[0], /2 occurrence\(s\) of "0\.0\.0-v2" across 2 file\(s\)/);
      assert.match(errors[0], /blog\/release\.md:2/);
      assert.match(errors[0], /docs\/nested\/install\.mdx:1/);
      assert.match(errors[0], /Replace 0\.0\.0-v2 placeholders before promoting to main\/production/);
    }
  });

  it("passes with a single-line notice (exit 0) under non-strict contexts", () => {
    for (const env of [{ VERCEL_ENV: "preview" }, { GITHUB_BASE_REF: "v2" }, {}]) {
      const { code, logs, errors } = captureRun({ contentDir: dirtyDir, env });
      assert.equal(code, 0);
      assert.deepEqual(errors, []);
      assert.equal(logs.length, 1);
      assert.equal(
        logs[0],
        '[check-placeholders] 2 occurrence(s) of "0.0.0-v2" across 2 file(s) in apps/web/content (allowed on non-production builds; fails on main/production).',
      );
    }
  });
});

describe("check-placeholders on real apps/web/content", () => {
  it("finds hits > 0, passes under empty env, and fails under DEBUGSY_FAIL_ON_PLACEHOLDERS=1", () => {
    const hits = findPlaceholders(DEFAULT_CONTENT_DIR);
    assert.ok(hits.length > 0, "expected 0.0.0-v2 placeholders in apps/web/content on v2");

    const nonStrict = captureRun({ contentDir: DEFAULT_CONTENT_DIR, env: {} });
    assert.equal(nonStrict.code, 0);
    assert.equal(nonStrict.errors.length, 0);
    assert.equal(nonStrict.logs.length, 1);
    assert.match(nonStrict.logs[0], /allowed on non-production builds; fails on main\/production/);

    const strict = captureRun({
      contentDir: DEFAULT_CONTENT_DIR,
      env: { DEBUGSY_FAIL_ON_PLACEHOLDERS: "1" },
    });
    assert.equal(strict.code, 1);
    assert.equal(strict.logs.length, 0);
    assert.equal(strict.errors.length, 1);
    assert.match(
      strict.errors[0],
      /Replace 0\.0\.0-v2 placeholders before promoting to main\/production/,
    );
  });
});
