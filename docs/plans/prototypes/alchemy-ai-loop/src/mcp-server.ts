import { McpProtocol, McpServer, Toolkit, Tool } from "effect/ai";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Schema from "effect/Schema";
import * as Layer from "effect/Layer";
import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";

/**
 * A stand-in for everything-dev's MCP surface (`POST /api/mcp`): the same
 * stack shape — an MCP server over Streamable HTTP — with two tools named
 * after platform verbs. Leg 2 points the client at the real runtime.
 */
const tools = Toolkit.make(
  Tool.make("runtime_status", {
    description: "Report the runtime's composition status.",
    success: Schema.Struct({ ui: Schema.Number, plugins: Schema.Number }),
  }),
  Tool.make("compose_declare", {
    description: "Declare the plugins a runtime composes.",
    parameters: Schema.Struct({ plugins: Schema.Array(Schema.String) }),
    success: Schema.Struct({ declared: Schema.Number, origin: Schema.String }),
  }),
);

const Registrations = McpServer.toolkit(tools).pipe(
  Layer.provide(
    tools.toLayer({
      runtime_status: () => Effect.succeed({ ui: 1, plugins: 0 }),
      compose_declare: ({ plugins }) =>
        Effect.succeed({ declared: plugins.length, origin: "declared" }),
    }),
  ),
);

export const serveMcpStub = (port: number) =>
  McpServer.layerHttp({
    name: "everything-dev-platform",
    version: "0.1.0",
    instructions: "Stand-in for the platform's MCP surface in the alchemy-ai-loop prototype.",
    path: "/mcp",
    protocols: [McpProtocol.v2025_11_25],
    registrations: Registrations,
  }).pipe(
    HttpRouter.serve,
    Layer.provide(NodeHttpServer.layer(() => createServer(), { port })),
  );
