import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Duration, Effect } from "effect";
import { MISSING_CONFIG_MESSAGE, readAuthoredConfigInput } from "../../config";
import type { PhaseTiming, UpgradeOptions, UpgradeResult } from "../../contract";
import { formatUnknownError } from "../../utils/errors";
import { readNodeModulesVersion } from "../framework-version";
import { openResolution } from "../resolution/session";
import { syncResolvedSharedDeps } from "../workspace/shared-deps";
import { describeCleanoutItem, runCleanout } from "./cleanout";
import { renameLegacyPluginDevOverlays } from "./dev-overlay-migration";
import { runTypesGen } from "./init";
import { convertLegacyJsonConfig } from "./json-config-migration";
import { declareInheritedPlugins } from "./plugin-composition-migration";
import { syncTemplate } from "./sync";
import {
  FRAMEWORK_PACKAGES,
  installDriftError,
  migrateChildRootPackageJson,
} from "./upgrade-packages";
import {
  DEFAULT_UPGRADE_PHASE_DEADLINES,
  runTimedDeadlinePhase,
  runTimedPhase,
  runUpgradeSyncPhase,
  type UpgradePhaseError,
} from "./upgrade-phases";
import {
  detectOwnedDivergentKeys,
  type OwnedRealignment,
  realignOwnedRemotes,
} from "./upgrade-realign";
import { buildChangelogUrl, type ExtendedRootSource } from "./upgrade-source";

const DEFAULT_REALIGN_DEADLINE = DEFAULT_UPGRADE_PHASE_DEADLINES.realign;

/** Migration-phase scope (ADR 0032): template reconciliation rides the
 * framework version delta — with no delta nothing touches the tree. */
export interface MigrationScope {
  /** true when the upgrade moves framework versions (or `--from` says so) */
  versionDelta: boolean;
  /** caller-configurable realign deadline (upgrade.ts's `deadlineOf("realign")`)
   * so the override knob reaches the leg instead of stopping at the default */
  realignDeadline?: Duration.Input;
}

/**
 * Surgical authored-release edit on the authored config's source: rewrites
 * only the `release:` line (or a legacy `platform:` line — the codemod form),
 * or inserts one after `extends`, leaving every other byte — formatting,
 * comments, attachments — untouched. Throws with the version to set by hand
 * when no safe anchor exists; the authored file is never re-serialized.
 */
export function stampRelease(source: string, version: string): string {
  const releaseLineRe =
    /^([ \t]*)(release|platform|"release"|"platform")[ \t]*:[ \t]*"([^"]*)"(,?)[ \t]*$/;
  const extendsLineRe = /^([ \t]*)(extends|"extends")[ \t]*:[ \t]*("[^"]*")(,?)[ \t]*$/;
  const lines = source.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(releaseLineRe);
    if (match) {
      lines[i] = `${match[1]}release: "${version}"${match[4]}`;
      return lines.join("\n");
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(extendsLineRe);
    if (match) {
      lines[i] = `${match[1]}${match[2]}: ${match[3]},`;
      lines.splice(i + 1, 0, `${match[1]}release: "${version}",`);
      return lines.join("\n");
    }
  }

  throw new Error(
    `could not stamp the authored release surgically — no release or extends ` +
      `property found in the authored config; set release: "${version}" ` +
      `in bos.app.ts manually and re-run`,
  );
}

/**
 * Stamp the resolved framework version into the authored config's `release`
 * field (ADR 0034). Runs at the top of the migration phase on both the inline
 * and re-exec'd paths, so everyday resolution (sync, init, runtime) always
 * freezes to the release this upgrade just landed from — whether or not the
 * package versions actually moved. A legacy `platform:` line is the codemod
 * form: the same stamp rewrites it to `release:`. The authored `bos.app.ts`
 * is edited surgically (the field line only) — never re-serialized.
 */
