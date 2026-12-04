import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = join(import.meta.dirname, "../../../..");

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const FRAMEWORK_SPECIFIER =
  /(?:from\s+|import\s*\(\s*|import\s+)["'](everything-dev|every-plugin)(\/[^"']+)?["']/g;

const SURFACES = [
  { root: join(REPO_ROOT, "ui", "src"), label: "ui/src" },
  { root: join(REPO_ROOT, "plugins", "_template", "src"), label: "plugins/_template/src" },
];

function exportsMapOf(name: string): Record<string, unknown> {
  const manifest = JSON.parse(
    readFileSync(join(REPO_ROOT, "packages", name, "package.json"), "utf-8"),
  ) as { exports: Record<string, unknown> };
  return manifest.exports;
}

function sourceFiles(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root, { recursive: true })) {
    const absolute = join(root, entry);
    if (statSync(absolute).isFile() && SOURCE_FILE.test(absolute)) files.push(absolute);
  }
  return files.sort();
}

function resolvesSubpath(specifier: string, exports: Record<string, unknown>): boolean {
  const slash = specifier.indexOf("/");
  const key = slash === -1 ? "." : `.${specifier.slice(slash)}`;
  const targets = Object.keys(exports);
  if (targets.includes(key)) return true;
  return targets.some((candidate) => {
    if (!candidate.includes("*")) return false;
    const [prefix, suffix] = candidate.split("*");
    return (
      key.startsWith(prefix) && key.endsWith(suffix) && key.length >= prefix.length + suffix.length
    );
  });
}

describe("template imports resolve against shipped exports (#1334)", () => {
  const maps: Record<string, Record<string, unknown>> = {
    "everything-dev": exportsMapOf("everything-dev"),
    "every-plugin": exportsMapOf("every-plugin"),
  };

  it("every framework import in the template surface is a shipped export", () => {
    const unresolved: string[] = [];
    let found = 0;
    for (const surface of SURFACES) {
      for (const file of sourceFiles(surface.root)) {
        const content = readFileSync(file, "utf-8");
        for (const match of content.matchAll(FRAMEWORK_SPECIFIER)) {
          found += 1;
          const specifier = `${match[1]}${match[2] ?? ""}`;
          if (!resolvesSubpath(specifier, maps[match[1]])) {
            unresolved.push(`${specifier} — imported in ${surface.label}`);
          }
        }
      }
    }
    expect(found, "the scan matched no imports — the specifier regex is broken").toBeGreaterThan(0);
    expect(unresolved).toEqual([]);
  });
});
