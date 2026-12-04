/**
 * Runtime-image prune: the keep-set is every workspace's production dependency closure; peers are never keep-edges.
 * Phases (argv[3], default "all"): "prune" walks node_modules down to the keep-set; "verify" checks every bare
 * import of the runtime dists against the shipping node_modules — run it AFTER strip-runtime-surface.sh (see the Dockerfile).
 */

import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";

const DEP_FIELDS = ["dependencies", "optionalDependencies"] as const;

export function readWorkspacePackageGlobs(root: string): string[] {
  const yamlPath = join(root, "pnpm-workspace.yaml");
  if (existsSync(yamlPath)) {
    const doc = parse(readFileSync(yamlPath, "utf8")) as { packages?: string[] } | null;
    if (Array.isArray(doc?.packages)) return doc.packages;
  }
  const pkg = readPackageJson(join(root, "package.json"));
  const legacy = pkg?.workspaces;
  if (Array.isArray(legacy)) return legacy;
  return Array.isArray(legacy?.packages) ? legacy.packages : [];
}

type Platform = { platform: string; arch: string; musl: boolean };

function detectPlatform(): Platform {
  return {
    platform: process.platform,
    arch: process.arch,
    musl: existsSync("/etc/alpine-release"),
  };
}

function platformMatches(pkg: Record<string, any>, platform: Platform): boolean {
  const name: string = pkg.name ?? "";
  const os: string[] | undefined = pkg.os;
  const cpu: string[] | undefined = pkg.cpu;
  const libc: string[] | undefined = pkg.libc;
  if (os && !os.includes(platform.platform)) return false;
  if (cpu && !cpu.includes(platform.arch)) return false;
  if (libc) return libc.includes(platform.musl ? "musl" : "glibc");
  if (name.endsWith("-musl")) return platform.musl;
  if (name.endsWith("-gnu")) return !platform.musl;
  return true;
}

export function readPackageJson(path: string): Record<string, any> | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export function expandWorkspaceGlobs(root: string, patterns: string[]): string[] {
  const found: string[] = [];
  for (const pattern of patterns) {
    if (pattern.endsWith("/*")) {
      const parent = join(root, pattern.slice(0, -2));
      if (!existsSync(parent)) continue;
      for (const entry of readdirSync(parent, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        found.push(join(parent, entry.name));
      }
    } else {
      found.push(join(root, pattern));
    }
  }
  return found.filter((dir) => existsSync(join(dir, "package.json")));
}

export function computeKeepSet(nodeModulesDir: string, seedPackageJsons: string[]): Set<string> {
  const keep = new Set<string>();
  const queue: string[] = [];
  const enqueueDepsOf = (packageJsonPath: string): void => {
    const pkg = readPackageJson(packageJsonPath);
    if (!pkg) return;
    for (const field of DEP_FIELDS) {
      for (const name of Object.keys(pkg[field] ?? {})) queue.push(name);
    }
  };

  for (const seed of seedPackageJsons) {
    enqueueDepsOf(seed);
    const seedPkg = readPackageJson(seed);
    if (seedPkg?.name) queue.push(seedPkg.name);
  }

  while (queue.length > 0) {
    const name = queue.pop()!;
    if (keep.has(name)) continue;
    const packageJsonPath = join(nodeModulesDir, name, "package.json");
    if (!existsSync(packageJsonPath)) continue;
    keep.add(name);
    enqueueDepsOf(packageJsonPath);
  }
  return keep;
}

export function pruneNodeModules(
  nodeModulesDir: string,
  keep: Set<string>,
  platform: Platform = detectPlatform(),
): { removed: string[] } {
  const removed: string[] = [];
  const drop = (dir: string, name: string): void => {
    rmSync(dir, { recursive: true, force: true });
    removed.push(name);
  };
  const pruneDir = (dir: string, name: string): void => {
    if (!keep.has(name)) {
      drop(dir, name);
      return;
    }
    const pkg = readPackageJson(join(dir, "package.json"));
    if (pkg && !platformMatches(pkg, platform)) drop(dir, name);
  };
  for (const entry of readdirSync(nodeModulesDir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    if (entry.name.startsWith("@")) {
      const scopeDir = join(nodeModulesDir, entry.name);
      for (const child of readdirSync(scopeDir, { withFileTypes: true })) {
        const name = `${entry.name}/${child.name}`;
        pruneDir(join(scopeDir, child.name), name);
      }
      if (readdirSync(scopeDir).length === 0) rmSync(scopeDir, { recursive: true, force: true });
      continue;
    }
    pruneDir(join(nodeModulesDir, entry.name), entry.name);
  }
  return { removed };
}

/**
 * The dist surfaces the start stack loads in-process — every framework package under packages/ with a built dist.
 */
function runtimeDistDirs(root: string): string[] {
  const packagesDir = join(root, "packages");
  if (!existsSync(packagesDir)) return [];
  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(packagesDir, entry.name, "dist")))
    .map((entry) => join("packages", entry.name, "dist"))
    .sort();
}

const DIST_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);

const SPECIFIER_PATTERNS = [
  /\bfrom\s*["']([^"']+)["']/g,
  /\bimport\s+["']([^"']+)["']/g,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\(\s*["']([^"']+)["']\s*\)/g,
];

const PACKAGE_SPECIFIER = /^@?[a-z0-9][a-z0-9._/-]*$/i;

function isBareSpecifier(specifier: string): boolean {
  return PACKAGE_SPECIFIER.test(specifier);
}

function packageRootOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

function* walkDistFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walkDistFiles(path);
    else if (DIST_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf(".")))) yield path;
  }
}

