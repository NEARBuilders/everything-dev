import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { Effect } from "effect";
import { generateUiManifest } from "every-plugin/ui/manifest-generator";
import { planUpgradeInteraction } from "../cli/upgrade-plan";
import { findConfigPath, MISSING_CONFIG_MESSAGE, readAuthoredConfigInput } from "../config";
import type { UpgradeOptions, UpgradeResult } from "../contract";
import { generateCodeArtifacts } from "../services/codegen/artifacts";
import {
  checkConsumerUiCapabilities,
  checkFederationCompat,
  checkUiCapabilities,
  checkUiCompositionCompat,
} from "../services/federation/service";
import { readInstalledFrameworkVersion } from "../services/framework-version";
import {
  ManifestService,
  type PlatformCompatViolation,
  type ResolvedPlatformManifest,
} from "../services/platform/manifest";
import { resolvePublishedConfig } from "../services/registry/published";
import { openResolution } from "../services/resolution/session";
import { upgradeTemplateEffect } from "../services/scaffold/upgrade";
import {
  applyV1Tree,
  auditV1Tree,
  GateBlocked,
  isV2Tree,
  maintainV1Tree,
  toPlainFinding,
} from "../services/scaffold/upgrade-audit";
import { renderCause, UpgradePhaseFailure } from "../services/scaffold/upgrade-phases";
import { selectWorkspaceTargets } from "../services/workspace/build-train";
import { readWorkspaceCatalog } from "../services/workspace/catalog";
import { findWorkspaceRoot } from "../services/workspace/workspace";
import type { BosConfig, RuntimeConfig } from "../types";
import { regenerationRemedy } from "../utils/checkout-bootstrap";
import { colors } from "../utils/theme";
import type { BosBuilder } from "./shared";

const nodeEnvProduction = (): boolean => process.env.NODE_ENV === "production";
const envOf = (name: string): string | undefined => process.env[name];
const stageLog = (message: string): void => {
  console.log(message);
};

const toErrorResult = (message: string): UpgradeResult => ({
  status: "error",
  packages: [],
  error: message,
});
const gateBlockResult = (gate: GateBlocked): UpgradeResult => ({
  status: "gate-blocked",
  packages: [],
  blockers: gate.findings.map(toPlainFinding),
});

export interface TypecheckWorkspaceEntry {
  key: string;
  label: string;
  dir: string;
  ui?: boolean;
}

export interface TypecheckSkippedEntry {
  key: string;
  label: string;
  reason: string;
}

export const formatTypecheckSkip = (entry: TypecheckSkippedEntry): string =>
  `${entry.label} (${entry.reason})`;

const typecheckSkipReason = (
  target: { source?: string; localPath?: string } | undefined,
): string => {
  if (!target || target.source !== "local") return "no authored local target";
  if (!target.localPath) return "localPath missing on disk";
  if (!existsSync(join(target.localPath, "tsconfig.json"))) return "no tsconfig.json";
  return "";
};

export function selectTypecheckWorkspaces(runtime: RuntimeConfig): {
  workspaces: TypecheckWorkspaceEntry[];
  skipped: TypecheckSkippedEntry[];
} {
  const workspaces: TypecheckWorkspaceEntry[] = [];
  const skipped: TypecheckSkippedEntry[] = [];
  const appTargets: Array<{
    key: string;
    label: string;
    target: { source?: string; localPath?: string };
  }> = [
    { key: "host", label: "host", target: runtime.host },
    { key: "ui", label: "ui", target: runtime.ui },
    { key: "api", label: "api", target: runtime.api },
  ];
  if (runtime.auth) {
    appTargets.push({ key: "auth", label: "auth", target: runtime.auth });
  }
  for (const entry of appTargets) {
    const reason = typecheckSkipReason(entry.target);
    const localPath = reason ? undefined : entry.target?.localPath;
    if (reason || !localPath) {
      skipped.push({
        key: entry.key,
        label: entry.label,
        reason: reason || "localPath missing on disk",
      });
    } else {
      workspaces.push({ key: entry.key, label: entry.label, dir: localPath });
    }
  }
  for (const [key, plugin] of Object.entries(runtime.plugins ?? {})) {
    const label = `plugins/${key}`;
    const localPath = plugin.source === "local" ? plugin.localPath : undefined;
    const reason = typecheckSkipReason(plugin);
    if (reason || !localPath) {
      skipped.push({ key, label, reason: reason || "localPath missing on disk" });
    } else {
      workspaces.push({ key, label, dir: localPath });
    }
    // Plugin UIs are not in the plugin root tsconfig — they typecheck
    // through their own ui/tsconfig.json (the typecheck:ui script).
    if (localPath && existsSync(join(localPath, "ui", "tsconfig.json"))) {
      workspaces.push({ key, label: `${label}/ui`, dir: localPath, ui: true });
    }
  }
  return { workspaces, skipped };
}

