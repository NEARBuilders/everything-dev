import type { BosConfigInput, RuntimeConfig } from "../../types";
import {
  type ConfigHistoryEntry,
  fetchBosConfigFromFastKv,
  fetchConfigHistory,
} from "../registry/fastkv";
import { getManifestKey, MANIFEST_TAG_REL_KEY } from "../registry/pointer";
import { verifyBootPayload } from "../resolution/boot-check";
import { buildRollbackPayload, verifyRollbackSnapshot } from "./rollback";
import { type DeployTrainInput, publishToFastKv } from "./train";

/**
 * The shared rollback flow (ticket #422): the post-publish smoke failure
 * protocol and the `bos rollback` command stamp `rolledBackFrom` onto the
 * target snapshot and republish it verbatim (`exactPayload`) — one
 * implementation; the callers differ in how they pick and vet the target.
 */

export interface RollbackSnapshotInput {
  account: string;
  domain: string;
  env: "production" | "staging";
  runtimeConfig: RuntimeConfig | null;
  configDir: string;
  registry?: string;
  network?: "mainnet" | "testnet";
  privateKey?: string;
  verbose?: boolean;
  dryRun?: boolean;
}

export interface RollbackSnapshotOutcome {
  ok: boolean;
  registryUrl: string;
  txHash?: string;
  /** the caller passed dryRun — the snapshot was validated but not published */
  dryRun?: boolean;
  error?: string;
}

export async function fetchRollbackHistory(input: {
  account: string;
  domain: string;
  registry?: string;
  limit: number;
}): Promise<ConfigHistoryEntry[]> {
  return fetchConfigHistory({
    accountId: input.account,
    gatewayId: input.domain,
    registry: input.registry,
    limit: input.limit,
  });
}

/** The live config, or undefined when the registry read fails (an unknown
 * live state never blocks a rollback — the snapshot publish is idempotent). */
export async function fetchLiveConfig(input: {
  account: string;
  domain: string;
  registry?: string;
}): Promise<unknown> {
  try {
    return await fetchBosConfigFromFastKv<unknown>(
      `bos://${input.account}/${input.domain}`,
      input.registry,
    );
  } catch {
    return undefined;
  }
}

export function isSnapshotLive(targetValue: unknown, liveValue: unknown): boolean {
  return JSON.stringify(liveValue) === JSON.stringify(targetValue);
}

/** Stamp + republish the target snapshot verbatim. Callers own verification:
 * the smoke protocol refuses unverified targets via
 * `rollbackToPreviousSnapshot`; the command runs its two-stage check and
 * passes `skipVerify` once it has vetted (or --forced) the snapshot. */
export async function publishRollbackSnapshot(
  targetValue: unknown,
  input: RollbackSnapshotInput,
  opts?: {
    skipVerify?: boolean;
    restorePlatformPointer?: { key: string; value: string | null };
    /** Promote framing (ADR 0042): activate a recorded deployment
     * without the rollback branding — the payload republishes verbatim with
     * NO rolledBackFrom stamp (a promotion is not a rollback). */
    promote?: boolean;
  },
): Promise<RollbackSnapshotOutcome> {
  if (!opts?.skipVerify) {
    const verification = await verifyRollbackSnapshot(targetValue as BosConfigInput);
    if (!verification.ok && verification.verifiable) {
      return {
        ok: false,
        registryUrl: "",
        error: "rollback refused — a pinned remote's bytes are gone or no longer match their SRI",
      };
    }
  }

  // The boot verdict is never skippable — skipVerify only stands down the
  // pin/byte verification (the rollback command vets bytes itself before
  // passing it), and no other vetting covers boot-ability.
  const bootCheck = await verifyBootPayload(
    targetValue,
    { account: input.account, gateway: input.domain },
    input.registry ? { registry: input.registry } : undefined,
  );
  if (!bootCheck.ok) {
    const detail = bootCheck.issues
      .map((issue) => `${issue.path ? `${issue.path}: ` : ""}${issue.message}`)
      .join("; ");
    const chainNote =
      bootCheck.chain.length > 0 ? ` (extends chain: ${bootCheck.chain.join(" -> ")})` : "";
    return {
      ok: false,
      registryUrl: "",
      error: `rollback refused — the target snapshot would not boot${chainNote}: ${detail}`,
    };
  }

  // Stamp the raw snapshot verbatim — the historical parse here was both a
  // crash (host-less child snapshots have no app.host) and lossy (Zod's strip
  // mode dropped unknown keys); a rollback's value is byte-faithful
  // republication. Promote skips the brand: activating a recorded deployment
  // is not a rollback (ADR 0042).
  const payload = opts?.promote
    ? (targetValue as BosConfigInput)
    : buildRollbackPayload(targetValue as BosConfigInput, new Date().toISOString());
  const result = await publishToFastKv({
    // Declared-vs-runtime split: the runtime payload is the raw snapshot, not
    // the parsed input type (train.ts exactPayload documents the same cast).
    bosConfig: payload as unknown as DeployTrainInput["bosConfig"],
    runtimeConfig: input.runtimeConfig,
    configDir: input.configDir,
    env: input.env,
    build: false,
    dryRun: input.dryRun ?? false,
    verbose: input.verbose ?? false,
    packages: "all",
    network: input.network,
    privateKey: input.privateKey,
    registry: input.registry,
    exactPayload: true,
    ...(opts?.restorePlatformPointer
      ? { restorePlatformPointer: opts.restorePlatformPointer }
      : {}),
  });
  if (result.status === "dry-run") {
    return { ok: true, registryUrl: result.registryUrl, dryRun: true };
  }
  if (result.status === "error") {
    return {
      ok: false,
      registryUrl: result.registryUrl,
      error: `rollback publish failed: ${result.error ?? result.status}`,
    };
  }
  return { ok: true, registryUrl: result.registryUrl, txHash: result.txHash };
}

