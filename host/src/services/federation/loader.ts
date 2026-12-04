import { Cache, Cause, Clock, Context, Duration, Effect, Exit, Layer, Schedule } from "effect";
import type { BosEnv } from "everything-dev/config";
import { verifySriForUrl } from "everything-dev/deploy/integrity";
import {
  type ConstructedTree,
  type ConstructInput,
  entryUrls,
  type RemoteEntry,
  type RouteConfigModule,
  UI_EXPOSES,
} from "everything-dev/ui/manifest";
import type { RouterModule } from "../../types";
import type { RuntimeConfig } from "../config";
import { ExposeModuleMissing, FederationError } from "../errors";
import { CompositionRuntime, type CompositionSession } from "./instance";

const EXPOSE_CACHE_TTL = "5 minutes";
const NEGATIVE_CACHE_TTL = "10 seconds";
const INTEGRITY_VERIFY_TIMEOUT = "30 seconds";
const MAX_EXPOSE_CACHE_SIZE = 256;
const MAX_ROUTER_MODULE_CACHE_SIZE = 128;

const retrySchedule = Schedule.addDelay(Schedule.recurs(5), () => Effect.succeed(500));

/** `entryUrl::integrity` — integrity never contains "::". */
interface IntegrityKey {
  readonly entryUrl: string;
  readonly integrity: string;
}

const integrityKey = (entryUrl: string, integrity: string) => `${entryUrl}::${integrity}`;
const parseIntegrityKey = (key: string): IntegrityKey => {
  const index = key.lastIndexOf("::");
  return { entryUrl: key.slice(0, index), integrity: key.slice(index + 2) };
};

interface ExposeLoadParams {
  readonly remoteName: string;
  readonly entryUrl: string;
  readonly expose: string;
  readonly unwrapDefault: boolean;
  readonly bypassModuleCache: boolean;
}

interface RouterLoadParams extends ExposeLoadParams {}

interface CachedLoad {
  readonly session: CompositionSession;
  readonly params: ExposeLoadParams;
}

/**
 * TTL-capped, retry-bounded, negative-cached expose loads executed through a
 * compose-pinned generation session (ADR 0049).
 *
 * Invariants:
 *
 * 1. Integrity is verified before every expose load that carries one —
 *    verified entries cache 5 minutes; a FAILED verification is not
 *    negative-cached (it re-verifies on the next request).
 * 2. Successful loads cache 5 minutes; a FAILED load negative-caches 10
 *    seconds so a downed remote is probed once per window, not once per
 *    request. In-flight lookups are shared.
 * 3. Cache keys carry the composition generation: a retired generation's
 *    cached modules can never serve into a newer generation's tree (mixed
 *    generations mix React copies — "Invalid hook call"). A generation swap
 *    re-loads everything through the fresh instance; capacity eviction reaps
 *    the dead keys.
 * 4. Every outbound load carries a deadline; a wedged remote rejects into
 *    the caller's error path instead of suspending the request forever.
 */
export class FederationLoader extends Context.Service<
  FederationLoader,
  {
    /** Open (or join) the composition session for one compose's desired
     * remote entry set — see `CompositionRuntime.ensureRemotes`. */
    readonly ensureSession: (remotes: { name: string; entry: string }[]) => CompositionSession;
    readonly verifyIntegrity: (params: {
      remoteName: string;
      remoteUrl?: string;
      entryUrl: string;
      integrity?: string;
    }) => Effect.Effect<void, FederationError>;
    readonly loadExpose: <T>(
      params: ExposeLoadParams & { session: CompositionSession },
    ) => Effect.Effect<T, FederationError>;
    readonly loadRouterModule: (
      params: RouterLoadParams & { session: CompositionSession },
    ) => Effect.Effect<RouterModule, FederationError>;
  }
