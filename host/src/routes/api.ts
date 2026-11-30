import { OpenAPIGenerator } from "@orpc/openapi";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { OpenAPIReferenceHandlerPlugin } from "@orpc/openapi/plugins";
import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { BatchHandlerPlugin, ResponseHeadersHandlerPlugin } from "@orpc/server/plugins";
import { ZodToJsonSchemaConverter } from "@orpc/zod";
import { Context as EffectContext, Redacted } from "effect";
import { formatORPCError, PLUGIN_ERROR_STATUS_MAP } from "every-plugin/errors";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { timeout } from "hono/timeout";
import type { AuthVariables } from "../lib/auth";
import { API_TIMEOUT_MS, BODY_LIMIT_MAX } from "../middleware/security";
import { proxyRequest } from "../middleware/static-proxy";
import { buildPluginContext, type createSessionMiddleware } from "../services/auth";
import type { RuntimeConfig } from "../services/config";
import { mountMcpRoute } from "../services/mcp";
import type { PluginResult } from "../services/plugins";
import { logger } from "../utils/logger";
import {
  getHealthStatus,
  getMemorySnapshot,
  HEALTH_PATH,
  type HealthLoadingState,
  MEMORY_PATH,
  tryGc,
} from "./health";

type HonoEnv = { Variables: AuthVariables };

/**
 * One dispatch seam for plugin RPC prefixes: an RPCHandler adapter (composed
 * plugins — local router) and a proxy adapter (rpc-mode attachments — forward
 * to the remote target). Lookup is prefix-ordered, identical for both.
 */
type RpcRouteServe = (c: Context<HonoEnv>) => Promise<Response>;

/**
 * One live serving slot for a composed plugin's router. The mounted route
 * closure reads the cell per request; the dev adopt (issue #942) swaps the
 * handler and effect context in place when a plugin reloads, so the next
 * request serves the new generation without re-mounting the Hono routes.
 */
export interface PluginRpcCell {
  handler: RPCHandler<any>;
  effectContext: unknown;
}

/** The composed `/api/rpc` + `/api/*` handlers and merged context, read per request (#1032). */
export interface ApiSlotCell {
  rpcHandler: RPCHandler<any>;
  apiHandler: OpenAPIHandler<any>;
  effectContext: unknown;
}

const buildRpcHandler = (router: unknown) =>
  new RPCHandler(router as any, {
    errorStatusMap: PLUGIN_ERROR_STATUS_MAP,
    plugins: [new BatchHandlerPlugin()],
    interceptors: [
      onError((error: unknown) => {
        const formatted = formatORPCError(error);
        if (formatted) console.error(formatted);
        throw error;
      }),
    ],
  });

/**
 * The dev adopt's serving seam: key = plugin key (the `/api/rpc/{key}` prefix
 * owner). `swap` atomically replaces one plugin's live handler + effect
 * context; an in-flight request on the old handler finishes on the old
 * generation, and the next request opens on the new one — the pair never
 * splits mid-adopt.
 */
export class PluginRpcServing {
  readonly cells = new Map<string, PluginRpcCell>();

  /** The base api slot's cell; the dev adopt swaps it via `swapApi`. */
  api: ApiSlotCell | null = null;

  constructor(
    /** Injectable for the serving-cell tests; production builds real oRPC
     * handlers. */
    private readonly buildHandler: (router: unknown) => RPCHandler<any> = buildRpcHandler,
  ) {}

  swap(key: string, router: unknown, effectContext: unknown): boolean {
    const cell = this.cells.get(key);
    if (!cell) return false;
    cell.handler = this.buildHandler(router);
    cell.effectContext = effectContext;
    return true;
  }

  /** Rebuild around a fresh router — one rule for boot and adopt. */
  swapApi(apiRouter: unknown, config: RuntimeConfig, effectContext: unknown): boolean {
    if (!this.api) return false;
    const cell = this.buildApiCell(apiRouter, config, effectContext);
    this.api.rpcHandler = cell.rpcHandler;
    this.api.apiHandler = cell.apiHandler;
    this.api.effectContext = cell.effectContext;
    return true;
  }

  buildApiCell(apiRouter: unknown, config: RuntimeConfig, effectContext: unknown): ApiSlotCell {
    const rpcHandler = this.buildHandler(apiRouter);
    const openApiGenerator = new OpenAPIGenerator({
      converters: [new ZodToJsonSchemaConverter()],
    });
    const apiHandler = new OpenAPIHandler(apiRouter as any, {
      errorStatusMap: PLUGIN_ERROR_STATUS_MAP,
      plugins: [
        new ResponseHeadersHandlerPlugin(),
        new OpenAPIReferenceHandlerPlugin({
          spec: () =>
            openApiGenerator.generate(apiRouter as any, {
              version: "3.1.1",
              base: {
                info: {
                  title: `${config.title ?? config.account} API`,
                  version: "1.0.0",
                },
                servers: [{ url: "/api" }, { url: `${config.host?.url ?? ""}/api` }],
              },
            }),
        }),
      ],
      interceptors: [
        onError((error: unknown) => {
          const formatted = formatORPCError(error);
          if (formatted) console.error(formatted);
          throw error;
        }),
      ],
    });
    return { rpcHandler, apiHandler, effectContext };
  }
}

