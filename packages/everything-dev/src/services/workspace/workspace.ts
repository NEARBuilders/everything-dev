import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { Data } from "effect";
import { globSync, hasMagic } from "glob";
import { parse } from "yaml";
import { BUILD_REPORT_FILENAME } from "../../infra/filenames";
import { run } from "../../utils/run";
import type {
  RemoteBuildCache,
  RemoteBuildCacheDistRecord,
  RemoteBuildCacheFile,
  RemoteBuildCacheKey,
} from "./remote-build-cache";

export interface WorkspaceMember {
  readonly name: string;
  readonly dir: string;
  readonly localDeps: readonly string[];
}

export interface WorkspaceRoot {
  readonly dir: string;
  readonly members: readonly WorkspaceMember[];
}

export interface DepsReport {
  readonly rebuilt: readonly WorkspaceMember[];
  readonly fresh: readonly WorkspaceMember[];
}

export interface DepsBuildFailureEntry {
  readonly member: WorkspaceMember;
  readonly exitCode: number;
  readonly output: string;
}

export class DepsBuildFailure extends Data.TaggedError("DepsBuildFailure")<{
  readonly failures: readonly DepsBuildFailureEntry[];
}> {
  override get message() {
    const detail = this.failures
      .map(
        (failure) =>
          `${failure.member.name} (exit ${failure.exitCode})\n${outputTail(failure.output)}`,
      )
      .join("\n\n");
    return `workspace dependency builds failed:\n${detail}`;
  }
}

const workspaceRootCache = new Map<string, WorkspaceRoot | null>();

export function clearWorkspaceRootCache(): void {
  workspaceRootCache.clear();
}

export function findWorkspaceRoot(startDir: string): WorkspaceRoot | null {
  const key = resolve(startDir);
  const cached = workspaceRootCache.get(key);
  if (cached !== undefined) return cached;
  const found = discoverWorkspaceRoot(key);
  workspaceRootCache.set(key, found);
  return found;
}

