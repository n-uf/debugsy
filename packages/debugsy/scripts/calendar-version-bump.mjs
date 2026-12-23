// Calendar version bump for `@n-uf/debugsy` and `@n-uf/debugsy-mcp`, which are
// always released together under one version (`YY.M.R`, the same policy as
// `@n-uf/hypr-tiling`; see the README's "Versions" section). `YY.M` is derived
// from TODAY's date in UTC, as ci.yml and release.yml check it: `M` is the
// calendar month of the release, never "the last month + 1". `R` continues
// within the same year/month and resets to `0` when the month changes, then
// skips any BURNED value.
//
// Prereleases are `YY.M.R-next.N`, published under the `next` dist-tag. The
// first after a stable version opens the next `R` at `-next.0`, further ones
// count `N`, and a stable bump in that month drops the suffix. Only a
// prerelease may be of the next month (`27.1.0-next.0` in December 2026).
//
// Burned versions: npm permanently reserves an unpublished version number, so
// a mis-numbered publish that was `npm unpublish`ed can never be reused. The
// unpublished version also vanishes from `npm view … versions`, so nothing
// upstream would stop this script from proposing it again. Record every burned
// number of either package here; the month's `R` counter starts after it.
//
// Usage: `--dry-run` prints the next version; `--apply` writes it to both
// package.json files (no commit, no tag). Add `--prerelease` for a prerelease,
// and `--next-month` with it for one of the next month. All refuse to run while
// the two versions differ, and to go back to an earlier month. Test overrides:
// `CALENDAR_VERSION_TODAY=YYYY-MM-DD`,
// `CALENDAR_VERSION_CURRENT=YY.M.R[-next.N]`.

import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Version numbers that exist on a registry's reservation list but not in its
 * published list — never propose them again. A burned `YY.M.R` rules out its
 * prereleases too, as they could never be promoted. None for debugsy yet. (Its first
 * releases, 0.1.0 and 0.2.0 on GitHub Packages, predate calendar versions and
 * sort below every `YY.M.R`.)
 */
const BURNED_VERSIONS = new Set([]);

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const prerelease = process.argv.includes("--prerelease");
const nextMonth = process.argv.includes("--next-month");
if (nextMonth && !prerelease) {
  fail("--next-month needs --prerelease: a stable version is always of the current UTC month.");
}

const packagesDir =join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const manifests = ["debugsy", "debugsy-mcp"].map((folder) => {
  const path = join(packagesDir, folder, "package.json");
  const original = readFileSync(path, "utf8");
  return { path, original, json: JSON.parse(original) };
});
const [library, mcp] = manifests.map(({ json }) => json);

if (library.version !== mcp.version) {
  fail(
    `${library.name} is ${library.version} but ${mcp.name} is ${mcp.version}: they are released together, so make the versions equal first.`,
  );
}

// The versions ci.yml and release.yml accept
const versionPattern = /^([0-9]{2})\.([1-9]|1[0-2])\.([0-9]+)(?:-next\.(0|[1-9][0-9]*))?$/;
const currentVersion = String(
  process.env.CALENDAR_VERSION_CURRENT ?? library.version ?? "",
);
const versionMatch = currentVersion.match(versionPattern);

if (!versionMatch) {
  fail(
    `Current version "${currentVersion}" is not a valid calendar version (YY.M.R or YY.M.R-next.N).`,
  );
}

const currentYear = Number(versionMatch[1]);
const currentMonth = Number(versionMatch[2]);
const currentPatch = Number(versionMatch[3]);
/** The `N` of `-next.N`; `null` for a stable version */
const currentNext = versionMatch[4] === undefined ? null : Number(versionMatch[4]);

const todayOverride = process.env.CALENDAR_VERSION_TODAY;
const now = todayOverride ? new Date(`${todayOverride}T12:00:00Z`) : new Date();
if (Number.isNaN(now.getTime())) {
  fail(`CALENDAR_VERSION_TODAY "${todayOverride}" is not a YYYY-MM-DD date.`);
}
// The 1st of the target month; Date.UTC carries December over into January
const target = new Date(
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + (nextMonth ? 1 : 0), 1),
);
const targetYear = target.getUTCFullYear() % 100;
const targetMonth = target.getUTCMonth() + 1;

const sameMonth = currentYear === targetYear && currentMonth === targetMonth;
if (currentYear * 12 + currentMonth > targetYear * 12 + targetMonth) {
  fail(
    nextMonth
      ? `Current version ${currentVersion} is ahead of next UTC month (${targetYear}.${targetMonth}); wait for its month.`
      : `Current version ${currentVersion} is ahead of current UTC month (${targetYear}.${targetMonth}); pass \`--prerelease --next-month\` for a prerelease of next month, or wait for its month.`,
  );
}

const isBurned = (patch, suffix = "") =>
  BURNED_VERSIONS.has(`${targetYear}.${targetMonth}.${patch}${suffix}`);

// A prerelease of this month already holds its number: a stable bump promotes
// it and a prerelease bump stays on it. After a stable version comes the next.
const firstPatch = sameMonth ? currentPatch + (currentNext === null ? 1 : 0) : 0;
let nextPatch = firstPatch;
while (isBurned(nextPatch)) nextPatch += 1;

let suffix = "";
if (prerelease) {
  const continues = sameMonth && currentNext !== null && nextPatch === firstPatch;
  let next = continues ? currentNext + 1 : 0;
  while (isBurned(nextPatch, `-next.${next}`)) next += 1;
  suffix = `-next.${next}`;
}
const nextVersion = `${targetYear}.${targetMonth}.${nextPatch}${suffix}`;

if (process.argv.includes("--dry-run")) {
  console.log(nextVersion);
  process.exit(0);
}

if (!process.argv.includes("--apply")) {
  fail("Expected --apply or --dry-run");
}

// Both are written in full beside the originals before either takes its place,
// so a failed write leaves the two manifests as they were. When only the second
// can't take its place, the first gets its old text back.
const staged = manifests.map(({ path, original, json }) => ({
  path,
  original,
  temporary: `${path}.tmp`,
  text: `${JSON.stringify({ ...json, version: nextVersion }, null, 2)}\n`,
}));
const replaced = [];
try {
  for (const { temporary, text } of staged) writeFileSync(temporary, text);
  for (const file of staged) {
    renameSync(file.temporary, file.path);
    replaced.push(file);
  }
} catch (error) {
  for (const { path, original, temporary } of replaced) {
    try {
      writeFileSync(temporary, original);
      renameSync(temporary, path);
    } catch (restoreError) {
      console.error(`Could not restore ${path}, now at ${nextVersion}: ${restoreError.message}`);
    }
  }
  throw error;
} finally {
  for (const { temporary } of staged) {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // Such as a folder of that name: what went wrong above is what matters
    }
  }
}
console.log(`${library.name} and ${mcp.name}: ${currentVersion} -> ${nextVersion}`);
