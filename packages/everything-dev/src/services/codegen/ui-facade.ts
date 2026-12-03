import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { Effect, Schema } from "effect";
import { CORE_UI_PLUGIN_KEY } from "every-plugin/ui/manifest";
import type { RuntimeConfig } from "../../types";

export interface UiFacadeConsumer {
  readonly name: string;
  readonly workspaceRoot: string;
}

export interface UiFacadeResult {
  readonly generated: string[];
  readonly skipped: string[];
}

export class UiFacadeError extends Schema.TaggedError<UiFacadeError>()("UiFacadeError", {
  consumer: Schema.String,
  cause: Schema.String,
}) {
  override get message(): string {
    return `ui facade generation failed (${this.consumer}): ${this.cause}`;
  }
}

const FACADE_FILENAME = "src/ui.gen.ts";
const REVERSE_FACADE_DIR = "src/ui-remote.gen";
const TYPES_TREE_DIRNAME = "src/lib/ui-types.gen";
const PROVIDER_GEN_DIR = join(".bos", "ui-types");

export interface UiFacadeSource {
  readonly key: string;
  readonly root: string;
  readonly entryRel: string;
  readonly expose: string;
  readonly relFromProject: string;
}

export function facadeSourcesOf(config: RuntimeConfig, configDir: string): UiFacadeSource[] {
  const sources: UiFacadeSource[] = [];
  const push = (key: string, root: string, entryRel: string, expose: string): void => {
    const relFromProject = relative(configDir, root).split("\\").join("/");
    if (!existsSync(join(root, entryRel))) return;
    sources.push({ key, root, entryRel, expose, relFromProject });
  };
  if (config.ui?.source === "local" && config.ui.localPath) {
    push(
      CORE_UI_PLUGIN_KEY,
      config.ui.localPath,
      join("src", "components", "expose.ts"),
      "./components",
    );
  }
  for (const [key, plugin] of Object.entries(config.plugins ?? {})) {
    const ui = plugin?.ui;
    if (ui?.source === "local" && ui.localPath) {
      push(key, ui.localPath, join("src", "ui-exports.ts"), "./ui");
    }
  }
  return sources;
}

export function uiFacadeConsumers(runtimeConfig: RuntimeConfig): UiFacadeConsumer[] {
  const providerPath =
    runtimeConfig.ui?.source === "local" ? (runtimeConfig.ui.localPath ?? undefined) : undefined;
  const consumers: UiFacadeConsumer[] = [];
  const authUi = runtimeConfig.auth?.ui;
  if (authUi?.source === "local" && authUi.localPath) {
    consumers.push({ name: "auth", workspaceRoot: authUi.localPath });
  }
  for (const [key, plugin] of Object.entries(runtimeConfig.plugins ?? {})) {
    const ui = plugin?.ui;
    if (ui?.source === "local" && ui.localPath) {
      consumers.push({ name: key, workspaceRoot: ui.localPath });
    }
  }
  const seen = new Set<string>();
  return consumers.filter((consumer) => {
    if (consumer.workspaceRoot === providerPath || seen.has(consumer.workspaceRoot)) return false;
    if (!existsSync(join(consumer.workspaceRoot, "src"))) return false;
    seen.add(consumer.workspaceRoot);
    return true;
  });
}

function emitSourceDeclarations(source: UiFacadeSource, projectRoot: string): string {
  const entry = join(source.root, source.entryRel);
  if (!existsSync(join(source.root, "tsconfig.json"))) {
    throw new Error(`ui source "${source.key}" has no tsconfig.json — cannot emit declarations`);
  }
  const genDir = join(PROVIDER_GEN_DIR, source.key);
  const outDir = join(genDir, "types");
  const emittedEntry = join(
    outDir,
    relative(projectRoot, source.root).split("\\").join("/"),
    source.entryRel.replace(/\.tsx?$/, ".d.ts"),
  );
  const newestSource = newestSourceMtime(source.root);
  if (existsSync(emittedEntry) && statSync(emittedEntry).mtimeMs >= newestSource) {
    return outDir;
  }
  mkdirSync(genDir, { recursive: true });
  writeFileSync(
    join(genDir, "tsconfig.json"),
    `${JSON.stringify(
      {
        extends: relative(genDir, join(source.root, "tsconfig.json")).split("\\").join("/"),
        include: [relative(genDir, entry).split("\\").join("/")],
        compilerOptions: {
          noEmit: false,
          declaration: true,
          emitDeclarationOnly: true,
          rootDir: relative(genDir, projectRoot).split("\\").join("/"),
          outDir: "./types",
        },
      },
      null,
      2,
    )}\n`,
  );
  const result = spawnSync(
    process.execPath,
    [resolveTscBinary(), "-p", join(genDir, "tsconfig.json")],
    { encoding: "utf8" },
  );
  if (result.status !== 0 || !existsSync(emittedEntry)) {
    throw new Error(
      `declaration emit for "${source.key}" failed:\n${[result.stdout, result.stderr]
        .filter(Boolean)
        .join("\n")}`,
    );
  }
  return outDir;
}

