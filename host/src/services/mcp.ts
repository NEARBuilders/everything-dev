import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { SmartCoercionHandlerPlugin } from "@orpc/json-schema";
import { McpRegistrar } from "@orpc/mcp";
import { ZodToJsonSchemaConverter } from "@orpc/zod";
import type { Context, Hono } from "hono";
import type { AuthPluginContext, HonoEnv } from "../lib/auth";
import { logger } from "../utils/logger";
import { buildPluginContext } from "./auth";
import type { RuntimeConfig } from "./config";

export function isMcpRequestAuthorized(context: AuthPluginContext): boolean {
  return context.isAuthenticated === true;
}

const mcpAuthContexts = new WeakMap<Request, AuthPluginContext>();

let mcpHandlerClose: (() => Promise<void>) | null = null;

let mcpDescriptorConfig: RuntimeConfig | null = null;

export function buildMcpDescriptor(origin: string): Record<string, unknown> | null {
  const config = mcpDescriptorConfig;
  if (!config) return null;
  return {
    name: `${config.title ?? config.account} MCP`,
    endpoint: `${origin}/api/mcp`,
    transport: "streamable-http",
    auth: {
      type: "api-key",
      header: "x-api-key",
      login: "bos login",
      description:
        "Pass an API key via the x-api-key header. Create one at /settings/api-keys after signing in with your NEAR wallet, or run `bos login` to mint one from a machine with a browser.",
    },
    docs: `${origin}/api`,
    spec: `${origin}/api/spec.json`,
  };
}

export function closeMcpServer(): Promise<void> {
  mcpDescriptorConfig = null;
  return mcpHandlerClose?.() ?? Promise.resolve();
}

export async function mountMcpRoute(
  app: Hono<HonoEnv>,
  options: {
    config: RuntimeConfig;
    /** Live accessors: tool calls dispatch through the serving generation's
     * router and effect context (#1032, #1141). */
    getApiRouter: () => unknown;
    getEffectContext: () => unknown;
  },
) {
  const { config, getApiRouter, getEffectContext } = options;

  // KEEP: one registrar per router generation — the dev adopt swaps the
  // serving router and MCP tool calls must follow it like /api/rpc (#1141).
  const registrars = new WeakMap<object, McpRegistrar<any>>();
  const registrarFor = (router: unknown): McpRegistrar<any> => {
    const cached = registrars.get(router as object);
    if (cached) return cached;
    const converters = [new ZodToJsonSchemaConverter()];
    const registrar = new McpRegistrar(router as any, {
      converters,
      plugins: [new SmartCoercionHandlerPlugin({ converters })],
    });
    registrars.set(router as object, registrar);
    return registrar;
  };

  const handler = createMcpHandler(async (mcpCtx) => {
    const server = new McpServer({
      name: `${config.title ?? config.account} MCP`,
      version: "1.0.0",
    });
    // KEEP: the SDK gives this callback no caller context — auth rides a
    // WeakMap keyed on the exact Request, and `mcpCtx.requestInfo` must be
    // that same instance passed to handler.fetch below (wire tests pin it).
    const authContext = mcpCtx.requestInfo ? mcpAuthContexts.get(mcpCtx.requestInfo) : undefined;
    if (!authContext) {
      throw new Error("Internal error: no auth context for MCP request");
    }
    await registrarFor(getApiRouter()).register(server, {
      context: { ...authContext, "effect/context": getEffectContext() },
    });
    return server;
  });
  mcpHandlerClose = () => handler.close();
  mcpDescriptorConfig = config;

  app.all("/api/mcp", async (c: Context<HonoEnv>) => {
    const context = buildPluginContext(c);

    if (!isMcpRequestAuthorized(context)) {
      logger.warn(`[MCP] Rejected unauthenticated ${c.req.method} /api/mcp`);
      return c.json(
        {
          error: "Authentication required. Pass an API key (x-api-key header) or sign in.",
        },
        401,
        { "WWW-Authenticate": 'Bearer realm="mcp"' },
      );
    }

    mcpAuthContexts.set(c.req.raw, context);

    let parsedBody: unknown;
    if (c.req.method === "POST") {
      try {
        const clone = c.req.raw.clone();
        parsedBody = await clone.json();
      } catch {
        // KEEP: invalid JSON — the MCP transport reports the parse error.
      }
    }

    return handler.fetch(c.req.raw, { parsedBody });
  });
}