/**
 * The merged effect context across every loaded entry — the composed
 * `/api/rpc` surface resolves services from any entry's context.
 */
export function mergedEffectContextOf(plugins: PluginResult): unknown {
  const allEntries = [plugins.auth, plugins.api, ...Object.values(plugins.plugins)].filter(
    (entry): entry is NonNullable<typeof entry> => Boolean(entry),
  );
  let merged: unknown = EffectContext.empty();
  for (const entry of allEntries) {
    const entryEffectContext = entry.initialized?.effectContext;
    if (entryEffectContext) {
      merged = EffectContext.merge(merged as never, entryEffectContext as never);
    }
  }
  return merged;
}

function registerPublicRpcRouter(
  rpcRoutes: Map<string, RpcRouteServe>,
  serving: PluginRpcServing,
  key: string,
  prefix: string,
  router: unknown,
  effectContext: unknown,
) {
  const cell: PluginRpcCell = { handler: buildRpcHandler(router), effectContext };
  serving.cells.set(key, cell);
  rpcRoutes.set(prefix, (c) =>
    handleOrpc(c, cell.handler, prefix as `/${string}`, cell.effectContext),
  );
}

/**
 * The proxy adapter for an rpc-mode attachment: forward `/api/rpc/{key}/*`
 * to `{target}/api/rpc/*`, injecting the attachment's credential. The
 * response passes through raw (no cookie rewriting — the remote is not the
 * auth origin).
 */
function registerRpcProxyRoute(
  rpcRoutes: Map<string, RpcRouteServe>,
  prefix: string,
  proxy: { target: string; apiKey?: Redacted.Redacted<string> },
) {
  rpcRoutes.set(prefix, async (c) => {
    const url = new URL(c.req.url);
    const targetUrl = `${proxy.target}/api/rpc${url.pathname.slice(prefix.length)}${url.search}`;
    const headers = new Headers(c.req.raw.headers);
    headers.delete("host");
    headers.set("accept-encoding", "identity");
    if (proxy.apiKey) headers.set("x-api-key", Redacted.value(proxy.apiKey));
    const response = await fetch(
      new Request(targetUrl, {
        method: c.req.method,
        headers,
        body: c.req.raw.body,
        duplex: "half",
      } as RequestInit),
    );
    const responseHeaders = new Headers(response.headers);
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("content-length");
    return new Response(response.body, {
      status: response.status,
      headers: responseHeaders,
    });
  });
}

function getRpcRoute(rpcRoutes: Map<string, RpcRouteServe>, pathname: string) {
  for (const [prefix, serve] of rpcRoutes.entries()) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return serve;
  }
  return null;
}

/** Guards the api-cell closures (the cell is absent only on the
 * boot-unavailable path, which mounts its own 503s). */
const cellUnavailableResponse = (): Response =>
  new Response(JSON.stringify({ error: "Service Unavailable" }), {
    status: 503,
    headers: { "content-type": "application/json" },
  });

async function handleOrpc(
  c: Context<HonoEnv>,
  handler: RPCHandler<any> | OpenAPIHandler<any>,
  prefix: `/${string}`,
  effectContext: unknown,
) {
  const context = {
    ...buildPluginContext(c),
    "effect/context": effectContext,
  };

  const result = await handler.handle(c.req.raw, { prefix, context });
  if (!result.response) {
    return c.text("Not Found", 404);
  }

  if (result.response.status >= 400) {
    logger.error(`[oRPC] ${c.req.method} ${c.req.path} → ${result.response.status}`);
  }

  const contentType = result.response.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    const nonce = c.get("secureHeadersNonce") as string | undefined;
    if (nonce) {
      const body = await result.response.text();
      const injected = body.replace(/<script/gi, `<script nonce="${nonce}"`);
      return c.html(injected, result.response.status as any);
    }
  }

  return c.newResponse(result.response.body, result.response);
}

