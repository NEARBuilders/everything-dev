import { Effect, ManagedRuntime } from "effect";
import type { ComposePayload } from "everything-dev/ui/manifest";
import { renderClientShell } from "../routes/html";
import type { RouterModule } from "../types";
import { isClientAbortError, toError } from "../utils/errors";
import { logger } from "../utils/logger";
import {
  buildRuntimeClientConfig,
  type ClientRuntimeConfig,
  type RuntimeConfig,
  resolveActiveRuntime,
} from "./config";
import { devErrorStreamTransform } from "./dev-error-ingest";
import type { FederationContainers } from "./federation/containers";
import { FederationLifecycle } from "./federation/lifecycle";
import type { FederationLoader } from "./federation/loader";
import { createNonceNormalizer } from "./nonce-normalizer";
import { createPluginsClient, type PluginResult } from "./plugins";
import {
  type ClientConfigCacheState,
  cachedClientConfig,
  createClientConfigCacheState,
} from "./serving-caches";
import { stageRoutingResponse } from "./stage-routing";
import { getTenantRuntimeErrorResponse, resolveRequestRuntime } from "./tenant-runtime";
import {
  type ComposedUi,
  composeClientPayload,
  composeUi,
  createUiComposeCacheState,
  isSsrAvailable,
  type UiComposeCacheState,
} from "./ui-compose";

/**
 * One seam from request to stream: tenant resolution, manifest composition,
 * streaming render, and the client-shell fallback all live behind
 * `render(request, ctx) -> Response`. No Hono, no framework — plain Request
 * in, Response out, so the whole pipeline is testable through the interface.
 *
 * Composition is the SSR model (ADR 0007): the core ui's own routes are
 * manifest-composed too, so composition runs whenever SSR is available —
 * boot health gates the base variant; per-request tenant variants compose
 * on first hit and cache by digest. Compose failures fail LOUD (500), never
 * a silent wrong-tree render; the CSR shell (no-SSR deployments and the
 * stream-failure path) carries the client compose payload so the browser
 * composes plugin routes itself, falling back to core-only only when the
 * payload cannot be built.
 */

export interface SsrRenderDeps {
  config: RuntimeConfig;
  /** per-request serving capture: when present, the
   * request captures ONE snapshot state — config + both serving caches — and
   * composes through it, so a swap under traffic flips readers atomically;
   * in-flight requests keep the state they captured (shadow-flip, no drain) */
  getServingState?: () => Promise<ServingSnapshot>;
  plugins: PluginResult;
  /** Runs compose effects with the federation services in context. The server
   * passes its captured runtime context so the composition instance and
   * container servers live for the server's whole life; standalone callers
   * (tests) get a lifecycle-scoped runtime built once per render instance. */
  runFederated?: <A, E>(
    effect: Effect.Effect<A, E, FederationContainers | FederationLoader>,
  ) => Promise<A>;
}

type Federated<A, E> = Effect.Effect<A, E, FederationContainers | FederationLoader>;

/** The serving surface a request composes through — structurally the
 * RuntimeSnapshotState (config + caches move together). */
export interface ServingSnapshot {
  config: RuntimeConfig;
  composeState: UiComposeCacheState;
  clientConfigState: ClientConfigCacheState;
}

export interface SsrRenderRequestContext {
  session: unknown;
  user: unknown;
  pluginContext: Record<string, unknown>;
  cspNonce?: string;
  cspHeader?: string | null;
}

export { isSsrAvailable };

const CLIENT_CONFIG_TTL_MS = 30_000;
const MAX_CLIENT_CONFIG_CACHE_SIZE = 512;

/**
 * The client runtime payload only varies with tenant identity, request
 * origin, auth availability, and the composed digest — rebuild it once per
 * window instead of once per request.
 */
function buildClientConfigCached(
  inputs: {
    effectiveConfig: RuntimeConfig;
    request: Request;
    tenantAccountId: string | null;
    authAvailable: boolean;
    composePayload: ComposePayload;
  },
  cache: ClientConfigCacheState,
): ClientRuntimeConfig {
  const origin = new URL(inputs.request.url).origin;
  const cacheKey = `${inputs.tenantAccountId ?? "base"}::${origin}::${inputs.authAvailable}::${inputs.composePayload.digest}`;
  return cachedClientConfig(
    cache,
    cacheKey,
    CLIENT_CONFIG_TTL_MS,
    MAX_CLIENT_CONFIG_CACHE_SIZE,
    Date.now(),
    () => {
      const activeRuntime = resolveActiveRuntime(inputs.effectiveConfig, inputs.request);
      return buildRuntimeClientConfig(
        inputs.effectiveConfig,
        inputs.request,
        activeRuntime,
        inputs.authAvailable,
        inputs.composePayload,
      );
    },
  );
}

function textResponse(message: string, status: number, requestId?: string) {
  return new Response(message, {
    status,
    headers: {
      "content-type": "text/plain; charset=UTF-8",
      ...(requestId ? { "x-request-id": requestId } : {}),
    },
  });
}

/**
 * One capture per request: when `getServingState` is provided, config and both
 * serving caches ride the same snapshot state, so a swap can never split them
 * across a request. Loader API calls get a 15s deadline — a wedged plugin
 * endpoint rejects into the route's error boundary and closes the stream
 * instead of suspending it forever.
 */
