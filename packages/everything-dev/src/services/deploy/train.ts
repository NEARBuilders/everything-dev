import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { Context, Effect, Layer, Option } from "effect";
import { hasFolderFormUi } from "every-plugin/build/ui";
import type { ManifestSignature } from "every-plugin/version-manifest";
import { findConfigPath, isAppDescriptorPath, resolveUiRuntimeName } from "../../config";
import type { WorkspaceDeployResult } from "../../contract";
import { MISSING_MANIFEST } from "../../contract-strings";
import {
  type ResolvedBootShape,
  resolveBootShape,
  verifyBootPayload,
  verifyResolvedBootShape,
} from "../../services/resolution/boot-check";
import { openResolution } from "../../services/resolution/session";
import type { BosConfig, BosConfigInput, RuntimeConfig } from "../../types";
import { run } from "../../utils/run";
import { padRight } from "../../utils/string";
import { colors, icons } from "../../utils/theme";
import {
  ensureCustodyBalance,
  signManifestPayloadCustody,
  submitRegistryWriteCustody,
} from "../auth/custody-signer";
import { ensureDelegateKey, submitRegistryWriteDelegated } from "../auth/delegate-signer";
import {
  classifyTransactionOutcome,
  resolveSigningKey,
  submitRegistryWrite,
} from "../auth/near-signer";
import { dispatchSubmit, SignerService, type SignerServiceShape } from "../auth/signer";
import { generateCodeArtifacts } from "../codegen/artifacts";
import {
  digestOfLockfile,
  lockfileOf,
  serializeLockfile,
  writeLockfileSync,
} from "../lockfile/schema";
import type { Manifest } from "../platform/manifest";
import { ManifestTagSchema } from "../platform/manifest-schema";
import { type ConfirmLeg, confirmPublish, describeConfirmTimeout } from "../registry/confirm";
import { DeployRecordSchema } from "../registry/deploy-record";
import { pointerDigest, remoteDigests } from "../registry/digest";
import { fetchBosConfigFromFastKv, fetchConfigHistory } from "../registry/fastkv";
import { keyPathOf, parseRuntimeRef, runtimeRefOf } from "../registry/keys";
import {
  deployAuditKeyOf,
  getVersionKey,
  readManifestTag,
  readVersionRecord,
} from "../registry/pointer";
import {
  mergeAuthoredOverPublished,
  stripLocalDevelopmentTargets,
  stripSeedConfig,
} from "../resolution/merge";
import { bootSnapshotOf, writeBootSnapshot } from "../snapshot/schema";
import {
  type BuildTargetsDeps,
  type BuildTargetsInput,
  type BuildTargetsResult,
  BuildTrainService,
  buildWorkspaceTargets,
  resolveWorkspaceTarget,
} from "../workspace/build-train";
import { classifyPublishedDiff, type PublishedDiff } from "./changed-slots";
import {
  resolveReleaseManifestForDeploy,
  runCompositionGate,
  stampRemotesFromRelease,
} from "./composition";
import {
  type ContentLegDeps,
  realContentLegDeps,
  runContentSourcesLeg,
  wireContentSources,
} from "./content-leg";
import { BundleStorage, PreflightService, RegistryStore, type RegistryStoreShape } from "./deps";
import {
  digestsFromPublishedConfig,
  type PreviousPin,
  pinsFromDeployState,
  upsertDeployStatePins,
} from "./diff";
import { PublishTrainError, type PublishTrainFailureResult, type PublishTrainOk } from "./errors";
import { formatNearError } from "./format";
import { readFrameworkVersion } from "./image";
import { applyDeployResults, type DeployResultEntry } from "./integrity";
import { assertSigningIdentityMatches, signManifestPayload } from "./manifest-signature";
import { nearblocksUrl, phase, running, stepOk } from "./output";
import { computeOwedWork } from "./owed";
import { platformUrlDeployEntries, pluginUiUrlDeployEntries } from "./platform";
import {
  compatWindowViolations,
  composePlatformManifestPublishEntry,
  type PlatformManifestPublishEntry,
  platformTruthViolations,
} from "./platform-manifest";
import {
  defaultPreflightDeps,
  type PreflightDeps,
  type PublishPreflightPlan,
  preflightPublish,
} from "./preflight";
import { type DeployTrainRender, DeployTrainRenderService } from "./render";
import { verifyRollbackSnapshot } from "./rollback";
import {
  realStorageLegDeps,
  type StorageLegDeps,
  sourceLegDirs,
  uploadWorkspaceBundle,
} from "./upload-leg";
import { createSlotLimiter } from "./upload-slots";

/** Best-effort repo HEAD for the version manifest (`gitSha`): non-git
 * contexts (child bundles built outside a repo) omit the field silently —
 * it never fails the deploy. */
async function resolveGitSha(cwd: string): Promise<string | undefined> {
  try {
    const result = await run("git", ["rev-parse", "HEAD"], { cwd, capture: true });
    const sha = result?.stdout.trim();
    return result && result.exitCode === 0 && sha ? sha : undefined;
  } catch {
    return undefined;
  }
}

export async function isConfigAlreadyPublished(opts: {
  account: string;
  gateway: string;
  publishConfig: BosConfigInput;
  registry?: string;
  fetchConfig?: typeof fetchBosConfigFromFastKv;
}): Promise<boolean> {
  const fetchConfig = opts.fetchConfig ?? fetchBosConfigFromFastKv;
  try {
    const current = await fetchConfig<BosConfigInput>(
      `bos://${opts.account}/${opts.gateway}`,
      opts.registry,
    );
    return JSON.stringify(current) === JSON.stringify(opts.publishConfig);
  } catch {
    return false;
  }
}

/** Per-workspace upload facts the renderer needs (#431) — the leg reports,
 * the renderer shows. */
export interface UploadUnitDetail {
  base: string;
  uploaded: number;
  skipped: number;
  durationMs: number;
  notes: string[];
}

export interface TrainDeps {
  storage: StorageLegDeps;
  registry: RegistryStoreShape;
  signer: SignerServiceShape;
  /** the preflight's outbound probe seam (issue #783) — real in production,
   * faked in tests so train suites stay hermetic */
  preflight: PreflightDeps;
  content?: ContentLegDeps;
  /** presentation seam (#431) — sections render; the train never prints */
  render?: DeployTrainRender;
  buildTrain: {
    buildTargets: (
      input: BuildTargetsInput,
      deps?: BuildTargetsDeps,
    ) => Promise<BuildTargetsResult>;
  };
}

