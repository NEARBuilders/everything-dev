import { Lang, parse, type SgNode } from "@ast-grep/napi";
import { Effect } from "effect";
import { fileExists, listFiles, readText, writeText } from "../fs";
import { applySpanEdits, type SpanEdit } from "../span-edit";
import type { StepResult } from "./author-config";

/**
 * Strips ZephyrCloud deploy wiring from a v1 child tree. v2 deploys run
 * through the `bos deploy` train (build → bundle upload to the R2-backed
 * store → FastKV publish → image → Railway); the per-build Zephyr hooks
 * and their `reportDeployResult` writes into `bos.config.json` are v1-only
 * machinery. The production URLs currently in the authored descriptor come
 * from the last v1 Zephyr deploys and are replaced by the first v2 deploy.
 *
 * Handles three shapes (matched structurally via ast-grep, so formatting
 * variations — multiline conditions, comments, indentation — transform):
 * - ui/rsbuild.config.ts: whole `if (...) { … withZephyr(…) … }` statement
 *   blocks, plus the now-unused integrity import and bos-config path const.
 * - api/plugins rspack configs: conditional default export
 *     `export default shouldDeploy ? withZephyr({ ... }) : baseConfig`
 *   unwrapped to `export default baseConfig`.
 * - package.json deps: `zephyr-rsbuild-plugin` / `zephyr-rspack-plugin`
 *   removed from every workspace package.json and the root catalog.
 *
 * `shouldDeploy` itself is kept where it still gates non-Zephyr behavior
 * (e.g. `devtool: shouldDeploy ? false : "source-map"`).
 */

const ZEPHYR_DEPS = ["zephyr-rsbuild-plugin", "zephyr-rspack-plugin"] as const;

const langOf = (path: string): Lang => (path.endsWith(".ts") ? Lang.TypeScript : Lang.JavaScript);

/**
 * Whole `if (...) { … withZephyr(…) … }` statements — nested hits ride out with
 * their parent.
 *
 * KEEP (PR 1106 review): the condition must reference `shouldDeploy` and the
 * call must live in the consequence, with no else branch — an `if (!deploy) {
 * live } else { withZephyr }` shape carries code the old anchor preserved, and
 * excising it whole would delete live code from the child's config.
 */
const findZephyrIfBlocks = (source: string, lang: Lang): SgNode[] =>
  parse(lang, source)
    .root()
    .findAll({
      rule: {
        kind: "if_statement",
        has: {
          stopBy: "end",
          kind: "call_expression",
          has: { field: "function", regex: "^withZephyr$" },
        },
      },
    })
    .filter((node) => {
      const condition = node.field("condition")?.text() ?? "";
      if (!condition.includes("shouldDeploy")) return false;
      if (node.field("alternative")) return false;
      const consequence = node.field("consequence");
      return (
        (consequence?.findAll({
          rule: {
            kind: "call_expression",
            has: { stopBy: "end", field: "function", regex: "^withZephyr$" },
          },
        }).length ?? 0) > 0
      );
    });

/** Excises matched if-blocks by exact node span; one trailing newline goes along. */
const removeZephyrIfBlocks = (source: string, lang: Lang): { next: string; removed: number } => {
  const edits: SpanEdit[] = [];
  const matches = findZephyrIfBlocks(source, lang).sort(
    (a, b) => a.range().start.index - b.range().start.index,
  );
  for (const node of matches) {
    const start = node.range().start.index;
    const end = node.range().end.index;
    if (edits.some((edit) => start >= edit.start && end <= edit.end)) continue;
    edits.push({ start, end: source[end] === "\n" ? end + 1 : end, text: "" });
  }
  return { next: applySpanEdits(source, edits).replace(/\n{3,}/g, "\n\n"), removed: edits.length };
};

/**
 * Unwraps `export default shouldDeploy ? withZephyr({ ... }) : base;` to
 * `export default base;` — matched as an AST node, so the `:` operand is
 * the real alternative branch, never a `key:` pair inside the args.
 */
const unwrapZephyrTernary = (source: string, lang: Lang): { next: string; unwrapped: boolean } => {
  const ternary = parse(lang, source)
    .root()
    .findAll({
      rule: {
        kind: "ternary_expression",
        has: {
          stopBy: "end",
          kind: "call_expression",
          has: { field: "function", regex: "^withZephyr$" },
        },
      },
    })
    .sort((a, b) => a.range().start.index - b.range().start.index)[0];
  if (!ternary) return { next: source, unwrapped: false };
  const base = ternary.field("alternative")?.text().trim();
  if (!base || base.includes("withZephyr")) return { next: source, unwrapped: false };
  const range = ternary.range();
  return {
    next: applySpanEdits(source, [{ start: range.start.index, end: range.end.index, text: base }]),
    unwrapped: true,
  };
};

