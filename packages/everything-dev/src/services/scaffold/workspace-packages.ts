import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

export type WorkspaceGlobOutcome = "added" | "covered" | "absent";

interface WorkspaceDoc {
  packages?: string[];
  [key: string]: unknown;
}

const readWorkspaceDoc = (yamlPath: string): WorkspaceDoc | null => {
  if (!existsSync(yamlPath)) return null;
  try {
    const parsed = parseYaml(readFileSync(yamlPath, "utf-8"));
    return parsed && typeof parsed === "object" ? (parsed as WorkspaceDoc) : {};
  } catch {
    return {};
  }
};

const globCovers = (pattern: string, packageGlob: string): boolean => {
  if (pattern === packageGlob) return true;
  if (pattern === "plugins/*" || pattern === "plugins/**") {
    return /^plugins\/[^/]+$/.test(packageGlob);
  }
  return false;
};

/**
 * Ensures the workspace's `packages` globs cover one plugin directory.
 * Init-specific workspace posture (catalog, linker) is NOT touched — this is
 * the plugin-add slice of `writeChildWorkspaceYaml`. Returns `"absent"`
 * (no workspace file — non-workspace shapes) without writing anything.
 */
export function ensureWorkspacePackageGlob(
  projectDir: string,
  packageGlob: string,
): WorkspaceGlobOutcome {
  const yamlPath = join(projectDir, "pnpm-workspace.yaml");
  const doc = readWorkspaceDoc(yamlPath);
  if (doc === null) return "absent";

  const packages = Array.isArray(doc.packages)
    ? doc.packages.filter((entry): entry is string => typeof entry === "string")
    : [];
  if (packages.some((pattern) => globCovers(pattern, packageGlob))) return "covered";

  const next = { ...doc, packages: [...new Set([...packages, packageGlob])].sort() };
  writeFileSync(yamlPath, `${stringifyYaml(next, { lineWidth: 0 }).trimEnd()}\n`);
  return "added";
}