export interface DeployTrainInput {
  bosConfig: BosConfig;
  runtimeConfig: RuntimeConfig | null;
  configDir: string;
  env: "production" | "staging";
  build: boolean;
  dryRun: boolean;
  verbose: boolean;
  packages: string;
  network?: "mainnet" | "testnet";
  privateKey?: string;
  registry?: string;
  /** Skip the diff upload and re-upload every dist file (escape hatch). */
  fullUpload?: boolean;
  /** Force every prerequisite rebuild even when the content-hash oracle judges
   * them fresh (the pre-#430 behavior; escape hatch for the oracle). */
  forceBuild?: boolean;
  /** Publish `bosConfig` verbatim — no authored/published merge, no ts-form
   * config-only guard. Rollbacks use this: the payload is the previous
   * snapshot, already assembled. */
  exactPayload?: boolean;
  /** Rollback-only pointer restore (#573): a smoke-failed release rolls the
   * config AND the platform pointer back in the same atomic write; `value:
   * null` is the FastKV tombstone — a first-release rollback deletes the
   * failed release's activation (#1031). Ignored unless exactPayload. */
  restorePlatformPointer?: { key: string; value: string | null };
}

/**
 * The deploy-train publish core (ADR 0020, as amended): preflight
 * (storage/CDN creds + signing) fails fast before the build, then build →
 * upload → version-manifest pin → config write-back → FastKV publish +
 * read-back. Scoped to one plugin via `packages`, a single-plugin redeploy
 * ships real bytes to the storage origin — same as the full train, nothing
 * image-native left.
 *
 * Terminal failures throw `PublishTrainError` (the typed channel, ticket
 * #422); callers behind the service map it to wire shapes mechanically.
 */
