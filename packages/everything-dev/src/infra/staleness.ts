import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import process from "node:process";
import { parse } from "yaml";
import type { StalenessFinding } from "../contract";
import { getRegistryPath, isEntryLive, type PidEntry } from "../services/processes/registry";
import {
  findWorkspaceRoot,
  isWorkspaceDistStale,
  judgeStaleness,
  mtimeStalenessOracle,
  type WorkspaceMember,
} from "../services/workspace/workspace";

export type { StalenessFinding };

export interface StalenessReport {
  findings: StalenessFinding[];
}

export interface StalenessCheckOptions {
  registryPath?: string;
}

const FRAMEWORK_PACKAGES = ["everything-dev", "every-plugin"] as const;
const SINGLETON_EXACT = new Set(["effect", "react", "react-dom"]);
const SINGLETON_PREFIXES = ["@orpc/", "@module-federation/", "@tanstack/"];
const CLI_BINARY_ENTRY = join("dist", "cli.mjs");

const isSingletonCandidate = (name: string): boolean =>
  SINGLETON_EXACT.has(name) || SINGLETON_PREFIXES.some((prefix) => name.startsWith(prefix));

function readCatalog(rootDir: string): Record<string, unknown> {
  const yamlPath = join(rootDir, "pnpm-workspace.yaml");
  if (existsSync(yamlPath)) {
    try {
      const doc = parse(readFileSync(yamlPath, "utf8")) as { catalog?: unknown } | null;
      if (doc?.catalog && typeof doc.catalog === "object") {
        return doc.catalog as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  const manifestPath = join(rootDir, "package.json");
  if (!existsSync(manifestPath)) return {};
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      workspaces?: { catalog?: unknown };
    };
    if (manifest.workspaces?.catalog && typeof manifest.workspaces.catalog === "object") {
      return manifest.workspaces.catalog as Record<string, unknown>;
    }
  } catch {
    return {};
  }
  return {};
}

function packageJsonVersion(path: string): string {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" ? parsed.version : "unknown";
  } catch {
    return "unknown";
  }
}

function isSameRealCopy(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

function checkNestedSingletons(
  rootDir: string,
  memberDirs: readonly string[],
  singletons: readonly string[],
): StalenessFinding[] {
  const findings: StalenessFinding[] = [];
  for (const dir of memberDirs) {
    for (const pkg of singletons) {
      const segments = pkg.split("/");
      const nestedManifest = join(dir, "node_modules", ...segments, "package.json");
      const rootManifest = join(rootDir, "node_modules", ...segments, "package.json");
      if (!existsSync(nestedManifest) || !existsSync(rootManifest)) continue;
      if (isSameRealCopy(nestedManifest, rootManifest)) continue;
      findings.push({
        kind: "nested-singleton",
        workspace: dir,
        pkg,
        nestedVersion: packageJsonVersion(nestedManifest),
        rootVersion: packageJsonVersion(rootManifest),
        remediation: `rm -rf ${join(dir, "node_modules", pkg)} && pnpm install`,
      });
    }
  }
  return findings;
}

function frameworkPackageDir(rootDir: string, pkg: string): string | null {
  const dir = join(rootDir, "packages", pkg);
  return existsSync(join(dir, "package.json")) ? dir : null;
}

async function checkStaleDists(rootDir: string): Promise<StalenessFinding[]> {
  const findings: StalenessFinding[] = [];
  for (const pkg of FRAMEWORK_PACKAGES) {
    const dir = frameworkPackageDir(rootDir, pkg);
    if (!dir) continue;
    const member: WorkspaceMember = { name: pkg, dir, localDeps: [] };
    const verdict = await judgeStaleness(mtimeStalenessOracle, member);
    if (!verdict.stale) continue;
    findings.push({
      kind: "stale-dist",
      pkg,
      remediation: `cd ${rootDir} && pnpm run build`,
    });
  }
  return findings;
}

async function checkStaleCliBinary(rootDir: string): Promise<StalenessFinding | null> {
  const dir = frameworkPackageDir(rootDir, "everything-dev");
  if (!dir) return null;
  const binaryPath = join(dir, CLI_BINARY_ENTRY);
  if (!(await isWorkspaceDistStale(dir, CLI_BINARY_ENTRY))) return null;
  const note = existsSync(binaryPath)
    ? `the bos binary at ${binaryPath} predates the newest source`
    : `the bos binary at ${binaryPath} is missing`;
  return {
    kind: "stale-cli-binary",
    note,
    remediation: `cd ${dir} && pnpm run build`,
  };
}

function dirContainsFileEnding(
  parent: string,
  dirPrefix: string,
  fileSuffix: string,
  subdirs: readonly string[],
): boolean {
  if (!existsSync(parent)) return false;
  for (const entry of readdirSync(parent)) {
    if (!entry.startsWith(dirPrefix)) continue;
    for (const subdir of subdirs) {
      try {
        for (const file of readdirSync(join(parent, entry, subdir))) {
          if (file.endsWith(fileSuffix)) return true;
        }
      } catch {}
    }
  }
  return false;
}

function tsgoPatchMarkersPresent(nodeModules: string): boolean {
  return (
    dirContainsFileEnding(join(nodeModules, "@typescript"), "typescript-", "tsc.original", [
      "",
      "lib",
    ]) &&
    dirContainsFileEnding(join(nodeModules, "@oxlint"), "binding-", ".node.original", [""]) &&
    dirContainsFileEnding(join(nodeModules, "@oxlint-tsgolint"), "", "tsgolint.original", [""])
  );
}

function checkTsgoPatch(rootDir: string): StalenessFinding | null {
  const scopedDir = join(rootDir, "node_modules", "@typescript");
  if (!existsSync(scopedDir)) return null;
  const toolchainInstalled = readdirSync(scopedDir).some((entry) =>
    entry.startsWith("typescript-"),
  );
  if (!toolchainInstalled) return null;
  if (tsgoPatchMarkersPresent(join(rootDir, "node_modules"))) return null;
  return {
    kind: "tsgo-patch-drift",
    note: "the effect-tsgo patch is absent from the installed oxlint/tsc binaries — typecheck may report phantom errors",
    remediation: "pnpm run prepare",
  };
}

function registryEntries(path: string): PidEntry[] {
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (entry): entry is PidEntry =>
        !!entry &&
        typeof entry === "object" &&
        typeof (entry as PidEntry).pid === "number" &&
        typeof entry.configDir === "string",
    );
  } catch {
    return [];
  }
}