>()("host/services/federation/FederationLoader") {
  static readonly layer = Layer.effect(
    FederationLoader,
    Effect.gen(function* () {
      const runtime = yield* CompositionRuntime;

      const integrityCache = yield* Cache.makeWith<string, void, unknown>(
        (key) => {
          const { entryUrl, integrity } = parseIntegrityKey(key);
          return Effect.gen(function* () {
            const startedAt = yield* Clock.currentTimeMillis;
            yield* Effect.tryPromise({
              try: () => verifySriForUrl(entryUrl, integrity, { resolveEntryUrl: false }),
              catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
            }).pipe(Effect.timeout(INTEGRITY_VERIFY_TIMEOUT));
            yield* Effect.logDebug("integrity verify").pipe(
              Effect.annotateLogs({
                entryUrl,
                durationMs: (yield* Clock.currentTimeMillis) - startedAt,
              }),
            );
          });
        },
        {
          capacity: MAX_EXPOSE_CACHE_SIZE,
          // A failed verification must re-probe on the next request: zero TTL
          // evicts the failure immediately (in-flight lookups still share).
          timeToLive: (exit) => (Exit.isSuccess(exit) ? EXPOSE_CACHE_TTL : Duration.zero),
        },
      );

      const exposeParams = new Map<string, CachedLoad>();
      const exposeCache = yield* Cache.makeWith<string, unknown, FederationError>(
        (key) => {
          const cached = exposeParams.get(key);
          if (!cached) {
            return Effect.fail(
              new FederationError({
                remoteName: key,
                cause: new Error(`expose load params missing for ${key}`),
              }),
            );
          }
          return loadExposeLookup(runtime, cached);
        },
        {
          capacity: MAX_EXPOSE_CACHE_SIZE,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? EXPOSE_CACHE_TTL : NEGATIVE_CACHE_TTL),
        },
      );

      const routerParams = new Map<string, CachedLoad>();
      const routerCache = yield* Cache.makeWith<string, RouterModule, FederationError>(
        (key) => {
          const cached = routerParams.get(key);
          if (!cached) {
            return Effect.fail(
              new FederationError({
                remoteName: key,
                cause: new Error(`router load params missing for ${key}`),
              }),
            );
          }
          return loadExposeLookup(runtime, cached) as Effect.Effect<RouterModule, FederationError>;
        },
        {
          capacity: MAX_ROUTER_MODULE_CACHE_SIZE,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? EXPOSE_CACHE_TTL : NEGATIVE_CACHE_TTL),
        },
      );

      const verifyIntegrity = (params: {
        remoteName: string;
        remoteUrl?: string;
        entryUrl: string;
        integrity?: string;
      }): Effect.Effect<void, FederationError> => {
        if (!params.integrity) return Effect.void;
        return Cache.get(integrityCache, integrityKey(params.entryUrl, params.integrity)).pipe(
          Effect.mapError(
            (cause) =>
              new FederationError({
                remoteName: params.remoteName,
                remoteUrl: params.remoteUrl,
                cause: cause instanceof Error ? cause : new Error(String(cause)),
              }),
          ),
        );
      };

      const loadExpose = <T>(
        params: ExposeLoadParams & { session: CompositionSession },
      ): Effect.Effect<T, FederationError> => {
        const cacheKey = exposeCacheKey(params.session.generation, params);
        rememberLoad(
          exposeParams,
          cacheKey,
          { session: params.session, params },
          MAX_EXPOSE_CACHE_SIZE,
        );
        return Cache.get(exposeCache, cacheKey) as unknown as Effect.Effect<T, FederationError>;
      };

      const loadRouterModule = (
        params: RouterLoadParams & { session: CompositionSession },
      ): Effect.Effect<RouterModule, FederationError> => {
        if (params.bypassModuleCache) {
          // Local dev / no-integrity loads skip the cache entirely — every
          // request re-executes the expose (hot-reload support) inside the
          // session's generation. No throwaway per-call map: nothing cached.
          return loadExposeLookup<RouterModule>(runtime, {
            session: params.session,
            params,
          });
        }
        const cacheKey = exposeCacheKey(params.session.generation, params);
        rememberLoad(
          routerParams,
          cacheKey,
          { session: params.session, params },
          MAX_ROUTER_MODULE_CACHE_SIZE,
        );
        return Cache.get(routerCache, cacheKey);
      };

      return FederationLoader.of({
        ensureSession: (remotes) => runtime.ensureRemotes(remotes),
        verifyIntegrity,
        loadExpose,
        loadRouterModule,
      });
    }),
  ).pipe(Layer.provide(CompositionRuntime.layer));
}

const exposeCacheKey = (generation: number, params: ExposeLoadParams) =>
  `${generation}::${params.remoteName}::${params.entryUrl}::${params.expose}`;

/** Record a load's params for its cache key. The params maps are the lookup
 * side-channel for cache misses — bounded like the caches they serve, since
 * every entry pins a session (and through it a Module Federation instance). */
