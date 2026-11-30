import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { ExportNamedDeclaration, ImportDeclaration, ModuleExportName } from "oxc-parser";
import { parseSync } from "oxc-parser";
import { isFrameworkOwnedSyncFile } from "./ownership";

const EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".css",
  ".json",
  ".png",
  ".gif",
  ".svg",
  ".jpg",
  ".webp",
  ".ico",
  ".mjs",
];

export interface PruneResult {
  pruned: string[];
  reachable: number;
}

interface ImportRef {
  names: string[] | null;
  source: string;
}

const JS_FILE_RE = /\.(?:[cm]?[jt]sx?)$/;

const exportNameOf = (name: ModuleExportName): string | null =>
  name.type === "Literal" ? (name.raw ?? name.value) : name.name;

// Side-effect and `import type` declarations keep the whole module — the old
// regex tokenized the bare `type` keyword as a default-style import.
const importNamesOf = (stmt: ImportDeclaration): string[] | null => {
  if (stmt.specifiers.length === 0) return null;
  if (stmt.importKind === "type") return null;
  let wholeModule = false;
  const names: string[] = [];
  for (const specifier of stmt.specifiers) {
    if (specifier.type === "ImportSpecifier") {
      const name = exportNameOf(specifier.imported);
      if (name && name !== "default") names.push(name);
    } else {
      wholeModule = true;
    }
  }
  return wholeModule ? null : names;
};

const exportNamesOf = (stmt: ExportNamedDeclaration): string[] | null => {
  if (stmt.exportKind === "type") return null;
  const names: string[] = [];
  for (const specifier of stmt.specifiers) {
    const name = exportNameOf(specifier.local);
    if (name && name !== "default") names.push(name);
  }
  return names;
};

// css @import kept its target alive through the old side-effect regex (it
// matched the `import` inside `@import`); non-JS files keep that conservative
// rule without going through the JS parser.
const collectNonJsImportRefs = (content: string): ImportRef[] => {
  const refs: ImportRef[] = [];
  for (const match of content.matchAll(/import\s*["']([^"']+)["']/g)) {
    refs.push({ names: null, source: match[1] });
  }
  return refs;
};

function collectImportRefs(content: string, file: string): ImportRef[] {
  if (!JS_FILE_RE.test(file)) return collectNonJsImportRefs(content);
  const parsed = parseSync(file, content);
  const refs: ImportRef[] = [];
  for (const stmt of parsed.program.body) {
    if (stmt.type === "ImportDeclaration") {
      refs.push({ names: importNamesOf(stmt), source: stmt.source.value });
    } else if (stmt.type === "ExportNamedDeclaration" && stmt.source) {
      refs.push({ names: exportNamesOf(stmt), source: stmt.source.value });
    } else if (stmt.type === "ExportAllDeclaration") {
      refs.push({ names: null, source: stmt.source.value });
    }
  }
  // Dynamic imports keep the target alive (conservative) — quoted literals
  // only, matching the old quoted-string scan.
  for (const dynamic of parsed.module.dynamicImports) {
    const raw = content.slice(dynamic.moduleRequest.start, dynamic.moduleRequest.end);
    if (!raw.startsWith('"') && !raw.startsWith("'")) continue;
    refs.push({ names: null, source: raw.slice(1, -1) });
  }
  return refs;
}

