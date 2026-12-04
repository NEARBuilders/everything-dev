import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { Context, Effect, Layer } from "effect";
import type { InitResult, OverrideSection, PhaseTiming } from "../../contract";
import { makeProjectEnv } from "../../env/project-env";
import { materializeViaLayer } from "../../infra/materializer";
import type { BosConfig, BosConfigInput, StarterLevel } from "../../types";
import { saveBosConfig } from "../../utils/save-config";
import { parsePlatformPin } from "../../utils/semver";
import { generateCodeArtifacts } from "../codegen/artifacts";
import { timePhase } from "../dev/progress";
import type { ResolvedPlatformManifest } from "../platform/manifest";
import { resolvePlatformManifest } from "../platform/manifest";
import { parseRuntimeRef } from "../registry/keys";
import type { ResolutionSeams } from "../registry/resolution";
import { recommendableRelease } from "../release/recommendable";
import { sourcePackageVersion } from "../resolution/init-source";
import { openResolution } from "../resolution/session";
import { syncResolvedSharedDeps } from "../workspace/shared-deps";
import {
  buildCompositionSummary,
  buildDeclaredPluginMap,
  buildInitPatterns,
  buildPluginRouteExclusions,
  buildStarterRouteExclusions,
  convertChildConfigToAppForm,
  copyFilteredFiles,
  detectGitRemoteUrl,
  fetchParentConfig,
  generateDatabaseMigrations,
  personalizeAgentsMd,
  personalizeConfig,
  releaseRefCandidates,
  removeStrayLockfiles,
  resolveSourceDir,
  runPnpmApproveAll,
  runPnpmInstall,
  runTypesGen,
  scaffoldMinimalProject,
  starterPluginKeys,
  writeDevOverlayTemplate,
  writeInitSnapshot,
} from "./init";
import { pruneUnusedUiFiles } from "./prune";
import { resolveWorkflowReleasePin, stampWorkflowRefs } from "./sync";

/**
 * The production root the scaffold extends when the operator names none —
 * the ONLY default gateway in the codebase. The dead-end
 * `dev.everything.dev` gateway must never reappear here (the gateway
 * incident's permanent lesson); `tests/unit/scaffold-root.test.ts` locks
 * the constants and their registry-key shape.
 */
export const DEFAULT_PARENT_ACCOUNT = "dev.everything.near";
export const DEFAULT_PARENT_GATEWAY = "everything.dev";

export async function fetchInitParent(
  extendsAccount: string,
  extendsGateway: string,
): Promise<{ parentConfig: BosConfig; parentPluginKeys: string[] }> {
  const parentConfig = await fetchParentConfig(extendsAccount, extendsGateway);
  const parentPluginKeys =
    parentConfig?.plugins && typeof parentConfig.plugins === "object"
      ? Object.keys(parentConfig.plugins)
      : [];
  return { parentConfig, parentPluginKeys };
}

export interface SourceReleaseGate {
  stamp?: string;
  refusal?: string;
  warning?: string;
}

export async function resolveSourceReleaseStamp(input: {
  sourceDir: string;
  parentConfig?: Record<string, unknown> | null;
  allowUnreleasedSource?: boolean;
  fetchParent?: (account: string, gateway: string) => Promise<Record<string, unknown> | null>;
  seams?: Partial<ResolutionSeams>;
}): Promise<SourceReleaseGate> {
  if (input.allowUnreleasedSource) {
    return {
      warning: `[init] --allow-unreleased-source: scaffolding from ${input.sourceDir} without a release-record check — the child gets no release pin; run \`bos init\` without --source to cut from the release tag`,
    };
  }
  const authored = input.parentConfig?.release;
  const authoredPin =
    typeof authored === "string" && authored ? parsePlatformPin(authored) : undefined;
  const candidate =
    authoredPin?.kind === "exact" ? authoredPin.release : sourcePackageVersion(input.sourceDir);
  const version =
    candidate && parsePlatformPin(candidate)?.kind === "exact" ? candidate : undefined;
  if (!version) {
    return {
      refusal:
        `Cannot determine the framework version of --source ${input.sourceDir} (no exact authored \`release\` field and no packages/everything-dev/package.json version) — ` +
        "run `bos init` without --source (a release-pinned template from the chain) or pass --allow-unreleased-source to proceed with no release pin",
    };
  }
  const outcome = await recommendableRelease(input.sourceDir, version, {
    ...(input.fetchParent ? { fetchParent: input.fetchParent } : {}),
    ...(input.seams ? { seams: input.seams } : {}),
  });
  if (outcome.recommendable) return { stamp: version };
  const why =
    outcome.reason === "record-absent"
      ? `${version} has no published release record in the source's extends chain — the source tree is ahead of everything published`
      : `the release record for ${version} could not be read (${outcome.detail ?? "registry read failed"})`;
  return {
    refusal:
      `Refusing to scaffold from ${input.sourceDir}: ${why}. ` +
      "Run `bos init` without --source (a release-pinned template from the chain) or pass --allow-unreleased-source to proceed with no release pin",
  };
}

