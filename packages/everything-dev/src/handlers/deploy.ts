import process from "node:process";
import { Effect } from "effect";
import { MISSING_CONFIG_MESSAGE } from "../config";
import type {
  DeployResult,
  PublishResult,
  RollbackResult,
  WorkspaceDeployResult,
} from "../contract";
import type { PublishTrainError, PublishTrainOk } from "../services/deploy/errors";
import { hasDocker, isValidImageDigest } from "../services/deploy/image";
import { runPostPublishLegs } from "../services/deploy/legs";
import { summarizeRemoteDigests, verifyRollbackSnapshot } from "../services/deploy/rollback";
import {
  fetchLiveConfig,
  fetchRollbackHistory,
  isSnapshotLive,
  publishRollbackSnapshot,
  resolvePointerRestore,
} from "../services/deploy/rollback-flow";
import { type DeployTrainInput, DeployTrainService } from "../services/deploy/train";
import { fetchDeployManifests } from "../services/registry/fastkv";
import { openResolution, ResolutionSessionService } from "../services/resolution/session";
import type { BosConfig, BosConfigInput, RuntimeConfig } from "../types";
import type { BosBuilder } from "./shared";

type TrainErrorResult = {
  status: "error";
  registryUrl: string;
  error: string;
  txHash?: string;
  txUrl?: string;
  kind?: string;
  built?: string[];
  skipped?: string[];
  deployResults?: WorkspaceDeployResult[];
};

type TrainOk = PublishTrainOk & { status: "published" | "dry-run" };
type TrainResult = TrainOk | TrainErrorResult;

const mapTrainError = (error: PublishTrainError) =>
  Effect.succeed({ ...error.toResult(), status: "error" as const }) as Effect.Effect<TrainResult>;

function unknownAuthoredKeysError(keys: readonly string[]): string {
  if (keys.includes("platform")) {
    return (
      "unknown authored key `platform` — run `bos upgrade` to migrate your config to " +
      "`release:` (the authored release field, ADR 0034); the upgrade rewrites the key " +
      "surgically and stamps the current chain release"
    );
  }
  return (
    `The authored config has unknown keys: ${keys.join(", ")} — remove them from bos.app.ts. ` +
    "ci.image in particular was retired (ADR 0034): children target the runtime image via " +
    'release: "<version>" (the platform release manifest resolves the image ref and digest ' +
    "at deploy time); the root runtime derives its image from repository."
  );
}