function newestSourceMtime(root: string): number {
  if (!existsSync(root)) return 0;
  let newest = 0;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        newest = Math.max(newest, statSync(path).mtimeMs);
      }
    }
  };
  walk(root);
  return newest;
}

function resolveTscBinary(): string {
  try {
    const req = createRequire(join(import.meta.dirname, "package.json"));
    const pkgJsonPath = req.resolve("typescript/package.json");
    return join(dirname(pkgJsonPath), "bin", "tsc");
  } catch {
    return "tsc";
  }
}

function rewriteAliasSpecifiers(content: string, fromFile: string, treeRoot: string): string {
  const target = (alias: string): string => {
    let rel = relative(dirname(fromFile), join(treeRoot, alias)).split("\\").join("/");
    if (!rel.startsWith(".")) rel = `./${rel}`;
    return rel;
  };
  return content
    .replace(/from "@\/([^"]+)"/g, (_match, alias: string) => `from "${target(alias)}"`)
    .replace(/import\("@\/([^"]+)"\)/g, (_match, alias: string) => `import("${target(alias)}")`);
}

function writeIfChanged(path: string, content: string): boolean {
  if (existsSync(path) && readFileSync(path, "utf8") === content) return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return true;
}

interface BarrelExport {
  readonly name: string;
  readonly kind: "type" | "value";
  readonly from: string;
}

function parseBarrelExports(indexDts: string): BarrelExport[] {
  const exports: BarrelExport[] = [];
  for (const match of indexDts.matchAll(/export \{([^}]+)\} from "([^"]+)";/g)) {
    const [, names, from] = match;
    for (const raw of (names ?? "").split(",")) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("type ")) {
        exports.push({ name: trimmed.slice(5).trim(), kind: "type", from: from ?? "" });
      } else {
        exports.push({ name: trimmed, kind: "value", from: from ?? "" });
      }
    }
  }
  return exports;
}

const COMPONENT_TYPE_PATTERN =
  /JSX\.Element|ReactElement\b|ReactPortal\b|ExoticComponent|ComponentType\b|ComponentClass|JSXElementConstructor/;
const PASCAL_CASE = /^[A-Z][A-Za-z0-9]*$/;
const MEMBER_TYPE_PATTERN = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+(?:<.*>)?$/;

function resolveExportOrigin(
  barrelDir: string,
  entry: BarrelExport,
): { kind: "component" } | { kind: "bare"; from: string } | { kind: "other" } {
  if (entry.kind === "type") return { kind: "other" };
  if (!entry.from.startsWith(".")) return { kind: "bare", from: entry.from };
  let current = { dir: barrelDir, from: entry.from, name: entry.name };
  for (let depth = 0; depth < 5; depth++) {
    const base = join(current.dir, current.from);
    const file = resolveDeclarationFile(base);
    if (!file) return { kind: "other" };
    const content = readFileSync(file, "utf8");
    const chained = chainTarget(content, current.name);
    if (chained !== undefined) {
      if (!chained.startsWith(".")) return { kind: "bare", from: chained };
      current = { dir: dirname(file), from: chained, name: current.name };
      continue;
    }
    const functionType = functionReturnType(content, current.name);
    if (functionType !== undefined) {
      return COMPONENT_TYPE_PATTERN.test(functionType) ? { kind: "component" } : { kind: "other" };
    }
    const constType = constTypeOf(content, current.name);
    if (constType === undefined) return { kind: "other" };
    if (COMPONENT_TYPE_PATTERN.test(constType)) return { kind: "component" };
    const stripped = constType.trim().replace(/^typeof\s+/, "");
    if (MEMBER_TYPE_PATTERN.test(stripped) && PASCAL_CASE.test(current.name)) {
      return { kind: "component" };
    }
    return { kind: "other" };
  }
  return { kind: "other" };
}