export async function applyRelease(
  projectDir: string,
  parentSource: ExtendedRootSource,
): Promise<string | undefined> {
  const version = parentSource.platform.manifest.frameworkVersion;
  const config = (await readAuthoredConfigInput(projectDir)) as Record<string, unknown> | null;
  if (!config) return undefined;
  if (config.release === version && config.platform === undefined) return undefined;

  const appConfigPath = join(projectDir, "bos.app.ts");
  if (existsSync(appConfigPath)) {
    const source = readFileSync(appConfigPath, "utf-8");
    writeFileSync(appConfigPath, stampRelease(source, version));
    return "bos.app.ts";
  }

  throw new Error(
    `the authored config was read but no bos.app.ts exists in ${projectDir} — the legacy JSON conversion phase should have produced one; report this (#920)`,
  );
}

/**
 * The re-exec'd migration child runs `--json`, so its stdout is the structured
 * result — a failed run carries the real failure in its `error` field, which
 * raw stderr/stdout concatenation hides behind `[CLI] [object Object]`.
 */
export function describeMigrationFailure(
  stdout: string | undefined,
  stderr: string | undefined,
): string {
  if (stdout) {
    try {
      const parsed = JSON.parse(stdout) as { error?: unknown };
      if (parsed && typeof parsed === "object" && parsed.error != null) {
        return formatUnknownError(parsed.error);
      }
    } catch {
      // not JSON — fall through to the raw streams
    }
  }
  const raw = (stderr || stdout || "").trim();
  return raw.length > 0 ? raw : "Unknown error";
}