const stripUnusedImports = (source: string, path: string, notes: string[]): string => {
  let next = source;

  const zephyrImport = next.match(
    /import\s*\{\s*withZephyr\s*\}\s*from\s*"zephyr-(?:rsbuild|rspack)-plugin";\n/,
  );
  if (zephyrImport && !next.replace(zephyrImport[0], "").includes("withZephyr")) {
    next = next.replace(zephyrImport[0], "");
    notes.push(`${path}: removed the withZephyr import`);
  }

  const integrityImport = next.match(
    /import\s*\{([^}]*)\}\s*from\s*"everything-dev\/integrity";\n/,
  );
  if (integrityImport) {
    const names = integrityImport[1]
      .split(",")
      .map((n) => n.trim().replace(/\s+as\s+\S+/, ""))
      .filter(Boolean);
    const withoutImport = next.replace(integrityImport[0], "");
    const allUnused = names.every((name) => !withoutImport.includes(name));
    if (allUnused) {
      next = next.replace(integrityImport[0], "");
      notes.push(`${path}: removed the unused everything-dev/integrity import`);
    }
  }

  // Drop the shouldDeploy declaration when nothing references it anymore.
  const declMatch = next.match(/const shouldDeploy = process\.env\.DEPLOY === "true";\n/);
  if (declMatch && !next.replace(declMatch[0], "").includes("shouldDeploy")) {
    next = next.replace(declMatch[0], "");
    notes.push(`${path}: removed the unused shouldDeploy declaration`);
  }

  // Drop the bos.config.json path helper — reportDeployResult wrote there,
  // and bos.config.json itself is retired by the v2 authored descriptor.
  const bosPathMatch = next.match(/const uiBosConfigPath = [^\n]*;\n/);
  if (bosPathMatch && !next.replace(bosPathMatch[0], "").includes("uiBosConfigPath")) {
    next = next.replace(bosPathMatch[0], "");
    notes.push(`${path}: removed the unused uiBosConfigPath declaration`);
  }

  return next.replace(/\n{3,}/g, "\n\n");
};

const rewriteBuildConfig = (
  projectDir: string,
  path: string,
  dryRun: boolean,
  notes: string[],
): Effect.Effect<boolean, Error> =>
  Effect.gen(function* () {
    const exists = yield* fileExists(projectDir, path);
    if (!exists) {
      notes.push(`${path} absent — skipped`);
      return false;
    }
    const source = yield* readText(projectDir, path);
    if (!source.includes("withZephyr")) {
      notes.push(`${path}: no Zephyr wiring — left untouched`);
      return false;
    }

    const lang = langOf(path);
    let next = source;

    const ifBlocks = removeZephyrIfBlocks(next, lang);
    next = ifBlocks.next;
    if (ifBlocks.removed > 0) {
      notes.push(`${path}: removed ${ifBlocks.removed} withZephyr deploy block(s)`);
    }

    const ternary = unwrapZephyrTernary(next, lang);
    next = ternary.next;
    if (ternary.unwrapped) {
      notes.push(`${path}: unwrapped the shouldDeploy ? withZephyr(...) : base default export`);
    }

    next = stripUnusedImports(next, path, notes);

    if (next !== source && !dryRun) yield* writeText(projectDir, path, next);
    return next !== source;
  });

const stripZephyrDeps = (
  projectDir: string,
  dryRun: boolean,
  notes: string[],
): Effect.Effect<string[], Error> =>
  Effect.gen(function* () {
    const changed: string[] = [];
    const pkgPaths = yield* listFiles(
      projectDir,
      "{package.json,ui/package.json,api/package.json,plugins/*/package.json}",
    );
    for (const pkgPath of pkgPaths) {
      const source = yield* readText(projectDir, pkgPath);
      const pkg = JSON.parse(source) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        workspaces?: { catalog?: Record<string, string> };
      };
      let modified = false;
      for (const dep of ZEPHYR_DEPS) {
        for (const field of ["dependencies", "devDependencies"] as const) {
          if (pkg[field] && dep in pkg[field]) {
            delete pkg[field][dep];
            modified = true;
            notes.push(`${pkgPath}: removed ${dep} from ${field}`);
          }
        }
      }
      if (pkg.workspaces?.catalog) {
        for (const dep of ZEPHYR_DEPS) {
          if (dep in pkg.workspaces.catalog) {
            delete pkg.workspaces.catalog[dep];
            modified = true;
            notes.push(`${pkgPath}: removed ${dep} from the catalog`);
          }
        }
      }
      if (modified) {
        if (!dryRun) {
          yield* writeText(projectDir, pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
        }
        changed.push(pkgPath);
      }
    }
    return changed;
  });

export const retireZephyr = (
  projectDir: string,
  dryRun: boolean,
): Effect.Effect<StepResult, Error> =>
  Effect.gen(function* () {
    const writes: string[] = [];
    const notes: string[] = [
      "v2 deploys run through the bos deploy train (bundle upload + FastKV publish + image + Railway) — Zephyr wiring is retired",
      "production URLs in the authored descriptor are from the last v1 Zephyr deploy; the first v2 deploy replaces them",
    ];

    const configs = ["ui/rsbuild.config.ts", "api/rspack.config.js"];
    const pluginConfigs = yield* listFiles(projectDir, "plugins/*/rspack.config.js");
    for (const path of [...configs, ...pluginConfigs]) {
      const changed = yield* rewriteBuildConfig(projectDir, path, dryRun, notes);
      if (changed) writes.push(path);
    }

    const depChanges = yield* stripZephyrDeps(projectDir, dryRun, notes);
    writes.push(...depChanges);

    if (writes.length === 0) {
      notes.push("no Zephyr wiring found — nothing to retire");
    }

    return { writes, deletes: [], notes };
  });