export function registerDeploy(builder: BosBuilder) {
  return {
    publish: builder.publish.effect(function* (_opts, input) {
      const session = yield* ResolutionSessionService;
      const train = yield* DeployTrainService;
      if (!session?.config) {
        return {
          status: "error" as const,
          registryUrl: "",
          error: MISSING_CONFIG_MESSAGE,
        } satisfies PublishResult;
      }

      const result: TrainResult = yield* train
        .publish({
          bosConfig: session.config,
          runtimeConfig: session.runtime,
          configDir: session.root,
          env: input.env,
          build: false,
          dryRun: input.dryRun,
          verbose: input.verbose,
          packages: "all",
          network: input.network,
          privateKey: input.privateKey,
          registry: input.registry,
        })
        .pipe(Effect.catchTag("PublishTrainError", mapTrainError));

      return {
        status: result.status,
        registryUrl: result.registryUrl,
        txHash: result.txHash,
        ...(result.txUrl ? { txUrl: result.txUrl } : {}),
        ...(result.status === "error" && result.kind ? { kind: result.kind } : {}),
        ...(result.status === "error" && result.error ? { error: result.error } : {}),
        built: result.built,
        skipped: result.skipped,
        deployResults: result.deployResults,
      } satisfies PublishResult;
    }),

    rollback: builder.rollback.effect(function* (_opts, input) {
      const session = yield* ResolutionSessionService;
      if (!session) {
        return {
          status: "error" as const,
          registryUrl: "",
          error: MISSING_CONFIG_MESSAGE,
        } satisfies RollbackResult;
      }

      return yield* Effect.tryPromise({
        try: () => rollbackBody(session, input),
        catch: (error) => ({
          status: "error" as const,
          registryUrl: "",
          error: error instanceof Error ? error.message : String(error),
        }),
      });
    }),

    promote: builder.promote.effect(function* (_opts, input) {
      const session = yield* ResolutionSessionService;
      if (!session) {
        return {
          status: "error" as const,
          registryUrl: "",
          error: MISSING_CONFIG_MESSAGE,
        } satisfies RollbackResult;
      }

      return yield* Effect.tryPromise({
        try: () =>
          rollbackBody(session, {
            registry: input.registry,
            limit: 20,
            listOnly: false,
            version: input.version,
            previous: false,
            force: input.force,
            env: input.env,
            dryRun: input.dryRun,
            verbose: input.verbose,
            network: input.network,
            privateKey: input.privateKey,
            promote: true,
          }),
        catch: (error) => ({
          status: "error" as const,
          registryUrl: "",
          error: error instanceof Error ? error.message : String(error),
        }),
      });
    }),

    deploy: builder.deploy.effect(function* (_opts, input) {
      const session = yield* ResolutionSessionService;
      const train = yield* DeployTrainService;
      if (!session?.config) {
        return {
          status: "error" as const,
          registryUrl: "",
          error: MISSING_CONFIG_MESSAGE,
        } satisfies DeployResult;
      }
      const retiredKeys = session.unknownAuthoredKeys;
      if (retiredKeys.length > 0) {
        return {
          status: "error" as const,
          registryUrl: "",
          error: unknownAuthoredKeysError(retiredKeys),
        } satisfies DeployResult;
      }
      const config = session.config;
      const deploySession = {
        config,
        runtime: session.runtime,
        root: session.root,
        rawConfig: session.rawConfig,
      };

      return yield* Effect.tryPromise({
        try: () => deployBody(train, deploySession, input),
        catch: (error) => ({
          status: "error" as const,
          registryUrl: "",
          error: error instanceof Error ? error.message : String(error),
        }),
      });
    }),
  };
}

