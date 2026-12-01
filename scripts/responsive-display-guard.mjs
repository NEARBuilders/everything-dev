#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PATTERN =
  /(^|[ "'`])(hidden|block|flex|inline-flex|inline) [a-z][a-z0-9-]*(\[[^\]]*\])?:(hidden|block|flex|inline-flex|inline)(?=$|[ "'`])/;
const EXTENSIONS = new Set([".ts", ".tsx", ".css"]);

const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean)
  .filter(
    (file) =>
      EXTENSIONS.has(file.slice(file.lastIndexOf("."))) &&
      (file.startsWith("ui/src/") ||
        /^plugins\/[^/]+\/ui\/src\//.test(file) ||
        file.startsWith("packages/everything-dev/src/ui/")),
  );

const violations = [];
for (const file of tracked) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, index) => {
    if (PATTERN.test(line)) violations.push(`${file}:${index + 1}: ${line.trim()}`);
  });
}

if (violations.length > 0) {
  console.error(
    [
      `✗ ${violations.length} bare display + breakpoint-display class pair(s) — core's bare`,
      "  .hidden/.flex sits in the higher utilities layer and permanently defeats the",
      "  responsive toggle inside plugin stylesheets (#1135).",
      "",
      "  Write the pair as `max-<bp>:<display> <bp>:<display>` instead, e.g.:",
      "    hidden sm:flex  →  max-sm:hidden sm:flex",
      "",
      ...violations.map((entry) => `  ${entry}`),
    ].join("\n"),
  );
  process.exitCode = 1;
} else {
  console.log(
    `responsive display guard holds — ${tracked.length} core/plugin ui files, no bare pairs`,
  );
}