function resolveDeclarationFile(base: string): string | undefined {
  for (const candidate of [`${base}.d.ts`, join(base, "index.d.ts")]) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function chainTarget(content: string, name: string): string | undefined {
  for (const match of content.matchAll(/export \{([^}]+)\} from "([^"]+)";/g)) {
    const names = (match[1] ?? "")
      .split(",")
      .map((raw) => raw.trim())
      .filter((raw) => !raw.startsWith("type "));
    if (names.includes(name)) return match[2];
  }
  return undefined;
}

function functionReturnType(content: string, name: string): string | undefined {
  const decl = content.search(new RegExp(`(?:export )?declare function ${name}\\b`));
  if (decl < 0) return undefined;
  let depth = 0;
  let i = content.indexOf("(", decl);
  if (i < 0) return undefined;
  for (; i < content.length; i++) {
    const ch = content[i];
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) break;
    }
  }
  i++;
  while (i < content.length && content[i] !== ":" && content[i] !== ";" && content[i] !== "{") i++;
  if (content[i] !== ":") return undefined;
  const end = content.indexOf(";", i);
  return content.slice(i + 1, end === -1 ? content.length : end);
}

function constTypeOf(content: string, name: string): string | undefined {
  const match = content.match(new RegExp(`(?:export )?declare const ${name}\\b[^:;]*: ([^;]+);`));
  return match?.[1];
}

interface FacadeSurface {
  readonly components: string[];
  readonly types: string[];
  readonly bare: Array<{ from: string; names: string[] }>;
}

