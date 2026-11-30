/**
 * Remote-entry loading resilience — the ONE contract every MF consumer in
 * the dev stack shares (plugin dev serves, the host's plugin loader).
 *
 * Cold compile / mid-rebuild waits gate on the dev generation marker;
 * targets without one (older serving sides, production CDNs) poll the
 * entry until it responds OK. Failed loads used to poison the global
 * entry cache forever; the purge below stays as insurance (mf#5006).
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
 * Deletes the failed remote's keys from the process-global entry-load cache.
 * Belt-and-braces: MF runtime ≥ 2.9.1 auto-evicts rejected remote-entry
 * promises from that map (mf#5006; we pin 2.9.4), so this survives only as
 * version-drift insurance for child runtimes pinning older MF, and for
 * promises that reject after this purge ran. Deleting a RESOLVED entry
 * would force a wasteful re-eval, so only call this from failure paths.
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

const fetchDevGeneration = async (markerUrl: string): Promise<DevGeneration | null> => {
  const res = await fetch(markerUrl).catch(() => null);
  if (!res?.ok) return null;
  const body = await res.text().catch(() => "");
  try {
    return parseDevGeneration(JSON.parse(body));
  } catch {
    return null;
  }
};

export const waitForRemoteEntryReady = async (
  label: string,
  url: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> => {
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
      const marker = await fetchDevGeneration(markerUrl);
      if (marker) {
        if (marker.status === "ready") return;
        announce();
        await sleep(POLL_INTERVAL_MS);
        continue;
      }
      markerUnsupported = true;
    }
    const res = await fetch(url).catch(() => null);
    if (res?.ok) return;
    announce();
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`${label} remote entry never became ready at ${url}`);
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
 * The one plugin-load retry policy: wait for the remote's generation marker
 * to report a completed build (polling the entry itself when no marker is
 * served), then load with capped exponential backoff — purging the poisoned
 * global entry cache between attempts so each retry genuinely re-fetches.
 * Recovery policy is `classifyPluginFailure().retryable`: transient network
 * conditions retry until the wall-clock budget runs out; permanent failures
 * (MF identity skew, schema validation, dead remotes, TLS verification) fail
 * fast. Fails with the ORIGINAL error from `load` — the host builds
 * `PluginBootstrapError.cause` from it and classification walks it.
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

  return Effect.tryPromise({
    try: () => waitForRemoteEntryReady(label, remoteUrl, readinessTimeout),
    catch: (error) => toPluginRuntimeError(error, label, undefined, "remote-entry-readiness"),
  }).pipe(Effect.flatMap(() => loadWithRetry));
};