function discoverWorkspaceRoot(dir: string): WorkspaceRoot | null {
  let current = dir;
  while (true) {
    const root = readWorkspaceRootAt(current);
    if (root) return root;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function readWorkspaceRootAt(dir: string): WorkspaceRoot | null {
  // v2 (ADR 0026): globs live in pnpm-workspace.yaml; pre-v2 keeps the package.json fallback.
  const yamlPath = join(dir, "pnpm-workspace.yaml");
  if (existsSync(yamlPath)) {
    const doc = parse(readFileSync(yamlPath, "utf8")) as { packages?: unknown } | null;
    const globs = workspaceGlobsFromYaml(doc?.packages);
    if (globs) return readWorkspaceMembers(dir, globs);
  }

  const manifestPath = join(dir, "package.json");
  if (!existsSync(manifestPath)) return null;
  const manifest = readManifest(manifestPath);
  if (!manifest) return null;
  const globs = workspaceGlobs(manifest.workspaces);
  if (!globs) return null;

  return readWorkspaceMembers(dir, globs);
}

function workspaceGlobsFromYaml(packages: unknown): string[] | null {
  if (!Array.isArray(packages)) return null;
  const globs = packages.filter((glob): glob is string => typeof glob === "string");
  return globs.length > 0 ? globs : null;
}

function readWorkspaceMembers(dir: string, globs: readonly string[]): WorkspaceRoot {
  const memberDirs = matchMemberDirs(dir, globs);
  const drafts: { name: string; dir: string; manifest: Record<string, unknown> }[] = [];
  for (const memberDir of memberDirs) {
    const memberManifest = readManifest(join(memberDir, "package.json"));
    if (!memberManifest || typeof memberManifest.name !== "string") continue;
    drafts.push({ name: memberManifest.name, dir: memberDir, manifest: memberManifest });
  }

  const names = new Set(drafts.map((draft) => draft.name));
  const members = drafts
    .map((draft) => ({
      name: draft.name,
      dir: draft.dir,
      localDeps: declaredDepNames(draft.manifest).filter((dep) => names.has(dep)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { dir, members };
}

function workspaceGlobs(workspaces: unknown): string[] | null {
  if (Array.isArray(workspaces)) {
    return workspaces.filter((glob): glob is string => typeof glob === "string");
  }
  if (workspaces && typeof workspaces === "object") {
    const packages = (workspaces as { packages?: unknown }).packages;
    if (Array.isArray(packages)) {
      return packages.filter((glob): glob is string => typeof glob === "string");
    }
  }
  return null;
}

function matchMemberDirs(rootDir: string, globs: readonly string[]): string[] {
  const found = new Set<string>();
  for (const glob of globs) {
    collectMemberDirs(rootDir, glob.split("/"), found);
  }
  return [...found].sort();
}

function collectMemberDirs(dir: string, segments: readonly string[], out: Set<string>): void {
  const [head, ...rest] = segments;
  if (!head) return;
  let entries: readonly { name: string; isDirectory(): boolean }[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (head !== "*" && head !== entry.name) continue;
    const child = join(dir, entry.name);
    if (rest.length === 0) out.add(child);
    else collectMemberDirs(child, rest, out);
  }
}

function readManifest(path: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function declaredDepNames(manifest: Record<string, unknown>): string[] {
  const names: string[] = [];
  for (const field of ["dependencies", "devDependencies"] as const) {
    const deps = manifest[field];
    if (deps && typeof deps === "object") {
      names.push(...Object.keys(deps as Record<string, unknown>));
    }
  }
  return names;
}

export function localDepsOf(
  root: WorkspaceRoot,
  targetDirs: readonly string[],
): readonly WorkspaceMember[] {
  const byName = new Map(root.members.map((member) => [member.name, member]));
  const byDir = new Map(root.members.map((member) => [member.dir, member]));
  const ordered: WorkspaceMember[] = [];
  const seen = new Set<string>();

  const visit = (member: WorkspaceMember): void => {
    if (seen.has(member.name)) return;
    seen.add(member.name);
    for (const dep of member.localDeps) {
      const depMember = byName.get(dep);
      if (depMember) visit(depMember);
    }
    ordered.push(member);
  };

  for (const targetDir of targetDirs) {
    const target = byDir.get(resolve(targetDir));
    if (!target) continue;
    for (const dep of target.localDeps) {
      const depMember = byName.get(dep);
      if (depMember) visit(depMember);
    }
  }

  return ordered;
}

export async function ensureFreshDeps(
  startDir: string,
  targetDirs: readonly string[],
  opts?: {
    readonly force?: boolean;
    /** ADR 0018 build-mode contract: every build child gets the same env; callers
     * passing nothing keep the ambient env (dev-time staleness rebuilds). */
    readonly env?: Record<string, string>;
    /** Staleness oracle seam (#424); force skips the oracle entirely. */
    readonly oracle?: StalenessOracle;
    readonly remote?: RemoteBuildCache | null;
  },
): Promise<DepsReport> {
  const root = findWorkspaceRoot(startDir);
  if (!root) return { rebuilt: [], fresh: [] };

  const closure = localDepsOf(root, targetDirs);
  const force = opts?.force ?? false;
  const oracle =
    opts?.oracle ??
    (root.members.length > 0
      ? contentHashStalenessOracle(root.dir, root.members, { remote: opts?.remote ?? null })
      : mtimeStalenessOracle);
  const judgements = await Promise.all(
    closure.map(async (member) => force || (await oracle.isStale(member))),
  );
  const rebuilt = closure.filter((_, index) => judgements[index]);
  const fresh = closure.filter((_, index) => !judgements[index]);

  const failures: DepsBuildFailureEntry[] = [];
  const builtOk: WorkspaceMember[] = [];
  // Layered order: dts emit resolves types through dependency dists, so
  // building the stale closure in parallel raced (rc.1 collapsed to `any`).
  for (const layer of buildLayers(rebuilt)) {
    const results = await Promise.allSettled(
      layer.map((member) =>
        run("pnpm", ["run", "build"], {
          cwd: member.dir,
          capture: true,
          env: opts?.env,
        }),
      ),
    );
    const layerFailures = results.flatMap((result, index) => {
      const member = layer[index];
      if (!member) return [];
      const value = result.status === "fulfilled" ? result.value : undefined;
      if (value && value.exitCode === 0) {
        builtOk.push(member);
        return [];
      }
      const output = value
        ? `${value.stdout}\n${value.stderr}`
        : result.status === "rejected"
          ? String(result.reason)
          : "";
      return [
        {
          member,
          exitCode: value ? (value.exitCode ?? 1) : 1,
          output,
        },
      ];
    });
    failures.push(...layerFailures);
    if (failures.length > 0) break;
  }
  if (failures.length > 0) throw new DepsBuildFailure({ failures });

  for (const member of builtOk) {
    await oracle.recordBuilt?.(member);
  }

  return { rebuilt, fresh };
}

export function buildLayers(members: readonly WorkspaceMember[]): readonly WorkspaceMember[][] {
  const byName = new Map(members.map((member) => [member.name, member]));
  const remaining = new Set(members.map((member) => member.name));
  const layers: WorkspaceMember[][] = [];
  while (remaining.size > 0) {
    const layer = members.filter(
      (member) =>
        remaining.has(member.name) &&
        member.localDeps.every((dep) => !byName.has(dep) || !remaining.has(dep)),
    );
    if (layer.length === 0) {
      throw new Error(`dependency cycle in workspace closure: ${[...remaining].join(", ")}`);
    }
    for (const member of layer) remaining.delete(member.name);
    layers.push(layer);
  }
  return layers;
}

async function isStaleMember(member: WorkspaceMember): Promise<boolean> {
  const oracle = distOracle(member.dir);
  if (!oracle) return false;
  return isWorkspaceDistStale(member.dir, oracle);
}

export type StalenessOracleKind = "mtime" | "content-hash";

/** Stale reasons (#483); the mtime oracle reports drift as input-hash-mismatch. */
export type StalenessReason =
  | "no-cache-entry"
  | "missing-dist"
  | "input-hash-mismatch"
  | "dist-hash-mismatch"
  | `dependency-stale:${string}`;

export interface StalenessVerdict {
  readonly stale: boolean;
  readonly reason: StalenessReason | null;
  readonly oracle: StalenessOracleKind;
}

export interface StalenessOracle {
  isStale(member: WorkspaceMember): Promise<boolean>;
  /** Post-build hook (#430): hash oracles persist the input hash. Optional. */
  recordBuilt?(member: WorkspaceMember): Promise<void>;
  /** Explain seam (#483): verdict, reason, oracle kind. Optional. */
  judge?(member: WorkspaceMember): Promise<StalenessVerdict>;
}

export const mtimeStalenessOracle: StalenessOracle = {
  isStale: isStaleMember,
  judge: async (member) => {
    const distEntry = distOracle(member.dir);
    if (!distEntry) return { stale: false, reason: null, oracle: "mtime" };
    if (!existsSync(join(member.dir, distEntry))) {
      return { stale: true, reason: "missing-dist", oracle: "mtime" };
    }
    const stale = await isWorkspaceDistStale(member.dir, distEntry);
    return { stale, reason: stale ? "input-hash-mismatch" : null, oracle: "mtime" };
  },
};

/** Explain seam fallback (#483): judge when present, else the boolean path. */
export async function judgeStaleness(
  oracle: StalenessOracle,
  member: WorkspaceMember,
): Promise<StalenessVerdict> {
  if (oracle.judge) return oracle.judge(member);
  const stale = await oracle.isStale(member);
  return { stale, reason: stale ? "input-hash-mismatch" : null, oracle: "mtime" };
}

const HASH_SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".bos", ".turbo", ".next"]);

type FileStatsManifest = Record<string, [number, number]>;

async function walkFileStats(
  dir: string,
  prefix = "",
  files: FileStatsManifest = {},
): Promise<FileStatsManifest> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    if (HASH_SKIP_DIRS.has(entry.name)) continue;
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await walkFileStats(join(dir, entry.name), relative, files);
    } else {
      const stats = await stat(join(dir, entry.name));
      files[relative] = [stats.mtimeMs, stats.size];
    }
  }
  return files;
}

function statsManifestEquals(recorded: FileStatsManifest, current: FileStatsManifest): boolean {
  if (Object.keys(recorded).length !== Object.keys(current).length) return false;
  for (const [relative, [mtimeMs, size]] of Object.entries(current)) {
    const saved = recorded[relative];
    if (!saved || saved[0] !== mtimeMs || saved[1] !== size) return false;
  }
  return true;
}

const INPUT_FORCED_EXCLUDE_DIRS = new Set([
  "node_modules",
  "dist",
  ".git",
  ".bos",
  ".turbo",
  ".next",
]);

const BUILD_CONFIG_GLOBS = [
  "tsdown.config.ts",
  "tsup.config.ts",
  "rsbuild.config.*",
  "rspack.config.*",
  ".every-plugin/rspack.config.generated.mjs",
  "build.config.ts",
  "drizzle.config.ts",
  "velite.config.ts",
];

const FALLBACK_INPUT_GLOB = "src/**/*";
const MAX_TSCONFIG_CHAIN_DEPTH = 32;

interface TsconfigLevel {
  dir: string;
  path: string;
  config: {
    extends?: string | string[];
    files?: unknown;
    include?: unknown;
    exclude?: unknown;
  };
}

interface InputSpec {
  baseDir: string;
  patterns: string[];
}

function isInputDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function expandInputPattern(pattern: string, baseDir: string, memberDir: string): string[] {
  const matchable =
    !hasMagic(pattern) && isInputDirectory(join(baseDir, pattern))
      ? join(pattern, "**", "*")
      : pattern;
  let matches: string[];
  try {
    matches = globSync(matchable, { cwd: baseDir, nodir: true, dot: true });
  } catch {
    return [];
  }
  return matches.map((match) => relative(memberDir, resolve(baseDir, match)));
}

function isForcedExcludedInput(input: string): boolean {
  const segments = input.split("/");
  const basename = segments[segments.length - 1] ?? "";
  if (basename.endsWith(".tsbuildinfo")) return true;
  for (const segment of segments) {
    if (INPUT_FORCED_EXCLUDE_DIRS.has(segment)) return true;
  }
  return input.startsWith("src/") && input.endsWith(".d.ts");
}

function readTsconfigLevel(path: string): TsconfigLevel | null {
  try {
    const config = JSON.parse(readFileSync(path, "utf8")) as TsconfigLevel["config"];
    if (!config || typeof config !== "object" || Array.isArray(config)) return null;
    return { dir: dirname(path), path, config };
  } catch {
    return null;
  }
}

function stringArrayField(value: unknown): string[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return null;
  const entries: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return null;
    entries.push(entry);
  }
  return entries;
}

function extendsEntriesOf(config: TsconfigLevel["config"]): string[] | null {
  if (config.extends === undefined) return [];
  if (typeof config.extends === "string") return [config.extends];
  if (Array.isArray(config.extends) && config.extends.every((e) => typeof e === "string")) {
    return [...config.extends];
  }
  return null;
}

function resolveExtendsTarget(baseDir: string, entry: string): string | null {
  if (entry.startsWith("./") || entry.startsWith("../") || isAbsolute(entry)) {
    const direct = resolve(baseDir, entry);
    if (existsSync(direct)) return direct;
    return direct.endsWith(".json") ? null : existsSync(`${direct}.json`) ? `${direct}.json` : null;
  }
  const jsonEntry = entry.endsWith(".json") ? entry : `${entry}.json`;
  const candidates = [
    join(baseDir, "node_modules", jsonEntry),
    join(baseDir, "node_modules", entry, "tsconfig.json"),
    join(baseDir, entry),
    join(baseDir, jsonEntry),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function collectTsconfigLevels(
  entryPath: string,
  visited: ReadonlySet<string>,
): TsconfigLevel[] | null {
  if (visited.has(entryPath) || visited.size >= MAX_TSCONFIG_CHAIN_DEPTH) return null;
  const branchVisited = new Set(visited);
  branchVisited.add(entryPath);
  const level = readTsconfigLevel(entryPath);
  if (!level) return null;
  const parentEntries = extendsEntriesOf(level.config);
  if (!parentEntries) return null;
  const chain: TsconfigLevel[] = [];
  for (const entry of parentEntries) {
    const target = resolveExtendsTarget(level.dir, entry);
    if (!target) return null;
    const parentChain = collectTsconfigLevels(target, branchVisited);
    if (!parentChain) return null;
    chain.push(...parentChain);
  }
  chain.push(level);
  return chain;
}

function mergeTsconfigInputSpecs(
  levels: TsconfigLevel[],
): { files: InputSpec | null; include: InputSpec | null; exclude: InputSpec | null } | null {
  let files: InputSpec | null = null;
  let include: InputSpec | null = null;
  let exclude: InputSpec | null = null;
  for (const level of levels) {
    const nextFiles = stringArrayField(level.config.files);
    const nextInclude = stringArrayField(level.config.include);
    const nextExclude = stringArrayField(level.config.exclude);
    if (nextFiles === null || nextInclude === null || nextExclude === null) return null;
    if (nextFiles) files = { baseDir: level.dir, patterns: nextFiles };
    if (nextInclude) include = { baseDir: level.dir, patterns: nextInclude };
    if (nextExclude) exclude = { baseDir: level.dir, patterns: nextExclude };
  }
  return { files, include, exclude };
}

function resolveTsconfigSourceInputs(levels: TsconfigLevel[], memberDir: string): string[] | null {
  const specs = mergeTsconfigInputSpecs(levels);
  if (!specs) return null;
  if (!specs.files && !specs.include) return null;
  const inputs = new Set<string>();
  for (const spec of [specs.files, specs.include]) {
    if (!spec) continue;
    for (const pattern of spec.patterns) {
      for (const match of expandInputPattern(pattern, spec.baseDir, memberDir)) inputs.add(match);
    }
  }
  if (specs.exclude) {
    const excluded = new Set<string>();
    for (const pattern of specs.exclude.patterns) {
      for (const match of expandInputPattern(pattern, specs.exclude.baseDir, memberDir)) {
        excluded.add(match);
      }
    }
    for (const match of excluded) inputs.delete(match);
  }
  return [...inputs];
}

function addFallbackSourceInputs(inputs: Set<string>, memberDir: string): void {
  for (const match of expandInputPattern(FALLBACK_INPUT_GLOB, memberDir, memberDir)) {
    if (!isForcedExcludedInput(match)) inputs.add(match);
  }
}

export function resolveMemberInputs(member: WorkspaceMember): string[] {
  return resolveInputManifest(member.dir);
}

function resolveInputManifest(memberDir: string): string[] {
  const inputs = new Set<string>();
  if (existsSync(join(memberDir, "package.json"))) inputs.add("package.json");
  for (const pattern of BUILD_CONFIG_GLOBS) {
    for (const match of expandInputPattern(pattern, memberDir, memberDir)) inputs.add(match);
  }
  const tsconfigPath = join(memberDir, "tsconfig.json");
  if (existsSync(tsconfigPath)) {
    inputs.add("tsconfig.json");
    const levels = collectTsconfigLevels(tsconfigPath, new Set());
    const resolved = levels === null ? null : resolveTsconfigSourceInputs(levels, memberDir);
    if (levels && resolved) {
      for (const level of levels) inputs.add(relative(memberDir, level.path));
      for (const match of resolved) {
        if (!isForcedExcludedInput(match)) inputs.add(match);
      }
    } else {
      addFallbackSourceInputs(inputs, memberDir);
    }
  } else {
    addFallbackSourceInputs(inputs, memberDir);
  }
  return [...inputs].sort();
}

async function hashWorkspaceTree(
  dir: string,
  hash: ReturnType<typeof createHash>,
  prefix = "",
  files?: FileStatsManifest,
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    if (HASH_SKIP_DIRS.has(entry.name)) continue;
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await hashWorkspaceTree(join(dir, entry.name), hash, relative, files);
    } else {
      const path = join(dir, entry.name);
      hash.update(relative);
      hash.update(await readFile(path));
      if (files) {
        const stats = await stat(path);
        files[relative] = [stats.mtimeMs, stats.size];
      }
    }
  }
}

interface SelfHashResult {
  selfHash: string;
  files: FileStatsManifest;
}

async function computeSelfHash(member: WorkspaceMember, envKey: string): Promise<SelfHashResult> {
  const hash = createHash("sha256");
  const files: FileStatsManifest = {};
  for (const input of resolveInputManifest(member.dir)) {
    const path = join(member.dir, input);
    hash.update(input);
    hash.update(await readFile(path));
    const stats = await stat(path);
    files[input] = [stats.mtimeMs, stats.size];
  }
  hash.update(envKey);
  return { selfHash: hash.digest("hex"), files };
}

async function inputStatsManifest(memberDir: string): Promise<FileStatsManifest> {
  const files: FileStatsManifest = {};
  for (const input of resolveInputManifest(memberDir)) {
    const stats = await stat(join(memberDir, input));
    files[input] = [stats.mtimeMs, stats.size];
  }
  return files;
}

function composeInputHash(selfHash: string, depEntries: readonly [string, string][]): string {
  const hash = createHash("sha256");
  hash.update(selfHash);
  hash.update(
    depEntries
      .map(([dep, depHash]) => `${dep}:${depHash}`)
      .sort()
      .join("|"),
  );
  return hash.digest("hex");
}

interface DistOutputRecord {
  entry: string;
  hash: string;
  anchorHash: string;
  files: FileStatsManifest;
}

function distRootSegment(distEntry: string): string | null {
  const normalized = distEntry.replace(/^\.\//, "");
  const segments = normalized.split("/");
  return segments.length > 1 ? (segments[0] ?? null) : null;
}

async function hashDistOutput(memberDir: string, distEntry: string): Promise<DistOutputRecord> {
  const hash = createHash("sha256");
  const files: FileStatsManifest = {};
  const root = distRootSegment(distEntry);
  if (root) {
    await hashWorkspaceTree(join(memberDir, root), hash, root, files);
  }
  const normalized = distEntry.replace(/^\.\//, "");
  hash.update(normalized);
  const entryPath = join(memberDir, distEntry);
  const entryBytes = await readFile(entryPath);
  hash.update(entryBytes);
  const entryStats = await stat(entryPath);
  files[normalized] = [entryStats.mtimeMs, entryStats.size];
  const anchorHash = createHash("sha256").update(entryBytes).digest("hex");
  return { entry: distEntry, hash: hash.digest("hex"), anchorHash, files };
}

/** Dist integrity (#482): entry bytes verified every judgement; siblings ride the stats fast path. */
async function distIntegrityReason(
  memberDir: string,
  distEntry: string,
  record: DistOutputRecord | undefined,
): Promise<StalenessReason | null> {
  if (!record) return "dist-hash-mismatch";
  const anchor = createHash("sha256");
  anchor.update(await readFile(join(memberDir, distEntry)));
  if (anchor.digest("hex") !== record.anchorHash) return "dist-hash-mismatch";
  const root = distRootSegment(distEntry);
  if (!root) return null;
  if (statsManifestEquals(record.files, await walkFileStats(join(memberDir, root), root))) {
    return null;
  }
  const current = await hashDistOutput(memberDir, distEntry);
  return current.hash === record.hash ? null : "dist-hash-mismatch";
}

interface BuildCacheEntry {
  hash?: string;
  selfHash?: string;
  envKey?: string;
  files?: FileStatsManifest;
  deps?: Record<string, string>;
  dist?: DistOutputRecord;
}

/** v2 cache (#481/#482): stats manifest + dist record per member; pre-v2 caches fail the version gate wholesale. */
const BUILD_CACHE_VERSION = 2;

interface BuildCacheFile {
  version: number;
  members: Record<string, BuildCacheEntry>;
}

/**
 * Content-hash oracle (#430): fresh when the recorded input hash (declared
 * inputs + transitive dep hashes + env) matches and the dist bytes (#482)
 * still match; unknown errs toward building. #481: stats manifests skip
 * content reads; the cache lives at <workspaceRoot>/.bos/build-cache.json.
 */
export function contentHashStalenessOracle(
  rootDir: string,
  members: readonly WorkspaceMember[],
  opts?: {
    readonly remote?: RemoteBuildCache | null;
    readonly onWarn?: (message: string) => void;
  },
): StalenessOracle {
  const cachePath = join(rootDir, ".bos", "build-cache.json");
  const envKey = `${process.env.NODE_ENV ?? ""}|${process.env.DEPLOY ?? ""}`;
  const byName = new Map(members.map((member) => [member.name, member]));
  const remote = opts?.remote ?? null;
  const onWarn = opts?.onWarn ?? ((message: string) => console.warn(message));
  const remoteRestores = remote ? new Map<string, Promise<boolean>>() : null;
  const writeChain: { promise: Promise<void> } = { promise: Promise.resolve() };

  const enqueueWriteThrough = async (name: string, entry: BuildCacheEntry): Promise<void> => {
    const task = writeChain.promise.then(() => {
      const cacheNow = readCache();
      cacheNow.members[name] = entry;
      writeCache(cacheNow);
    });
    writeChain.promise = task;
    await task;
  };

  const readCache = (): BuildCacheFile => {
    try {
      const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as Partial<BuildCacheFile> | null;
      if (
        parsed?.version !== BUILD_CACHE_VERSION ||
        typeof parsed.members !== "object" ||
        parsed.members === null
      ) {
        return { version: BUILD_CACHE_VERSION, members: {} };
      }
      return { version: BUILD_CACHE_VERSION, members: parsed.members };
    } catch {
      return { version: BUILD_CACHE_VERSION, members: {} };
    }
  };

  const writeCache = (cache: BuildCacheFile) => {
    try {
      mkdirSync(join(rootDir, ".bos"), { recursive: true });
      writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`);
    } catch {
      // An unwritable cache only costs rebuilds — never fail the train.
    }
  };

  interface MemberJudgement {
    verdict: StalenessVerdict;
    inputHash: string;
  }

  const createJudgementPass = (cache: Record<string, BuildCacheEntry>) => {
    // Fresh memo per pass; a previous pass's hashes must not leak.
    const memo = new Map<string, Promise<MemberJudgement>>();

    const resolveSelfHash = async (
      member: WorkspaceMember,
      entry: BuildCacheEntry | undefined,
    ): Promise<{ selfHash: string; files: FileStatsManifest }> => {
      if (entry?.selfHash && entry.envKey === envKey && entry.files) {
        if (statsManifestEquals(entry.files, await inputStatsManifest(member.dir))) {
          return { selfHash: entry.selfHash, files: entry.files };
        }
      }
      return computeSelfHash(member, envKey);
    };

    const judgeVerdict = async (
      member: WorkspaceMember,
      entry: BuildCacheEntry | undefined,
      depEntries: readonly [string, string][],
      inputHash: string,
    ): Promise<StalenessVerdict> => {
      const distEntry = distOracle(member.dir);
      if (!distEntry || !existsSync(join(member.dir, distEntry))) {
        return { stale: true, reason: "missing-dist", oracle: "content-hash" };
      }
      if (!entry?.hash) {
        return { stale: true, reason: "no-cache-entry", oracle: "content-hash" };
      }
      for (const [dep, depHash] of depEntries) {
        if (entry.deps?.[dep] !== depHash) {
          return { stale: true, reason: `dependency-stale:${dep}`, oracle: "content-hash" };
        }
      }
      if (entry.hash !== inputHash) {
        return { stale: true, reason: "input-hash-mismatch", oracle: "content-hash" };
      }
      const distReason = await distIntegrityReason(member.dir, distEntry, entry.dist);
      if (distReason) return { stale: true, reason: distReason, oracle: "content-hash" };
      return { stale: false, reason: null, oracle: "content-hash" };
    };

    const discardRestoredDist = (memberDir: string, distEntry: string): void => {
      const root = distRootSegment(distEntry);
      if (root) rmSync(join(memberDir, root), { recursive: true, force: true });
      else rmSync(join(memberDir, distEntry), { force: true });
    };

    const restoreFromRemote = async (
      member: WorkspaceMember,
      inputHash: string,
      depEntries: readonly [string, string][],
      self: { selfHash: string; files: FileStatsManifest },
    ): Promise<boolean> => {
      if (!remote) return false;
      try {
        const distEntry = distOracle(member.dir);
        if (!distEntry) return false;
        const key: RemoteBuildCacheKey = { member: member.name, inputHash, envKey };
        const hit = await remote.restore(key);
        if (!hit || hit.dist.entry !== distEntry) return false;
        discardRestoredDist(member.dir, distEntry);
        for (const file of hit.files) {
          const target = join(member.dir, file.path);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, file.bytes);
        }
        const recomputed: RemoteBuildCacheDistRecord = await hashDistOutput(member.dir, distEntry);
        if (recomputed.hash !== hit.dist.hash || recomputed.anchorHash !== hit.dist.anchorHash) {
          discardRestoredDist(member.dir, distEntry);
          onWarn(
            `[build-cache] remote restore for ${member.name} failed verification — discarding the restore`,
          );
          return false;
        }
        await enqueueWriteThrough(member.name, {
          hash: inputHash,
          selfHash: self.selfHash,
          envKey,
          files: self.files,
          deps: Object.fromEntries(depEntries),
          dist: recomputed,
        });
        return true;
      } catch (error) {
        onWarn(
          `[build-cache] remote restore failed for ${member.name} — judging stale: ` +
            `${error instanceof Error ? error.message : String(error)}`,
        );
        return false;
      }
    };

    const judgeMember = (member: WorkspaceMember): Promise<MemberJudgement> => {
      const cached = memo.get(member.name);
      if (cached) return cached;
      const computed = (async (): Promise<MemberJudgement> => {
        const entry = cache[member.name];
        const depEntries: [string, string][] = [];
        for (const dep of member.localDeps) {
          const depMember = byName.get(dep);
          if (!depMember) continue;
          depEntries.push([dep, (await judgeMember(depMember)).inputHash]);
        }
        const self = await resolveSelfHash(member, entry);
        const inputHash = composeInputHash(self.selfHash, depEntries);
        let verdict = await judgeVerdict(member, entry, depEntries, inputHash);
        if (verdict.stale && remoteRestores) {
          const memoKey = `${member.name}:${inputHash}`;
          let pending = remoteRestores.get(memoKey);
          if (!pending) {
            pending = restoreFromRemote(member, inputHash, depEntries, self);
            remoteRestores.set(memoKey, pending);
          }
          if (await pending) {
            verdict = { stale: false, reason: null, oracle: "content-hash" };
          }
        }
        return { verdict, inputHash };
      })();
      memo.set(member.name, computed);
      return computed;
    };

    return judgeMember;
  };

  const judge = async (member: WorkspaceMember): Promise<StalenessVerdict> => {
    try {
      const judgeMember = createJudgementPass(readCache().members);
      return (await judgeMember(member)).verdict;
    } catch {
      // Unreadable state judges stale; explain must never crash the caller.
      return { stale: true, reason: "input-hash-mismatch", oracle: "content-hash" };
    }
  };

  return {
    judge,
    isStale: async (member) => {
      try {
        return (await judge(member)).stale;
      } catch {
        return true;
      }
    },
    recordBuilt: async (member) => {
      let publishPlan:
        | {
            key: RemoteBuildCacheKey;
            dist: RemoteBuildCacheDistRecord;
            fileKeys: readonly string[];
          }
        | undefined;
      try {
        const cache = readCache();
        const judgeMember = createJudgementPass(cache.members);
        const depEntries: [string, string][] = [];
        for (const dep of member.localDeps) {
          const depMember = byName.get(dep);
          if (!depMember) continue;
          depEntries.push([dep, (await judgeMember(depMember)).inputHash]);
        }
        const { selfHash, files } = await computeSelfHash(member, envKey);
        const distEntry = distOracle(member.dir);
        const dist =
          distEntry && existsSync(join(member.dir, distEntry))
            ? await hashDistOutput(member.dir, distEntry)
            : undefined;
        const inputHash = composeInputHash(selfHash, depEntries);
        cache.members[member.name] = {
          hash: inputHash,
          selfHash,
          envKey,
          files,
          deps: Object.fromEntries(depEntries),
          ...(dist ? { dist } : {}),
        };
        writeCache(cache);
        if (remote && dist) {
          publishPlan = {
            key: { member: member.name, inputHash, envKey },
            dist: {
              entry: dist.entry,
              hash: dist.hash,
              anchorHash: dist.anchorHash,
              files: dist.files,
            },
            fileKeys: Object.keys(dist.files),
          };
        }
      } catch {
        // A failed recording costs a rebuild next run — never fail the build.
      }
      if (publishPlan) {
        try {
          const payload: RemoteBuildCacheFile[] = await Promise.all(
            publishPlan.fileKeys.map(async (path) => ({
              path,
              bytes: new Uint8Array(await readFile(join(member.dir, path))),
            })),
          );
          await remote?.publish({ ...publishPlan, files: payload });
        } catch (error) {
          onWarn(
            `[build-cache] remote publish skipped for ${member.name}: ` +
              `${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    },
  };
}

function distOracle(memberDir: string): string | null {
  const manifest = readManifest(join(memberDir, "package.json"));
  if (!manifest) return null;

  const exportsMap =
    manifest.exports && typeof manifest.exports === "object"
      ? (manifest.exports as Record<string, unknown>)
      : undefined;
  const entry = exportsMap?.["."];
  if (entry && typeof entry === "object") {
    for (const key of ["import", "default", "require", "types"] as const) {
      const value = (entry as Record<string, unknown>)[key];
      if (typeof value === "string" && !value.startsWith("./src")) return value;
    }
  }
  // Subpath-only packages (no root export): any dist import proves the build (tsdown emits every entry).
  if (exportsMap) {
    for (const value of Object.values(exportsMap)) {
      if (typeof value !== "object" || value === null) continue;
      for (const key of ["import", "default", "require"] as const) {
        const candidate = (value as Record<string, unknown>)[key];
        if (typeof candidate === "string" && !candidate.startsWith("./src")) return candidate;
      }
    }
  }
  if (typeof manifest.module === "string" && !manifest.module.startsWith("./src")) {
    return manifest.module;
  }
  if (typeof manifest.main === "string" && !manifest.main.startsWith("./src")) {
    return manifest.main;
  }

  const reportPath = join(memberDir, "dist", BUILD_REPORT_FILENAME);
  if (existsSync(reportPath)) {
    const report = readManifest(reportPath);
    if (report && typeof report.entry === "string" && report.entry) {
      return join("dist", report.entry);
    }
  }
  return null;
}

async function newestSourceMtimeMs(dir: string): Promise<number> {
  let newest = 0;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      newest = Math.max(newest, await newestSourceMtimeMs(fullPath));
    } else {
      newest = Math.max(newest, (await stat(fullPath)).mtimeMs);
    }
  }
  return newest;
}

export async function isWorkspaceDistStale(
  packageDir: string,
  distEntry: string,
): Promise<boolean> {
  const distPath = join(packageDir, distEntry);
  if (!existsSync(distPath)) return true;
  const [distMtime, srcMtime, pkgMtime] = await Promise.all([
    stat(distPath).then((s) => s.mtimeMs),
    newestSourceMtimeMs(join(packageDir, "src")),
    stat(join(packageDir, "package.json")).then((s) => s.mtimeMs),
  ]);
  return Math.max(srcMtime, pkgMtime) > distMtime;
}

function outputTail(output: string): string {
  const lines = output.trim().split("\n");
  return lines.slice(-10).join("\n");
}