const v1Train = Effect.fn("upgrade.v1Train")(function* (
  projectDir: string,
  input: UpgradeOptions,
): Effect.fn.Return<UpgradeResult, GateBlocked | UpgradePhaseFailure> {
  const v1Leg = <A>(body: () => Promise<A>) =>
    Effect.tryPromise({
      try: body,
      catch: (cause) =>
        cause instanceof GateBlocked ? cause : new UpgradePhaseFailure({ phase: "v1", cause }),
    });
  if (input.maintain && input.maintain.length > 0) {
    const migrated: string[] = [];
    const notes: string[] = [];
    for (const step of input.maintain) {
      const result = yield* v1Leg(() => maintainV1Tree(projectDir, step, input.dryRun));
      for (const path of result.writes) migrated.push(`${step}: wrote ${path}`);
      for (const path of result.deletes) migrated.push(`${step}: deleted ${path}`);
      for (const note of result.notes) notes.push(`${step}: ${note}`);
    }
    return {
      status: input.dryRun ? "dry-run" : "upgraded",
      packages: [],
      migrated,
      notes,
    } satisfies UpgradeResult;
  }
  if (isV2Tree(projectDir)) {
    return {
      status: "already-upgraded",
      packages: [],
      notes: [
        "bos.app.ts present — this tree is already on the v2 train; nothing to audit or apply",
      ],
    } satisfies UpgradeResult;
  }
  if (input.audit) {
    const outcome = yield* v1Leg(() => auditV1Tree(projectDir));
    const auditResult = {
      tier: outcome.tier,
      findings: outcome.findings,
      manifest: outcome.manifest,
    };
    return outcome.gateBlocked
      ? ({
          status: "gate-blocked",
          packages: [],
          audit: auditResult,
          blockers: outcome.findings.filter((f) => f.severity === "blocker"),
        } satisfies UpgradeResult)
      : ({ status: "audit", packages: [], audit: auditResult } satisfies UpgradeResult);
  }
  const outcome = yield* v1Leg(() =>
    applyV1Tree(projectDir, input.dryRun, { uiSeamShim: input.uiSeamShim }),
  );
  if (!outcome.ok) {
    return {
      status: "gate-blocked",
      packages: [],
      blockers: outcome.blockers,
    } satisfies UpgradeResult;
  }
  return {
    status: input.dryRun ? "dry-run" : "upgraded",
    packages: [],
    migrated: outcome.outcome.migrated,
    notes: outcome.outcome.notes,
  } satisfies UpgradeResult;
});

