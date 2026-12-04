import * as AI from "@alchemy.run/ai";
import { McpClient, McpProtocol } from "effect/ai";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";

/**
 * The platform stand-in: named once, reached through the same Effect AI
 * McpClient Layer a real runtime's `/api/mcp` would use. The URL points at
 * the in-prototype MCP server (`mcp-server.ts`); leg 2 points the same
 * declaration at a real `bos dev` runtime.
 */
export class Platform extends AI.McpServer<Platform>()("platform") {}

export const platformMcpClient = (url: string, apiKey?: string) =>
  McpClient.layerHttp({
    name: "everything-dev-proto",
    version: "0.0.0",
    protocol: McpProtocol.v2025_11_25,
    url,
    headers: apiKey ? { "x-api-key": apiKey } : undefined,
  }).pipe(Layer.provide(FetchHttpClient.layer));

export const PlatformLive = (url: string, apiKey?: string) => Platform.layer(platformMcpClient(url, apiKey));