// Skip imports whose keyword sits inside a string, template literal, or comment — generated source is not an import.
function codeMask(source: string): Uint8Array {
  const mask = new Uint8Array(source.length);
  const templateDepths: number[] = [];
  let depth = 0;
  let inTemplate = false;
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (inTemplate) {
      if (ch === "\\") {
        i += 2;
      } else if (ch === "`") {
        inTemplate = false;
        mask[i] = 1;
        i++;
      } else if (ch === "$" && source[i + 1] === "{") {
        templateDepths.push(depth);
        inTemplate = false;
        mask[i] = 1;
        mask[i + 1] = 1;
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    const two = source.slice(i, i + 2);
    if (two === "//") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (two === "/*") {
      i += 2;
      while (i < source.length && source.slice(i, i + 2) !== "*/") i++;
      i = Math.min(i + 2, source.length);
    } else if (ch === '"' || ch === "'") {
      i++;
      while (i < source.length && source[i] !== ch) {
        if (source[i] === "\\") i++;
        i++;
      }
      i++;
    } else if (ch === "`") {
      inTemplate = true;
      mask[i] = 1;
      i++;
    } else {
      mask[i] = 1;
      if (ch === "{") depth++;
      if (ch === "}" && templateDepths.length > 0 && depth === templateDepths.at(-1)) {
        templateDepths.pop();
        inTemplate = true;
        i++;
        continue;
      }
      if (ch === "}") depth--;
      i++;
    }
  }
  return mask;
}

function collectBareImports(distDir: string): Map<string, Set<string>> {
  const imports = new Map<string, Set<string>>();
  for (const file of walkDistFiles(distDir)) {
    const content = readFileSync(file, "utf8");
    const mask = codeMask(content);
    for (const pattern of SPECIFIER_PATTERNS) {
      for (const match of content.matchAll(pattern)) {
        if (!mask[match.index ?? 0]) continue;
        const specifier = match[1]!;
        if (!isBareSpecifier(specifier)) continue;
        const pkg = packageRootOf(specifier);
        if (pkg.startsWith("node:") || builtinModules.includes(pkg)) continue;
        const files = imports.get(pkg) ?? new Set();
        files.add(file);
        imports.set(pkg, files);
      }
    }
  }
  return imports;
}

/**
 * Post-prune verification: every bare package the framework dists import must exist under
 * node_modules, or the build fails here instead of at boot. Declared peers are exempt —
 * consumer-provided by the keep-set's own rule.
 */
export function verifyRuntimeImports(root: string): void {
  const distDirs = runtimeDistDirs(root).map((dir) => join(root, dir));
  if (distDirs.length === 0) return;

  const missing = new Map<string, Set<string>>();
  for (const distDir of distDirs) {
    const peers = new Set(
      Object.keys(readPackageJson(join(distDir, "..", "package.json"))?.peerDependencies ?? {}),
    );
    for (const [pkg, files] of collectBareImports(distDir)) {
      if (peers.has(pkg)) continue;
      if (existsSync(join(root, "node_modules", pkg))) continue;
      const known = missing.get(pkg) ?? new Set<string>();
      for (const file of files) known.add(file);
      missing.set(pkg, known);
    }
  }
  if (missing.size === 0) return;

  const details = [...missing.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(
      ([pkg, files]) =>
        `  ${pkg}\n    imported by:\n${[...files].map((file) => `      ${file}`).join("\n")}`,
    )
    .join("\n");
  throw new Error(
    `[prune] ${missing.size} package(s) imported by the runtime dists are missing from ` +
      `node_modules after the prune — the keep-set is missing a production dependency:\n${details}`,
  );
}

// The preserved boot assert: a deep import exercises real ESM resolution across the better-near-auth link.
export async function verifyDeepImport(root: string): Promise<void> {
  const distDir = join(root, "packages/everything-dev/dist");
  if (!existsSync(distDir)) return;
  const deviceLogin = join(distDir, "services/auth/device-login.mjs");
  if (!existsSync(deviceLogin)) {
    throw new Error(
      `[prune] packages/everything-dev/dist exists but services/auth/device-login.mjs is missing — incomplete dist`,
    );
  }
  await import(pathToFileURL(deviceLogin).href);
}

async function main(): Promise<void> {
  const root = process.argv[2] ?? process.cwd();
  const phase = process.argv[3] ?? "all";
  if (phase !== "prune" && phase !== "verify" && phase !== "all") {
    throw new Error(`unknown phase "${phase}" — expected prune | verify | all`);
  }
  const rootPkg = readPackageJson(join(root, "package.json"));
  if (!rootPkg) throw new Error(`no package.json at ${root}`);

  if (phase === "prune" || phase === "all") {
    const workspacePatterns = readWorkspacePackageGlobs(root);
    const workspaceDirs = expandWorkspaceGlobs(root, workspacePatterns);
    const seedPackageJsons = [
      join(root, "package.json"),
      ...workspaceDirs.map((d) => join(d, "package.json")),
    ];

    const nodeModulesDir = join(root, "node_modules");
    const before = existsSync(nodeModulesDir) ? readdirSync(nodeModulesDir).length : 0;
    const keep = computeKeepSet(nodeModulesDir, seedPackageJsons);
    const { removed } = pruneNodeModules(nodeModulesDir, keep);

    console.log(
      `[prune] node_modules: ${before} top-level entries → kept ${keep.size} packages (of ${before}), removed ${removed.length}`,
    );
    if (removed.length > 0) {
      console.log(
        `[prune] removed: ${removed.slice(0, 40).join(", ")}${removed.length > 40 ? `, +${removed.length - 40} more` : ""}`,
      );
    }
  }

  if (phase === "verify" || phase === "all") {
    verifyRuntimeImports(root);
    await verifyDeepImport(root);
    console.log("[prune] runtime import verification passed");
  }
}

const isMain =
  process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "");
if (isMain) await main();