const rememberLoad = (
  params: Map<string, CachedLoad>,
  cacheKey: string,
  load: CachedLoad,
  capacity: number,
): void => {
  // KEEP: re-insert so insertion order is recency order — FIFO eviction then
  // drops the least-recently-used key, and a retired generation stops being
  // pinned forever (#974).
  params.delete(cacheKey);
  params.set(cacheKey, load);
  while (params.size > capacity) {
    const oldestKey = params.keys().next().value;
    if (oldestKey === undefined) break;
    params.delete(oldestKey);
  }
};

/**
 * One expose load through the compose-pinned session: serialized share-scope
 * init, retry-bounded load, unwrap per the expose's contract — reconciliation
 * happened when the compose opened its session. Each attempt logs its number,
 * outcome, and duration at debug level: six wedged 30s attempts saturate the 180s readiness deadline (#1203).
 */ const loadExposeLookup = <T>(
  runtime: CompositionRuntime["Service"],
  cached: CachedLoad,
): Effect.Effect<T, FederationError> =>
  Effect.gen(function* () {
    const { session, params } = cached;
    const { remoteName, entryUrl, expose, unwrapDefault, bypassModuleCache } = params;

    let attempt = 0;
    let startedAt = 0;
    const logAttempt = (outcome: string, detail?: string) =>
      Effect.gen(function* () {
        const annotations: Record<string, string | number | boolean> = {
          remote: remoteName,
          expose,
          generation: session.generation,
          attempt,
          outcome,
          durationMs: (yield* Clock.currentTimeMillis) - startedAt,
        };
        if (bypassModuleCache) annotations.bypassModuleCache = true;
        if (detail) annotations.detail = detail;
        yield* Effect.logDebug("expose load").pipe(Effect.annotateLogs(annotations));
      });

    return yield* Effect.gen(function* () {
      if (bypassModuleCache) {
        runtime.bypassModuleCache(session, remoteName);
      }
      attempt += 1;
      startedAt = yield* Clock.currentTimeMillis;
      yield* runtime.initializeShareScope(session.mf);
      const result = yield* Effect.tryPromise({
        try: () => session.mf.loadRemote<any>(expose, { from: "build" }),
        catch: (cause) => new FederationError({ remoteName, remoteUrl: entryUrl, cause }),
      }).pipe(Effect.timeout("30 seconds"));
      yield* logAttempt("ok");
      if (!result) {
        return yield* new ExposeModuleMissing({ expose, reason: "not-found" });
      }
      const module = result as { default?: T } | undefined;
      return unwrapDefault
        ? (module?.default ?? (yield* new ExposeModuleMissing({ expose, reason: "no-default" })))
        : (module as T);
    }).pipe(
      Effect.tapError((error) =>
        logAttempt(
          Cause.isTimeoutError(error) ? "timeout" : "failed",
          error instanceof Error ? error.message : String(error),
        ),
      ),
      Effect.retry(retrySchedule),
    );
  }).pipe(
    Effect.mapError((error) =>
      error instanceof FederationError
        ? error
        : new FederationError({
            remoteName: cached.params.remoteName,
            remoteUrl: cached.params.entryUrl,
            cause: error,
          }),
    ),
  );

function hasRouteConfigLoaders(
  module: RouteConfigModule,
): module is RouteConfigModule & { routeConfigLoaders: object } {
  return Boolean(module?.routeConfigLoaders && typeof module.routeConfigLoaders === "object");
}

/** The SSR container entry URL for a remote entry — versioned (dev buster /
 * pin-derived) so a rebuilt container is a NEW entry, the generation-swap
 * trigger. Exported for composeUi to assemble the compose's full desired
 * remote set before any load executes. */
export function requireSsrEntryUrl(entry: RemoteEntry, env: BosEnv): string {
  const ssr = entryUrls(entry, env).ssr;
  if (!ssr) {
    throw new FederationError({
      remoteName: entry.name,
      remoteUrl: entry.localPath ?? entry.ssrUrl,
      cause: new Error(
        `Ui source "${entry.name}" has no SSR entry URL — set the ui ssr field for a remote (the production pin); a ui-local dev session emits its own SSR container unless started with --no-ssr`,
      ),
    });
  }
  return ssr;
}