export async function setupApiRoutes(
  app: Hono<HonoEnv>,
  config: RuntimeConfig,
  plugins: PluginResult,
  sessionMiddleware: ReturnType<typeof createSessionMiddleware>,
  loadingState: HealthLoadingState,
  serving: PluginRpcServing = new PluginRpcServing(),
): Promise<PluginRpcServing> {
  const apiConfig = config.api;

  if (!apiConfig) {
    throw new Error("API config is required to start the host");
  }

  const isProxyMode = process.argv.includes("--proxy");

  const rpcRoutes = new Map<string, RpcRouteServe>();

  const mergedEffectContext = mergedEffectContextOf(plugins);

  if (plugins.auth?.router) {
    registerPublicRpcRouter(
      rpcRoutes,
      serving,
      "auth",
      "/api/rpc/auth",
      plugins.auth.router,
      plugins.auth.initialized?.effectContext,
    );
  }

  for (const [pluginKey, plugin] of Object.entries(plugins.plugins)) {
    if (plugin.proxy) {
      // rpc-mode attachment: no composed router to serve — forward instead.
      registerRpcProxyRoute(rpcRoutes, `/api/rpc/${pluginKey}`, plugin.proxy);
      continue;
    }
    if (!plugin.router) continue;
    registerPublicRpcRouter(
      rpcRoutes,
      serving,
      pluginKey,
      `/api/rpc/${pluginKey}`,
      plugin.router,
      plugin.initialized?.effectContext,
    );
  }

  if (isProxyMode) {
    const proxyTarget = apiConfig.proxy!;
    logger.info(`[API] Proxy mode enabled → ${proxyTarget}`);

    app.all("/api/*", async (c: Context<HonoEnv>) => {
      if (c.req.path === HEALTH_PATH) {
        return c.json(getHealthStatus(plugins, loadingState));
      }
      if (c.req.path === MEMORY_PATH) {
        const gcRan = c.req.query("gc") === "true" && tryGc();
        return c.json({ memory: getMemorySnapshot(), gc: gcRan });
      }
      const response = await proxyRequest(c.req.raw, proxyTarget, true);
      return response;
    });

    return serving;
  }

  app.get(HEALTH_PATH, (c: Context<HonoEnv>) => {
    return c.json(getHealthStatus(plugins, loadingState));
  });

  app.get(MEMORY_PATH, (c: Context<HonoEnv>) => {
    const gcRan = c.req.query("gc") === "true" && tryGc();
    return c.json({ memory: getMemorySnapshot(), gc: gcRan });
  });

  // The global /api/* limits run before session resolution and oRPC
  // dispatch. The route-scoped bundle-upload ceiling lives on the standalone
  // upload service (ADR 0027) — no host-side exemption anymore.
  app.use(
    "/api/*",
    bodyLimit({
      maxSize: BODY_LIMIT_MAX,
      onError: (c) => c.json({ error: "Request body too large" }, 413),
    }),
  );
  // The auth routes enforce their own deadline (services/auth.ts
  // AUTH_TIMEOUT_MS); exempting by PATH here — not by registration order — is
  // what makes the /api/auth/* scoping structural: either middleware can be
  // registered first without changing behavior.
  const timeoutMw = timeout(
    API_TIMEOUT_MS,
    () => new HTTPException(408, { message: "Request timeout" }),
  );
  app.use("/api/*", (c, next) =>
    c.req.path.startsWith("/api/auth/") ? next() : timeoutMw(c, next),
  );

  app.use("/api/*", sessionMiddleware);

  const apiRouter = plugins.api?.router;

  if (!apiRouter) {
    const unavailable = (c: Context<HonoEnv>) =>
      c.json(
        {
          error: "Service Unavailable",
          message: "The API is currently unavailable.",
          ...(plugins.status.error ? { detail: plugins.status.error } : {}),
          ...(plugins.status.errorDetails ? { detailFull: plugins.status.errorDetails } : {}),
          ...(plugins.status.loadedPlugins.length > 0
            ? { loadedPlugins: plugins.status.loadedPlugins }
            : {}),
        },
        503,
      );

    app.all("/api/rpc", unavailable);
    app.all("/api/rpc/*", unavailable);
    app.all("/api", unavailable);
    app.all("/api/*", unavailable);
    return serving;
  }

  serving.api = serving.buildApiCell(apiRouter, config, mergedEffectContext);

  try {
    await mountMcpRoute(app, {
      apiRouter,
      config,
      // Tool calls follow the live cell; the tool list stays boot-frozen
      // (re-registering McpServer tools on adopt is not worth it in dev).
      getApiHandler: () => serving.api!.apiHandler,
      getEffectContext: () => serving.api!.effectContext,
    });
  } catch (error) {
    logger.warn(
      `[MCP] Failed to mount /api/mcp: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  app.all("/api/rpc", (c: Context<HonoEnv>) => {
    const cell = serving.api;
    if (!cell) return cellUnavailableResponse();
    return handleOrpc(c, cell.rpcHandler, "/api/rpc", cell.effectContext);
  });
  app.all("/api/rpc/*", (c: Context<HonoEnv>) => {
    const route = getRpcRoute(rpcRoutes, c.req.path);
    if (route) return route(c);

    const cell = serving.api;
    if (!cell) return cellUnavailableResponse();
    return handleOrpc(c, cell.rpcHandler, "/api/rpc", cell.effectContext);
  });
  app.all("/api", (c: Context<HonoEnv>) => {
    const cell = serving.api;
    if (!cell) return cellUnavailableResponse();
    return handleOrpc(c, cell.apiHandler, "/api", cell.effectContext);
  });
  app.all("/api/*", (c: Context<HonoEnv>) => {
    const cell = serving.api;
    if (!cell) return cellUnavailableResponse();
    return handleOrpc(c, cell.apiHandler, "/api", cell.effectContext);
  });

  return serving;
}