const formatDur = (ms: number) => (Math.round(ms * 10) / 10).toFixed(1);

export function createSsrRender(deps: SsrRenderDeps) {
  const fallbackComposeCache = createUiComposeCacheState();
  const fallbackClientConfigCache = createClientConfigCacheState();
  const runFederated =
    deps.runFederated ??
    (() => {
      const runtime = ManagedRuntime.make(FederationLifecycle.layer);
      return async <A, E>(effect: Federated<A, E>): Promise<A> =>
        runtime.runPromise(effect as Effect.Effect<A, E, never>);
    })();
  return async (request: Request, ctx: SsrRenderRequestContext): Promise<Response> => {
    const pathname = new URL(request.url).pathname;
    const requestId = crypto.randomUUID().slice(0, 8);
    const totalStart = performance.now();

    const serving = deps.getServingState ? await deps.getServingState() : undefined;
    const composeCache = serving?.composeState ?? fallbackComposeCache;
    const clientConfigCache = serving?.clientConfigState ?? fallbackClientConfigCache;

    let resolved: Awaited<ReturnType<typeof resolveRequestRuntime>>;
    try {
      const baseConfig = serving?.config ?? deps.config;
      resolved = await resolveRequestRuntime(baseConfig, request, {
        verification: "blocking",
      });
    } catch (error) {
      const { message, status } = getTenantRuntimeErrorResponse(error);
      logger.error(`[SSR] ${requestId} ${request.method} ${pathname} — ${message}`);
      return textResponse(message, status, requestId);
    }

    const effectiveConfig = resolved.config;

    const stageResponse = stageRoutingResponse(resolved, request);
    if (stageResponse) return stageResponse;

    if (!isSsrAvailable(effectiveConfig)) {
      const activeRuntime = resolveActiveRuntime(effectiveConfig, request);
      let composePayload: ComposePayload | undefined;
      try {
        composePayload = (
          await Effect.runPromise(composeClientPayload(effectiveConfig, composeCache))
        )?.clientPayload;
      } catch (error) {
        logger.warn(
          `[SSR] ${requestId} Client compose payload failed for ${pathname} — serving the core-only shell:`,
          error,
        );
      }
      const runtimeConfig = buildRuntimeClientConfig(
        effectiveConfig,
        request,
        activeRuntime,
        deps.plugins.auth !== null,
        composePayload,
      );
      return renderClientShell(
        ctx.cspNonce,
        effectiveConfig,
        runtimeConfig,
        null,
        ctx.cspHeader,
        requestId,
      );
    }

    let composed: ComposedUi;
    const composeStart = performance.now();
    try {
      composed = await runFederated(composeUi(effectiveConfig, composeCache));
    } catch (error) {
      logger.error(`[SSR] ${requestId} Manifest composition failed for ${pathname}:`, error);
      return textResponse("SSR composition failed", 500, requestId);
    }
    const composeDur = formatDur(performance.now() - composeStart);

    const runtimeConfig = buildClientConfigCached(
      {
        effectiveConfig,
        request,
        tenantAccountId: resolved.tenantAccountId,
        authAvailable: deps.plugins.auth !== null,
        composePayload: composed.clientPayload,
      },
      clientConfigCache,
    );

    const ssrRouterModule: RouterModule = composed.routerModule;

    try {
      const ssrApiClient = createPluginsClient(deps.plugins, ctx.pluginContext, {
        callTimeoutMs: 15_000,
      });

      const renderStart = performance.now();
      const result = await ssrRouterModule.renderToStream(request, {
        session:
          ctx.session === undefined
            ? undefined
            : ctx.session
              ? { session: ctx.session, user: ctx.user }
              : null,
        basepath: runtimeConfig.runtime?.runtimeBasePath,
        runtimeConfig,
        apiClient: ssrApiClient,
        cspNonce: ctx.cspNonce,
        routeTree: composed.routeTree,
        pluginNav: composed.nav,
        requestId,
      });
      const renderDur = formatDur(performance.now() - renderStart);

      const responseHeaders = new Headers(result?.headers);
      if (ctx.cspHeader) {
        responseHeaders.set("Content-Security-Policy", ctx.cspHeader);
      }
      responseHeaders.set("x-request-id", requestId);
      responseHeaders.set(
        "Server-Timing",
        `compose;dur=${composeDur}, render;dur=${renderDur}, total;dur=${formatDur(performance.now() - totalStart)}`,
      );
      let stream = result?.stream as ReadableStream<Uint8Array> | undefined;
      if (stream) {
        stream = stream.pipeThrough(devErrorStreamTransform(ctx.cspNonce));
        if (ctx.cspNonce) stream = stream.pipeThrough(createNonceNormalizer(ctx.cspNonce));
      }
      return new Response(stream, {
        status: result?.statusCode,
        headers: responseHeaders,
      });
    } catch (error) {
      if (request.signal.aborted || isClientAbortError(error)) {
        logger.debug(
          `[SSR] ${requestId} Client disconnected during SSR for ${pathname} — skipping fallback shell`,
        );
        return new Response(null, { status: 499 });
      }
      const err = toError(error);
      logger.error(`[SSR] ${requestId} Streaming error for ${pathname}:`, err);
      return renderClientShell(
        ctx.cspNonce,
        effectiveConfig,
        runtimeConfig,
        err,
        ctx.cspHeader,
        requestId,
      );
    }
  };
}