function resolvesInside(rootDir: string, candidate: string): boolean {
  const rel = relative(resolve(rootDir), resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function checkSiblingSessions(
  workspaceRoot: string,
  options: StalenessCheckOptions = {},
): StalenessFinding[] {
  const rootDir = resolve(workspaceRoot);
  const findings: StalenessFinding[] = [];
  for (const entry of registryEntries(options.registryPath ?? getRegistryPath())) {
    if (entry.pid === process.pid) continue;
    if (!isEntryLive(entry)) continue;
    if (!resolvesInside(rootDir, entry.configDir)) continue;
    findings.push({
      kind: "sibling-session",
      pid: entry.pid,
      configDir: entry.configDir,
      note: `live session ${entry.pid} (${entry.description || "bos"}) at ${entry.configDir} shares this workspace`,
      remediation:
        "wait for it to exit or stop it with `bos kill`, then re-run — concurrent `bos types gen` runs race on shared generated state",
    });
  }
  return findings;
}

export async function checkEnvironmentStaleness(
  workspaceRoot: string,
  options: StalenessCheckOptions = {},
): Promise<StalenessReport> {
  const root = findWorkspaceRoot(workspaceRoot);
  const rootDir = root?.dir ?? resolve(workspaceRoot);
  const memberDirs = (root?.members ?? []).map((member) => member.dir);
  const singletons = Object.keys(readCatalog(rootDir)).filter(isSingletonCandidate);
  const findings: StalenessFinding[] = [
    ...checkNestedSingletons(rootDir, memberDirs, singletons),
    ...(await checkStaleDists(rootDir)),
  ];
  const cliBinary = await checkStaleCliBinary(rootDir);
  if (cliBinary) findings.push(cliBinary);
  const patchDrift = checkTsgoPatch(rootDir);
  if (patchDrift) findings.push(patchDrift);
  findings.push(...checkSiblingSessions(rootDir, options));
  return { findings };
}

export function isBlockingStaleness(finding: StalenessFinding): boolean {
  return finding.kind === "nested-singleton" || finding.kind === "stale-dist";
}

export function formatStalenessFinding(finding: StalenessFinding): string {
  switch (finding.kind) {
    case "nested-singleton":
      return `nested node_modules shadow in ${finding.workspace}: ${finding.pkg}@${finding.nestedVersion} shadows the hoisted ${finding.rootVersion} — fix: ${finding.remediation}`;
    case "stale-dist":
      return `stale dist: ${finding.pkg} dist predates its sources — fix: ${finding.remediation}`;
    case "stale-cli-binary":
    case "tsgo-patch-drift":
      return `${finding.note} — fix: ${finding.remediation}`;
    case "sibling-session":
      return `${finding.note} — ${finding.remediation}`;
  }
}