function flowWarn(message: string): void {
  console.warn(message);
}

function normalizeExtendsRef(extendsInput: string | undefined, fallback: string): string {
  if (!extendsInput) return fallback;
  return extendsInput.startsWith("bos://") ? extendsInput : `bos://${extendsInput}`;
}

export class InitFlowService extends Context.Service<
  InitFlowService,
  {
    run: (input: InitOptions) => Effect.Effect<InitResult, never>;
  }
>()("bos/InitFlowService") {
  static Live = Layer.succeed(
    InitFlowService,
    InitFlowService.of({
      run: (input) =>
        Effect.tryPromise({
          try: async () => {
            const timings: PhaseTiming[] = [];
            let extendsAccount = "";
            let extendsGateway = "";
            let directory = input.directory;
            const account = input.account;
            const domain = input.domain;
            let overrides = input.overrides as OverrideSection[] | undefined;
            let plugins = input.plugins;

            if (input.extends) {
              try {
                const { accountId, gatewayId } = parseRuntimeRef(
                  normalizeExtendsRef(input.extends, ""),
                );
                extendsAccount = accountId;
                extendsGateway = gatewayId;
              } catch {
                extendsAccount = "";
                extendsGateway = "";
              }
            }

            extendsAccount = extendsAccount || DEFAULT_PARENT_ACCOUNT;
            extendsGateway = extendsGateway || DEFAULT_PARENT_GATEWAY;

            directory = directory || domain || extendsGateway;
            const targetDir = resolve(directory);
            const extendsRef = `bos://${extendsAccount}/${extendsGateway}`;

            let parentPluginKeys: string[] = [];
            let parentConfig: BosConfig | null = null;
            if (input.parentConfig) {
              parentConfig = input.parentConfig;
              parentPluginKeys = parentConfig.plugins ? Object.keys(parentConfig.plugins) : [];
            } else {
              try {
                const parent = await timePhase(timings, "parent config", () =>
                  fetchInitParent(extendsAccount, extendsGateway),
                );
                parentConfig = parent.parentConfig;
                parentPluginKeys = parent.parentPluginKeys;
              } catch (e) {
                flowWarn(
                  `[init] Failed to fetch parent config from ${extendsAccount}/${extendsGateway}: ${
                    e instanceof Error ? e.message : String(e)
                  }`,
                );
                return {
                  status: "error" as const,
                  directory,
                  extendsRef,
                  account,
                  domain,
                  extends: extendsRef,
                  plugins,
                  overrides,
                  filesCopied: 0,
                  timings,
                  error: `No config found at ${extendsRef} — are you sure this is the right parent?`,
                };
              }
            }

            overrides = overrides?.length ? overrides : (["ui", "api"] as OverrideSection[]);
            const level: StarterLevel = input.level ?? "simple";
            const composeInput = input.compose;
            const pluginsInput = input.plugins;
            if (composeInput !== undefined) {
              const unknown = composeInput.filter((key) => !parentPluginKeys.includes(key));
              if (unknown.length > 0) {
                return {
                  status: "error" as const,
                  directory,
                  extendsRef,
                  account,
                  domain,
                  extends: extendsRef,
                  plugins,
                  overrides,
                  filesCopied: 0,
                  timings,
                  error: `--compose names plugins the parent does not declare: ${unknown.join(", ")} (the parent composes ${parentPluginKeys.join(", ") || "nothing"})`,
                };
              }
            }
            const explicitSelection = composeInput !== undefined || pluginsInput !== undefined;
            if (overrides.includes("plugins") && pluginsInput === undefined) {
              plugins = parentPluginKeys;
            }
            plugins = plugins ?? [];
            const declaredKeys = explicitSelection
              ? [...new Set([...(composeInput ?? []), ...plugins])]
              : [...new Set([...starterPluginKeys(level, parentPluginKeys), ...plugins])];

            const pluginDirMap: Record<string, string> = {};
            if (parentConfig?.plugins) {
              for (const plugin of plugins) {
                const entry = (parentConfig.plugins as Record<string, unknown>)?.[plugin];
                if (entry && typeof entry === "object") {
                  const dev = (entry as Record<string, unknown>).development;
                  if (typeof dev === "string") {
                    const match = dev.match(/^local:plugins\/(.+)$/);
                    if (match?.[1] && match[1] !== plugin) pluginDirMap[plugin] = match[1];
                  }
                }
              }
            }

            const repository =
              (await detectGitRemoteUrl(process.cwd()).catch(() => undefined)) ??
              parentConfig?.repository;

            // ADR 0034: init scaffolds a release snapshot. Resolve the platform
            // release manifest first (release-free — the child does not exist
            // yet, and its future authored release must not constrain
            // introducing it); the framework version becomes the scaffold's
            // release ref and the authored config's `release` field. No
            // manifest and no explicit --source → fail loud.
            let platform: ResolvedPlatformManifest | undefined;
            let sourceRelease: string | undefined;
            if (!input.source) {
              const chainManifest = await timePhase(timings, "platform manifest", () =>
                resolvePlatformManifest({
                  configDir: process.cwd(),
                  localConfig: {
                    ...(parentConfig as Record<string, unknown>),
                    extends: extendsRef,
                    release: undefined,
                  },
                  cacheRead: () => null,
                  cacheWrite: () => {},
                }),
              );
              if (!chainManifest) {
                flowWarn(
                  `[init] No platform release manifest resolves behind ${extendsRef} — publish one or scaffold with --source`,
                );
                return {
                  status: "error" as const,
                  directory,
                  extendsRef,
                  account,
                  domain,
                  extends: extendsRef,
                  plugins,
                  overrides,
                  filesCopied: 0,
                  timings,
                  error: `No platform release manifest resolves behind ${extendsRef} — publish a platform manifest (bos publish) or scaffold with --source`,
                };
              }
              platform = chainManifest;
            } else {
              const sourceRoot = resolve(input.source);
              const gate = await timePhase(timings, "source release check", () =>
                resolveSourceReleaseStamp({
                  sourceDir: sourceRoot,
                  parentConfig: (parentConfig as Record<string, unknown> | null) ?? null,
                  ...(input.allowUnreleasedSource
                    ? { allowUnreleasedSource: input.allowUnreleasedSource }
                    : {}),
                }),
              );
              if (gate.refusal) {
                flowWarn(`[init] ${gate.refusal}`);
                return {
                  status: "error" as const,
                  directory,
                  extendsRef,
                  account,
                  domain,
                  extends: extendsRef,
                  plugins,
                  overrides,
                  filesCopied: 0,
                  timings,
                  error: gate.refusal,
                };
              }
              if (gate.warning) flowWarn(gate.warning);
              sourceRelease = gate.stamp;
            }
            const releaseStamp = platform ? platform.manifest.frameworkVersion : sourceRelease;
            const releaseRef = releaseStamp ? releaseRefCandidates(releaseStamp) : undefined;

            const {
              sourceDir,
              parentConfig: resolvedParentConfig,
              cleanup,
              resolvedRef,
              resolvedSha,
            } = await timePhase(timings, "template source", () =>
              resolveSourceDir({
                extendsAccount,
                extendsGateway,
                source: input.source,
                ref: releaseRef,
              }),
            );

            parentConfig = resolvedParentConfig;

            const ownedPluginDirs: Record<string, string> = {};
            if (parentConfig?.plugins) {
              for (const plugin of plugins) {
                const entry = (parentConfig.plugins as Record<string, unknown>)?.[plugin];
                if (entry && typeof entry === "object") {
                  const dev = (entry as Record<string, unknown>).development;
                  if (typeof dev === "string") {
                    const match = dev.match(/^local:plugins\/(.+)$/);
                    if (match?.[1] && match[1] !== plugin) ownedPluginDirs[plugin] = match[1];
                  }
                }
              }
            }
            const ownedLocalDirs = new Set<string>(
              overrides.includes("plugins")
                ? plugins.map((plugin) => `plugins/${ownedPluginDirs[plugin] ?? plugin}`)
                : [],
            );
            const declaredPlugins = buildDeclaredPluginMap(declaredKeys, parentConfig, {
              extendsRef,
              ownedLocalDirs,
            });
            const composition = buildCompositionSummary(declaredPlugins, parentConfig, overrides);

            const workflowPin = releaseRef
              ? resolveWorkflowReleasePin(releaseRef, resolvedRef, resolvedSha)
              : undefined;

            const isMinimalScaffold = sourceDir === "";

            try {
              let filesCopied: number;
              let childBosConfig: BosConfigInput | null = null;

              if (isMinimalScaffold) {
                filesCopied = await timePhase(timings, "scaffold project", () =>
                  scaffoldMinimalProject(targetDir, parentConfig as unknown as BosConfigInput, {
                    extendsAccount,
                    extendsGateway,
                    account: account || extendsAccount,
                    domain,
                    plugins,
                    overrides,
                    repository,
                    title: parentConfig?.title,
                    description: parentConfig?.description,
                    starter: level,
                    catalog: platform?.manifest.catalog,
                    release: releaseStamp,
                    declaredPlugins,
                  }),
                );

                await timePhase(timings, "personalize config", () =>
                  personalizeConfig(targetDir, {
                    extendsAccount,
                    extendsGateway,
                    account: account || extendsAccount,
                    domain: domain || extendsGateway,
                    plugins,
                    overrides,
                    mode: "init",
                    repository,
                    title: parentConfig?.title,
                    description: parentConfig?.description,
                    testnet: parentConfig?.testnet,
                    staging: parentConfig?.staging,
                    starter: level,
                    catalog: platform?.manifest.catalog,
                    release: releaseStamp,
                    declaredPlugins,
                  }),
                );

                childBosConfig = await timePhase(timings, "authored config form", () =>
                  convertChildConfigToAppForm(targetDir),
                );

                writeDevOverlayTemplate(targetDir, {
                  extendsRef: `bos://${extendsAccount}/${extendsGateway}`,
                });
              } else {
                const patterns = buildInitPatterns(overrides, plugins, pluginDirMap);
                const routeExclusions = overrides.includes("ui")
                  ? buildPluginRouteExclusions(parentConfig, plugins)
                  : [];
                const starterExclusions = overrides.includes("ui")
                  ? buildStarterRouteExclusions(level, parentConfig)
                  : [];
                const copyIgnore = [...routeExclusions, ...starterExclusions];

                filesCopied = await timePhase(timings, "copy files", () =>
                  copyFilteredFiles(sourceDir, targetDir, patterns, {
                    overrides,
                    plugins,
                    ignore: copyIgnore,
                  }),
                );

                const unpinnedWrappers = stampWorkflowRefs(targetDir, workflowPin);
                if (unpinnedWrappers.length > 0) {
                  flowWarn(
                    `[init] ${unpinnedWrappers.join(", ")} still reference @main — no release ` +
                      "pin resolved to stamp them with (--source scaffolds resolve none); " +
                      "`bos upgrade` pins them once the child aligns to a release",
                  );
                }

                // The child's authored config is always generated, never copied:
                // a TS-form parent's bos.app.ts imports everything-dev and cannot
                // load before the child's install. Write the JSON form from the
                // loaded parent config — the personalization +
                // convertChildConfigToAppForm below produce the child's own
                // authored bos.app.ts.
                if (!existsSync(join(targetDir, "bos.config.json"))) {
                  await saveBosConfig(targetDir, parentConfig);
                }

                await timePhase(timings, "personalize config", () =>
                  personalizeConfig(targetDir, {
                    extendsAccount,
                    extendsGateway,
                    account: account || extendsAccount,
                    domain: domain || extendsGateway,
                    plugins,
                    overrides,
                    workspaceOpts: { sourceDir },
                    repository,
                    title: parentConfig?.title,
                    description: parentConfig?.description,
                    testnet: parentConfig?.testnet,
                    staging: parentConfig?.staging,
                    starter: level,
                    catalog: platform?.manifest.catalog,
                    release: releaseStamp,
                    declaredPlugins,
                  }),
                );

                childBosConfig = await timePhase(timings, "authored config form", () =>
                  convertChildConfigToAppForm(targetDir),
                );

                writeDevOverlayTemplate(targetDir, {
                  extendsRef: `bos://${extendsAccount}/${extendsGateway}`,
                });

                if (overrides.includes("ui")) {
                  await timePhase(timings, "prune unused ui files", async () =>
                    pruneUnusedUiFiles(targetDir, { log: console.log }),
                  );
                }

                await timePhase(timings, "write snapshot", () =>
                  writeInitSnapshot(
                    targetDir,
                    extendsAccount,
                    extendsGateway,
                    sourceDir,
                    patterns,
                    {
                      overrides,
                      plugins,
                      ignore: copyIgnore,
                      starter: level,
                    },
                  ),
                );

                await timePhase(timings, "personalize agents", () =>
                  personalizeAgentsMd(targetDir, { overrides, plugins }),
                );
              }

              await timePhase(timings, "sync shared deps", () =>
                syncResolvedSharedDeps({
                  configDir: targetDir,
                  hostMode: "local",
                  bosConfig: childBosConfig
                    ? (childBosConfig as unknown as Record<string, unknown>)
                    : undefined,
                }),
              );

              // A stray lockfile (copied or left from a previous run) would pin
              // stale framework resolutions — the fresh install re-resolves.
              removeStrayLockfiles(targetDir);

              const initConfig = await timePhase(timings, "resolve config", () =>
                openResolution({ cwd: targetDir }).catch((error: unknown) => {
                  flowWarn(
                    `[init] Skipping config resolution — the child has no node_modules yet; \`bos dev\` resolves after \`pnpm install\` (${
                      error instanceof Error ? error.message : String(error)
                    })`,
                  );
                  return null;
                }),
              );
              const initRuntime = initConfig?.runtime;
              if (initRuntime) {
                await timePhase(timings, "generate env", async () => {
                  await materializeViaLayer(targetDir, initRuntime);
                });
              }
              await timePhase(timings, "create env file", async () => {
                await Effect.runPromise(makeProjectEnv().ensureFile(targetDir));
              });

              if (!input.noInstall) {
                await timePhase(timings, "install dependencies", () => runPnpmInstall(targetDir));
                await timePhase(timings, "approve pnpm permissions", () =>
                  runPnpmApproveAll(targetDir),
                );
                await timePhase(timings, "generate types", () => runTypesGen(targetDir));
                await timePhase(timings, "generate migrations", () =>
                  generateDatabaseMigrations(targetDir),
                );
              }

              const initArtifactsConfig = initConfig?.config;
              if (input.noInstall && initArtifactsConfig) {
                await timePhase(timings, "generate code artifacts", () =>
                  generateCodeArtifacts(targetDir, initArtifactsConfig),
                );
              }

              return {
                status: "initialized" as const,
                directory,
                extendsRef,
                account,
                domain,
                extends: extendsRef,
                plugins,
                overrides,
                filesCopied,
                timings,
                targetDir,
                composition,
              };
            } finally {
              await cleanup();
            }
          },
          catch: (error) => {
            const extendsRef = normalizeExtendsRef(
              input.extends,
              "bos://dev.everything.near/everything.dev",
            );
            return {
              status: "error" as const,
              directory: input.directory ?? "",
              extendsRef,
              account: input.account,
              domain: input.domain,
              extends: extendsRef,
              plugins: input.plugins ?? [],
              overrides: input.overrides,
              filesCopied: 0,
              timings: [] as PhaseTiming[],
              error: error instanceof Error ? error.message : "Unknown error",
            };
          },
        }).pipe(Effect.catch((failure) => Effect.succeed(failure))),
    }),
  );
}

export type InitOptions = {
  directory?: string | undefined;
  account?: string | undefined;
  domain?: string | undefined;
  extends?: string | undefined;
  plugins?: string[] | undefined;
  compose?: string[] | undefined;
  overrides?: OverrideSection[] | undefined;
  level?: StarterLevel | undefined;
  source?: string | undefined;
  allowUnreleasedSource?: boolean | undefined;
  noInstall?: boolean | undefined;
  /** The parent config, pre-resolved — skips the FastKV fetch. Test/hermetic
   * seam: the scaffold phase still re-loads the parent config from `source`
   * when one is given; this value covers the fetch-dependent defaults
   * (plugin selection, plugin dir mapping, route exclusions). */
  parentConfig?: BosConfig | undefined;
};