export async function runPublishTrain(
  input: DeployTrainInput,
  deps: TrainDeps,
): Promise<PublishTrainOk> {
  const preflight = await preflightPublish(input, deps.preflight);
  if (preflight.kind === "error") {
    throw new PublishTrainError({
      kind: "preflight",
      registryUrl: preflight.registryUrl,
      error: preflight.error,
    });
  }
  if (preflight.kind === "dry-run") {
    return { status: "dry-run", registryUrl: preflight.registryUrl };
  }
  const plan: PublishPreflightPlan = preflight.plan;
  const { isStaging, account, gateway, network, registryUrl, registryNamespace, targets, signing } =
    plan;
  const storageOrigin = plan.storageOrigin;
  const storageApiKey = plan.storageApiKey;

  if (signing.mode === "session") {
    // Any browser approval (a missing delegate key) happens here, up front —
    // never after the build and upload have already run.
    try {
      await deps.signer.ensureDelegateKey({
        configDir: input.configDir,
        account,
        contract: registryNamespace,
        network,
        siteUrl: signing.credential.siteUrl,
      });
    } catch (error) {
      throw new PublishTrainError({
        kind: "preflight",
        registryUrl,
        error: `Could not obtain a delegate key for ${account}: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  const { configDir } = input;
  const render = deps.render;
  let bosConfig = input.bosConfig;
  const runtimeConfig = input.runtimeConfig;
  let built: string[] | undefined;
  let skipped: string[] | undefined;
  let deployResults: WorkspaceDeployResult[] | undefined;
  const urlOrigin = plan.cdnOrigin ?? `https://${gateway}`;
  const platformEntries: DeployResultEntry[] = [];
  const fullUpload = input.fullUpload === true || process.env.BOS_FULL_UPLOAD === "1";
  const sourcePublish = bosConfig.publish?.sourcePublish === true;
  const gitSha = await resolveGitSha(configDir);
  // Manifest attribution (ADR 0056): when the authored config
  // demands it (publish.verification.publicKey), every pinned manifest is
  // signed by the runtime's existing publish identity — the custody wallet's
  // TEE-held key or the explicit publish key the registry write uses. The
  // signing key must equal the configured record; a mismatch fails the train
  // before anything uploads (rotation is a config publish, never a silent
  // key swap).
  const verificationPublicKey = (() => {
    const verification = bosConfig.publish?.verification;
    return typeof verification === "object" ? verification.publicKey : undefined;
  })();
  let signManifest: ((payload: string) => Promise<ManifestSignature>) | undefined;
  if (verificationPublicKey) {
    if (signing.mode === "custody") {
      const { custodyWallet } = signing;
      signManifest = async (payload) => {
        const signed = await signManifestPayloadCustody(custodyWallet, payload, account);
        assertSigningIdentityMatches(signed.publicKey, verificationPublicKey);
        return { algorithm: "ed25519", publicKey: signed.publicKey, value: signed.value };
      };
    } else {
      const resolvedKey = await resolveSigningKey({
        privateKey: input.privateKey,
        account,
        network,
      });
      signManifest = async (payload) => {
        const signed = signManifestPayload(payload, resolvedKey.privateKey);
        assertSigningIdentityMatches(signed.publicKey, verificationPublicKey);
        return signed;
      };
    }
  }
  const memoryBackendAbort = () =>
    new PublishTrainError({
      kind: "memory-backend",
      registryUrl,
      built,
      skipped,
      deployResults,
      error:
        "The receiving instance is serving bundle storage from memory (BOS_STORAGE_* R2 credentials are not configured there) — uploaded bytes would be lost on restart. Aborting before publish.",
    });

  // Previous per-workspace pins for the diff upload: the local pointer wins
  // (written after every confirmed publish), the published config is the
  // fallback. Neither → full upload. Hoisted above the build so pipelined
  // uploads can read it the moment a build completes.
  const prevPins: Record<string, PreviousPin> = fullUpload
    ? {}
    : {
        ...digestsFromPublishedConfig(
          (plan.publishedConfig ?? {}) as BosConfigInput,
          account,
          gateway,
        ),
        ...pinsFromDeployState(configDir, account, gateway),
      };

  const authoredPath = findConfigPath(configDir);
  const tsForm = authoredPath !== null && isAppDescriptorPath(authoredPath);
  // Resolved before the build phase: pipelined uploads (#430) start the moment
  // a workspace build completes and the folder-form plugin-ui leg reads the
  // authored config — the binding must be live by then, never first
  // initialized after the train. The post-build refresh reassigns
  // publishRawConfig for the publish payload.
  const openedRaw = await openResolution({ cwd: configDir });
  if (!openedRaw?.rawConfig) {
    throw new PublishTrainError({
      kind: "reload",
      registryUrl,
      built,
      skipped,
      deployResults,
      error: "Failed to load the authored config for publish",
    });
  }
  const authoredRawConfig = openedRaw.rawConfig;
  let publishRawConfig: BosConfigInput = authoredRawConfig;

  render?.cdnBanner?.(storageOrigin);

  // One workspace = one upload unit: the workspace bundle, then (for
  // folder-form plugin workspaces) its <plugin>/ui/dist as its own bundle
  // key. Workspace paths resolve from the authored config — identical before
  // and after the post-build config refresh — so pipelined uploads (#430) can
  // start the moment a build completes.
  const uploadOneWorkspace = async (
    key: string,
    rawConfig: BosConfigInput,
  ): Promise<{
    entries: DeployResultEntry[];
    detail: UploadUnitDetail;
    shared: Record<string, Record<string, string>>;
  }> => {
    const startedAt = Date.now();
    const ws = resolveWorkspaceTarget(key, bosConfig, runtimeConfig, configDir);
    if (!ws)
      return {
        entries: [],
        detail: { base: "", uploaded: 0, skipped: 0, durationMs: 0, notes: [] },
        shared: {},
      };

    const outcome = await uploadWorkspaceBundle({
      account,
      gateway,
      workspaceKey: key,
      distDir: join(ws.path, "dist"),
      storageOrigin,
      storageApiKey,
      urlOrigin,
      previousPin: prevPins[key],
      ...(sourcePublish ? { source: sourceLegDirs(ws.path) } : {}),
      ...(gitSha ? { gitSha } : {}),
      ...(signManifest ? { sign: signManifest } : {}),
      deps: deps.storage,
    });
    if (outcome.kind === "error") {
      throw new PublishTrainError({
        kind: "upload",
        registryUrl,
        built,
        skipped,
        deployResults,
        error: outcome.message,
      });
    }
    if (outcome.kind === "memory") throw memoryBackendAbort();
    if (outcome.kind === MISSING_MANIFEST) {
      throw new PublishTrainError({
        kind: MISSING_MANIFEST,
        registryUrl,
        built,
        skipped,
        deployResults,
        error: `bundle upload for ${key}: version manifest missing — the dist predates hashed entry names`,
      });
    }

    if (sourcePublish && outcome.storage === "memory") throw memoryBackendAbort();

    const entries = platformUrlDeployEntries({
      origin: urlOrigin,
      account,
      gateway,
      key,
      kind: ws.kind,
      integrity: outcome.entryIntegrity,
      ssrIntegrity: outcome.ssrEntryIntegrity,
      digest: outcome.pin,
    });

    // Folder-form plugin ui: the workspace build also produces <plugin>/ui/dist
    // (web remoteEntry + ssr container) — upload it as its own bundle key and
    // pin <remote>.<key>.ui.* so the host can compose the ui surface in production.
    let uiOutcomeShared: Record<string, string> | undefined;
    if (hasFolderFormUi(ws.path)) {
      const uiDistDir = join(ws.path, "ui", "dist");
      const section = ws.kind === "app" ? "app" : "plugins";
      const rawSection = (section === "app" ? rawConfig.app : rawConfig.plugins) as
        | Record<string, Record<string, unknown> | undefined>
        | undefined;
      const rawUi = rawSection?.[key]?.ui as Record<string, unknown> | undefined;
      const uiName = resolveUiRuntimeName(rawUi, join(ws.path, "ui"), key);
      let uiIntegrity: string | undefined;
      let uiSsrIntegrity: string | undefined;
      let uiDigest: (typeof outcome)["pin"] | undefined;
      if (existsSync(uiDistDir)) {
        const uiOutcome = await uploadWorkspaceBundle({
          account,
          gateway,
          workspaceKey: `${key}-ui`,
          distDir: uiDistDir,
          storageOrigin,
          storageApiKey,
          urlOrigin,
          previousPin: prevPins[`${key}-ui`],
          ...(signManifest ? { sign: signManifest } : {}),
          deps: deps.storage,
        });
        if (uiOutcome.kind === "error") {
          throw new PublishTrainError({
            kind: "upload",
            registryUrl,
            built,
            skipped,
            deployResults,
            error: uiOutcome.message,
          });
        }
        if (uiOutcome.kind === "memory") throw memoryBackendAbort();
        if (uiOutcome.kind === MISSING_MANIFEST) {
          throw new PublishTrainError({
            kind: MISSING_MANIFEST,
            registryUrl,
            built,
            skipped,
            deployResults,
            error: `bundle upload for ${key}-ui: version manifest missing — the dist predates hashed entry names`,
          });
        }
        uiIntegrity = uiOutcome.entryIntegrity;
        uiSsrIntegrity = uiOutcome.ssrEntryIntegrity;
        uiDigest = uiOutcome.pin;
        uiOutcomeShared = uiOutcome.shared;
      } else {
        console.log(
          `    ${colors.green(icons.ok)} ${padRight(`${key}-ui`, 28)} → ${urlOrigin}/bundles/${account}/${gateway}/${key}-ui/`,
        );
      }

      entries.push(
        ...pluginUiUrlDeployEntries({
          origin: urlOrigin,
          account,
          gateway,
          key,
          kind: ws.kind,
          integrity: uiIntegrity,
          ssrIntegrity: uiSsrIntegrity,
          name: uiName,
          digest: uiDigest,
        }),
      );
    }

    return {
      entries,
      detail: {
        base: outcome.detail.base,
        uploaded: outcome.uploaded,
        skipped: outcome.skipped,
        durationMs: Date.now() - startedAt,
        notes: outcome.detail.notes,
      },
      shared: {
        ...(outcome.shared ? { [key]: outcome.shared } : {}),
        ...(uiOutcomeShared ? { [`${key}-ui`]: uiOutcomeShared } : {}),
      },
    };
  };

  // Uploads are independent bundle keys (#430): bounded concurrency, and —
  // when building — each workspace's upload pipelines as its build completes
  // instead of waiting for the whole train. The merged config assembles in
  // target order (byte-identical to the serial train); the first failure in
  // that order is the one thrown.
  const uploadConcurrency = Math.max(1, Number(process.env.BOS_UPLOAD_CONCURRENCY) || 4);
  interface UploadUnitResult {
    entries: DeployResultEntry[];
    detail: UploadUnitDetail;
    /** Shared-singleton versions per uploaded bundle key (#546) — the truth
     * gate cross-checks these against the platform release manifest. */
    shared: Record<string, Record<string, string>>;
  }
  const uploaded = new Map<string, Promise<UploadUnitResult>>();
  // Rejections stay in the map until the drain's allSettled — deleting would
  // both swallow the failure (the drain substitutes an empty result) and let
  // the fallback loop silently re-attempt the upload. The immediate no-op
  // catch keeps the pipelined rejection handled while the build continues.
  const trackUpload = (key: string, pending: Promise<UploadUnitResult>) => {
    uploaded.set(key, pending);
    pending.catch(() => {});
  };
  const runInUploadSlot = createSlotLimiter(uploadConcurrency);
  const startUpload = (key: string) => {
    if (uploaded.has(key)) return;
    trackUpload(
      key,
      runInUploadSlot(() => uploadOneWorkspace(key, authoredRawConfig)),
    );
  };

  if (input.build) {
    phase("Build");
    await generateCodeArtifacts(configDir, bosConfig, {
      env: "production",
      runtimeConfig: runtimeConfig ?? undefined,
    });

    const result = await deps.buildTrain.buildTargets(
      {
        configDir,
        bosConfig,
        runtimeConfig,
        targets,
        deploy: true,
        verbose: input.verbose,
        dryRun: input.dryRun,
        ...(input.forceBuild ? { forceBuild: true } : {}),
      },
      {
        onWorkspaceBuilt: (key) => {
          if (targets.includes(key)) startUpload(key);
        },
      },
    );
    built = result.built;
    skipped = result.skipped;
    deployResults = result.deployResults;

    if (deployResults) {
      const failures = deployResults.filter((r) => !r.success);
      if (failures.length > 0) {
        const total = deployResults.length;
        console.log();
        console.log(
          colors.error(
            `  ${icons.err} Deploy failed — ${failures.length} of ${total} workspace${total > 1 ? "s" : ""} failed`,
          ),
        );
        console.log();
        for (const f of failures) {
          const errorLine = (f.error ?? "Failed").split("\n")[0];
          console.log(`    ${colors.error(icons.err)} ${padRight(f.key, 28)} ${errorLine}`);
        }
        console.log();
        if (!input.verbose) {
          console.log(colors.dim("  Run with --verbose for full build output."));
          console.log();
        }
        throw new PublishTrainError({
          kind: "build",
          registryUrl,
          built,
          skipped,
          deployResults,
          error: `${failures.length} of ${total} workspaces failed to deploy`,
        });
      }
    }

    const refreshed = await openResolution({ cwd: configDir });
    if (!refreshed?.config) {
      throw new PublishTrainError({
        kind: "reload",
        registryUrl,
        built,
        skipped,
        deployResults,
        error: "Failed to reload the config after build",
      });
    }

    bosConfig = refreshed.config;
    if (refreshed.rawConfig) publishRawConfig = refreshed.rawConfig;
  }

  if (
    tsForm &&
    !input.build &&
    input.exactPayload !== true &&
    plan.publishedConfigState === "unreachable"
  ) {
    // A config-only TS-form publish derives its pipeline state from the live
    // published config — publishing without it would wipe bundle URLs.
    throw new PublishTrainError({
      kind: "config-state",
      registryUrl,
      built,
      skipped,
      deployResults,
      error:
        "Cannot read the currently published config from the registry — a config-only publish would overwrite live bundle URLs. Retry when the registry is reachable, or run a full deploy.",
    });
  }
  if (input.exactPayload !== true) {
    const contentNotes: string[] = [];
    try {
      const wirings = await runContentSourcesLeg({
        configDir,
        rawConfig: publishRawConfig,
        account,
        gateway,
        urlOrigin,
        storageOrigin,
        ...(storageApiKey ? { storageApiKey } : {}),
        localWorkspaceOf: (key) =>
          resolveWorkspaceTarget(key, bosConfig, runtimeConfig, configDir)?.path ?? null,
        notes: contentNotes,
        deps: deps.content ?? realContentLegDeps,
      });
      for (const note of contentNotes) {
        console.log(colors.dim(`  ${note}`));
      }
      publishRawConfig = wireContentSources(publishRawConfig, wirings);
    } catch (error) {
      throw new PublishTrainError({
        kind: "content",
        registryUrl,
        built,
        skipped,
        deployResults,
        error: `repository-content leg failed: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  let publishPayload: BosConfigInput =
    input.exactPayload === true
      ? // The rollback payload is a previous snapshot: Zod-parsed form, already
        // assembled — the hand-written input shape and the parsed shape agree
        // at runtime; the declared types don't (pre-existing publish.ts:779).
        (input.bosConfig as unknown as BosConfigInput)
      : tsForm && !input.build
        ? // Config-only publish on a TS-form project: the authored config owns
          // composition (hand-edits win) while live pipeline state (bundle
          // URLs, integrity) carries over from the published config.
          mergeAuthoredOverPublished(
            (plan.publishedConfig ?? {}) as BosConfigInput,
            publishRawConfig,
          )
        : publishRawConfig;

  // Everything the pipeline has not already started uploads now — same
  // bounded pool. With build:false there is nothing to upload (config-only).
  for (const key of built ?? []) {
    if (targets.includes(key)) startUpload(key);
  }

  const deployTargets = (built ?? []).filter((key) => targets.includes(key));
  const settled = await Promise.allSettled(
    deployTargets.map(
      (key) =>
        uploaded.get(key) ??
        Promise.resolve({
          entries: [],
          detail: { base: "", uploaded: 0, skipped: 0, durationMs: 0, notes: [] },
          shared: {},
        }),
    ),
  );
  // Shared-singleton versions per uploaded bundle key (#546) — the truth gate
  // consumes this before the platform manifest rides the atomic publish.
  const sharedByWorkspace = new Map<string, Record<string, string>>();

  const uploadFailures = settled
    .map((result, index) =>
      result.status === "rejected"
        ? { key: deployTargets[index], error: result.reason as unknown }
        : null,
    )
    .filter((entry): entry is { key: string; error: unknown } => entry !== null);

  for (let index = 0; index < deployTargets.length; index++) {
    const result = settled[index];
    const key = deployTargets[index];
    if (result.status === "fulfilled") {
      platformEntries.push(...result.value.entries);
      for (const [bundleKey, shared] of Object.entries(result.value.shared)) {
        sharedByWorkspace.set(bundleKey, shared);
      }
      render?.uploadOutcome?.({
        key,
        ok: true,
        ...(input.verbose ? { detailNotes: result.value.detail.notes } : {}),
        ...result.value.detail,
      });
    } else {
      render?.uploadOutcome?.({ key, ok: false });
    }
  }

  if (uploadFailures.length > 0) {
    const thrown = uploadFailures[0].error;
    if (thrown instanceof PublishTrainError) throw thrown;
    throw new PublishTrainError({
      kind: "upload",
      registryUrl,
      built,
      skipped,
      deployResults,
      error: thrown instanceof Error ? thrown.message : String(thrown),
    });
  }

  if (platformEntries.length > 0) {
    const merged = applyDeployResults(publishRawConfig as Record<string, unknown>, platformEntries);
    if (!tsForm) {
      // Legacy JSON-form children keep their local write-back; TS-form keeps
      // pipeline state in FastKV only — a write-back would shadow the
      // authored bos.app.ts descriptor.
      try {
        writeFileSync(join(configDir, "bos.config.json"), `${JSON.stringify(merged, null, 2)}\n`);
      } catch (error) {
        throw new PublishTrainError({
          kind: "config-write",
          registryUrl,
          built,
          skipped,
          deployResults,
          error: `Failed to write bundle URLs to bos.config.json: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
    publishPayload = merged as BosConfigInput;
  }
  if (isStaging) {
    publishPayload = { ...publishPayload, domain: gateway };
  }
  // Publish canonicalization (#584): the published payload never carries
  // `local:` development targets — workspace-relative refs are meaningless
  // across an extends boundary, and children inheriting one cannot spawn it.
  // The authored surface keeps them for the parent's own dev; children fall
  // back to the remote's published URL. Rollback payloads are already
  // canonical — republished verbatim.
  if (input.exactPayload !== true) {
    publishPayload = stripLocalDevelopmentTargets(publishPayload);
    publishPayload = stripSeedConfig(publishPayload);
  }

  // KEEP: release-scoped extends inheritance (ADR 0034 amendment) — every
  // remote remote the authored config does not declare is a base-runtime remote
  // whose bytes re-point at the authored platform pin's release, so the
  // parent's live config pointer can move (a root rc.N+1 publish) without
  // skewing a pinned child's composition. Resolution failures warn and
  // continue unpinned; the composition gate below still cross-checks bytes.
  let resolvedRelease: Manifest | null = null;
  if (input.exactPayload !== true) {
    try {
      resolvedRelease = await resolveReleaseManifestForDeploy({
        configDir,
        authoredConfig: publishRawConfig as Record<string, unknown>,
      });
      if (resolvedRelease) {
        const stamped = stampRemotesFromRelease({
          payload: publishPayload as Record<string, unknown>,
          authoredConfig: publishRawConfig as Record<string, unknown>,
          manifest: resolvedRelease,
        });
        if (stamped.stamped.length > 0) {
          console.log(
            colors.dim(
              `  Release-scoped remotes (${resolvedRelease.frameworkVersion}): stamped ${stamped.stamped.join(", ")}`,
            ),
          );
        }
      }
    } catch (error) {
      console.log(
        colors.dim(
          `  Note: release-manifest resolution failed — continuing without release-scoped remotes: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }

  // KEEP: this check re-runs the consumer boot's own walk-merge-parse
  // (BosConfigSchema via resolvePublishedConfig) with the payload as the leaf,
  // so it shares one walk with the composition gate below via
  // verifyResolvedBootShape instead of re-walking.
  let bootShape: ResolvedBootShape | null = null;
  try {
    bootShape = await resolveBootShape(
      publishPayload,
      { account, gateway },
      input.registry ? { registry: input.registry } : undefined,
    );
  } catch {
    // KEEP: re-walked by verifyBootPayload, which owns the chain-failure report
  }
  const bootCheck = bootShape
    ? verifyResolvedBootShape(publishPayload, bootShape)
    : await verifyBootPayload(
        publishPayload,
        { account, gateway },
        input.registry ? { registry: input.registry } : undefined,
      );
  if (!bootCheck.ok) {
    const detail = bootCheck.issues
      .slice(0, 5)
      .map((issue) => `    ${issue.path ? `${issue.path}: ` : ""}${issue.message}`)
      .join("\n");
    const chainNote =
      bootCheck.chain.length > 0 ? ` (extends chain: ${bootCheck.chain.join(" -> ")})` : "";
    throw new PublishTrainError({
      kind: "preflight",
      registryUrl,
      built,
      skipped,
      deployResults,
      error: `Canonicalized publish payload fails a consumer boot${chainNote} — booting it would fail everywhere:\n${detail}`,
    });
  }

  const pinVerification = await verifyRollbackSnapshot(publishPayload);
  if (pinVerification.verifiable && !pinVerification.ok) {
    const failures = pinVerification.remotes
      .filter((check) => !check.ok)
      .map((check) => `    ${check.remote}: ${check.reason}`)
      .join("\n");
    console.error(
      `  ${colors.error(icons.err)} Publish blocked — a pinned remote's bytes do not serve at its production URL:\n${failures}`,
    );
    throw new PublishTrainError({
      kind: "pin-verification",
      registryUrl,
      built,
      skipped,
      deployResults,
      error: `Publish blocked — pinned remote bytes missing or SRI mismatched:\n${failures}`,
    });
  }

  if (input.exactPayload !== true) {
    // KEEP: a rollback republishes a snapshot that was a valid deploy — the
    // gate must never block the recovery path (its snapshot's inherited
    // remotes merge over the parent's moved-on pins; boot-check + pin
    // verification above already gate the bytes).
    if (!bootShape) {
      throw new PublishTrainError({
        kind: "composition",
        registryUrl,
        built,
        skipped,
        deployResults,
        error: "the extends walk failed without a boot-check rejection",
      });
    }
    const verifiedRemotes = pinVerification.verifiable
      ? new Set(pinVerification.remotes.filter((check) => check.ok).map((check) => check.remote))
      : undefined;
    const compositionGate = await runCompositionGate({
      configDir,
      authoredConfig: publishRawConfig as Record<string, unknown>,
      resolvedShape: bootShape.config as Record<string, unknown>,
      resolvedRelease,
      ...(verifiedRemotes ? { verifiedRemotes } : {}),
    });
    if (!compositionGate.ok) {
      throw new PublishTrainError({
        kind: "composition",
        registryUrl,
        built,
        skipped,
        deployResults,
        error:
          `Publish blocked — a consumer boot would refuse this composition:\n` +
          compositionGate.violations.map((line) => `    ${line}`).join("\n"),
      });
    }
  }

  const registryKey = keyPathOf({
    kind: "runtimeConfig",
    ref: runtimeRefOf({ accountId: account, gatewayId: gateway }),
  });
  const publishedAt = new Date().toISOString();
  // version identity printed + returned for every deploy
  const publishPointerDigest = pointerDigest(publishPayload as never);
  const publishRemoteDigests = remoteDigests(publishPayload as never);
  // The published-config diff (#826 follow-up): what changed vs the live
  // config decides the Railway leg's ui-only skip — SnapshotWatch adopts the
  // ui surfaces without a restart, so a restart would break the soft-refresh
  // story it exists to serve. A failed read (first publish, registry
  // offline) leaves the diff undefined and the legs read cold.
  let diff: PublishedDiff | undefined;
  try {
    const liveConfig = await deps.registry.fetchConfig<BosConfigInput>(
      `bos://${account}/${gateway}`,
      input.registry,
    );
    diff = classifyPublishedDiff(liveConfig, publishPayload as BosConfigInput);
  } catch {
    diff = undefined;
  }
  const registryEntries: Record<string, string | null> = {
    [registryKey]: JSON.stringify(publishPayload),
  };
  const discoveryIndexKey = keyPathOf({
    kind: "discovery",
    ref: runtimeRefOf({ accountId: account, gatewayId: gateway }),
  });
  registryEntries[discoveryIndexKey] = JSON.stringify({
    account,
    gateway,
    network,
    publishedAt,
    configDigest: publishPointerDigest,
  });
  // The composition lockfile producer leg (ADR 0042): the train
  // freezes the exact composition it is about to publish, and the per-deploy
  // audit record names the lockfile digest — a deployment record then
  // answers "what exact composition was live". Non-fatal: the lockfile is
  // provenance, never a gate.
  let lock: ReturnType<typeof lockfileOf> | null = null;
  let lockfileDigest: string | null = null;
  let lockfileSerialized: string | null = null;
  try {
    lock = lockfileOf({
      account,
      gateway,
      config: publishPayload as BosConfig,
      release: (publishPayload as { release?: string }).release ?? null,
    });
    lockfileSerialized = serializeLockfile(lock);
    lockfileDigest = digestOfLockfile(lockfileSerialized);
  } catch (error) {
    console.log(
      colors.dim(
        `  lockfile leg skipped: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }
  const manifestKey = deployAuditKeyOf(account, gateway, publishedAt);
  // ADR 0034 + #573: the platform release manifest rides the same atomic
  // write as the config. The truth gate (shared-singleton cross-check) runs
  // on every production build deploy — but only the **release leg** writes
  // keys: the immutable `versions/<version>.json` record plus the
  // `manifest.json` thin-tag flip. Non-release deploys write no manifest
  // keys at all. The preflight npm gate guarantees npm is published before
  // the build (npmOwed is impossible in-train until #575 moves the npm leg
  // in), so the release classifier is the tag alone — and its read MUST
  // succeed: an unknown state must never silently classify a release as
  // non-release (the skip path is deleted, #573). Satellites keep
  // independent npm releases and are not gating for the platform; the
  // manifest records the composition as smoke-tested at the release SHA.
  // A release that cannot complete cleanly burns its counter — never reuse
  // a version.
  let platformManifest: PlatformManifestPublishEntry | null = null;
  if (!isStaging && input.build) {
    let pointerVersion: string | null;
    try {
      // The tag home serves the thin `{ schemaVersion, version, digest }`
      // pointer post-cutover — the classifier reads only its version.
      const tagBytes = await readManifestTag<unknown>(account, gateway, input.registry);
      pointerVersion = tagBytes ? ManifestTagSchema.parse(tagBytes).version : null;
    } catch (error) {
      throw new PublishTrainError({
        kind: "platform-manifest",
        registryUrl,
        built,
        skipped,
        deployResults,
        error:
          `could not read the published platform release — the release classifier and ` +
          `the compat floor must never be guessed: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
    const owed = computeOwedWork({
      pointer: pointerVersion
        ? { state: "present", frameworkVersion: pointerVersion }
        : { state: "absent" },
      localFrameworkVersion: readFrameworkVersion(configDir),
    });
    const releaseLeg = owed.release;
    phase(
      "Release",
      releaseLeg
        ? `the platform release manifest moves ${
            owed.detail.pointerFrameworkVersion ?? "unset"
          } → ${owed.detail.localFrameworkVersion}`
        : `no release work owed — the platform manifest stays at ${
            owed.detail.pointerFrameworkVersion ?? "unset"
          }`,
    );

    const composed = composePlatformManifestPublishEntry({
      configDir,
      account,
      gateway,
      previousFrameworkVersion: pointerVersion ?? undefined,
      gitSha,
      publishPayload: publishPayload as Record<string, unknown>,
    });
    // The truth gate (#546, extended by #573): runs on EVERY production
    // deploy against the composed release manifest — a workspace whose
    // installed shared versions drifted from the catalog (stale install,
    // misaligned bump) would publish bundles that lie about the compat
    // window. Refuses loudly until the next rc realigns them.
    if (composed) {
      const violations = platformTruthViolations(composed.manifest, sharedByWorkspace);
      if (violations.length > 0) {
        throw new PublishTrainError({
          kind: "platform-truth",
          registryUrl,
          built,
          skipped,
          deployResults,
          error:
            `platform manifest does not match the uploaded bundles:\n` +
            violations.map((line) => `    ${line}`).join("\n"),
        });
      }
      if (!releaseLeg) {
        // The published sharedDeps come from the live version record the tag
        // names — a non-release deploy compares against the bytes children
        // actually resolve.
        let publishedSharedDeps: Record<string, { version: string }> | undefined;
        if (pointerVersion) {
          try {
            const record = await readVersionRecord<unknown>(
              account,
              gateway,
              pointerVersion,
              input.registry,
            );
            publishedSharedDeps = record
              ? (record as { sharedDeps?: Record<string, { version: string }> }).sharedDeps
              : undefined;
          } catch (error) {
            // An unreadable window is not an empty one — skipping the gate
            // here would publish a chain the pinned window may not serve.
            const recordKey = getVersionKey(account, gateway, pointerVersion);
            throw new PublishTrainError({
              kind: "compat-window",
              registryUrl,
              built,
              skipped,
              deployResults,
              error: `the compat gate could not read the published version record (${recordKey}): ${error instanceof Error ? error.message : String(error)}`,
            });
          }
        }
        const windowViolations = compatWindowViolations(publishedSharedDeps, sharedByWorkspace);
        if (windowViolations.length > 0) {
          throw new PublishTrainError({
            kind: "compat-window",
            registryUrl,
            built,
            skipped,
            deployResults,
            error:
              `non-release deploy bakes a chain the pinned compat window doesn't serve — ` +
              `pinned children would resolve skew under an unchanged platform manifest:\n` +
              windowViolations.map((line) => `    ${line}`).join("\n"),
          });
        }
      }
      if (releaseLeg) {
        const frameworkVersion = composed.manifest.frameworkVersion;
        const recordKey = getVersionKey(account, gateway, frameworkVersion);
        let existingRecord: unknown;
        try {
          existingRecord = await readVersionRecord<unknown>(
            account,
            gateway,
            frameworkVersion,
            input.registry,
          );
        } catch (error) {
          throw new PublishTrainError({
            kind: "platform-manifest",
            registryUrl,
            built,
            skipped,
            deployResults,
            error: `the release leg could not verify the version record's immutability (${recordKey}): ${error instanceof Error ? error.message : String(error)}`,
          });
        }
        if (existingRecord !== null) {
          const existingValue =
            typeof existingRecord === "string" ? existingRecord : JSON.stringify(existingRecord);
          if (existingValue !== composed.record.value) {
            throw new PublishTrainError({
              kind: "platform-manifest",
              registryUrl,
              built,
              skipped,
              deployResults,
              error: `version ${frameworkVersion} is burned — the immutable record ${recordKey} already holds different bytes. Bump the version and cut a fresh release; never reuse a burned one.`,
            });
          }
          console.log(
            colors.dim(
              `  version record ${frameworkVersion} already holds identical bytes — idempotent republish`,
            ),
          );
        }
        platformManifest = composed;
      }
    }
  }
  registryEntries[manifestKey] = JSON.stringify(
    DeployRecordSchema.parse({
      account,
      gateway,
      network,
      publishedAt,
      registryUrl,
      ...(lockfileDigest && lock
        ? { lockfile: { digest: lockfileDigest, pointerDigest: lock.pointerDigest } }
        : {}),
      ...(platformManifest
        ? {
            platformManifest: {
              version: platformManifest.manifest.frameworkVersion,
              tag: platformManifest.tag.key,
              tagIntegrity: platformManifest.tag.integrity,
              record: platformManifest.record.key,
              integrity: platformManifest.record.integrity,
            },
          }
        : {}),
      ...(input.exactPayload && input.restorePlatformPointer?.value === null
        ? { firstReleaseRollback: true }
        : {}),
    }),
  );
  if (platformManifest) {
    // One atomic write (#573): the immutable version record + the thin-tag flip.
    registryEntries[platformManifest.record.key] = platformManifest.record.value;
    registryEntries[platformManifest.tag.key] = platformManifest.tag.value;
  }
  if (input.exactPayload && input.restorePlatformPointer) {
    registryEntries[input.restorePlatformPointer.key] = input.restorePlatformPointer.value;
  }

  render?.publish?.({
    registryUrl,
    pointerDigest: publishPointerDigest,
    remoteDigests: Object.entries(publishRemoteDigests),
    auditManifestFile: manifestKey.split("/").pop() ?? manifestKey,
  });

  // Record the live pins for the next deploy's diff upload — only after the
  // config is confirmed published, so the pointer never claims undeployed state.
  const persistDeployState = () => {
    try {
      const pins = digestsFromPublishedConfig(publishPayload as BosConfigInput, account, gateway);
      if (Object.keys(pins).length > 0) {
        upsertDeployStatePins(configDir, account, gateway, pins);
      }
    } catch (error) {
      console.log(
        colors.dim(
          `  Note: could not update .bos/deploy-state.json — ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  };

  // The lockfile reflects what is live — written (or healed) whenever the
  // publish state is confirmed, never before.
  const persistLockfile = () => {
    if (!lock) return;
    try {
      writeLockfileSync(lock, configDir);
    } catch (error) {
      console.log(
        colors.dim(
          `  Note: could not write bos.lock.json — ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  };

  // The staging leg (ADR 0043): the control plane writes the approved
  // snapshot for the composition it just confirmed live, so restarts of
  // this runtime boot from the staged state instead of resolving. Stamped
  // with the release thin tag (when the release leg ran) and the lockfile
  // digest (the deployment record's identity). Non-fatal, like every
  // provenance leg — and AWAITED: a floating write settles after the caller
  // (a test's teardown, a process exit) has removed the target dir, and the
  // escaped rejection kills the run.
  const stageBootSnapshot = async () => {
    if (!lockfileSerialized) return;
    try {
      const manifestTag = platformManifest
        ? ManifestTagSchema.parse(JSON.parse(platformManifest.tag.value))
        : null;
      await writeBootSnapshot(
        bootSnapshotOf({
          account,
          gateway,
          config: publishPayload as BosConfig,
          manifestTag,
          lockfileDigest: lockfileDigest ?? undefined,
        }),
        { dir: join(configDir, ".bos", "snapshot") },
      );
    } catch (error) {
      // A deterministic staging failure silently disabled the deploy-integrity
      // feature for every extends child (#800) — it must not hide in a dim
      // note. Yellow warning: the deploy itself is unaffected, but the
      // generation is unstaged and nothing will boot from it.
      console.log(
        colors.yellow(
          `  ! Boot snapshot NOT staged — restarts will resolve from the live registry instead of the pinned generation: ${
            error instanceof Error ? error.message : String(error)
          }`,
        ),
      );
    }
  };

  try {
    // NOT deduped with the preflight's published-config read (#430): that
    // fetch returns the raw stored JSON, while the idempotency comparison is
    // normalization-sensitive (the registry reader Zod-parses — defaults and
    // key order differ) — comparing across the two readers misdetects drift
    // and would republish every run. The equality fetch stays.
    const alreadyPublished = await isConfigAlreadyPublished({
      account,
      gateway,
      publishConfig: publishPayload,
      registry: input.registry,
      fetchConfig: deps.registry.fetchConfig,
    });
    if (alreadyPublished) {
      stepOk("already up to date — skipping the transaction");
      persistDeployState();
      persistLockfile();
      await stageBootSnapshot();
      return {
        status: "published",
        registryUrl,
        built,
        skipped,
        deployResults,
        publishConfig: publishPayload,
      };
    }

    const submitOnce = async (): Promise<{ success: boolean; txHash?: string }> => {
      // Auth handles were validated once in preflight (guards once per run,
      // ticket #422) — the dispatch consumes the plan's handles.
      if (signing.mode === "custody") {
        return deps.signer.submit({
          mode: "custody",
          account,
          contract: registryNamespace,
          args: registryEntries,
          custodyWallet: signing.custodyWallet,
          idempotencyKey: `bos-publish-${publishPointerDigest}`,
        });
      }
      if (signing.mode === "session") {
        return deps.signer.submit({
          mode: "session",
          account,
          contract: registryNamespace,
          network,
          args: registryEntries,
          credential: signing.credential,
          configDir,
        });
      }
      return deps.signer.submit({
        mode: "key",
        account,
        contract: registryNamespace,
        network,
        args: registryEntries,
        privateKey: input.privateKey,
        strategy: signing.strategy,
      });
    };

    phase("Publish");
    running(`submitting the publish transaction on ${network}`);
    let result = await submitOnce();
    if (result.txHash) {
      stepOk(`transaction submitted — ${nearblocksUrl(result.txHash, network)}`);
    }

    running("waiting for publish confirmation (registry read-back)");
    try {
      const confirmLegs: ConfirmLeg[] = [
        {
          kind: "runtimeConfig",
          key: {
            kind: "runtimeConfig",
            ref: runtimeRefOf({ accountId: account, gatewayId: gateway }),
          },
          expected: publishPayload,
        },
        // The release legs' writes verify like any other — the thin tag and
        // the immutable version record read back byte-equal through the
        // pointer transports before the publish counts (the Nov-03 smoke
        // caught these reads resolving a double-prefixed key; a leg that
        // never verified is how a broken read hides).
        ...(platformManifest
          ? [
              {
                kind: "manifest" as const,
                key: {
                  kind: "manifest" as const,
                  ref: runtimeRefOf({ accountId: account, gatewayId: gateway }),
                },
                expected: JSON.parse(platformManifest.tag.value) as unknown,
                read: () => readManifestTag<unknown>(account, gateway, input.registry),
              },
              {
                kind: "version" as const,
                key: {
                  kind: "version" as const,
                  ref: runtimeRefOf({ accountId: account, gatewayId: gateway }),
                  version: platformManifest.manifest.frameworkVersion,
                },
                expected: JSON.parse(platformManifest.record.value) as unknown,
                read: () =>
                  readVersionRecord<unknown>(
                    account,
                    gateway,
                    platformManifest!.manifest.frameworkVersion,
                    input.registry,
                  ),
              },
            ]
          : []),
      ];
      const runConfirm = (txHash?: string) =>
        confirmPublish({
          legs: confirmLegs,
          ...(txHash ? { txHash } : {}),
          // The status probe queries the transaction by (hash, sender) — a
          // query only this train can answer for its own direct-key
          // broadcast. Relay (wallet) and custody submissions move someone
          // else's signed transaction, so the probe would chase the wrong
          // sender and must not gate the wait.
          ...(txHash && signing.mode === "key"
            ? {
                txStatus: (tx: string) => classifyTransactionOutcome(tx, account, network),
              }
            : {}),
          read: (key) => deps.registry.fetchConfig(key.ref, input.registry),
          history: (key, limit) => {
            const { accountId, gatewayId } = parseRuntimeRef(key.ref);
            return deps.registry.fetchHistory({
              accountId,
              gatewayId,
              registry: input.registry,
              limit,
              keyPath: keyPathOf(key),
            });
          },
        });

      let verdict = await runConfirm(result.txHash);
      if (!verdict.ok && verdict.terminalTx) {
        console.log(colors.yellow(`  ${verdict.lastError ?? "transaction rejected"}`));
        console.log(
          colors.yellow("  Resubmitting the identical publish bytes (fresh signing attempt)..."),
        );
        result = await submitOnce();
        if (result.txHash) {
          stepOk(`transaction submitted — ${nearblocksUrl(result.txHash, network)}`);
        }
        running("waiting for publish confirmation (registry read-back)");
        verdict = await runConfirm(result.txHash);
      }
      if (!verdict.ok) {
        throw new Error(describeConfirmTimeout(confirmLegs, verdict));
      }
    } catch (error) {
      throw new PublishTrainError({
        kind: "confirm",
        registryUrl,
        error: formatNearError(error),
        ...(result.txHash ? { txHash: result.txHash } : {}),
        built,
        skipped,
        deployResults,
      });
    }
    persistDeployState();
    persistLockfile();
    await stageBootSnapshot();

    return {
      status: "published",
      registryUrl,
      txHash: result.txHash,
      ...(result.txHash ? { txUrl: nearblocksUrl(result.txHash, network) } : {}),
      pointerDigest: publishPointerDigest,
      remoteDigests: publishRemoteDigests,
      built,
      skipped,
      deployResults,
      publishConfig: publishPayload,
      releaseLeg: platformManifest !== null,
      ...(platformManifest ? { frameworkVersion: platformManifest.manifest.frameworkVersion } : {}),
      ...(diff ? { diff } : {}),
    };
  } catch (error) {
    if (error instanceof PublishTrainError) throw error;
    throw new PublishTrainError({
      kind: "sign",
      registryUrl,
      error: formatNearError(error),
      built,
      skipped,
      deployResults,
    });
  }
}

/** Procedural entry point: the train behind a plain promise — legacy callers
 * and tests see the string-error result shape, the Effect service maps the
 * typed channel. `deps` defaults to the real train; tests inject fakes
 * through it (issue #783's preflight seam). */
export async function publishToFastKv(
  input: DeployTrainInput,
  deps: TrainDeps = realTrainDeps,
): Promise<PublishToFastKvResult> {
  try {
    const ok = await runPublishTrain(input, deps);
    return ok;
  } catch (error) {
    if (error instanceof PublishTrainError) return error.toResult();
    throw error;
  }
}

const defaultBuildTrain = {
  buildTargets: (input: BuildTargetsInput, deps?: BuildTargetsDeps) =>
    buildWorkspaceTargets(input, deps),
};

export const realTrainDeps: TrainDeps = {
  buildTrain: defaultBuildTrain,
  storage: realStorageLegDeps,
  registry: { fetchConfig: fetchBosConfigFromFastKv, fetchHistory: fetchConfigHistory },
  preflight: defaultPreflightDeps,
  signer: {
    submitRegistryWrite,
    submitRegistryWriteDelegated,
    submitRegistryWriteCustody,
    ensureDelegateKey,
    ensureCustodyBalance,
    submit: dispatchSubmit,
  },
};

export type PublishToFastKvResult = PublishTrainOk | PublishTrainFailureResult;

/**
 * The train as a Context.Service (ticket #422): `publish` fails with the
 * typed `PublishTrainError`; handlers yield the service and map failures
 * mechanically.
 */
export class DeployTrainService extends Context.Service<
  DeployTrainService,
  {
    publish: (input: DeployTrainInput) => Effect.Effect<PublishTrainOk, PublishTrainError>;
  }
>()("everything-dev/deploy/train") {
  static readonly Live = Layer.effect(
    this,
    Effect.gen(function* () {
      const storage = yield* BundleStorage;
      const registry = yield* RegistryStore;
      const signer = yield* SignerService;
      const preflight = yield* PreflightService;
      const buildTrainOption = yield* Effect.serviceOption(BuildTrainService);
      const renderOption = yield* Effect.serviceOption(DeployTrainRenderService);
      return DeployTrainService.of({
        publish: (input: DeployTrainInput) =>
          Effect.tryPromise({
            try: () =>
              runPublishTrain(input, {
                storage,
                registry,
                signer,
                preflight,
                buildTrain: Option.getOrUndefined(buildTrainOption) ?? defaultBuildTrain,
                render: Option.getOrUndefined(renderOption),
              }),
            catch: (error) =>
              error instanceof PublishTrainError
                ? error
                : new PublishTrainError({ kind: "submit", registryUrl: "", error: String(error) }),
          }),
      });
    }),
  );
}
