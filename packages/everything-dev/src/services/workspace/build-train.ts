import { access, readFile } from "node:fs/promises";
import os from "node:os";
import { resolve } from "node:path";
import process from "node:process";
import { Context, Effect, Layer, Option } from "effect";
import { resolveLocalDevelopmentPath } from "../../config";
import type { WorkspaceDeployResult } from "../../contract";
import type { BosConfig, BosPluginRef, RuntimeConfig } from "../../types";
import { run } from "../../utils/run";
import { readInstalledFrameworkVersion } from "../framework-version";
import { type RemoteBuildCache, remoteBuildCacheFromEnv } from "./remote-build-cache";
import { syncResolvedSharedDeps } from "./shared-deps";
import {
  contentHashStalenessOracle,
  ensureFreshDeps,
  findWorkspaceRoot,
  judgeStaleness,
  localDepsOf,
  mtimeStalenessOracle,
  type StalenessOracleKind,
  type StalenessReason,
} from "./workspace";

const buildCommands: Record<string, { cmd: string; args: string[] }> = {
  host: { cmd: "pnpm", args: ["run", "build"] },
  ui: { cmd: "pnpm", args: ["run", "build"] },
  api: { cmd: "pnpm", args: ["run", "build"] },
};

export type WorkspaceTarget = {
  key: string;
  kind: "app" | "plugin";
  path: string;
};

