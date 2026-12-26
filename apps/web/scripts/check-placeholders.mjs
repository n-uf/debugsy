#!/usr/bin/env node
/**
 * Production / main-promotion guard for `apps/web/content/**`.
 *
 * Fails the build (exit 1) when the `0.0.0-v2` version placeholder is still present in
 * production or main-branch contexts, while allowing non-production builds (local dev,
 * v2 CI, Vercel preview) to succeed (exit 0) with a single-line notice.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEFAULT_NEEDLE = "0.0.0-v2";
export const DEFAULT_CONTENT_DIR = fileURLToPath(new URL("../content", import.meta.url));

const MARKDOWN_EXT = /\.mdx?$/i;

/**
 * Recursively scan `contentDir` for `.md` / `.mdx` files containing `needle`.
 * Returns deterministic sorted hits `{ file, line, text }` with forward-slash relative paths.
 */
export function findPlaceholders(contentDir, needle = DEFAULT_NEEDLE) {
  if (!fs.existsSync(contentDir)) return [];

  const files = [];
  const visitedDirs = new Set();
  try {
    visitedDirs.add(fs.realpathSync(contentDir));
  } catch {
    return [];
  }

  const walk = (dir, relPrefix) => {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(dir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        let realDir;
        try {
          realDir = fs.realpathSync(fullPath);
        } catch {
          continue;
        }
        if (visitedDirs.has(realDir)) continue;
        visitedDirs.add(realDir);
        walk(fullPath, relPath);
      } else if (entry.isFile() && MARKDOWN_EXT.test(entry.name)) {
        files.push({ fullPath, relPath });
      } else if (entry.isSymbolicLink()) {
        let realPath;
        let stat;
        try {
          realPath = fs.realpathSync(fullPath);
          stat = fs.statSync(realPath);
        } catch {
          continue;
        }
        if (stat.isDirectory()) {
          if (visitedDirs.has(realPath)) continue;
          visitedDirs.add(realPath);
          walk(fullPath, relPath);
        } else if (stat.isFile() && MARKDOWN_EXT.test(entry.name)) {
          files.push({ fullPath: realPath, relPath });
        }
      }
    }
  };

  walk(contentDir, "");

  const hits = [];
  for (const { fullPath, relPath } of files) {
    const lines = fs.readFileSync(fullPath, "utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].includes(needle)) {
        hits.push({
          file: relPath,
          line: i + 1,
          text: lines[i].trim(),
        });
      }
    }
  }

  return hits;
}

/**
 * Strict mode is enabled on production deploys, main branch refs/PR bases, or explicit opt-in.
 */
export function isStrictContext(env = process.env) {
  return (
    env.VERCEL_ENV === "production" ||
    env.GITHUB_REF === "refs/heads/main" ||
    env.GITHUB_BASE_REF === "main" ||
    env.DEBUGSY_FAIL_ON_PLACEHOLDERS === "1"
  );
}

/**
 * Run the placeholder check and return the process exit code (`0` or `1`).
 */
export function runCheck({
  contentDir = DEFAULT_CONTENT_DIR,
  env = process.env,
  log = console.log,
  error = console.error,
  needle = DEFAULT_NEEDLE,
} = {}) {
  if (!fs.existsSync(contentDir)) {
    if (isStrictContext(env)) {
      error(`[check-placeholders] Content directory not found: ${contentDir}`);
      return 1;
    }
    return 0;
  }

  const hits = findPlaceholders(contentDir, needle);
  if (hits.length === 0) return 0;

  const fileCount = new Set(hits.map((hit) => hit.file)).size;

  if (isStrictContext(env)) {
    const preview = hits
      .slice(0, 10)
      .map((hit) => `  - ${hit.file}:${hit.line}`)
      .join("\n");
    const remaining = hits.length > 10 ? `\n  ... and ${hits.length - 10} more` : "";
    error(
      `[check-placeholders] Found ${hits.length} occurrence(s) of "${needle}" across ${fileCount} file(s) in apps/web/content:\n${preview}${remaining}\nReplace ${needle} placeholders before promoting to main/production.`,
    );
    return 1;
  }

  log(
    `[check-placeholders] ${hits.length} occurrence(s) of "${needle}" across ${fileCount} file(s) in apps/web/content (allowed on non-production builds; fails on main/production).`,
  );
  return 0;
}

function isMainEntry(argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(argv1)).href;
  } catch {
    return false;
  }
}

if (isMainEntry()) {
  process.exitCode = runCheck();
}
