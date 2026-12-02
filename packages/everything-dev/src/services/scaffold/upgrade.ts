import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { Effect } from "effect";
import type { PhaseTiming, UpgradeOptions, UpgradeResult } from "../../contract";
import { formatUnknownError } from "../../utils/errors";
import { readJsonFile } from "../../utils/json-file";
import { compareSemver, parsePlatformPin } from "../../utils/semver";
import { executeClean } from "../clean";
import { frameworkIssueUrl } from "../framework-home";
import { readInstalledFrameworkVersion } from "../framework-version";
import { releaseRefCandidates } from "../resolution/init-source";
import { readWorkspaceCatalog } from "../workspace/catalog";
import {
  reconcilePackageManagerPin,
  reconcileWorkspaceYamlFile,
  verifyReleaseAgeExcludes,
} from "../workspace/catalog-overrides";
import { describeCleanoutItem, planCleanout } from "./cleanout";
import { runPnpmApproveAll, runPnpmInstallForUpgrade } from "./init";
import { installWithReleaseAgeRemediation } from "./install-remediation";
import { planPluginComposition } from "./plugin-composition-migration";
import { syncTemplate } from "./sync";
import { checkWorkflowRefs } from "./upgrade-audit/checks/workflow-refs";
import type { Finding } from "./upgrade-audit/domain";
import {
  describeMigrationFailure,
  runMigrationPhase,
  runMigrationPhaseEffect,
} from "./upgrade-migration";
import {
  diffCatalogEntries,
  ensureAuthCoreCatalogRef,
  FRAMEWORK_PACKAGES,
  findWorkspacePackageJsons,
  packageFileNeedsCatalogRefs,
  packageObjectNeedsAuthCoreCatalogRef,
  packageObjectNeedsCatalogRefs,
  readCurrentPackageSpecifier,
  readRootPackageJson,
  syncRootCatalogWithParent,
  updatePackageFileAuthCoreRef,
  updatePackageFileCatalogRefs,
  workspaceDirOf,
} from "./upgrade-packages";
import {
  DEFAULT_UPGRADE_PHASE_DEADLINES,
  runDeadlinePhase,
  runTimedDeadlinePhase,
  runTimedPhase,
  runUpgradePhase,
  runUpgradeSyncPhase,
  type UpgradePhaseDeadlines,
  type UpgradePhaseError,
} from "./upgrade-phases";
import {
  buildChangelogUrl,
  loadParentPluginOptions,
  readExtendedRootSource,
} from "./upgrade-source";

export * from "./upgrade-migration";
export * from "./upgrade-packages";
export * from "./upgrade-phases";
export * from "./upgrade-source";

export const UPSTREAM_ISSUE_URL = frameworkIssueUrl();

/** The interactive upgrade's post-step (`bos clean`): prune the regenerable
 * sediment an upgrade leaves behind — never the sync backups this run just
 * created (they are the review surface for the files it overwrote).
 * Best-effort: an uncleanable state never fails an applied upgrade. */
async function finalizeWithClean(
  projectDir: string,
  result: UpgradeResult,
  options: UpgradeOptions,
): Promise<UpgradeResult> {
  if (!options.cleanAfter || result.status !== "upgraded") return result;
  try {
    const report = executeClean(projectDir, { skip: ["sync-backup", "import-backup"] });
    return {
      ...result,
      notes: [
        ...(result.notes ?? []),
        `post-upgrade clean: removed ${report.entries.filter((e) => e.action === "removed").length} regenerable target(s) — upgrade backups kept`,
      ],
    };
  } catch {
    return result;
  }
}

