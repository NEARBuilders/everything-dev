/**
 * The promote probe (the Railway leg's read-back): a `railway redeploy` exit
 * code only says the API accepted the request. Railway keeps the previous
 * deployment serving until the replacement passes its healthcheck — a
 * replacement that crashes, or a pin targeting the wrong service or
 * environment, leaves production stale behind a green CLI (the 2026-11-24
 * window: days of green deploys while every origin predated the code they
 * deployed). The train verifies the rotation against the serving runtime
 * itself: `/.well-known/version` for the adopted pointer digest and
 * generation identity, `/health` for readiness and process age.
 */

export const PROMOTE_PROBE_INTERVAL_MS = 10_000;
export const PROMOTE_PROBE_BUDGET_MS = 8 * 60_000;
/** Consecutive fresh samples required — different requests round-robin
 * origins, so one fresh sample can hide an old deployment still taking
 * traffic alongside the new one. */
export const PROMOTE_PROBE_CONSECUTIVE = 3;
/** `/health` uptime is whole seconds, so the same process's derived start
 * jitters by ±1s between samples — anything within this window is the same
 * process; replicas started further apart are not. */
export const PROCESS_START_TOLERANCE_MS = 5_000;

const sameProcess = (a: number | undefined, b: number | undefined): boolean =>
  a !== undefined && b !== undefined && Math.abs(a - b) <= PROCESS_START_TOLERANCE_MS;

export interface RuntimeStateSample {
  reachable: boolean;
  status?: string;
  pointerDigest?: string;
  deploymentDigest?: string;
  /** Epoch ms the serving process started (`sampledAt - uptime`) — absent
   * when /health didn't report an uptime. */
  processStartAt?: number;
  sampledAt: number;
  error?: string;
}

export interface RotationVerdict {
  verified: boolean;
  reason: string;
}

export interface PromoteProbeDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Sampling seam — tests stub the whole observation. */
  sample?: typeof sampleRuntimeState;
}

function absoluteUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/$/, "")}${path}`;
}

async function fetchJson(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<unknown | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) return undefined;
    return (await response.json()) as unknown;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** One observation of the serving runtime: version endpoint for the adopted
 * generation, health for readiness and process age. Never throws. */
export async function sampleRuntimeState(
  baseUrl: string,
  deps: PromoteProbeDeps = {},
): Promise<RuntimeStateSample> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const sampledAt = now();
  const version = (await fetchJson(
    absoluteUrl(baseUrl, "/.well-known/version"),
    10_000,
    fetchImpl,
  )) as { pointerDigest?: unknown; deploymentDigest?: unknown } | undefined;
  if (!version || typeof version !== "object") {
    return { reachable: false, sampledAt, error: "version endpoint unreachable" };
  }
  const health = (await fetchJson(absoluteUrl(baseUrl, "/health"), 10_000, fetchImpl)) as
    | { status?: unknown; uptime?: unknown }
    | undefined;
  const uptime =
    health && typeof health === "object" && typeof health.uptime === "number"
      ? health.uptime
      : undefined;
  return {
    reachable: true,
    status:
      health && typeof health === "object" && typeof health.status === "string"
        ? health.status
        : undefined,
    pointerDigest: typeof version.pointerDigest === "string" ? version.pointerDigest : undefined,
    deploymentDigest:
      typeof version.deploymentDigest === "string" ? version.deploymentDigest : undefined,
    processStartAt: uptime !== undefined ? sampledAt - uptime * 1000 : undefined,
    sampledAt,
  };
}

/** Does one sample prove the train's promotion? Readiness, the train's
 * pointer adopted, and a process younger than the promote window (rotation —
 * not the old instance hot-adopting the same pointer). */
export function evaluateRotationSample(input: {
  before: RuntimeStateSample | undefined;
  after: RuntimeStateSample;
  expectedPointerDigest: string;
}): RotationVerdict {
  const { before, after, expectedPointerDigest } = input;
  if (!after.reachable) {
    return { verified: false, reason: after.error ?? "the serving runtime is unreachable" };
  }
  if (after.status !== "ready") {
    return {
      verified: false,
      reason: `serving runtime reports status ${after.status ?? "unknown"} (waiting for ready)`,
    };
  }
  if (after.pointerDigest !== expectedPointerDigest) {
    return {
      verified: false,
      reason: "the serving runtime has not adopted this train's published pointer",
    };
  }
  if (after.processStartAt === undefined) {
    return {
      verified: false,
      reason: "serving runtime reports no uptime — cannot confirm a fresh process",
    };
  }
  if (before?.reachable && before.processStartAt !== undefined) {
    if (sameProcess(after.processStartAt, before.processStartAt)) {
      return {
        verified: false,
        reason:
          "the same process that served before the redeploy is still serving (rotation did not happen)",
      };
    }
    return { verified: true, reason: "fresh process serving this train's pointer" };
  }
  if (before && !before.reachable) {
    if (after.processStartAt < before.sampledAt) {
      return { verified: false, reason: "the serving process predates the promote window" };
    }
    return { verified: true, reason: "fresh process serving this train's pointer" };
  }
  return {
    verified: false,
    reason: "no pre-redeploy baseline — cannot confirm the process is fresh",
  };
}

export interface PromotionPollResult {
  verified: boolean;
  reason: string;
  samples: number;
}

/** Poll until `consecutive` samples verify the rotation against the same
 * process (one instance — not round-robin between old and new), or the
 * budget expires. The failure reason names what the samples saw so the
 * diagnosis points at the Railway plane: a crashed replacement, wrong
 * service/environment targeting, or multiple deployments taking traffic. */
export async function waitForPromotion(input: {
  baseUrl: string;
  expectedPointerDigest: string;
  before: RuntimeStateSample | undefined;
  budgetMs?: number;
  intervalMs?: number;
  consecutive?: number;
  deps?: PromoteProbeDeps;
}): Promise<PromotionPollResult> {
  const budgetMs = input.budgetMs ?? PROMOTE_PROBE_BUDGET_MS;
  const intervalMs = input.intervalMs ?? PROMOTE_PROBE_INTERVAL_MS;
  const consecutive = input.consecutive ?? PROMOTE_PROBE_CONSECUTIVE;
  const sleep = input.deps?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = input.deps?.now ?? Date.now;
  const deadline = now() + budgetMs;
  let samples = 0;
  let lastReason = "the promote window expired before any sample was taken";
  let streak: RuntimeStateSample[] = [];
  const sample = input.deps?.sample ?? sampleRuntimeState;
  while (now() < deadline) {
    const after = await sample(input.baseUrl, input.deps);
    samples += 1;
    const verdict = evaluateRotationSample({
      before: input.before,
      after,
      expectedPointerDigest: input.expectedPointerDigest,
    });
    if (!verdict.verified) {
      streak = [];
      lastReason = verdict.reason;
    } else {
      const last = streak[streak.length - 1];
      const sameProcessStart =
        last === undefined || sameProcess(last.processStartAt, after.processStartAt);
      streak = sameProcessStart ? [...streak, after] : [after];
      if (streak.length >= consecutive) {
        return { verified: true, reason: verdict.reason, samples };
      }
      lastReason = `${streak.length}/${consecutive} fresh samples (waiting for a stable rotation)`;
    }
    const remaining = deadline - now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }
  return { verified: false, reason: lastReason, samples };
}