export const runMigrationPhaseEffect = Effect.fn("upgrade.migrationPhase")(function* (
  projectDir: string,
  options: UpgradeOptions,
  parentSource: ExtendedRootSource,
  scope: MigrationScope,
): Effect.fn.Return<UpgradeResult, UpgradePhaseError> {
  const timings: PhaseTiming[] = [];

  // The pre-rename manifest cache location is not read by this code — a
  // stale file beside the live one only invites confusion.
  const legacyCache = join(projectDir, ".bos", "platform-manifest.json");
  if (existsSync(legacyCache)) rmSync(legacyCache, { force: true });

  // Runs on every migration phase — same-version upgrades included: the
  // rename is idempotent, and legacy names must not survive any upgrade.
  yield* runTimedPhase("migrate", timings, "rename legacy dev overlays", () =>
    renameLegacyPluginDevOverlays(projectDir),
  );

  // KEEP: must run before stamp release / shared-deps sync (both read the
  // authored config): a JSON-form tree converts here so every later phase
  // sees the descriptor. Fields the descriptor cannot express abort loudly —
  // the tree is never half-converted, and the manual path is the message.
  yield* runTimedPhase("migrate", timings, "convert legacy json config", () =>
    convertLegacyJsonConfig(projectDir),
  );

  const composition = yield* runTimedPhase(
    "migrate",
    timings,
    "declare inherited plugins",
    async () =>
      declareInheritedPlugins(projectDir, (message) => console.error(`  [composition] ${message}`)),
  );

  // KEEP: cleanout (#921, ADR 0047) deletes the legacy state "delete at
  // will" never deleted — absorb .bos/sync-snapshot.json into bos.lock.json's
  // template.sync (lock-verified; without a lock the file stays: it is
  // still the only baseline), and delete children's unowned .changeset/.
  // Runs after the JSON conversion so the child-guard reads the descriptor
  // the legacy trees now have. Same-version upgrades included (ADR 0032
  // gates framework-owned files, not the ghosts).
  const cleanoutLog = (message: string): void => console.error(`  [cleanout] ${message}`);
  const cleanout = yield* runTimedPhase("migrate", timings, "cleanout legacy state", () =>
    runCleanout(projectDir, cleanoutLog),
  );

  // KEEP: the catalog-preferring resolution would read the specifier back as
  // the installed version — exactly the blind spot this gate exists for.
  // Read the real node_modules install.
  yield* runUpgradeSyncPhase("migrate", () => {
    const drift = installDriftError(
      Object.fromEntries(
        FRAMEWORK_PACKAGES.map((name) => [name, readNodeModulesVersion(projectDir, name)]),
      ),
      Object.fromEntries(FRAMEWORK_PACKAGES.map((name) => [name, parentSource.catalog[name]])),
    );
    if (drift) throw new Error(drift);
    return undefined;
  });

  const releaseStamped = yield* runTimedPhase("migrate", timings, "stamp release", () =>
    applyRelease(projectDir, parentSource),
  );

  const migratedRootPackageJson = yield* runTimedPhase(
    "migrate",
    timings,
    "migrate root package",
    () => migrateChildRootPackageJson(projectDir, cleanoutLog),
  );

  let syncResult: UpgradeResult["sync"];
  // Same-version upgrades never touch framework-owned files (ADR 0032).
  if (scope.versionDelta && !options.noSync) {
    syncResult = yield* runTimedPhase("sync", timings, "sync template", async () => {
      const result = await syncTemplate(projectDir, {
        dryRun: false,
        noInstall: true,
        force: options.force,
        ...(options.overwrite ? { overwrite: options.overwrite } : {}),
        // the upgrade already resolved the release — one resolution for the
        // whole train; sync never re-derives (and never reads the authored
        // release it exists to move)
        resolvedRelease: parentSource.platform,
      });
      if (result?.status === "conflicted") {
        throw new Error(result.error ?? "Template sync hit unresolvable local conflicts");
      }
      return result;
    });
  }

  yield* runTimedPhase("sync", timings, "sync shared deps", async () => {
    const configSession = await openResolution({ cwd: projectDir });
    if (!configSession?.config) {
      throw new Error(`${MISSING_CONFIG_MESSAGE} in current directory`);
    }

    return syncResolvedSharedDeps({
      configDir: projectDir,
      hostMode: "local",
      bosConfig: configSession.config,
    });
  });

  if (!options.noInstall) {
    yield* runTimedPhase("migrate", timings, "generate types", () => runTypesGen(projectDir));
  }

  // KEEP: owned-slot realignment — with a framework version delta, owned
  // slots built against the old chain keep stale shared-singleton pins —
  // republish them from the new package so the tree the upgrade leaves
  // behind composes coherently (the plane audit on the next dev boot
  // confirms it).
  let realignment: OwnedRealignment | undefined;
  if (scope.versionDelta && !options.noRealign) {
    realignment = yield* runTimedDeadlinePhase(
      "realign",
      timings,
      "realign owned slots",
      scope.realignDeadline ?? DEFAULT_REALIGN_DEADLINE,
      async () => {
        const session = await openResolution({ cwd: projectDir });
        if (!session?.config) return undefined;
        const { keys, lines } = await detectOwnedDivergentKeys(session);
        if (keys.length === 0) return { keys: [], realigned: [], failures: [] };
        for (const line of lines) {
          if (line.kind === "owned") console.error(`  [realign] ${line.message}`);
        }
        return await realignOwnedRemotes(projectDir, keys, console.error);
      },
    );
  }

  const migratedFiles = [
    ...(releaseStamped ? [releaseStamped] : []),
    ...(composition.status === "declared" ? ["bos.app.ts"] : []),
    ...(migratedRootPackageJson ? ["package.json"] : []),
    ...(cleanout.lockAbsorbed ? ["bos.lock.json"] : []),
  ];

  const cleanoutNotes = cleanout.items.map((item) => describeCleanoutItem(item, "done"));
  const compositionNotes =
    composition.status === "declared"
      ? [
          `declared the inherited plugins map in bos.app.ts (${composition.keys.join(", ")}) — plugin maps never inherit across extends (ADR 0057); delete lines in the map to slim the composition`,
        ]
      : [];

  const mainPkg = parentSource.catalog["everything-dev"];
  const changelogUrl = mainPkg
    ? buildChangelogUrl(undefined, mainPkg, parentSource.repository)
    : undefined;

  return {
    status: "upgraded",
    packages: [],
    sync: syncResult,
    migrated: migratedFiles.length > 0 ? [...new Set(migratedFiles)] : undefined,
    ...(cleanoutNotes.length > 0 || compositionNotes.length > 0
      ? { notes: [...cleanoutNotes, ...compositionNotes] }
      : {}),
    ...(realignment ? { realignment } : {}),
    timings,
    changelogUrl,
  } satisfies UpgradeResult;
});

export const runMigrationPhase = (
  projectDir: string,
  options: UpgradeOptions,
  parentSource: ExtendedRootSource,
  scope: MigrationScope,
): Promise<UpgradeResult> =>
  Effect.runPromise(runMigrationPhaseEffect(projectDir, options, parentSource, scope));
