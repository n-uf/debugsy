// Checks the built package after `tsup`: every entry loads in Node and has its types, `ws` is the only package it
// needs, `next-route` and `playwright` don't bring the broker's server along, and both commands start.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const { version, publishConfig } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const problems = [];
const check = (ok, problem) => ok || problems.push(problem);

const files = readdirSync(dist).filter((file) => file.endsWith(".js"));
const importsOf = (file) =>
  [...readFileSync(join(dist, file), "utf8").matchAll(/^(?:import|export)\s[^;]*?from\s*"([^"]+)"|^import\s*"([^"]+)"/gm)].map(
    ([, from, bare]) => from ?? bare,
  );
for (const file of files) {
  for (const path of importsOf(file)) check(/^(\.\/|node:)/.test(path) || path === "ws", `${file}: imports ${path}`);
}
const closure = (entry) => {
  const seen = new Set([entry]);
  for (const file of seen) for (const path of importsOf(file)) if (path.startsWith("./")) seen.add(path.slice(2));
  return [...seen];
};
check(closure("index.js").some((file) => importsOf(file).includes("ws")), "index.js: ws isn't among its imports");
for (const entry of ["playwright.js", "next-route.js"]) {
  check(!closure(entry).some((file) => importsOf(file).includes("ws")), `${entry}: loads ws`);
}

for (const [name, target] of Object.entries(publishConfig.exports)) {
  if (typeof target === "string") continue;
  for (const file of Object.values(target)) check(existsSync(join(root, file)), `${name}: ${file} is missing`);
  await import(pathToFileURL(join(root, target.default)).href);
}
for (const command of ["debugsy", "debugsy-mcp"]) {
  const file = join(root, "bin", `${command}.mjs`);
  check((statSync(file).mode & 0o111) === 0o111, `${command}: isn't executable`);
  const printed = execFileSync(process.execPath, [file, "--version"], { encoding: "utf8" }).trim();
  check(printed === version, `${command} --version: ${printed}, not ${version}`);
}

if (problems.length > 0) {
  console.error(`dist check failed:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log("dist check ok");