export function getPluginRef(entry: string | BosPluginRef | undefined | null): BosPluginRef | null {
  if (!entry || typeof entry === "string") return null;
  return entry;
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function readJsonFile<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

export function resolveWorkspaceTarget(
  key: string,
  bosConfig: BosConfig | null,
  runtimeConfig: RuntimeConfig | null,
  configDir: string,
): WorkspaceTarget | null {
  if (bosConfig?.app && key in bosConfig.app) {
    const appEntry = (bosConfig.app as Record<string, { development?: string }>)[key];
    const devPath = resolveLocalDevelopmentPath(appEntry?.development, configDir);
    if (devPath) {
      return {
        key,
        kind: "app",
        path: devPath,
      };
    }
    return {
      key,
      kind: "app",
      path: `${configDir}/${key}`,
    };
  }

  const runtimePlugin = runtimeConfig?.plugins?.[key];
  const pluginPath =
    runtimePlugin?.localPath ??
    resolveLocalDevelopmentPath(getPluginRef(bosConfig?.plugins?.[key])?.development, configDir);
  if (pluginPath) {
    return {
      key,
      kind: "plugin",
      path: pluginPath,
    };
  }

  return null;
}

export function selectWorkspaceTargets(packages: string, bosConfig: BosConfig | null): string[] {
  const allPackages = [
    ...Object.keys(bosConfig?.app ?? {}),
    ...Object.keys(bosConfig?.plugins ?? {}),
  ];
  if (packages === "all") {
    return allPackages;
  }
  if (packages === "local") {
    return allPackages.filter((k) => isLocalTarget(k, bosConfig));
  }

  return packages
    .split(",")
    .map((pkg) => pkg.trim())
    .filter((pkg) => allPackages.includes(pkg));
}

function isLocalTarget(key: string, bosConfig: BosConfig | null): boolean {
  const remote =
    (bosConfig?.app as Record<string, { development?: string }> | undefined)?.[key] ??
    bosConfig?.plugins?.[key];
  const dev = (remote as { development?: unknown } | undefined)?.development;
  return typeof dev === "string" && dev.startsWith("local:");
}

export type WorkspaceBuildOutcome = {
  key: string;
  kind: "app" | "plugin";
  success: boolean;
  error?: string;
  durationMs: number;
  stderr: string;
  /** Warning segments from the build's own stderr (#431), never interleaved raw. */
  warnings: string[];
};

/** Dry-run staleness row (#483): one closure member's verdict, in build order. */
export interface WorkspaceStalenessRow {
  member: string;
  verdict: "fresh" | "stale" | "forced";
  reason: StalenessReason | null;
  oracle: StalenessOracleKind;
}

/** Render events the build train emits (#424): the service only decides WHEN,
 * `cli/render/workspace-build` decides HOW. */
export interface WorkspaceBuildRender {
  banner?(total: number): void;
  prerequisites?(names: readonly string[]): void;
  outcome?(outcome: WorkspaceBuildOutcome): void;
  /** Dry-run staleness report (#483); fires instead of any build. */
  verdicts?(rows: readonly WorkspaceStalenessRow[]): void;
  end?(): void;
}

export interface BuildTargetsInput {
  configDir: string;
  bosConfig: BosConfig | null;
  runtimeConfig: RuntimeConfig | null;
  targets: string[];
  deploy: boolean;
  verbose?: boolean;
  /** Parallel-build cap (#430); defaults to ~os.cpus(). */
  concurrency?: number;
  /** Force every prerequisite rebuild, skipping the staleness oracle. */
  forceBuild?: boolean;
  /** Report staleness verdicts without building (#483); built stays empty. */
  dryRun?: boolean;
}

export interface BuildTargetsDeps {
  runChild?: typeof run;
  freshDeps?: typeof ensureFreshDeps;
  fileExists?: typeof fileExists;
  render?: WorkspaceBuildRender;
  /** Fired as each workspace's build succeeds (#430) for pipelined uploads. */
  onWorkspaceBuilt?: (key: string) => void;
  remoteBuildCache?: RemoteBuildCache | null;
}

export interface BuildTargetsResult {
  built: string[];
  skipped: string[];
  deployResults?: WorkspaceDeployResult[];
}

/**
 * The train's build-mode env contract (ADR 0018, #940): NODE_ENV/DEPLOY carry
 * the shape, MF_BUILD_VERSION stamps deploy bundles, the supervisor-owned
 * intent wires never ride, and BOS_DEV_SERVER is the dev-shape escape hatch.
 */
export function trainBuildEnv(
  input: { configDir: string; deploy: boolean },
  ambient: Record<string, string | undefined>,
): Record<string, string> {
  const env: Record<string, string> = {
    ...ambient,
    NODE_ENV: input.deploy ? "production" : "development",
  };
  // Dist-first deploy builds (ADR 0018): never inherit DEPLOY from the shell.
  if (input.deploy) env.DEPLOY = "true";
  else delete env.DEPLOY;
  delete env.BOS_UI_SSR_BUILD;
  delete env.BOS_DEV_SSR_INTENT;
  // MF_BUILD_VERSION (#546): stamp the installed platform version; the
  // toolchain's workspace fallback made bundles advertise a stale identity.
  if (input.deploy) {
    const frameworkVersion = readInstalledFrameworkVersion(input.configDir, "everything-dev");
    if (frameworkVersion) env.MF_BUILD_VERSION = frameworkVersion;
    else delete env.MF_BUILD_VERSION;
  }
  return env;
}

/** Warning segments: a WARNING/⚠ line opens a segment to the next blank line. */
export function extractBuildWarnings(stderr: string): string[] {
  const warnings: string[] = [];
  let current: string[] | null = null;
  for (const line of stderr.split("\n")) {
    if (current === null) {
      if (!/^\$\s/.test(line.trim()) && /WARNING|⚠|\bwarning\b/i.test(line)) {
        current = [line];
      }
    } else if (line.trim() === "") {
      if (current.some((l) => l.trim().length > 0)) warnings.push(current.join("\n"));
      current = null;
    } else {
      current.push(line);
    }
  }
  if (current?.some((l) => l.trim().length > 0)) warnings.push(current.join("\n"));
  return warnings;
}

async function buildOneWorkspace(
  ws: WorkspaceTarget,
  env: Record<string, string>,
  opts: { verbose?: boolean },
  deps: BuildTargetsDeps,
): Promise<WorkspaceBuildOutcome> {
  const buildConfig = buildCommands[ws.key] ?? { cmd: "pnpm", args: ["run", "build"] };
  const verbose = opts.verbose ?? false;
  const startTime = Date.now();
  const stderrBuffer: string[] = [];

  const proc = await (deps.runChild ?? run)(buildConfig.cmd, buildConfig.args, {
    cwd: ws.path,
    env,
    capture: true,
    onChunk: (stream, chunk) => {
      if (stream === "stderr") {
        // Raw streaming is verbose-only; stderr is buffered and attributed (#431).
        if (verbose) process.stderr.write(chunk);
        stderrBuffer.push(chunk.toString());
      } else if (verbose) {
        process.stdout.write(chunk);
      }
    },
  });

  const exitCode = proc?.exitCode ?? 0;
  const durationMs = Date.now() - startTime;
  const output = `${proc?.stdout ?? ""}\n${proc?.stderr ?? ""}`;
  const result: WorkspaceBuildOutcome = {
    key: ws.key,
    kind: ws.kind,
    success: exitCode === 0,
    stderr: proc?.stderr ?? "",
    warnings: extractBuildWarnings(stderrBuffer.join("")),
    ...(exitCode !== 0 && {
      error: `Build failed (exit code ${exitCode})\n${output.trim().split("\n").slice(-5).join("\n")}`,
    }),
    durationMs,
  };

  if (!verbose) deps.render?.outcome?.(result);
  if (result.success) deps.onWorkspaceBuilt?.(ws.key);

  return result;
}

export async function buildWorkspaceTargets(
  input: BuildTargetsInput,
  deps: BuildTargetsDeps = {},
): Promise<BuildTargetsResult> {
  const render = deps.render;
  const existing: WorkspaceTarget[] = [];
  const skipped: string[] = [];

  for (const target of input.targets) {
    const resolved = resolveWorkspaceTarget(
      target,
      input.bosConfig,
      input.runtimeConfig,
      input.configDir,
    );
    if (!resolved) {
      skipped.push(target);
      continue;
    }

    const exists = await (deps.fileExists ?? fileExists)(`${resolved.path}/package.json`);
    if (exists) existing.push(resolved);
    else skipped.push(target);
  }

  if (existing.length === 0) {
    return { built: [], skipped };
  }

  const root = findWorkspaceRoot(input.configDir);
  const force = input.forceBuild === true || process.env.BOS_FORCE_BUILD === "1";
  const remote = input.dryRun
    ? null
    : "remoteBuildCache" in deps
      ? (deps.remoteBuildCache ?? null)
      : remoteBuildCacheFromEnv({
          account: input.bosConfig?.account ?? null,
          gateway: input.bosConfig?.domain ?? null,
        });

  // Dry run (#483): judge the closure, render rows, run nothing, exit 0.
  // Oracle matches the real run: content-hash where a root with members resolves.
  if (input.dryRun) {
    const oracle =
      root && root.members.length > 0
        ? contentHashStalenessOracle(root.dir, root.members)
        : mtimeStalenessOracle;
    if (root) {
      const closure = localDepsOf(
        root,
        existing.map((entry) => entry.path),
      );
      const byDir = new Map(root.members.map((member) => [member.dir, member]));
      const seen = new Set(closure.map((member) => member.name));
      const targets = existing.flatMap((entry) => {
        const member = byDir.get(resolve(entry.path));
        return member && !seen.has(member.name) ? [member] : [];
      });
      const rows: WorkspaceStalenessRow[] = await Promise.all(
        [...closure, ...targets].map(async (member): Promise<WorkspaceStalenessRow> => {
          if (force) {
            return {
              member: member.name,
              verdict: "forced",
              reason: null,
              oracle: "content-hash",
            };
          }
          const judged = await judgeStaleness(oracle, member);
          return {
            member: member.name,
            verdict: judged.stale ? "stale" : "fresh",
            reason: judged.reason,
            oracle: judged.oracle,
          };
        }),
      );
      render?.verdicts?.(rows);
    }
    return { built: [], skipped };
  }

  const sharedSync = await syncResolvedSharedDeps({
    configDir: input.configDir,
    hostMode: "local",
    bosConfig: input.bosConfig ?? undefined,
    extendsChain: [],
  });
  if (sharedSync.catalogChanged) {
    await run("pnpm", ["install"], {
      cwd: findWorkspaceRoot(input.configDir)?.dir ?? input.configDir,
    });
  }

  // Prerequisite train (ADR 0018): local workspace deps get fresh dists
  // before targets build; fresh members no-op, failures are loud, one env.
  const env = trainBuildEnv({ configDir: input.configDir, deploy: input.deploy }, process.env);

  // Freshness (#430, #1176): the content-hash oracle judges prerequisites on
  // every train; --force/BOS_FORCE_BUILD=1 keeps a never-judging build.
  const depsReport = await (deps.freshDeps ?? ensureFreshDeps)(
    input.configDir,
    existing.map((entry) => entry.path),
    {
      force,
      env,
      remote,
      ...(root && root.members.length > 0 && !force
        ? { oracle: contentHashStalenessOracle(root.dir, root.members, { remote }) }
        : {}),
    },
  );
  if (depsReport.rebuilt.length > 0) {
    render?.prerequisites?.(depsReport.rebuilt.map((member) => member.name));
  }

  const orderedExisting = input.deploy
    ? [
        ...existing.filter((entry) => entry.kind === "app" && entry.key !== "host"),
        ...existing.filter((entry) => entry.kind === "plugin"),
        ...existing.filter((entry) => entry.kind === "app" && entry.key === "host"),
      ]
    : existing;

  const parallelGroup = input.deploy
    ? orderedExisting.filter((e) => e.key !== "host")
    : orderedExisting;
  const sequentialGroup = input.deploy ? orderedExisting.filter((e) => e.key === "host") : [];

  const built: string[] = [];
  const deployResults: WorkspaceDeployResult[] = [];

  if (input.deploy && parallelGroup.length > 0) {
    const total = parallelGroup.length + sequentialGroup.length;
    render?.banner?.(total);

    const results = await mapWithConcurrency(
      parallelGroup,
      (ws) => buildOneWorkspace(ws, env, input, deps),
      buildConcurrencyCap(input.concurrency),
    );

    for (let i = 0; i < parallelGroup.length; i++) {
      const ws = parallelGroup[i];
      const result = results[i];
      if (result.status === "fulfilled") {
        if (result.value.success) {
          built.push(ws.key);
        }
        deployResults.push(result.value);
      } else {
        deployResults.push({
          key: ws.key,
          kind: ws.kind,
          success: false,
          error: result.reason?.message ?? "Unknown error",
          warnings: [],
        });
      }
    }

    for (const ws of sequentialGroup) {
      const result = await buildOneWorkspace(ws, env, input, deps);
      if (result.success) {
        built.push(ws.key);
      }
      deployResults.push(result);
    }

    render?.end?.();
  } else {
    for (const resolved of orderedExisting) {
      const buildConfig = buildCommands[resolved.key] ?? {
        cmd: "pnpm",
        args: ["run", "build"],
      };

      await (deps.runChild ?? run)(buildConfig.cmd, buildConfig.args, {
        cwd: resolved.path,
        env,
      });
      built.push(resolved.key);
    }
  }

  return { built, skipped, deployResults: input.deploy ? deployResults : undefined };
}

export function buildConcurrencyCap(requested?: number): number {
  const cpus = os.cpus().length;
  const cap = Math.max(1, Math.min(requested ?? cpus, cpus));
  return cap;
}

/** Runs `fn` over `items` with at most `limit` in flight; results keep input order. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  fn: (item: T, index: number) => Promise<R>,
  limit: number,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = [];
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      try {
        results[index] = { status: "fulfilled", value: await fn(items[index], index) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  });
  await Promise.all(workers);
  return results;
}

/** Presentation seam the composition root wires to `cli/render` (#424). */
export class WorkspaceBuildRenderService extends Context.Service<
  WorkspaceBuildRenderService,
  WorkspaceBuildRender
>()("everything-dev/workspace/build-render") {}

/** The build train as a Context.Service (#424): groups and the prerequisite
 * train behind one tag; rendering stays in cli/render. */
export class BuildTrainService extends Context.Service<
  BuildTrainService,
  {
    buildTargets: (
      input: BuildTargetsInput,
      deps?: BuildTargetsDeps,
    ) => Promise<BuildTargetsResult>;
  }
>()("everything-dev/workspace/build-train") {
  static readonly Live = Layer.effect(
    this,
    Effect.gen(function* () {
      const renderOption = yield* Effect.serviceOption(WorkspaceBuildRenderService);
      return BuildTrainService.of({
        buildTargets: (input, deps) =>
          buildWorkspaceTargets(input, {
            ...deps,
            render: deps?.render ?? Option.getOrUndefined(renderOption),
          }),
      });
    }),
  );
}
