import "@orpc/openapi/extensions/route";
import { McpServer } from "@modelcontextprotocol/server";
import { SmartCoercionHandlerPlugin } from "@orpc/json-schema";
import { McpRegistrar } from "@orpc/mcp";
import { os } from "@orpc/server";
import { ZodToJsonSchemaConverter } from "@orpc/zod";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const converters = [new ZodToJsonSchemaConverter()];

async function registerRouter(router: Record<string, any>, context: Record<string, unknown> = {}) {
  const registrar = new McpRegistrar(router as any, {
    converters,
    plugins: [new SmartCoercionHandlerPlugin({ converters })],
  });
  const server = new McpServer({ name: "test", version: "1.0.0" });
  const registered = await registrar.register(server, { context });
  return registered.tools as Record<
    string,
    { handler: (args: any, ctx: any) => Promise<any>; inputSchema: any }
  >;
}

function advertisedJsonSchema(tool: { inputSchema: any }): Record<string, unknown> {
  return tool.inputSchema["~standard"].jsonSchema.input();
}

const noRequestContext = { mcpReq: {} };

describe("McpRegistrar tool schemas", () => {
  it("derives a self-contained schema for a recursive body and executes the tool", async () => {
    const tools = await registerRouter({
      submit: os
        .route({ method: "POST", path: "/events", operationId: "submitEvent" })
        .input(z.object({ name: z.string(), payload: z.json() }))
        .handler(async ({ input }) => ({ accepted: input.name, payload: input.payload })),
    });

    const tool = tools.submitEvent;
    expect(tool).toBeDefined();

    const jsonSchema = advertisedJsonSchema(tool);
    expect(JSON.stringify(jsonSchema)).not.toContain("#/components/");

    const result = await tool.handler(
      { name: "a", payload: { nested: [1, { deep: null }] } },
      noRequestContext,
    );
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent).toEqual({
      accepted: "a",
      payload: { nested: [1, { deep: null }] },
    });
    expect(result.content[0].type).toBe("text");
  });

  it("returns a model-readable tool error for invalid input", async () => {
    const tools = await registerRouter({
      submit: os
        .route({ method: "POST", path: "/events" })
        .input(z.object({ name: z.string() }))
        .handler(async ({ input }) => input),
    });

    const result = await tools.submit.handler({ payload: {} }, noRequestContext);
    expect(result.isError).toBe(true);
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.defined).toBe(false);
    expect(parsed.message).toBe("Input validation failed");
    expect(parsed.data.issues[0].path).toEqual(["name"]);
  });

  it("keeps ref-free inputs free of $defs", async () => {
    const tools = await registerRouter({
      submit: os
        .route({ method: "POST", path: "/items" })
        .input(z.object({ name: z.string() }))
        .handler(async ({ input }) => input),
    });

    expect(advertisedJsonSchema(tools.submit)).toEqual({
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    });
  });
});