export function registerUpgrade(builder: BosBuilder) {
  return {
    upgrade: builder.upgrade.effect(function* (_opts, input) {
      const configPath = yield* Effect.try({
        try: () => findConfigPath(),
        catch: (cause) => new UpgradePhaseFailure({ phase: "prepare", cause }),
      });
      if (!configPath) {
        return {
          status: "error",
          packages: [],
          error: `${MISSING_CONFIG_MESSAGE} in current directory`,
        } satisfies UpgradeResult;
      }

      const projectDir = resolve(dirname(configPath));

      if (input.from === "v1") {
        return yield* v1Train(projectDir, input).pipe(
          Effect.catchTags({
            GateBlocked: (gate) => Effect.succeed(gateBlockResult(gate)),
            UpgradePhaseFailure: (error) => Effect.succeed(toErrorResult(error.message)),
          }),
        );
      }

      // The interactive plan (TTY only): show the version delta and the
      // exact files, let the user toggle per file, offer the post-upgrade
      // clean. `--force` and non-TTY runs keep the classic behavior.
      // A declined plan reports cancelled — nothing was written.
      const decision = yield* Effect.tryPromise({
        try: () => planUpgradeInteraction(projectDir, input),
        catch: (cause) => new UpgradePhaseFailure({ phase: "prepare", cause }),
      });
      if (decision === null) {
        return { status: "cancelled", packages: [] } satisfies UpgradeResult;
      }
      return yield* upgradeTemplateEffect(projectDir, { ...input, ...decision }).pipe(
        Effect.catch((error) => Effect.succeed(toErrorResult(renderCause(error)))),
      );
    }),

    typecheck: builder.typecheck.effect(function* (_opts, input) {
      return yield* Effect.tryPromise({
        try: async () => {
          const configPath = findConfigPath();
          if (!configPath) {
            return {
              status: "error" as const,
              checked: [],
              skipped: [],
              results: [],
              error: `${MISSING_CONFIG_MESSAGE} in current directory`,
            };
          }

          const projectDir = resolve(dirname(configPath));
          const failWithRemedy = (error: unknown) => {
            const remedy = regenerationRemedy(projectDir, error);
            if (remedy === null) throw error;
            return {
              status: "error" as const,
              checked: [],
              skipped: [],
              results: [],
              error: remedy,
            };
          };

          let refreshed: Awaited<ReturnType<typeof openResolution>>;
          try {
            refreshed = await openResolution({ cwd: projectDir });
          } catch (error) {
            return failWithRemedy(error);
          }
          if (!refreshed?.config || !refreshed.runtime) {
            return {
              status: "error" as const,
              checked: [],
              skipped: [],
              results: [],
              error: "Failed to load the authored config",
            };
          }

          const runtime = refreshed.runtime;
          const resolvedConfig = refreshed.config;

          try {
            await generateCodeArtifacts(projectDir, resolvedConfig, {
              env: nodeEnvProduction() ? "production" : "development",
              extendsChain: [...refreshed.chain],
              runtimeConfig: runtime,
            });
          } catch (error) {
            return failWithRemedy(error);
          }
          const { workspaces: workspaceEntries, skipped } = selectTypecheckWorkspaces(runtime);

          const selected = selectWorkspaceTargets(input.packages, resolvedConfig);
          const targets =
            input.packages === "all"
              ? workspaceEntries
              : workspaceEntries.filter((entry) => selected.includes(entry.key));
          const skippedEntries =
            input.packages === "all"
              ? skipped
              : skipped.filter((entry) => selected.includes(entry.key));

          if (targets.length === 0) {
            const listing = skippedEntries
              .map((entry) => `  ${entry.label} (${entry.reason})`)
              .join("\n");
            return {
              status: "error" as const,
              checked: [],
              skipped: skippedEntries.map(formatTypecheckSkip),
              results: [],
              error: `No workspace was typechecked — every candidate was skipped:\n${listing}\nAuthored local workspaces must resolve as local: check the authored ui:/plugins.<id> entries (path/development) and re-run.`,
            };
          }

          const checked: string[] = [];
          const results: Array<{
            workspace: string;
            passed: boolean;
            error?: string;
          }> = [];

          for (const entry of targets) {
            // Builds keep the plugin ui's routeTree write on a scratch path
            // (the router plugin owns the build-time tree), so typechecking a
            // plugin ui first materializes ui/src/routeTree.gen.ts on disk —
            // without it every createFileRoute call types as `undefined`.
            if (entry.ui && !existsSync(join(entry.dir, "ui", "src", "routeTree.gen.ts"))) {
              try {
                await generateUiManifest({
                  workspaceRoot: join(entry.dir, "ui"),
                  pluginName: entry.key,
                  emitRouteTree: true,
                });
              } catch (error) {
                checked.push(entry.label);
                results.push({
                  workspace: entry.label,
                  passed: false,
                  error: `routeTree materialization failed: ${
                    error instanceof Error ? error.message : String(error)
                  }`,
                });
                continue;
              }
            }

            const packageJsonPath = join(entry.dir, "package.json");
            let args: string[] = entry.ui
              ? ["exec", "tsc", "--noEmit", "-p", "ui/tsconfig.json"]
              : ["exec", "tsc", "--noEmit"];
            if (existsSync(packageJsonPath)) {
              try {
                const pkg = JSON.parse(readFileSync(packageJsonPath, "utf-8")) as {
                  scripts?: Record<string, string>;
                };
                const scriptName = entry.ui ? "typecheck:ui" : "typecheck";
                if (pkg.scripts?.[scriptName]) {
                  args = ["run", scriptName];
                }
              } catch {}
            }

            stageLog(`\n  ${colors.dim("Checking")} ${colors.cyan(entry.label)}`);
            const child = spawnSync("pnpm", args, {
              cwd: entry.dir,
              stdio: "inherit",
            });
            const passed = child.status === 0;
            checked.push(entry.label);
            results.push({
              workspace: entry.label,
              passed,
              error: passed ? undefined : `typecheck failed (exit code ${child.status ?? "n/a"})`,
            });
          }

          return {
            status: "success" as const,
            checked,
            skipped: skippedEntries.map(formatTypecheckSkip),
            results,
          };
        },
        catch: (error) => ({
          status: "error" as const,
          checked: [],
          skipped: [],
          results: [],
          error: renderCause(error),
        }),
      });
    }),

    mfCheck: builder.mfCheck.effect(function* (_opts, input) {
      const manifestService = yield* ManifestService;
      return yield* Effect.promise(async () => {
        let authored: BosConfig | null = null;
        try {
          authored = (await readAuthoredConfigInput()) as BosConfig | null;
        } catch (e) {
          return {
            status: "fail" as const,
            hostVersion: null,
            hostReachable: false,
            hostReason: e instanceof Error ? e.message : String(e),
            remotes: [],
          };
        }
        if (!authored) {
          // No local authored config (the universal image carries none): fall
          // back to the registry identity — the same source `bos start` boots
          // from in a runtime container.
          const account = envOf("BOS_ACCOUNT");
          const gateway = envOf("BOS_GATEWAY");
          if (!account || !gateway) {
            return {
              status: "fail" as const,
              hostVersion: null,
              hostReachable: false,
              hostReason: MISSING_CONFIG_MESSAGE,
              remotes: [],
            };
          }
          try {
            authored = await resolvePublishedConfig(account, gateway);
          } catch (e) {
            return {
              status: "fail" as const,
              hostVersion: null,
              hostReachable: false,
              hostReason: e instanceof Error ? e.message : String(e),
              remotes: [],
            };
          }
          if (!authored) {
            return {
              status: "fail" as const,
              hostVersion: null,
              hostReachable: false,
              hostReason: `No config found at bos://${account}/${gateway} — verify BOS_ACCOUNT/BOS_GATEWAY and that the config has been published.`,
              remotes: [],
            };
          }
        }

        const report = await checkFederationCompat(authored, {
          timeoutMs: input.timeoutMs,
        });

        // #546: the UI composition compat gate — sibling UI manifests must
        // agree on named shared singletons (the mf-check mirror of the
        // host's boot guard). Absent when no UI remotes exist.
        const ui = await checkUiCompositionCompat(authored, { timeoutMs: input.timeoutMs });

        const capabilities = await checkUiCapabilities(authored, { timeoutMs: input.timeoutMs });

        // Per-consumer facade capability gate (#1265).
        const consumerConfigPath = findConfigPath();
        const consumerCapabilities = consumerConfigPath
          ? checkConsumerUiCapabilities(resolve(dirname(consumerConfigPath)), authored)
          : null;

        // ADR 0034 pt 5 — the release compat gate, additive to the
        // federation check. Absent when no manifest resolves (in-image
        // hosts self-describe; the smoke gate covers them).
        let manifest: { ok: boolean; violations: PlatformCompatViolation[] } | undefined;
        try {
          const configPath = findConfigPath();
          if (configPath) {
            const projectDir = resolve(dirname(configPath));
            const resolved = await manifestService.resolvePlatformManifest({
              configDir: projectDir,
              localConfig: authored as Record<string, unknown>,
              platformVersion: readInstalledFrameworkVersion(projectDir, "everything-dev"),
            });
            if (resolved) {
              const root = findWorkspaceRoot(projectDir)?.dir ?? projectDir;
              const violations = manifestService.checkPlatformCompat(resolved.manifest, {
                platformVersion: readInstalledFrameworkVersion(projectDir, "everything-dev"),
                catalog: readWorkspaceCatalog(root),
              });
              manifest = { ok: violations.length === 0, violations };
            }
          }
        } catch (e) {
          manifest = {
            ok: false,
            violations: [
              {
                kind: "minChild",
                message: `release manifest resolution failed: ${e instanceof Error ? e.message : String(e)}`,
              },
            ],
          };
        }

        return {
          status:
            report.ok &&
            (manifest?.ok ?? true) &&
            (capabilities?.ok ?? true) &&
            (consumerCapabilities?.ok ?? true)
              ? ("ok" as const)
              : ("fail" as const),
          hostVersion: report.hostVersion,
          hostReachable: report.hostReachable,
          hostReason: report.hostReason,
          remotes: report.remotes,
          ...(ui.remotes.length > 0 ? { ui: { ok: ui.ok, remotes: ui.remotes } } : {}),
          ...(manifest ? { manifest } : {}),
          ...(capabilities ? { capabilities } : {}),
          ...(consumerCapabilities ? { consumerCapabilities } : {}),
        };
      });
    }),

    manifest: builder.manifest.effect(function* (_opts, input) {
      const manifestService = yield* ManifestService;
      return yield* Effect.promise(async () => {
        // In-image: the booted host self-describes (ADR 0034 pt 1) — the
        // staged manifest is the release's own bytes; a compat check of the
        // image against itself is trivially consistent.
        const inImage = manifestService.readInImagePlatformManifest();
        if (inImage) {
          return {
            status: "ok" as const,
            version: inImage.frameworkVersion,
            source: "in-image",
            ...(input.check ? { compat: { ok: true, violations: [] } } : {}),
          };
        }

        const configPath = findConfigPath();
        if (!configPath) {
          return {
            status: "absent" as const,
            version: null,
            error: `${MISSING_CONFIG_MESSAGE} — and the in-image platform manifest is absent (non-framework image)`,
          };
        }
        const projectDir = resolve(dirname(configPath));
        try {
          const authoredConfig =
            ((await readAuthoredConfigInput()) as Record<string, unknown> | null) ?? {};
          let resolved: ResolvedPlatformManifest | null;
          let drift: { pinned: string; published: string } | undefined;
          try {
            resolved = await manifestService.resolvePlatformManifest({
              configDir: projectDir,
              localConfig: authoredConfig,
              platformVersion: readInstalledFrameworkVersion(projectDir, "everything-dev"),
            });
          } catch (pinError) {
            // The authored release names a release the chain no longer
            // serves (#546) — resolve the latest published manifest so the
            // report names the drift, not the cryptic pin-not-found error.
            const latest = await manifestService.resolvePlatformManifest({
              configDir: projectDir,
              localConfig: { ...authoredConfig, release: undefined },
            });
            if (!latest) throw pinError;
            resolved = latest;
            const authored =
              typeof authoredConfig.release === "string" ? authoredConfig.release : undefined;
            drift = authored
              ? { pinned: authored, published: latest.manifest.frameworkVersion }
              : undefined;
          }
          if (!resolved) {
            return { status: "absent" as const, version: null };
          }
          if (drift) {
            return {
              status: "fail" as const,
              version: drift.published,
              source: `bos://${resolved.source.account}/${resolved.source.gateway}`,
              drift,
              error: `parent release is ${drift.published} (published at bos://${resolved.source.account}/${resolved.source.gateway}), you target ${drift.pinned} — run \`bos upgrade\` to realign`,
            };
          }
          const base = {
            status: "ok" as const,
            version: resolved.manifest.frameworkVersion,
            source: `bos://${resolved.source.account}/${resolved.source.gateway}`,
            fromCache: resolved.fromCache,
            provenance: resolved.provenance,
          };
          if (!input.check) {
            return base;
          }
          const root = findWorkspaceRoot(projectDir)?.dir ?? projectDir;
          const violations = manifestService.checkPlatformCompat(resolved.manifest, {
            platformVersion: readInstalledFrameworkVersion(projectDir, "everything-dev"),
            catalog: readWorkspaceCatalog(root),
          });
          return { ...base, compat: { ok: violations.length === 0, violations } };
        } catch (e) {
          return {
            status: "fail" as const,
            version: null,
            error: e instanceof Error ? e.message : String(e),
          };
        }
      });
    }),
  };
}