export const upgradeTemplateEffect = Effect.fn("upgrade.templateEffect")(function* (
  projectDir: string,
  options: UpgradeOptions,
  deadlines: Partial<UpgradePhaseDeadlines> = {},
): Effect.fn.Return<UpgradeResult, UpgradePhaseError> {
  const timings: PhaseTiming[] = [];
  const deadlineOf = (leg: keyof UpgradePhaseDeadlines) =>
    deadlines[leg] ?? DEFAULT_UPGRADE_PHASE_DEADLINES[leg];
  // `--check` is CI's drift alarm (ADR 0034 pt 6): dry-run semantics plus a
  // nonzero exit when updates are available (renderer-side).
  if (options.check) options.dryRun = true;
  const pkgPath = join(workspaceDirOf(projectDir), "package.json");
  if (!existsSync(pkgPath)) {
    return {
      status: "error",
      packages: [],
      timings,
      error: "No package.json found in current directory",
    } satisfies UpgradeResult;
  }

  const parentSource = yield* runDeadlinePhase("resolve", deadlineOf("resolve"), () =>
    readExtendedRootSource(projectDir),
  );
  const sourceRootCatalog = parentSource.catalog;
  const inheritedCatalogPackageNames = Object.keys(sourceRootCatalog);
  const currentCatalogEntries = yield* runUpgradePhase("packages", async () =>
    readWorkspaceCatalog(workspaceDirOf(projectDir)),
  );
  const workspacePkgPaths = yield* runUpgradePhase("packages", () =>
    findWorkspacePackageJsons(projectDir),
  );
  const { hasCatalogRefRewrites, hasAuthCoreRefRewrites } = yield* runUpgradeSyncPhase(
    "packages",
    () => ({
      hasCatalogRefRewrites:
        inheritedCatalogPackageNames.length > 0 &&
        (packageObjectNeedsCatalogRefs(
          readRootPackageJson(projectDir),
          inheritedCatalogPackageNames,
        ) ||
          workspacePkgPaths.some((pkgPath) =>
            packageFileNeedsCatalogRefs(pkgPath, inheritedCatalogPackageNames),
          )),
      hasAuthCoreRefRewrites:
        packageObjectNeedsAuthCoreCatalogRef(readRootPackageJson(projectDir)) ||
        workspacePkgPaths.some((pkgPath) =>
          packageObjectNeedsAuthCoreCatalogRef(readJsonFile<Record<string, unknown>>(pkgPath)),
        ),
    }),
  );

  const { packages, catalogVersionUpdates } = yield* runTimedPhase(
    "packages",
    timings,
    "check package versions",
    async () => {
      const nextPackages: UpgradeResult["packages"] = [];

      for (const name of FRAMEWORK_PACKAGES) {
        const current = readCurrentPackageSpecifier(projectDir, name);
        const target = sourceRootCatalog[name] ?? current ?? "unknown";

        nextPackages.push({ name, from: current, to: target });
      }

      const nextCatalogVersionUpdates = diffCatalogEntries(
        sourceRootCatalog,
        currentCatalogEntries,
      );

      return { packages: nextPackages, catalogVersionUpdates: nextCatalogVersionUpdates };
    },
  );

  // KEEP: the version delta that drives the whole migration phase is derived
  // from durable state — nothing version-shaped rides across the re-exec
  // boundary: the authored release still holds the release the tree is
  // aligned to (applyRelease stamps the new one at the top of the migration
  // phase), while the upgrade source resolves the manifest *ignoring* that
  // field. So `authoredRelease !== manifest` is the pending-delta fact —
  // identical in the parent and in the re-exec'd child, where packages
  // compare new-installed vs new-catalog and cannot self-diff. An absent
  // release also counts as a delta (a tree never aligned to a release needs
  // the migration phase).
  const manifestVersion = parentSource.platform.manifest.frameworkVersion;
  const releaseDelta =
    parentSource.authoredRelease === undefined || parentSource.authoredRelease !== manifestVersion;

  const hasFrameworkUpdates = packages.some((p) => p.from !== p.to && p.from !== undefined);
  const hasCatalogUpdates = catalogVersionUpdates.some((u) => u.from !== undefined);
  // An aligned release with matching packages is the only "nothing to do"
  // state: a release that lags (or is absent) means pending migration work
  // even when the packages already sit on the release — the
  // half-upgraded-tree repair case.
  const hasUpdates =
    hasFrameworkUpdates ||
    hasCatalogUpdates ||
    hasCatalogRefRewrites ||
    hasAuthCoreRefRewrites ||
    releaseDelta;

  const authoredPin = parentSource.authoredRelease
    ? parsePlatformPin(parentSource.authoredRelease)
    : undefined;
  const installedFrameworkVersion = readInstalledFrameworkVersion(projectDir, "everything-dev");
  const rangeTarget =
    authoredPin?.kind === "range" ? parentSource.authoredRange?.resolvesTo : undefined;
  const rangeBehind =
    rangeTarget !== undefined && compareSemver(rangeTarget, installedFrameworkVersion) > 0;

  if (options.dryRun) {
    let changelogUrl: string | undefined;
    const pluginOptions = options.noSync
      ? null
      : yield* runTimedDeadlinePhase(
          "report",
          timings,
          "list parent plugins",
          deadlineOf("report"),
          () => loadParentPluginOptions(projectDir),
        );
    if (hasUpdates) {
      const mainPkg = packages.find((p) => p.name === "everything-dev");
      if (mainPkg?.from && mainPkg.from !== mainPkg.to) {
        changelogUrl = buildChangelogUrl(mainPkg.from, mainPkg.to, parentSource.repository);
      }
    }

    const cleanoutPlan = yield* runTimedPhase("report", timings, "plan cleanout", () =>
      planCleanout(projectDir),
    );
    const cleanoutNotes = cleanoutPlan.map((item) => describeCleanoutItem(item, "plan"));

    const expectedWorkflowPin = parentSource.authoredRelease
      ? releaseRefCandidates(
          authoredPin?.kind === "range" && parentSource.authoredRange
            ? parentSource.authoredRange.resolvesTo
            : parentSource.authoredRelease,
        )
      : undefined;
    const workflowRefCheck = yield* runTimedPhase(
      "report",
      timings,
      "check workflow refs",
      async () => {
        try {
          const findings = await Effect.runPromise(
            checkWorkflowRefs(projectDir, expectedWorkflowPin),
          );
          return { findings, failed: undefined as string | undefined };
        } catch (cause) {
          return {
            findings: [] as Finding[],
            failed: `workflow-refs: the drift check failed (${formatUnknownError(cause)}) — inspect the wrapper refs manually`,
          };
        }
      },
    );
    const workflowRefNotes = workflowRefCheck.findings.map(
      (finding) => `${finding.check}: ${finding.path} — ${finding.message}`,
    );
    if (workflowRefCheck.failed) workflowRefNotes.push(workflowRefCheck.failed);
    const pendingComposition = yield* runTimedPhase(
      "report",
      timings,
      "check plugin composition",
      async () => {
        try {
          const plan = await planPluginComposition(projectDir);
          return plan?.pending ? plan.keys : undefined;
        } catch {
          return undefined;
        }
      },
    );
    const compositionNotes = pendingComposition
      ? [
          `composition migration pending — the authored config declares no plugins map while the chain declares ${pendingComposition.join(", ")}; \`bos upgrade\` writes the declared map first (ADR 0057)`,
        ]
      : [];
    const notes = [...cleanoutNotes, ...workflowRefNotes, ...compositionNotes];
    if (rangeBehind && rangeTarget && parentSource.authoredRange) {
      notes.push(
        `range pin ${parentSource.authoredRange.range} resolves to ${rangeTarget} — installed ${installedFrameworkVersion ?? "unknown"}; run bos upgrade to move the tree to it`,
      );
    }

    const checkBehind = options.check
      ? hasFrameworkUpdates ||
        hasCatalogUpdates ||
        hasCatalogRefRewrites ||
        hasAuthCoreRefRewrites ||
        (authoredPin?.kind === "range" ? rangeBehind : releaseDelta)
      : undefined;

    return {
      status: "dry-run",
      packages: [
        ...packages,
        ...catalogVersionUpdates.map((u) => ({ name: u.name, from: u.from, to: u.to })),
      ],
      availablePlugins: pluginOptions?.newPluginKeys,
      release: {
        resolved: parentSource.platform.manifest.frameworkVersion,
        source: `bos://${parentSource.platform.source.account}/${parentSource.platform.source.gateway}`,
        fromCache: parentSource.platform.fromCache,
        provenance: parentSource.platform.provenance,
        ...(parentSource.authoredRange
          ? {
              authoredRange: {
                ...parentSource.authoredRange,
                ...(installedFrameworkVersion ? { installed: installedFrameworkVersion } : {}),
              },
            }
          : {}),
      },
      updatesAvailable: checkBehind ?? hasUpdates,
      workflowRefDrift:
        workflowRefCheck.findings.length > 0
          ? workflowRefCheck.findings.map((finding) => ({
              path: finding.path,
              message: finding.message,
            }))
          : undefined,
      ...(pendingComposition ? { pendingPluginComposition: pendingComposition } : {}),
      ...(notes.length > 0 ? { notes } : {}),
      timings,
      changelogUrl,
    } satisfies UpgradeResult;
  }

  const versionDelta = releaseDelta || hasFrameworkUpdates;

  if (options.migrationsOnly) {
    return yield* runMigrationPhaseEffect(projectDir, options, parentSource, {
      versionDelta,
      realignDeadline: deadlineOf("realign"),
    });
  }

  // KEEP (ADR 0032 preflight): refuse applies of new packages against stale
  // framework-owned files. The template reconciliation must be ready to run
  // when the new packages land; existing conflicts abort before Phase 1 so a
  // resolution (`--force`, or the interactive file selection) can happen
  // cleanly. An approved write set (`overwrite`) IS the resolution — the
  // per-file selection governs the migration phase's sync instead.
  if (versionDelta && !options.noSync && !options.force && !options.overwrite) {
    const preflight = yield* runTimedPhase("preflight", timings, "preflight template sync", () =>
      syncTemplate(projectDir, {
        dryRun: true,
        resolvedRelease: parentSource.platform,
      }),
    );
    if (preflight.status === "conflicted" || (preflight.conflicted?.length ?? 0) > 0) {
      return {
        status: "error",
        packages: packages,
        timings,
        error:
          `Template files conflict with the upstream release — nothing was applied. ` +
          `Review the conflicts or run \`bos upgrade --force\` to overwrite (current copies are backed up). ` +
          `To make a local change permanent, file an issue: ${UPSTREAM_ISSUE_URL}. ` +
          `Conflicted: ${(preflight.conflicted ?? []).join(", ")}`,
      } satisfies UpgradeResult;
    }
  }

  // Phase 1: apply package updates, install, then re-exec migrations from the new package
  yield* runTimedPhase("apply", timings, "apply package updates", async () => {
    if (inheritedCatalogPackageNames.length > 0) {
      syncRootCatalogWithParent(projectDir, sourceRootCatalog);
    }

    if (inheritedCatalogPackageNames.length > 0) {
      for (const pkgPath of workspacePkgPaths) {
        updatePackageFileCatalogRefs(pkgPath, inheritedCatalogPackageNames);
      }
    }

    // KEEP (#659/#682): overrides and release-age excludes follow the synced
    // catalog — a literal override re-pinning an old version beats the new
    // catalog row at resolution time, so the build silently keeps running
    // stale shared deps and the #546 skew gate blames the wrong fix.
    reconcileWorkspaceYamlFile(workspaceDirOf(projectDir));

    // KEEP: pre-install invariant — the release-age excludes must cover
    // every exact framework catalog row, or pnpm's supply-chain holdback
    // fails the install on the freshly-released rows (the Nov-03 stranded rc).
    const excludeGaps = verifyReleaseAgeExcludes(workspaceDirOf(projectDir));
    if (excludeGaps.length > 0) {
      throw new Error(
        `pnpm-workspace.yaml is missing minimumReleaseAgeExclude rows for ${excludeGaps.join(", ")} — ` +
          "the install would fail pnpm's supply-chain holdback; re-run `bos upgrade` (reconciliation repairs the file)",
      );
    }

    // KEEP: forward-only pnpm pin propagation — migrate-pnpm is a one-time
    // v1→v2 step, so existing v2 children only see a parent toolchain bump here.
    reconcilePackageManagerPin(pkgPath);

    // KEEP: @better-auth/core rides the catalog row its plugins need; it is
    // not in every template package.json, so it is ensured here rather than sync'd.
    const rootPkgPath = join(workspaceDirOf(projectDir), "package.json");
    const rootPkg = readJsonFile<Record<string, unknown>>(rootPkgPath);
    if (ensureAuthCoreCatalogRef(rootPkg)) {
      writeFileSync(rootPkgPath, `${JSON.stringify(rootPkg, null, 2)}\n`);
    }
    for (const pkgPath of workspacePkgPaths) {
      updatePackageFileAuthCoreRef(pkgPath);
    }
  });

  const needsInstall = (hasUpdates || hasCatalogUpdates) && !options.noInstall;

  if (needsInstall) {
    yield* runTimedDeadlinePhase(
      "install",
      timings,
      "install dependencies",
      deadlineOf("install"),
      (signal) =>
        installWithReleaseAgeRemediation({
          workspaceDir: workspaceDirOf(projectDir),
          run: () => runPnpmInstallForUpgrade(workspaceDirOf(projectDir), { signal }),
          log: (message) => console.error(`  [install] ${message}`),
        }),
    );
    // KEEP: the new dependency set may ship agent skills / build scripts pnpm
    // gates behind `pnpm approve` — approve them in the same train so the
    // tree it leaves behind installs clean on every machine (best-effort).
    yield* runTimedDeadlinePhase(
      "approve",
      timings,
      "approve pnpm permissions",
      deadlineOf("approve"),
      (signal) => runPnpmApproveAll(workspaceDirOf(projectDir), { signal }),
    );
  }

  // KEEP: if we installed new framework packages, re-exec from the new
  // package so migrations run with the latest code instead of the old cached
  // modules. The migration-phase delta is derived from the authored platform
  // pin vs the resolved manifest (see above) — the child reads the same
  // durable state, so nothing version-shaped is passed here.
  if (needsInstall && hasFrameworkUpdates) {
    const bosPath = join(workspaceDirOf(projectDir), "node_modules", ".bin", "bos");
    const childArgs = [
      "upgrade",
      "--migrations-only",
      "--no-install",
      ...(options.noSync ? ["--no-sync"] : []),
      ...(options.force ? ["--force"] : []),
      ...(options.overwrite?.length ? ["--overwrite", options.overwrite.join(",")] : []),
      ...(options.noRealign ? ["--no-realign"] : []),
      "--json",
    ];

    const childResult = yield* runUpgradeSyncPhase("migrate", () =>
      spawnSync(bosPath, childArgs, {
        cwd: projectDir,
        stdio: ["inherit", "pipe", "pipe"],
        encoding: "utf-8",
        env: { ...process.env, BOS_NO_BANNER: "1" },
      }),
    );

    if (childResult.status !== 0) {
      return {
        status: "error",
        packages: [
          ...packages,
          ...catalogVersionUpdates.map((u) => ({ name: u.name, from: u.from, to: u.to })),
        ],
        timings,
        error: `Migration phase failed: ${describeMigrationFailure(childResult.stdout, childResult.stderr)}`,
      } satisfies UpgradeResult;
    }

    return yield* runUpgradePhase("migrate", async () => {
      try {
        const childUpgrade: UpgradeResult = JSON.parse(childResult.stdout);
        // The re-exec'd child pipes its own stdout for the structured result, so
        // everything it relayed to stderr (realign deploy output, migration
        // warnings) would be swallowed on the success path — surface it here.
        if (childResult.stderr?.trim()) process.stderr.write(childResult.stderr);
        const mainPkg = packages.find((p) => p.name === "everything-dev");
        const changelogUrl =
          mainPkg?.from && mainPkg.from !== mainPkg.to
            ? buildChangelogUrl(mainPkg.from, mainPkg.to, parentSource.repository)
            : undefined;
        return await finalizeWithClean(
          projectDir,
          {
            ...childUpgrade,
            packages: [
              ...packages,
              ...catalogVersionUpdates.map((u) => ({ name: u.name, from: u.from, to: u.to })),
            ],
            timings: [...timings, ...(childUpgrade.timings ?? [])],
            changelogUrl,
          },
          options,
        );
      } catch {
        return {
          status: "error",
          packages: [
            ...packages,
            ...catalogVersionUpdates.map((u) => ({ name: u.name, from: u.from, to: u.to })),
          ],
          timings,
          error: "Failed to parse migration phase output",
        } satisfies UpgradeResult;
      }
    });
  }

  // KEEP (ADR 0032): no framework version change runs migrations inline
  // (same-package, no re-exec needed; runMigrationPhase handles types gen
  // internally). Template sync rides the framework version delta — with no
  // delta the framework-owned files are never reconciled; the release tag
  // they target moves only through this pathway.
  const migrationResult = yield* runUpgradePhase("migrate", () =>
    runMigrationPhase(projectDir, options, parentSource, {
      versionDelta,
      realignDeadline: deadlineOf("realign"),
    }),
  );
  const mainPkg = packages.find((p) => p.name === "everything-dev");
  const changelogUrl =
    mainPkg?.from && mainPkg.from !== mainPkg.to
      ? buildChangelogUrl(mainPkg.from, mainPkg.to, parentSource.repository)
      : undefined;
  // KEEP (review, PR 1043): finalize runs in the typed channel — under
  // Effect.promise a rejection here would surface as a defect the handler's
  // Effect.catch never sees (a crash instead of a status:"error" result).
  return yield* runUpgradePhase("migrate", () =>
    finalizeWithClean(
      projectDir,
      {
        ...migrationResult,
        packages: [
          ...packages,
          ...catalogVersionUpdates.map((u) => ({ name: u.name, from: u.from, to: u.to })),
        ],
        timings: [...timings, ...(migrationResult.timings ?? [])],
        changelogUrl,
      },
      options,
    ),
  );
});

export const upgradeTemplate = (
  projectDir: string,
  options: UpgradeOptions,
): Promise<UpgradeResult> => Effect.runPromise(upgradeTemplateEffect(projectDir, options));
