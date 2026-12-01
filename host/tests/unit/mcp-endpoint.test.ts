import "@orpc/openapi/extensions/route";
import { os } from "@orpc/server";
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { HonoEnv } from "../../src/lib/auth";

const authContext = {
  isAuthenticated: true,
  authMethod: "apiKey",
  userId: "user-1",
};

vi.mock("../../src/services/auth", () => ({
  buildPluginContext: () => authContext,
}));

const { buildMcpDescriptor, mountMcpRoute } = await import("../../src/services/mcp");

function rpc(method: string, params?: unknown, id: number | string = 1, extraHeaders = {}) {
  return {
    method: "POST" as const,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...extraHeaders,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }),
  };
}

const modernEnvelope = {
  _meta: {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
  },
};

async function jsonRpcBody(res: Response) {
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("text/event-stream")) {
    const text = await res.text();
    const dataLines = text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    return JSON.parse(dataLines[dataLines.length - 1] ?? "{}");
  }
  return res.json();
}

describe("mountMcpRoute endpoint", () => {
  let app: Hono<HonoEnv>;
  let apiRouter: object;

  beforeEach(async () => {
    app = new Hono<HonoEnv>();
    apiRouter = {
      echo: os
        .route({ method: "POST", path: "/echo", operationId: "echo" })
        .input(z.object({ message: z.string() }))
        .handler(async ({ input }) => ({ echoed: input.message })),
      submitEvent: os
        .route({ method: "POST", path: "/events", operationId: "submitEvent" })
        .input(z.object({ name: z.string(), payload: z.json() }))
        .handler(async ({ input }) => ({ accepted: input.name, payload: input.payload })),
    };
    await mountMcpRoute(app, {
      getApiRouter: () => apiRouter,
      config: { title: "Test MCP" } as never,
      getEffectContext: () => ({}),
    });
  });

  it("advertises the descriptor once mounted", async () => {
    const descriptor = buildMcpDescriptor("https://host.example");
    expect(descriptor?.endpoint).toBe("https://host.example/api/mcp");
    expect((descriptor?.auth as { header: string }).header).toBe("x-api-key");
  });

  it("lists schema-derived tools over the wire", async () => {
    const res = await app.request("/api/mcp", rpc("tools/list"));
    expect(res.status).toBe(200);
    const body = await jsonRpcBody(res);
    const tools = body.result.tools as Array<{ name: string; inputSchema: unknown }>;
    expect(tools.map((tool) => tool.name)).toContain("echo");
    const echo = tools.find((tool) => tool.name === "echo");
    expect(JSON.stringify(echo?.inputSchema)).not.toContain("#/components/");
    expect(echo?.inputSchema).toMatchObject({ type: "object", required: ["message"] });
  });

  it("executes a legacy tool call and returns structured content", async () => {
    const res = await app.request(
      "/api/mcp",
      rpc("tools/call", { name: "echo", arguments: { message: "hello" } }),
    );
    expect(res.status).toBe(200);
    const body = await jsonRpcBody(res);
    expect(body.result.isError).toBeUndefined();
    expect(body.result.structuredContent).toEqual({ echoed: "hello" });
    expect(body.result.content[0].type).toBe("text");
  });

  it("returns a model-readable tool error for invalid arguments", async () => {
    const res = await app.request("/api/mcp", rpc("tools/call", { name: "echo", arguments: {} }));
    const body = await jsonRpcBody(res);
    expect(body.result.isError).toBe(true);
    expect(JSON.parse(body.result.content[0].text).message).toBe("Input validation failed");
  });

  it("serves the same surface through the modern per-request envelope", async () => {
    const res = await app.request(
      "/api/mcp",
      rpc("tools/call", { name: "echo", arguments: { message: "hi" }, ...modernEnvelope }, 1, {
        "mcp-method": "tools/call",
        "mcp-name": "echo",
      }),
    );
    expect(res.status).toBe(200);
    const body = await jsonRpcBody(res);
    expect(body.result.structuredContent).toEqual({ echoed: "hi" });
  });

  it("registers a recursive body schema self-contained and executes it (#670)", async () => {
    const res = await app.request("/api/mcp", rpc("tools/list"));
    expect(res.status).toBe(200);
    const body = await jsonRpcBody(res);
    const tools = body.result.tools as Array<{ name: string; inputSchema: unknown }>;
    const submitEvent = tools.find((tool) => tool.name === "submitEvent");
    expect(submitEvent).toBeDefined();
    const advertised = JSON.stringify(submitEvent?.inputSchema);
    expect(advertised).not.toContain("#/components/");

    const call = await app.request(
      "/api/mcp",
      rpc("tools/call", {
        name: "submitEvent",
        arguments: { name: "a", payload: { nested: [1, { deep: null }] } },
      }),
    );
    expect(call.status).toBe(200);
    const result = await jsonRpcBody(call);
    expect(result.result.structuredContent).toEqual({
      accepted: "a",
      payload: { nested: [1, { deep: null }] },
    });
  });

  it("follows a router swap — the dev adopt's next generation serves (#1141)", async () => {
    const before = await jsonRpcBody(await app.request("/api/mcp", rpc("tools/list")));
    expect((before.result.tools as Array<{ name: string }>).map((tool) => tool.name)).toContain(
      "echo",
    );

    apiRouter = {
      ping: os
        .route({ method: "POST", path: "/ping", operationId: "ping" })
        .input(z.object({ nonce: z.string() }))
        .handler(async ({ input }) => ({ pong: input.nonce })),
    };

    const after = await jsonRpcBody(await app.request("/api/mcp", rpc("tools/list")));
    const names = (after.result.tools as Array<{ name: string }>).map((tool) => tool.name);
    expect(names).toContain("ping");
    expect(names).not.toContain("echo");

    const call = await app.request(
      "/api/mcp",
      rpc("tools/call", { name: "ping", arguments: { nonce: "n1" } }),
    );
    expect(call.status).toBe(200);
    const result = await jsonRpcBody(call);
    expect(result.result.structuredContent).toEqual({ pong: "n1" });
  });
});
