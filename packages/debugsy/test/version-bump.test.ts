// @vitest-environment node
/**
 * The script finds the two manifests from where it stands, so each test runs a copy of it in a made-up `packages/`
 * folder. The repo's own manifests are never written.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = join(import.meta.dirname, "../scripts/calendar-version-bump.mjs");
const FOLDERS = ["debugsy", "debugsy-mcp"] as const;
type Folder = (typeof FOLDERS)[number];

let packages: string;
const manifestOf = (folder: Folder): string => join(packages, folder, "package.json");
const textOf = (folder: Folder): string => readFileSync(manifestOf(folder), "utf8");
/** Fields around the version, one of them another `version`, to show that nothing else changes */
const manifest = (folder: Folder, version: string): string =>
  `${JSON.stringify({ name: `@n-uf/${folder}`, version, files: ["dist"], nested: { version: "1.0.0" } }, null, 2)}\n`;

function write(library: string, mcp = library): void {
  writeFileSync(manifestOf("debugsy"), manifest("debugsy", library));
  writeFileSync(manifestOf("debugsy-mcp"), manifest("debugsy-mcp", mcp));
}

function run(flag: string, env: Record<string, string> = {}): { status: number | null; out: string; err: string } {
  const { CALENDAR_VERSION_TODAY: _today, CALENDAR_VERSION_CURRENT: _current, ...inherited } = process.env;
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(packages, "debugsy/scripts/bump.mjs"), flag], {
    encoding: "utf8",
    env: { ...inherited, ...env },
  });
  return { status, out: stdout.trim(), err: stderr.trim() };
}

beforeEach(() => {
  packages = mkdtempSync(join(tmpdir(), "debugsy-bump-"));
  mkdirSync(join(packages, "debugsy/scripts"), { recursive: true });
  mkdirSync(join(packages, "debugsy-mcp"));
  copyFileSync(SCRIPT, join(packages, "debugsy/scripts/bump.mjs"));
});
afterEach(() => rmSync(packages, { recursive: true, force: true }));