function resolveSpecifier(specifier: string, fromFile: string, uiDir: string): string | null {
  let base: string | null = null;
  if (specifier.startsWith("@/")) {
    base = join(uiDir, specifier.slice(2));
  } else if (specifier.startsWith("./") || specifier.startsWith("../")) {
    base = resolve(dirname(fromFile), specifier);
  } else {
    return null;
  }
  const candidates: string[] = [];
  for (const ext of EXTENSIONS) {
    candidates.push(`${base}${ext}`);
  }
  for (const ext of EXTENSIONS) {
    candidates.push(join(base, `index${ext}`));
  }
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

interface BarrelExport {
  name: string;
  source: string | null;
}

function parseBarrelExports(content: string, barrelPath: string, srcDir: string): BarrelExport[] {
  const exports: BarrelExport[] = [];
  const parsed = parseSync(barrelPath, content);
  for (const stmt of parsed.program.body) {
    if (stmt.type !== "ExportNamedDeclaration" || !stmt.source) continue;
    if (stmt.exportKind === "type") continue;
    const source = resolveSpecifier(stmt.source.value, barrelPath, srcDir);
    for (const specifier of stmt.specifiers) {
      const name = exportNameOf(specifier.local);
      if (!name || name === "default") continue;
      exports.push({ name, source });
    }
  }
  return exports;
}

function listFilesRecursive(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      listFilesRecursive(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

function isProtected(relPath: string, srcDir: string): boolean {
  const withinSrc = relative(srcDir, relPath);
  if (withinSrc.startsWith("..") || isAbsolute(withinSrc)) return true;
  // Root-level src files (entry, app, compose, styles, globals) are the
  // framework's entry surface — never pruned.
  if (!withinSrc.includes("/")) return true;
  if (withinSrc.startsWith("routes/")) return true;
  if (/\.gen\.(ts|tsx|json)$/.test(withinSrc)) return true;
  if (isFrameworkOwnedSyncFile(join("ui/src", withinSrc))) return true;
  return false;
}

function subjectOfTestFile(file: string): string | null {
  const match = file.match(/^(?:(?<dir>.+)\/)?(?<name>.+)\.test\.tsx?$/);
  if (!match?.groups) return null;
  const base = match.groups.dir ? `${match.groups.dir}/${match.groups.name}` : match.groups.name;
  for (const ext of [".tsx", ".ts"]) {
    if (existsSync(`${base}${ext}`)) return `${base}${ext}`;
  }
  return null;
}

/**
 * Prune copied ui source files that no copied route or framework-owned file
 * can reach via static imports. Named imports through the components barrel
 * keep only the named exports' files alive; a namespace/default import of the
 * barrel keeps everything it exports. Framework-owned files, generated types,
 * and route files are never pruned; a test file lives or dies with the file
 * it tests.
 */
export function pruneUnusedUiFiles(
  targetDir: string,
  options: { log?: (message: string) => void } = {},
): PruneResult {
  const srcDir = join(targetDir, "ui", "src");
  if (!existsSync(srcDir)) return { pruned: [], reachable: 0 };

  const allFiles = listFilesRecursive(srcDir);

  const barrelPath = join(srcDir, "components", "index.ts");
  const barrelExports = existsSync(barrelPath)
    ? parseBarrelExports(readFileSync(barrelPath, "utf-8"), barrelPath, srcDir)
    : [];
  let barrelSaturated = false;

  const reachable = new Set<string>();
  const queue: string[] = [];

  // The barrel's wanted names accumulate across every importer — routes are
  // scanned in directory order, so the first importer's names must not bound
  // what later routes keep (the advanced tree's later routes were losing
  // Badge/InfoRow/SectionHeader to exactly this).
  const barrelWanted = new Set<string>();
  const barrelVisitedExports = new Set<string>();

  const saturateBarrel = (): void => {
    for (const exp of barrelExports) {
      if (exp.source) visit(exp.source, null);
    }
  };

  const visitWantedExports = (): void => {
    for (const exp of barrelExports) {
      if (!exp.source) continue;
      if (!barrelWanted.has(exp.name)) continue;
      if (barrelVisitedExports.has(exp.name)) continue;
      barrelVisitedExports.add(exp.name);
      visit(exp.source, null);
    }
  };

  function visit(file: string, wantedNames: string[] | null): void {
    if (file === barrelPath) {
      if (wantedNames === null) {
        barrelSaturated = true;
      } else {
        for (const name of wantedNames) barrelWanted.add(name);
      }
      if (!reachable.has(file)) reachable.add(file);
      if (barrelSaturated) saturateBarrel();
      else visitWantedExports();
      return;
    }
    if (reachable.has(file)) return;
    reachable.add(file);
    queue.push(file);
  }

  for (const file of allFiles) {
    if (isProtected(file, srcDir)) visit(file, null);
  }

  while (queue.length > 0) {
    const file = queue.shift()!;
    if (!existsSync(file)) continue;
    // The barrel's own export statements are traversed only through the
    // wanted-names path in visit() — never as whole-file imports.
    if (file === barrelPath) continue;
    const content = readFileSync(file, "utf-8");
    for (const ref of collectImportRefs(content, file)) {
      const resolved = resolveSpecifier(ref.source, file, srcDir);
      if (!resolved) continue;
      visit(resolved, ref.names);
    }
  }
  if (barrelSaturated) saturateBarrel();

  const removed: string[] = [];
  for (const file of allFiles) {
    if (reachable.has(file)) continue;
    if (isProtected(file, srcDir)) continue;
    const subject = subjectOfTestFile(file);
    if (subject && (reachable.has(subject) || isProtected(subject, srcDir))) continue;
    rmSync(file);
    removed.push(relative(targetDir, file));
  }

  // Drop barrel export statements pointing at pruned files (statement spans,
  // so multi-line `export { ... } from "..."` blocks are removed whole).
  if (existsSync(barrelPath) && removed.length > 0) {
    const content = readFileSync(barrelPath, "utf-8");
    const spans: Array<[number, number]> = [];
    const parsed = parseSync(barrelPath, content);
    for (const stmt of parsed.program.body) {
      if (stmt.type !== "ExportNamedDeclaration" || !stmt.source) continue;
      // Parity with the old regex (`export\s*\{` never matched `export type
      // {`): type-only re-export lines are never excised, even when their
      // target was pruned — the line stays (possibly dangling), as before.
      if (stmt.exportKind === "type") continue;
      const target = resolveSpecifier(stmt.source.value, barrelPath, srcDir);
      if (!target || !existsSync(target)) {
        spans.push([stmt.start, stmt.end]);
      }
    }
    if (spans.length > 0) {
      let next = "";
      let cursor = 0;
      for (const [start, end] of spans) {
        next += content.slice(cursor, start);
        cursor = end;
      }
      next += content.slice(cursor);
      // Collapse blank-line runs left behind by removed statements
      next = next.replace(/\n{3,}/g, "\n\n");
      writeFileSync(barrelPath, next);
    }
  }

  // Remove directories left empty by the prune (git ignores empty dirs, but
  // the scaffold on disk should not carry hollow folders).
  for (const candidate of ["components", "lib", "hooks", "providers", "integrations"]) {
    const dir = join(srcDir, candidate);
    removeIfEmpty(dir);
  }

  if (removed.length > 0) {
    options.log?.(`pruned ${removed.length} unreferenced ui file(s)`);
  }
  return { pruned: removed, reachable: reachable.size };
}

function removeIfEmpty(dir: string): void {
  if (!existsSync(dir)) return;
  const entries = readdirSync(dir);
  if (entries.length === 0) {
    rmSync(dir, { recursive: true });
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) removeIfEmpty(full);
  }
  if (readdirSync(dir).length === 0) rmSync(dir, { recursive: true });
}
