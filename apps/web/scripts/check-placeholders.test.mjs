import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CONTENT_DIR,
  findPlaceholders,
  isStrictContext,
  runCheck,
} from "./check-placeholders.mjs";

const SCRIPT_SOURCE = fileURLToPath(new URL("./check-placeholders.mjs", import.meta.url));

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

describe("check-placeholders on a missing content directory", () => {
  it("fails closed in strict mode and passes silently in non-strict mode", () => {
    const missingDir = path.join(os.tmpdir(), `check-placeholders-missing-${process.pid}-${Date.now()}`);

    const nonStrict = captureRun({ contentDir: missingDir, env: {} });
    assert.equal(nonStrict.code, 0);
    assert.deepEqual(nonStrict.logs, []);
    assert.deepEqual(nonStrict.errors, []);

    const strict = captureRun({
      contentDir: missingDir,
      env: { DEBUGSY_FAIL_ON_PLACEHOLDERS: "1" },
    });
    assert.equal(strict.code, 1);
    assert.deepEqual(strict.logs, []);
    assert.deepEqual(strict.errors, [
      `[check-placeholders] Content directory not found: ${missingDir}`,
    ]);
  });
});

describe("check-placeholders with symlinks", () => {
  it("detects placeholders through symlinked markdown files while handling cycles and broken links", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "check-placeholders-symlinks-"));
    try {
      const contentDir = path.join(tmpRoot, "content");
      const externalDir = path.join(tmpRoot, "external");
      fs.mkdirSync(path.join(contentDir, "blog"), { recursive: true });
      fs.mkdirSync(externalDir, { recursive: true });

      const targetFile = path.join(externalDir, "linked-source.md");
      fs.writeFileSync(targetFile, "Install `0.0.0-v2` now.\n");

      fs.symlinkSync(targetFile, path.join(contentDir, "blog/linked.md"));
      fs.symlinkSync(contentDir, path.join(contentDir, "blog/loop"));
      fs.symlinkSync(path.join(externalDir, "does-not-exist.md"), path.join(contentDir, "blog/broken.md"));

      assert.deepEqual(findPlaceholders(contentDir), [
        { file: "blog/linked.md", line: 1, text: "Install `0.0.0-v2` now." },
      ]);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe("check-placeholders CLI entrypoint", () => {
  it("runs as a CLI via direct and symlinked paths in non-strict and strict modes", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "check-placeholders-cli-"));
    try {
      const realAppDir = path.join(tmpRoot, "real");
      const scriptsDir = path.join(realAppDir, "scripts");
      const contentDir = path.join(realAppDir, "content");
      fs.mkdirSync(scriptsDir, { recursive: true });
      fs.mkdirSync(contentDir, { recursive: true });

      const scriptPath = path.join(scriptsDir, "check-placeholders.mjs");
      fs.copyFileSync(SCRIPT_SOURCE, scriptPath);
      fs.writeFileSync(path.join(contentDir, "post.md"), "Release `0.0.0-v2`.\n");

      const symlinkAppDir = path.join(tmpRoot, "linked");
      fs.symlinkSync(realAppDir, symlinkAppDir);
      const symlinkScriptPath = path.join(symlinkAppDir, "scripts/check-placeholders.mjs");

      const baseEnv = {};
      const strictEnv = { DEBUGSY_FAIL_ON_PLACEHOLDERS: "1" };

      const nonStrict = spawnSync(process.execPath, [scriptPath], {
        encoding: "utf8",
        env: baseEnv,
      });
      assert.equal(nonStrict.status, 0);
      assert.equal(nonStrict.stderr, "");
      assert.match(
        nonStrict.stdout,
        /\[check-placeholders\] 1 occurrence\(s\) of "0\.0\.0-v2" across 1 file\(s\)/,
      );

      const strict = spawnSync(process.execPath, [scriptPath], {
        encoding: "utf8",
        env: strictEnv,
      });
      assert.equal(strict.status, 1);
      assert.equal(strict.stdout, "");
      assert.match(strict.stderr, /post\.md:1/);
      assert.match(
        strict.stderr,
        /Replace 0\.0\.0-v2 placeholders before promoting to main\/production/,
      );

      const viaSymlink = spawnSync(process.execPath, [symlinkScriptPath], {
        encoding: "utf8",
        env: strictEnv,
      });
      assert.equal(viaSymlink.status, 1);
      assert.equal(viaSymlink.stdout, "");
      assert.match(viaSymlink.stderr, /post\.md:1/);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe("check-placeholders on real apps/web/content", () => {
  it("enforces the strict/non-strict invariant regardless of placeholder presence", () => {
    const hits = findPlaceholders(DEFAULT_CONTENT_DIR);

    const nonStrict = captureRun({ contentDir: DEFAULT_CONTENT_DIR, env: {} });
    assert.equal(nonStrict.code, 0);
    assert.deepEqual(nonStrict.errors, []);
    if (hits.length > 0) {
      assert.equal(nonStrict.logs.length, 1);
      assert.match(nonStrict.logs[0], /allowed on non-production builds; fails on main\/production/);
    } else {
      assert.deepEqual(nonStrict.logs, []);
    }

    const strict = captureRun({
      contentDir: DEFAULT_CONTENT_DIR,
      env: { DEBUGSY_FAIL_ON_PLACEHOLDERS: "1" },
    });
    assert.equal(strict.code, hits.length > 0 ? 1 : 0);
    assert.deepEqual(strict.logs, []);
    if (hits.length > 0) {
      assert.equal(strict.errors.length, 1);
      assert.match(
        strict.errors[0],
        /Replace 0\.0\.0-v2 placeholders before promoting to main\/production/,
      );
    } else {
      assert.deepEqual(strict.errors, []);
    }
  });
});