/** The platform-pointer restore for a rollback (#573): the pointer's newest
 * history entry before the live one is the pre-release manifest — the same
 * "previous entry" logic the config rollback uses. When no entry precedes
 * the live one, the pre-release state had no pointer, so the restore is the
 * FastKV null tombstone (#1031) — only for callers that own the deletion
 * (the smoke flow); the commands stay restore-only. History tombstones are
 * skipped. Best-effort: a failed lookup returns undefined and the drift
 * alarm catches any residue (#571). */
export async function resolvePointerRestore(
  account: string,
  domain: string,
  registry?: string,
  opts?: { allowDelete?: boolean },
): Promise<{ key: string; value: string | null } | undefined> {
  try {
    const pointerHistory = await fetchConfigHistory({
      accountId: account,
      gatewayId: domain,
      registry,
      limit: 5,
      keyPath: MANIFEST_TAG_REL_KEY,
    });
    const previousPointer = pointerHistory.slice(1).find((entry) => entry.value !== null);
    if (previousPointer) {
      return {
        key: getManifestKey(account, domain),
        value: JSON.stringify(previousPointer.value),
      };
    }
    if (pointerHistory[0] && opts?.allowDelete) {
      return { key: getManifestKey(account, domain), value: null };
    }
    return undefined;
  } catch {
    console.warn("  platform pointer restore unavailable — the drift alarm will catch any residue");
    return undefined;
  }
}

/** The post-publish smoke failure protocol (ADR 0021): roll the registry
 * config back to the previous snapshot — a red boot gate must never leave a
 * new config live against an old image. #573: the platform pointer rolls
 * back in the same atomic write. */
export async function rollbackToPreviousSnapshot(input: RollbackSnapshotInput): Promise<{
  ok: boolean;
  txHash?: string;
  blockHeight?: string;
  registryUrl: string;
  error?: string;
}> {
  let history: ConfigHistoryEntry[];
  try {
    history = await fetchRollbackHistory({
      account: input.account,
      domain: input.domain,
      registry: input.registry,
      limit: 20,
    });
  } catch (error) {
    return {
      ok: false,
      registryUrl: "",
      error: `fetching publish history failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  // #1031: nothing precedes the failed release — republish it stamped
  // `rolledBackFrom` (defeats the identical-config skip) and let the pointer
  // tombstone ride the same write. The config stays (the next publish
  // overwrites it); the classifier reads the absent pointer as first state.
  const previous = history[1];
  if (!history[0]) {
    return {
      ok: false,
      registryUrl: "",
      error: "no previous snapshot in the publish history — nothing to roll back to",
    };
  }
  const target = previous ?? history[0]!;

  const restorePlatformPointer = await resolvePointerRestore(
    input.account,
    input.domain,
    input.registry,
    { allowDelete: true },
  );

  const result = await publishRollbackSnapshot(target.value, input, {
    restorePlatformPointer,
  });
  if (result.ok) {
    return {
      ok: true,
      blockHeight: String(target.blockHeight),
      registryUrl: result.registryUrl,
      txHash: result.txHash,
    };
  }
  return result;
}
