import { getExtendsRef } from "../../utils/bos-ref";
import {
  type ResolutionOutcome,
  type ResolutionSeams,
  resolveRelease,
} from "../registry/resolution";
import { readAuthoredOrLegacyJsonConfig } from "../scaffold/json-config-migration";

export type RecommendableReleaseOutcome =
  | { recommendable: true }
  | {
      recommendable: false;
      reason: "record-absent" | "record-unreadable";
      detail?: string;
    };

export interface RecommendableReleaseOptions {
  fetchParent?: (account: string, gateway: string) => Promise<Record<string, unknown> | null>;
  seams?: Partial<ResolutionSeams>;
  cacheTtlMs?: number;
}

const RECOMMENDABLE_TTL_MS_DEFAULT = 60_000;
const RECOMMENDABLE_MEMO_LIMIT = 64;

interface RecommendableMemoEntry {
  at: number;
  outcome: RecommendableReleaseOutcome;
}

const recommendableMemo = new Map<string, RecommendableMemoEntry>();

export function clearRecommendableReleaseMemo(): void {
  recommendableMemo.clear();
}

export async function recommendableRelease(
  projectDir: string,
  targetVersion: string,
  options: RecommendableReleaseOptions = {},
): Promise<RecommendableReleaseOutcome> {
  const ttlMs = options.cacheTtlMs ?? RECOMMENDABLE_TTL_MS_DEFAULT;
  const memoKey = `${projectDir}\u0000${targetVersion}`;
  if (ttlMs > 0) {
    const cached = recommendableMemo.get(memoKey);
    if (cached && Date.now() - cached.at <= ttlMs) return cached.outcome;
    if (cached) recommendableMemo.delete(memoKey);
  }
  const outcome = await classifyRecommendableRelease(projectDir, targetVersion, options);
  if (ttlMs > 0) {
    if (recommendableMemo.size >= RECOMMENDABLE_MEMO_LIMIT) {
      const now = Date.now();
      for (const [key, entry] of recommendableMemo) {
        if (now - entry.at > ttlMs) recommendableMemo.delete(key);
      }
      const oldest = recommendableMemo.keys().next();
      if (recommendableMemo.size >= RECOMMENDABLE_MEMO_LIMIT && !oldest.done) {
        recommendableMemo.delete(oldest.value);
      }
    }
    recommendableMemo.set(memoKey, { at: Date.now(), outcome });
  }
  return outcome;
}

async function classifyRecommendableRelease(
  projectDir: string,
  targetVersion: string,
  options: RecommendableReleaseOptions,
): Promise<RecommendableReleaseOutcome> {
  const localConfig = await readAuthoredOrLegacyJsonConfig(projectDir).catch(() => null);
  if (!localConfig) return { recommendable: true };
  let outcome: ResolutionOutcome;
  try {
    outcome = await resolveRelease({
      query: { kind: "Pinned", release: targetVersion },
      localConfig: withSelfRefForRootConfig(localConfig),
      configDir: projectDir,
      ...(options.fetchParent ? { fetchParent: options.fetchParent } : {}),
      ...(options.seams ? { seams: options.seams } : {}),
    });
  } catch (error) {
    return {
      recommendable: false,
      reason: "record-unreadable",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  if (outcome.state === "Resolved") return { recommendable: true };
  if (outcome.reason === "absent") {
    return {
      recommendable: false,
      reason: "record-absent",
      ...(outcome.detail ? { detail: outcome.detail } : {}),
    };
  }
  return {
    recommendable: false,
    reason: "record-unreadable",
    ...(outcome.detail ? { detail: outcome.detail } : {}),
  };
}

function withSelfRefForRootConfig(localConfig: Record<string, unknown>): Record<string, unknown> {
  const extendsRef = getExtendsRef(localConfig);
  if (extendsRef?.startsWith("bos://")) return localConfig;
  const account = typeof localConfig.account === "string" ? localConfig.account : undefined;
  const gateway = typeof localConfig.domain === "string" ? localConfig.domain : undefined;
  if (!account || !gateway) return localConfig;
  return { ...localConfig, extends: `bos://${account}/${gateway}` };
}