function facadeSurface(treeRoot: string, entryRel: string): FacadeSurface {
  const exposeDts = join(treeRoot, entryRel.replace(/\.tsx?$/, ".d.ts"));
  const barrelDir = dirname(exposeDts);
  const surface: FacadeSurface = { components: [], types: [], bare: [] };
  for (const entry of parseBarrelExports(readFileSync(exposeDts, "utf8"))) {
    if (entry.kind === "type") {
      surface.types.push(entry.name);
      continue;
    }
    const origin = resolveExportOrigin(barrelDir, entry);
    if (origin.kind === "component") {
      surface.components.push(entry.name);
    } else if (origin.kind === "bare" && !/^[@#]\//.test(origin.from)) {
      const bare = surface.bare.find((candidate) => candidate.from === origin.from);
      if (bare) bare.names.push(entry.name);
      else surface.bare.push({ from: origin.from, names: [entry.name] });
    }
  }
  return surface;
}

function facadeContent(
  source: { key: string; expose: string },
  treeImportPath: string,
  surface: FacadeSurface,
): string {
  const lines: string[] = [
    "// GENERATED FILE — do not edit. Regenerated by `bos types gen` / `bos dev` /",
    "// `bos build` (gitignored). Typed facade over the composed ui source",
    `// "${source.key}" (${source.expose} expose — ADR 0059 §4, ADR 0064):`,
    "// components resolve the source through the runtime compose payload, are",
    "// typed against its emitted declarations, and render real markup on the",
    "// server through the compose session's SSR expose resolver — the client",
    "// hydrates the same components once the expose lands; hooks and helpers",
    "// ride `loadComponents()` inside a client effect.",
    'import { remoteComponent, remoteModule, warmComponents } from "everything-dev/ui/remote";',
    "",
    `warmComponents("${source.key}", "${source.expose}");`,
  ];
  if (surface.components.length > 0) {
    lines.push("import type {");
    for (const name of surface.components) lines.push(`  ${name} as ${aliasOf(name)},`);
    lines.push(`} from "${treeImportPath}";`);
  }
  lines.push("");
  lines.push("export const loadComponents = () =>");
  lines.push(
    `  remoteModule<typeof import("${treeImportPath}")>("${source.key}", "${source.expose}");`,
  );
  for (const name of surface.components) {
    lines.push("");
    lines.push(
      `export const ${name} = remoteComponent("${source.key}", "${source.expose}", "${name}") as unknown as typeof ${aliasOf(name)};`,
    );
  }
  for (const bare of surface.bare) {
    lines.push("");
    lines.push(`export { ${bare.names.join(", ")} } from "${bare.from}";`);
  }
  if (surface.types.length > 0) {
    lines.push("");
    lines.push(`export type { ${surface.types.join(", ")} } from "${treeImportPath}";`);
  }
  lines.push("");
  return lines.join("\n");
}

const aliasOf = (name: string): string => `${name}_f`;

export const emitUiFacadesEffect = Effect.fn("emitUiFacades")(function* (
  configDir: string,
  runtimeConfig: RuntimeConfig,
  opts?: { strict?: boolean },
): Effect.fn.Return<UiFacadeResult, UiFacadeError> {
  const result: UiFacadeResult = { generated: [], skipped: [] };
  const projectRoot = resolve(configDir);
  const sources = facadeSourcesOf(runtimeConfig, projectRoot);
  const consumers = uiFacadeConsumers(runtimeConfig);

  const workspaces = new Map<string, string>();
  if (runtimeConfig.ui?.source === "local" && runtimeConfig.ui.localPath) {
    workspaces.set(runtimeConfig.ui.localPath, "ui");
  }
  for (const consumer of consumers) workspaces.set(consumer.workspaceRoot, consumer.name);

  const failures: string[] = [];
  const emitted = new Set<string>();
  const declarationsBySource = new Map<string, string>();
  for (const source of sources) {
    try {
      declarationsBySource.set(source.key, emitSourceDeclarations(source, projectRoot));
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      if (opts?.strict) {
        return yield* new UiFacadeError({ consumer: source.key, cause: detail });
      }
      console.warn(`[ui-facade] declarations for "${source.key}" skipped: ${detail}`);
      failures.push(detail);
    }
  }

  for (const [workspaceRoot, consumerName] of workspaces) {
    for (const source of sources) {
      if (source.root === workspaceRoot) continue;
      const outTree = declarationsBySource.get(source.key);
      if (!outTree) continue;
      const facadePath =
        source.key === CORE_UI_PLUGIN_KEY
          ? join(workspaceRoot, FACADE_FILENAME)
          : join(workspaceRoot, REVERSE_FACADE_DIR, `$${source.key}`, "ui", "index.ts");
      const dedupeKey = `${facadePath}`;
      try {
        const consumerTreeDir = join(workspaceRoot, TYPES_TREE_DIRNAME);
        const consumerSrcInTree = join(consumerTreeDir, source.relFromProject, "src");
        let copied = 0;
        for (const file of walkFiles(outTree)) {
          const treePath = relative(outTree, file).split("\\").join("/");
          const target = join(consumerTreeDir, treePath);
          const rewritten = rewriteAliasSpecifiers(
            readFileSync(file, "utf8"),
            target,
            consumerSrcInTree,
          );
          if (writeIfChanged(target, rewritten)) copied++;
        }
        const facadeDir = dirname(facadePath);
        const upRaw = relative(facadeDir, join(workspaceRoot, "src", "lib"))
          .split("\\")
          .join("/");
        const up = upRaw.startsWith(".") ? upRaw : `./${upRaw}`;
        const treeImportPath = `${up}/ui-types.gen/${source.relFromProject}/${source.entryRel.replace(/\.tsx?$/, "")}`;
        if (
          writeIfChanged(
            facadePath,
            facadeContent(
              source,
              treeImportPath,
              facadeSurface(consumerSrcInTree, source.entryRel.replace(/^src\//, "")),
            ),
          )
        ) {
          copied++;
        }
        if (copied > 0 && !emitted.has(dedupeKey)) {
          emitted.add(dedupeKey);
          result.generated.push(relativeOnCwd(facadePath));
        }
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : String(cause);
        if (opts?.strict) {
          return yield* new UiFacadeError({ consumer: consumerName, cause: detail });
        }
        console.warn(`[ui-facade] ${consumerName} <- ${source.key} skipped: ${detail}`);
        result.skipped.push(`${consumerName} <- ${source.key}: ${detail}`);
      }
    }
  }
  return result;
});

function walkFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(root);
  return files;
}

function relativeOnCwd(path: string): string {
  return relative(process.cwd(), path).split("\\").join("/");
}
