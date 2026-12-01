/**
 * Remote-entry loading resilience — the ONE contract every MF consumer in
 * the dev stack shares. Waits gate on the dev generation marker; marker-less
 * targets poll the entry. The purge below is mf#5006 drift insurance.
 */
import { Duration, Effect, Schedule } from "effect";
import { DEV_ENTRY_FILENAME } from "./build/artifact-names";
import { DEV_GENERATION_FILENAME, type DevGeneration, parseDevGeneration } from "./dev/generation";
import type { PluginRuntimeError } from "./runtime/errors";
import {
  classifyPluginFailure,
  deepestErrorStack,
  type PluginFailureClassification,
  toPluginRuntimeError,
} from "./runtime/errors";

const POLL_INTERVAL_MS = 300;
const DEFAULT_TIMEOUT_MS = 120_000;
const RETRY_BASE_DELAY_MS = 500;
const RETRY_MAX_DELAY_MS = 5_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Deletes the failed remote's keys from the process-global entry cache.
 * Belt-and-braces (mf#5006 auto-evicts since MF 2.9.1; we pin 2.9.4) —
 * failure paths only; deleting a resolved entry forces a wasteful re-eval.
 */
export const purgeRemoteEntryCache = (remoteUrl: string): void => {
  const globalLoading = (globalThis as Record<string, unknown>).__GLOBAL_LOADING_REMOTE_ENTRY__ as
    | Record<string, unknown>
    | undefined;
  if (!globalLoading) return;
  for (const key of Object.keys(globalLoading)) {
    if (key.endsWith(`:${remoteUrl}`)) delete globalLoading[key];
  }
};

/** KEEP: Null for non-dev targets — hashed production entries never get a marker probe. */
const devGenerationUrlOf = (entryUrl: string): string | null => {
  const clean = entryUrl.split(/[?#]/)[0] ?? entryUrl;
  const slash = clean.lastIndexOf("/");
  if (slash <= 0) return null;
  if (clean.slice(slash + 1) !== DEV_ENTRY_FILENAME) return null;
  return `${clean.slice(0, slash)}/${DEV_GENERATION_FILENAME}`;
};

/** `unsupported` (404 / non-marker body): entry-poll from here on. `transient` (network, 5xx): retry the marker next tick. */
type MarkerProbe =
  | { kind: "ready"; generation: DevGeneration }
  | { kind: "building" }
  | { kind: "unsupported" }
  | { kind: "transient" };

const probeDevGeneration = async (markerUrl: string): Promise<MarkerProbe> => {
  let res: Response;
  try {
    res = await fetch(markerUrl);
  } catch {
    return { kind: "transient" };
  }
  if (!res.ok) return res.status === 404 ? { kind: "unsupported" } : { kind: "transient" };
  const body = await res.text().catch(() => "");
  let generation: DevGeneration | null = null;
  try {
    generation = parseDevGeneration(JSON.parse(body));
  } catch {
    generation = null;
  }
  if (!generation) return { kind: "unsupported" };
  return generation.status === "ready" ? { kind: "ready", generation } : { kind: "building" };
};

/** Resolves with the ready generation's fingerprint (null on the entry-polling path). */
export const waitForRemoteEntryReady = async (
  label: string,
  url: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<string | null> => {
  const markerUrl = devGenerationUrlOf(url);
  const deadline = Date.now() + timeoutMs;
  let announced = false;
  const announce = (): void => {
    if (announced) return;
    announced = true;
    console.log(`⏳ waiting for ${label} to compile (remote entry not ready)…`);
  };
  let markerUnsupported = false;
  while (Date.now() < deadline) {
    if (markerUrl && !markerUnsupported) {
      const probe = await probeDevGeneration(markerUrl);
      if (probe.kind === "ready") return probe.generation.fingerprint;
      if (probe.kind === "building" || probe.kind === "transient") {
        announce();
        await sleep(POLL_INTERVAL_MS);
        continue;
      }
      markerUnsupported = true;
    }
    const res = await fetch(url).catch(() => null);
    if (res?.ok) return null;
    announce();
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`${label} remote entry never became ready at ${url}`);
};

/**
 * Post-load fingerprint consumption: a mismatch against the readiness
 * fingerprint means the load raced a rebuild — warn only; dev adopt
 * re-loads on the next done-signal anyway.
 */
const warnOnGenerationDrift = async (
  label: string,
  markerUrl: string | null,
  readinessFingerprint: string | null,
): Promise<void> => {
  if (!markerUrl || !readinessFingerprint) return;
  const probe = await probeDevGeneration(markerUrl);
  if (probe.kind !== "ready" || !probe.generation.fingerprint) return;
  if (probe.generation.fingerprint === readinessFingerprint) return;
  console.warn(
    `[Plugins][${label}] ⚠️ loaded under generation ${readinessFingerprint.slice(0, 8)} but the slot now serves ${probe.generation.fingerprint.slice(0, 8)} — the load raced a rebuild; the next adopt re-loads`,
  );
};

export interface PluginLoadAttemptInfo {
  attempt: number;
  classification: PluginFailureClassification;
}

export interface PluginLoadRetryOptions<T> {
  /** short plugin key for log prefixes (host entry key or plugin id) */
  label: string;
  remoteUrl: string;
  load: () => Promise<T>;
  /** wall-clock budget for the retry loop */
  timeoutMs?: number;
  /**
   * Budget for the readiness poll (cold-compile wait) — defaults to the
   * retry budget, preserving the historical behavior. Pass `0` to skip the
   * poll (useful when the caller stubs `load` and does not need network).
   */
  readinessTimeoutMs?: number;
  /**
   * Observes every failed attempt (including non-retryable ones that end the
   * loop). Defaults to classification-deduped console.error under the
   * `[Plugins]` prefix.
   */
  onAttempt?: ((error: unknown, info: PluginLoadAttemptInfo) => void) | undefined;
}

/**
 * The one plugin-load retry policy: wait for readiness (marker or entry
 * poll), then load with capped exponential backoff, purging the poisoned
 * global entry cache between attempts so each retry genuinely re-fetches.
 * Recovery follows `classifyPluginFailure().retryable` — transient failures
 * retry until the budget runs out, permanent ones fail fast. Fails with the
 * ORIGINAL error from `load` (the host builds `PluginBootstrapError.cause`
 * from it and classification walks it).
 */
export const loadRemoteWithRetry = <T>(
  options: PluginLoadRetryOptions<T>,
): Effect.Effect<T, PluginRuntimeError> => {
  const {
    label,
    remoteUrl,
    load,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    readinessTimeoutMs,
    onAttempt,
  } = options;
  const readinessTimeout = readinessTimeoutMs ?? timeoutMs;

  const schedule = Schedule.exponential(Duration.millis(RETRY_BASE_DELAY_MS)).pipe(
    Schedule.modifyDelay(({ output }) =>
      Effect.succeed(
        Duration.toMillis(output) > RETRY_MAX_DELAY_MS
          ? Duration.millis(RETRY_MAX_DELAY_MS)
          : output,
      ),
    ),
    Schedule.upTo({ duration: Duration.millis(timeoutMs) }),
  );

  let attempt = 0;
  let lastSignature: string | undefined;
  const reportFailure = (error: unknown): void => {
    attempt += 1;
    purgeRemoteEntryCache(remoteUrl);
    const classification = classifyPluginFailure(error);
    if (onAttempt) {
      onAttempt(error, { attempt, classification });
      return;
    }
    const signature = `${classification.kind}::${classification.message}`;
    if (signature === lastSignature) return;
    lastSignature = signature;
    // The message alone is rarely enough, and the wrapper's own stack points
    // at the wrapping frames — log the DEEPEST cause's stack (the original
    // throw site inside the evaluated remote entry).
    const stack = deepestErrorStack(error);
    console.error(
      `[Plugins][${label}] ❌ ${classification.kind} failure (attempt ${attempt}): ${classification.message}` +
        (classification.suggestion ? `\n[Plugins][${label}] → ${classification.suggestion}` : "") +
        (stack ? `\n[Plugins][${label}] ${stack}` : ""),
    );
  };

  const loadWithRetry = Effect.tryPromise({
    try: load,
    catch: (error) => toPluginRuntimeError(error, label, undefined, "remote-entry-load"),
  }).pipe(
    Effect.tapError((error) => Effect.sync(() => reportFailure(error))),
    Effect.retry({ schedule, while: (error) => classifyPluginFailure(error).retryable }),
  );

  // readinessTimeoutMs: 0 skips the cold-compile poll (tests stub `load` and
  // must not race a 1ms wall-clock window against the event loop).
  if (readinessTimeout === 0) {
    return loadWithRetry;
  }

  const markerUrl = devGenerationUrlOf(remoteUrl);
  return Effect.tryPromise({
    try: () => waitForRemoteEntryReady(label, remoteUrl, readinessTimeout),
    catch: (error) => toPluginRuntimeError(error, label, undefined, "remote-entry-readiness"),
  }).pipe(
    Effect.flatMap((readinessFingerprint) =>
      loadWithRetry.pipe(
        Effect.tap(() =>
          Effect.promise(() => warnOnGenerationDrift(label, markerUrl, readinessFingerprint)),
        ),
      ),
    ),
  );
};