const loadUiExpose = Effect.fn("loadUiExpose")(
  function* <T>(params: {
    entry: RemoteEntry;
    env: BosEnv;
    expose: string;
    unwrapDefault: boolean;
    timeoutLabel: string;
    session: CompositionSession;
  }) {
    const { entry, env, expose, unwrapDefault, session } = params;
    const loader = yield* FederationLoader;
    const entryUrl = requireSsrEntryUrl(entry, env);
    yield* loader.verifyIntegrity({
      remoteName: entry.name,
      remoteUrl: entry.ssrUrl,
      entryUrl,
      integrity: entry.ssrIntegrity,
    });
    return yield* loader.loadExpose<T>({
      remoteName: entry.name,
      entryUrl,
      expose: `${entry.name}/${expose.replace(/^\.\//, "")}`,
      unwrapDefault,
      bypassModuleCache: false,
      session,
    });
  },
  (effect, params) =>
    effect.pipe(
      Effect.timeout("30 seconds"),
      Effect.tapError((error: Error) =>
        Effect.logError(
          `[SSR] ${params.timeoutLabel} ${params.entry.name} failed: ${error.message}`,
        ),
      ),
    ),
);

/** A plugin ui's generated import map (`./routeConfig` expose) for host construction. */
export const loadUiRouteConfig = Effect.fn("loadUiRouteConfig")(function* (
  entry: RemoteEntry,
  env: BosEnv,
  session: CompositionSession,
) {
  const module = yield* loadUiExpose<RouteConfigModule>({
    entry,
    env,
    expose: UI_EXPOSES.routeConfig,
    unwrapDefault: false,
    timeoutLabel: "Ui routeConfig",
    session,
  });
  if (hasRouteConfigLoaders(module)) return module;
  return yield* new FederationError({
    remoteName: entry.name,
    remoteUrl: entry.ssrUrl,
    cause: new Error(
      `routeConfig expose resolved without routeConfigLoaders — the built container name likely does not match the registered remote name "${entry.name}"`,
    ),
  });
});

export interface ComposeModule {
  constructTree: (input: ConstructInput) => Promise<ConstructedTree>;
}

/** The core ui's construction engine (`./compose` expose) — executes inside the core's module graph. */
export const loadUiComposeModule = Effect.fn("loadUiComposeModule")(function* (
  entry: RemoteEntry,
  env: BosEnv,
  session: CompositionSession,
) {
  return yield* loadUiExpose<ComposeModule>({
    entry,
    env,
    expose: UI_EXPOSES.compose,
    unwrapDefault: false,
    timeoutLabel: "Ui compose",
    session,
  });
});

/** The core ui's generated import map (`./routeConfig` expose) — validated identically to plugin ui loads. */
export const loadCoreUiRouteConfig = loadUiRouteConfig;

export const loadRouterModule = Effect.fn("loadRouterModule")(
  function* (
    config: RuntimeConfig,
    localEntry: RemoteEntry | undefined,
    session: CompositionSession,
  ) {
    const loader = yield* FederationLoader;
    const useCache = config.ui.source !== "local" && !localEntry;
    const ssrEntryUrl = requireSsrEntryUrl(localEntry ?? config.ui, config.env);
    const ssrIntegrity = localEntry ? localEntry.ssrIntegrity : config.ui.ssrIntegrity;

    if (!localEntry && !ssrIntegrity) {
      return yield* new FederationError({
        remoteName: config.ui.name,
        remoteUrl: config.ui.ssrUrl,
        cause: new Error(
          `SSR entry has no integrity digest — an unverified SSR entry is not a pin, so the host refuses to load it (plan 078; the CSR shell is the documented fallback)`,
        ),
      });
    }

    if (ssrIntegrity) {
      yield* loader.verifyIntegrity({
        remoteName: config.ui.name,
        remoteUrl: config.ui.ssrUrl,
        entryUrl: ssrEntryUrl,
        integrity: ssrIntegrity,
      });
    }

    return yield* loader.loadRouterModule({
      remoteName: config.ui.name,
      entryUrl: ssrEntryUrl,
      expose: `${config.ui.name}/Router`,
      unwrapDefault: true,
      bypassModuleCache: !useCache,
      session,
    });
  },
  (effect, config: RuntimeConfig, _localEntry?: RemoteEntry, _session?: CompositionSession) =>
    effect.pipe(
      Effect.timeout("30 seconds"),
      Effect.mapError((error: unknown) => {
        // the production error shape: the remote coordinates are the config's
        // SSR entry; the load's own error rides as the cause
        return new FederationError({
          remoteName: config.ui.name,
          remoteUrl: config.ui.ssrUrl,
          cause: error,
        });
      }),
      Effect.tapError((error: Error) => Effect.logError(`[SSR] Failed: ${error.message}`)),
    ),
);
