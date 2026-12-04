#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DOCKERFILES = ["Dockerfile", "apps/upload/Dockerfile"];
const BEGIN = "# framework-packages:begin (rendered — scripts/render-framework-packages.mjs)";
const END = "# framework-packages:end";

const root = process.cwd();
const packagesDir = join(root, "packages");
const packages = existsSync(packagesDir)
  ? readdirSync(packagesDir)
      .filter((name) => existsSync(join(packagesDir, name, "package.json")))
      .sort()
  : [];
const block = [
  BEGIN,
  ...packages.map((name) => `COPY packages/${name}/package.json packages/${name}/`),
  END,
].join("\n");

let failing = false;
for (const file of DOCKERFILES) {
  const path = join(root, file);
  const content = readFileSync(path, "utf8");
  const begin = content.indexOf(BEGIN);
  const end = content.indexOf(END);
  if (begin === -1 || end === -1 || end < begin) {
    console.error(`✗ ${file}: the framework-packages marker pair is missing`);
    failing = true;
    continue;
  }
  const updated = content.slice(0, begin) + block + content.slice(end + END.length);
  if (updated === content) {
    console.log(`✓ ${file}: rendered block is fresh (${packages.length} packages)`);
  } else if (process.argv.includes("--check")) {
    console.error(`✗ ${file}: stale — run node scripts/render-framework-packages.mjs`);
    failing = true;
  } else {
    writeFileSync(path, updated);
    console.log(`✓ ${file}: rendered (${packages.length} packages)`);
  }
}
process.exitCode = failing ? 1 : 0;
