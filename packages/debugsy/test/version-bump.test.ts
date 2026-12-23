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

/** Runs the copy with these numbers burned; the script's own list is empty */
function burn(...versions: string[]): void {
  const source = readFileSync(SCRIPT, "utf8");
  const burned = source.replace("new Set([])", `new Set(${JSON.stringify(versions)})`);
  expect(burned).not.toBe(source);
  writeFileSync(join(packages, "debugsy/scripts/bump.mjs"), burned);
}

/** `flags`: separated by spaces */
function run(flags: string, env: Record<string, string> = {}): { status: number | null; out: string; err: string } {
  const { CALENDAR_VERSION_TODAY: _today, CALENDAR_VERSION_CURRENT: _current, ...inherited } = process.env;
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(packages, "debugsy/scripts/bump.mjs"), ...flags.split(" ")], {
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

  it("refuses a leading zero, another prerelease tag and a month there isn't", () => {
    write("26.12.1");
    for (const current of [
      "26.12.2-next.01",
      "26.12.2-next.00",
      "26.12.2-next",
      "26.12.2-next.",
      "26.12.2-next.1.2",
      "26.12.2-next.1+build",
      "26.12.2-alpha.0",
      "26.12.2-beta",
      "26.13.0",
      "26.0.0",
      "26.01.0",
      "2026.12.0",
    ]) {
      for (const flags of ["--dry-run", "--dry-run --prerelease"]) {
        const { status, out, err } = run(flags, { CALENDAR_VERSION_TODAY: "2026-12-23", CALENDAR_VERSION_CURRENT: current });
        expect([status, out], current).toEqual([1, ""]);
        expect(err).toContain(`"${current}" is not a valid calendar version`);
      }
    }
  });
});

describe("version:bump, prereleases", () => {
  /** What a dry run prints on `today` with `current` in the manifests; it has to succeed */
  function next(today: string, current: string, flags = ""): string {
    const { status, out, err } = run(`--dry-run ${flags}`.trim(), { CALENDAR_VERSION_TODAY: today, CALENDAR_VERSION_CURRENT: current });
    expect([status, err], `${current} on ${today} ${flags}`).toEqual([0, ""]);
    return out;
  }
  function refusal(today: string, current: string, flags = ""): string {
    const { status, out, err } = run(`--dry-run ${flags}`.trim(), { CALENDAR_VERSION_TODAY: today, CALENDAR_VERSION_CURRENT: current });
    expect([status, out], `${current} on ${today} ${flags}`).toEqual([1, ""]);
    return err;
  }
  beforeEach(() => write("26.12.1"));

  it("--prerelease opens the next number, then counts", () => {
    expect(next("2026-12-23", "26.12.1", "--prerelease")).toBe("26.12.2-next.0");
    expect(next("2026-12-23", "26.12.2-next.0", "--prerelease")).toBe("26.12.2-next.1");
    expect(next("2026-12-23", "26.12.2-next.9", "--prerelease")).toBe("26.12.2-next.10");
    // From an earlier month, stable or not
    expect(next("2027-01-04", "26.12.1", "--prerelease")).toBe("27.1.0-next.0");
    expect(next("2027-01-04", "26.12.2-next.3", "--prerelease")).toBe("27.1.0-next.0");
  });

  it("--next-month goes by the next UTC month, over the year's end too", () => {
    expect(next("2026-12-23", "26.12.1", "--prerelease --next-month")).toBe("27.1.0-next.0");
    expect(next("2026-12-31", "27.1.0-next.0", "--next-month --prerelease")).toBe("27.1.0-next.1");
    expect(next("2026-12-23", "26.12.2-next.3", "--prerelease --next-month")).toBe("27.1.0-next.0");
    expect(next("2027-09-30", "27.9.4", "--prerelease --next-month")).toBe("27.10.0-next.0");
    // The 31st: February has none
    expect(next("2027-01-31", "27.1.0", "--prerelease --next-month")).toBe("27.2.0-next.0");
  });

  it("refuses --next-month without --prerelease", () => {
    expect(refusal("2026-12-23", "26.12.1", "--next-month")).toContain("--next-month needs --prerelease");
    expect(run("--apply --next-month", { CALENDAR_VERSION_TODAY: "2026-12-23" }).status).toBe(1);
    for (const folder of FOLDERS) expect(textOf(folder)).toBe(manifest(folder, "26.12.1"));
  });

  it("a stable bump promotes a prerelease of its month, and leaves an older one behind", () => {
    expect(next("2027-01-04", "27.1.0-next.0")).toBe("27.1.0");
    expect(next("2027-01-04", "27.1.3-next.12")).toBe("27.1.3");
    expect(next("2027-02-01", "27.1.3-next.12")).toBe("27.2.0");
  });

  it("refuses to go back from a month ahead", () => {
    for (const current of ["27.1.0-next.0", "27.1.0"]) {
      expect(refusal("2026-12-23", current)).toContain(`${current} is ahead of current UTC month (26.12); pass \`--prerelease --next-month\``);
      expect(refusal("2026-12-23", current, "--prerelease")).toContain("ahead of current UTC month (26.12)");
    }
    expect(refusal("2026-12-23", "27.2.0-next.0", "--prerelease --next-month")).toContain("ahead of next UTC month (27.1)");
  });

  it("skips burned numbers", () => {
    burn("26.12.2", "27.1.0", "27.1.1", "27.2.0-next.0", "27.2.0-next.1", "27.2.0-next.3");
    // Stable, promoted or not
    expect(next("2026-12-23", "26.12.1")).toBe("26.12.3");
    expect(next("2027-01-04", "26.12.1")).toBe("27.1.2");
    expect(next("2027-01-04", "27.1.0-next.0")).toBe("27.1.2");
    // A prerelease of a burned number could never be promoted
    expect(next("2026-12-23", "26.12.1", "--prerelease")).toBe("26.12.3-next.0");
    expect(next("2026-12-23", "26.12.1", "--prerelease --next-month")).toBe("27.1.2-next.0");
    expect(next("2027-01-04", "27.1.0-next.4", "--prerelease")).toBe("27.1.2-next.0");
    // A burned prerelease takes only its own number
    expect(next("2027-02-01", "27.1.2", "--prerelease")).toBe("27.2.0-next.2");
    expect(next("2027-02-01", "27.2.0-next.2", "--prerelease")).toBe("27.2.0-next.4");
    expect(next("2027-02-01", "27.2.0-next.4")).toBe("27.2.0");
  });

  it("--apply writes a prerelease to both, then its promotion", () => {
    expect(run("--apply --prerelease --next-month", { CALENDAR_VERSION_TODAY: "2026-12-23" })).toEqual({
      status: 0,
      out: "@n-uf/debugsy and @n-uf/debugsy-mcp: 26.12.1 -> 27.1.0-next.0",
      err: "",
    });
    for (const folder of FOLDERS) expect(textOf(folder)).toBe(manifest(folder, "27.1.0-next.0"));
    expect(run("--apply", { CALENDAR_VERSION_TODAY: "2027-01-04" }).status).toBe(0);
    for (const folder of FOLDERS) {
      expect(textOf(folder)).toBe(manifest(folder, "27.1.0"));
      expect(readdirSync(join(packages, folder)).filter((name) => name !== "scripts")).toEqual(["package.json"]);
    }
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
