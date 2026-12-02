import "./test-env";
import { createServer } from "node:http";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { ContractRouterClient } from "@orpc/contract";
import { RPCHandler } from "@orpc/server/node";
import { createPluginRuntime } from "every-plugin";
import type { contract } from "@/contract";
import Plugin from "@/index";
import bosDevConfig from "../bos.dev";

const TEST_PLUGIN_ID = bosDevConfig.pluginId;
const TEST_CONFIG = bosDevConfig.config;

const TEST_REGISTRY = {
  [TEST_PLUGIN_ID]: {
    module: Plugin,
    description: "API integration test runtime",
  },
} as const;

export const runtime = createPluginRuntime({
  registry: TEST_REGISTRY,
  secrets: {},
});

let server: ReturnType<typeof createServer> | null = null;
let baseUrl = "";
let port = 0;
let lastEffectContext: unknown = null;

export async function getPluginClient(
  context?: Record<string, unknown>,
  plugins?: Record<string, () => unknown>,
) {
  if (!server) {
    const testConfig = {
      ...TEST_CONFIG,
      secrets: {
        ...TEST_CONFIG.secrets,
        ...(process.env.API_DATABASE_URL ? { API_DATABASE_URL: process.env.API_DATABASE_URL } : {}),
      },
    };
    const { router, initialized } = await runtime.usePlugin(TEST_PLUGIN_ID, testConfig, plugins);
    const rpcHandler = new RPCHandler(router);
    const effectContext = initialized.effectContext;
    lastEffectContext = effectContext;

    server = createServer(async (req, res) => {
      const url = new URL(req.url!, baseUrl);

      if (url.pathname.startsWith("/rpc")) {
        // Initialize empty context for each request to prevent closure capture
        let requestContext = {};

        // Allow overriding context via headers for flexibility
        if (req.headers["x-test-context"]) {
          requestContext = JSON.parse(req.headers["x-test-context"] as string);
        }

        const result = await rpcHandler.handle(req, res, {
          prefix: "/rpc",
          context: { ...requestContext, "effect/context": effectContext },
        });
        if (result.matched) return;
      }

      res.statusCode = 404;
      res.end("Route not found");
    });

    const assignedPort = await new Promise<number>((resolve, reject) => {
      server?.listen(0, "127.0.0.1", () => {
        const address = server?.address();
        if (address && typeof address !== "string") {
          resolve(address.port);
          return;
        }
        server?.close();
        reject(new Error("Failed to allocate test port"));
      });
      server?.on("error", reject);
    });
    port = assignedPort;
    baseUrl = `http://localhost:${port}`;
  }

  const link = new RPCLink({
    origin: baseUrl,
    url: "/rpc",
    fetch: globalThis.fetch,
    headers: context
      ? {
          "x-test-context": JSON.stringify(context),
        }
      : {},
  });

  const client: ContractRouterClient<typeof contract> = createORPCClient(link);
  return client;
}

/** The plugin's Effect context (DatabaseTag & co.), captured when the test server boots. */
export function getTestEffectContext(): unknown {
  return lastEffectContext;
}

export function authedContext(userId = "user-1", userRole?: string): Record<string, unknown> {
  const user: Record<string, unknown> = {
    id: userId,
    email: `${userId}@example.com`,
    name: "Test User",
  };
  if (userRole) user.role = userRole;
  return { userId, user };
}

export function orgContext(
  userId = "user-1",
  activeOrganizationId = "org-1",
  role = "owner",
  userRole?: string,
  primaryAccountId?: string,
): Record<string, unknown> {
  const context: Record<string, unknown> = {
    ...authedContext(userId, userRole),
    organization: {
      activeOrganizationId,
      organization: {
        id: activeOrganizationId,
        slug: activeOrganizationId,
        metadata: null,
      },
      member: {
        id: "member-1",
        role,
      },
    },
  };
  if (primaryAccountId) {
    context.near = { primaryAccountId };
  }
  return context;
}

export async function teardown() {
  if (server) {
    await new Promise<void>((resolve) => {
      server?.close(() => resolve());
    });
    server = null;
  }
  await runtime.shutdown();
}

export function daoContext(
  userId: string,
  activeOrganizationId: string,
  primaryAccountId: string,
  organizationRole: "owner" | "admin" | "member" = "owner",
): Record<string, unknown> {
  return orgContext(userId, activeOrganizationId, organizationRole, "admin", primaryAccountId);
}

export function getTestRpcUrl() {
  return baseUrl;
}