async function rollbackBody(
  session: { config: BosConfig | null; runtime: RuntimeConfig | null; root: string },
  input: {
    registry?: string;
    limit: number;
    listOnly: boolean;
    version?: string;
    previous: boolean;
    force: boolean;
    env: "production" | "staging";
    dryRun: boolean;
    verbose: boolean;
    network?: "mainnet" | "testnet";
    privateKey?: string;
    /** Promote framing (ADR 0042): activate a recorded deployment
     * without the rolledBackFrom brand; requires an explicit version, and an
     * already-live target is a legitimate idempotent no-op rather than a
     * refusal. */
    promote?: boolean;
  },
): Promise<RollbackResult> {
  const { account, domain } = session.config ?? {};
  if (!account || !domain) {
    return {
      status: "error",
      registryUrl: "",
      error: "authored config must define account and domain to roll back",
    };
  }

  let history: Awaited<ReturnType<typeof fetchRollbackHistory>>;
  try {
    history = await fetchRollbackHistory({
      account,
      domain,
      registry: input.registry,
      limit: input.limit,
    });
  } catch (error) {
    return {
      status: "error",
      registryUrl: "",
      error: `Failed to fetch publish history: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (history.length === 0) {
    return {
      status: "error",
      registryUrl: "",
      error: `No publish history for ${account}/${domain} — nothing to roll back to`,
    };
  }

  const historyEntries = history.map((entry) => ({
    blockHeight: entry.blockHeight,
    blockTimestamp: new Date(Number(entry.blockTimestampNs.slice(0, 13))).toISOString(),
    ...(entry.txHash ? { txHash: entry.txHash } : {}),
    summary: summarizeRemoteDigests(entry.value as BosConfigInput),
  }));

  if (input.listOnly) {
    return {
      status: "list",
      registryUrl: "",
      history: historyEntries,
    };
  }

  const target =
    input.version !== undefined
      ? history.find((entry) => {
          const iso = new Date(Number(entry.blockTimestampNs.slice(0, 13))).toISOString();
          return (
            String(entry.blockHeight) === input.version || iso.startsWith(input.version as string)
          );
        })
      : input.previous
        ? history[1]
        : undefined;

  if (!target) {
    return {
      status: "error",
      registryUrl: "",
      history: historyEntries,
      error: input.promote
        ? "bos promote requires --version <block-height> — the deployment to activate"
        : input.version
          ? `No history entry matches "${input.version}" — pick a block height from the listing`
          : "Specify --version <block-height> or --previous (interactive selection happens CLI-side)",
    };
  }

  const liveValue = await fetchLiveConfig({ account, domain, registry: input.registry });
  // Promote skips the identical-live refusal: activating the already-live
  // deployment is a legitimate idempotent no-op (the train's
  // already-published path handles it gracefully).
  if (!input.promote && liveValue !== undefined && isSnapshotLive(target.value, liveValue)) {
    return {
      status: "error",
      registryUrl: "",
      error: "The selected snapshot is identical to the live config — nothing to do",
    };
  }

  const verification = await verifyRollbackSnapshot(target.value as BosConfigInput);
  const remoteChecks = verification.remotes.map((check) => ({
    remote: check.remote,
    ok: check.ok,
    ...(check.reason ? { reason: check.reason } : {}),
  }));
  if (!verification.ok && verification.verifiable) {
    return {
      status: "error",
      registryUrl: "",
      verification: remoteChecks,
      error:
        "Refusing to roll back — a pinned remote's bytes are gone or no longer match their SRI",
    };
  }

  if (!verification.verifiable && !input.force) {
    return {
      status: "error",
      registryUrl: "",
      error:
        "Snapshot predates version manifests and cannot be verified — its bytes were overwritten in place. Re-run with --force to publish it anyway.",
    };
  }

  const rollback = await publishRollbackSnapshot(
    target.value,
    {
      account,
      domain,
      env: input.env,
      runtimeConfig: session.runtime,
      configDir: session.root,
      registry: input.registry,
      network: input.network,
      privateKey: input.privateKey,
      verbose: input.verbose,
      dryRun: input.dryRun,
    },
    {
      skipVerify: true,
      ...(input.promote ? { promote: true } : {}),
      restorePlatformPointer: await resolvePointerRestore(account, domain, input.registry),
    },
  );
  if (!rollback.ok) {
    return {
      status: "error",
      registryUrl: rollback.registryUrl,
      history: historyEntries,
      error: rollback.error,
    };
  }

  return {
    status: rollback.dryRun ? "dry-run" : "published",
    registryUrl: rollback.registryUrl,
    txHash: rollback.txHash,
    history: historyEntries,
    ...(remoteChecks.length > 0 ? { verification: remoteChecks } : {}),
  };
}

async function deployBody(
  train: {
    publish: (input: DeployTrainInput) => Effect.Effect<PublishTrainOk, PublishTrainError>;
  },
  session: {
    config: BosConfig;
    runtime: RuntimeConfig | null;
    root: string;
    rawConfig: BosConfigInput | null;
  },
  input: {
    registry?: string;
    statusList: boolean;
    env: "production" | "staging";
    build: boolean;
    dryRun: boolean;
    verbose: boolean;
    packages: string;
    network?: "mainnet" | "testnet";
    privateKey?: string;
    service?: string;
    imageDigest?: string;
    fullUpload: boolean;
    smoke: boolean;
    requireSmoke: boolean;
    forceRailway: boolean;
  },
): Promise<DeployResult> {
  if (input.statusList) {
    if (!session.config?.account || !session.config.domain) {
      return {
        status: "error",
        registryUrl: "",
        error: "authored config must define account and domain to list deploy manifests",
      };
    }
    try {
      const manifests = await fetchDeployManifests({
        accountId: session.config.account,
        gatewayId: session.config.domain,
        registry: input.registry,
      });
      return {
        status: "list",
        registryUrl: "",
        history: manifests.map((entry) => ({
          key: entry.key,
          blockHeight: entry.blockHeight,
          blockTimestamp: new Date(Number(entry.blockTimestampNs.slice(0, 13))).toISOString(),
          ...((entry.value as { txHash?: string } | undefined)?.txHash
            ? { txHash: (entry.value as { txHash?: string }).txHash }
            : {}),
          ...((entry.value as { publishedAt?: string } | undefined)?.publishedAt
            ? { publishedAt: (entry.value as { publishedAt?: string }).publishedAt }
            : {}),
        })),
      };
    } catch (error) {
      return {
        status: "error",
        registryUrl: "",
        error: `Failed to list deploy manifests: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  const imageDigestInput = input.imageDigest ?? process.env.BOS_IMAGE_DIGEST;
  if (imageDigestInput && !isValidImageDigest(imageDigestInput)) {
    return {
      status: "error",
      registryUrl: "",
      error: `Invalid image digest "${imageDigestInput}" — expected sha256:<64 hex characters> (--image-digest / BOS_IMAGE_DIGEST)`,
    };
  }

  if (input.requireSmoke && !(await hasDocker())) {
    return {
      status: "error",
      registryUrl: "",
      error:
        "smoke gate required (--require-smoke) but it cannot run on this host: docker is not available",
    };
  }

  const result = await Effect.runPromise(
    train
      .publish({
        bosConfig: session.config,
        runtimeConfig: session.runtime,
        configDir: session.root,
        env: input.env,
        build: input.build,
        dryRun: input.dryRun,
        verbose: input.verbose,
        packages: input.packages,
        network: input.network,
        privateKey: input.privateKey,
        registry: input.registry,
        fullUpload: input.fullUpload,
      })
      .pipe(Effect.catchTag("PublishTrainError", mapTrainError)),
  );

  if (result.status === "error") {
    return {
      status: "error",
      registryUrl: result.registryUrl,
      txHash: result.txHash,
      kind: result.kind,
      built: result.built,
      skipped: result.skipped,
      error: result.error,
      deployResults: result.deployResults,
    };
  }

  if (result.status === "dry-run") {
    return {
      status: "dry-run",
      registryUrl: result.registryUrl,
      built: result.built,
      skipped: result.skipped,
    };
  }

  let nextSession: { config: BosConfig | null; runtime: RuntimeConfig | null; root: string } = {
    config: session.config,
    runtime: session.runtime,
    root: session.root,
  };
  if (result.publishConfig) {
    const opened = await openResolution({ cwd: session.root });
    if (opened) {
      nextSession = { config: opened.config, runtime: opened.runtime, root: opened.root };
    }
  }

  const configPublished = {
    registryUrl: result.registryUrl,
    txHash: result.txHash,
    ...(result.txUrl ? { txUrl: result.txUrl } : {}),
    pointerDigest: result.pointerDigest,
    remoteDigests: result.remoteDigests,
    built: result.built,
    skipped: result.skipped,
    deployResults: result.deployResults,
  } as const;

  const legsOutcome = await runPostPublishLegs({
    sessionRoot: session.root,
    env: input.env,
    smoke: input.smoke,
    imageDigestInput,
    railwayService: input.service ?? nextSession.config?.ci?.railway?.service,
    registry: input.registry,
    network: input.network,
    privateKey: input.privateKey,
    verbose: input.verbose,
    account: nextSession.config?.account,
    domain: nextSession.config?.domain,
    runtimeConfig: nextSession.runtime,
    localConfig: session.rawConfig
      ? (session.rawConfig as unknown as Record<string, unknown>)
      : undefined,
    repository: nextSession.config?.repository,
    release: result.releaseLeg,
    publishedFrameworkVersion: result.frameworkVersion,
    publishedPointerDigest: result.pointerDigest,
    diff: result.diff,
    forceRailway: input.forceRailway,
  });

  if (legsOutcome.failure) {
    return {
      status: "published",
      ...configPublished,
      image: legsOutcome.image,
      service: legsOutcome.service,
      legs: legsOutcome.legs,
      error: legsOutcome.failure,
    };
  }

  return {
    status: "deployed",
    ...configPublished,
    image: legsOutcome.image,
    service: legsOutcome.service,
    legs: legsOutcome.legs,
  };
}