describe("version:bump", () => {
  it("counts within a month and starts over in the next, without a write", () => {
    write("26.12.1");
    for (const [today, next] of [
      ["2026-12-23", "26.12.2"],
      ["2027-01-01", "27.1.0"],
      ["2027-10-05", "27.10.0"],
    ] as const) {
      expect(run("--dry-run", { CALENDAR_VERSION_TODAY: today })).toEqual({ status: 0, out: next, err: "" });
    }
    const pinned = run("--dry-run", { CALENDAR_VERSION_TODAY: "2027-01-31", CALENDAR_VERSION_CURRENT: "27.1.9" });
    expect(pinned.out).toBe("27.1.10");
    for (const folder of FOLDERS) expect(textOf(folder)).toBe(manifest(folder, "26.12.1"));
  });

  it("goes by the UTC month, wherever it runs", () => {
    write("26.12.1");
    // At noon UTC on the last day of the year it's already January on Kiritimati (UTC+14)
    for (const TZ of ["Pacific/Kiritimati", "UTC", "Pacific/Pago_Pago"]) {
      expect(run("--dry-run", { TZ, CALENDAR_VERSION_TODAY: "2026-12-31" }).out, TZ).toBe("26.12.2");
      expect(run("--dry-run", { TZ, CALENDAR_VERSION_TODAY: "2027-01-01" }).out, TZ).toBe("27.1.0");
    }
    // And with the real clock
    const before = new Date().toISOString().slice(0, 7);
    const { out } = run("--dry-run", { TZ: "Pacific/Kiritimati", CALENDAR_VERSION_CURRENT: "20.1.0" });
    const months = [before, new Date().toISOString().slice(0, 7)].map((month) => `${Number(month.slice(2, 4))}.${Number(month.slice(5))}.0`);
    expect(months).toContain(out);
  });

  it("refuses while the two packages differ, whatever it's asked for", () => {
    write("26.12.1", "26.12.0");
    for (const flag of ["--dry-run", "--apply"]) {
      const { status, out, err } = run(flag, { CALENDAR_VERSION_CURRENT: "26.12.1" });
      expect([status, out]).toEqual([1, ""]);
      expect(err).toContain("@n-uf/debugsy is 26.12.1 but @n-uf/debugsy-mcp is 26.12.0");
    }
    expect(textOf("debugsy")).toBe(manifest("debugsy", "26.12.1"));
    expect(textOf("debugsy-mcp")).toBe(manifest("debugsy-mcp", "26.12.0"));
  });

  it("writes the next version to both, and changes nothing else", () => {
    write("26.12.1");
    expect(run("--apply", { CALENDAR_VERSION_TODAY: "2026-12-23" }).status).toBe(0);
    for (const folder of FOLDERS) {
      expect(textOf(folder)).toBe(manifest(folder, "26.12.2"));
      expect(readdirSync(join(packages, folder)).filter((name) => name !== "scripts")).toEqual(["package.json"]);
    }
  });

  it("leaves both as they were when one can't be written", () => {
    write("26.12.1");
    mkdirSync(`${manifestOf("debugsy-mcp")}.tmp`);
    const { status, err } = run("--apply", { CALENDAR_VERSION_TODAY: "2026-12-23" });
    expect(status).not.toBe(0);
    // The write's own error, not one from clearing up after it
    expect(err).toMatch(/EISDIR: .*, open /);
    for (const folder of FOLDERS) expect(textOf(folder)).toBe(manifest(folder, "26.12.1"));
    expect(existsSync(`${manifestOf("debugsy")}.tmp`)).toBe(false);
  });

  it("puts the first back, byte for byte, when the second can't be replaced", () => {
    write("26.12.1");
    const compact = JSON.stringify(JSON.parse(manifest("debugsy", "26.12.1")));
    writeFileSync(manifestOf("debugsy"), compact);
    const preload = join(packages, "refuse-rename.mjs");
    writeFileSync(
      preload,
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { renameSync } = fs;
fs.renameSync = (from, to) => {
  if (to.includes("debugsy-mcp")) {
    console.error("first is now " + JSON.parse(fs.readFileSync(${JSON.stringify(manifestOf("debugsy"))}, "utf8")).version);
    throw new Error("rename refused");
  }
  renameSync(from, to);
};
syncBuiltinESMExports();
`,
    );
    const { status, err } = run("--apply", {
      CALENDAR_VERSION_TODAY: "2026-12-23",
      NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
    });
    expect(status).not.toBe(0);
    expect(err).toContain("first is now 26.12.2");
    expect(err).toContain("rename refused");
    expect(textOf("debugsy")).toBe(compact);
    expect(textOf("debugsy-mcp")).toBe(manifest("debugsy-mcp", "26.12.1"));
    for (const folder of FOLDERS) expect(existsSync(`${manifestOf(folder)}.tmp`)).toBe(false);
  });

  it("refuses what isn't a version, a date or a flag it knows", () => {
    write("26.12");
    expect(run("--dry-run").err).toContain('"26.12" is not a valid');
    write("26.12.1");
    expect(run("--dry-run", { CALENDAR_VERSION_TODAY: "soon" }).err).toContain('"soon" is not a YYYY-MM-DD date');
    expect(run("--now")).toMatchObject({ status: 1, err: "Expected --apply or --dry-run" });
  });
});

describe("the repo's own manifests", () => {
  it("have one version, and are formatted as the script writes them", () => {
    const texts = FOLDERS.map((folder) => readFileSync(join(import.meta.dirname, "../..", folder, "package.json"), "utf8"));
    const parsed = texts.map((text) => JSON.parse(text) as { version: string });
    expect(parsed[0]!.version).toBe(parsed[1]!.version);
    expect(texts).toEqual(parsed.map((json) => `${JSON.stringify(json, null, 2)}\n`));
  });
});
