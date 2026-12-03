import type { ContractRouterClient } from "@orpc/contract";
import type { ClientServiceConfig } from "everything-dev/ui/api";
import { createPluginApiClient } from "everything-dev/ui/api";
import type { contract } from "../../../src/contract";

export type AgentLoopApiClient = ContractRouterClient<typeof contract>;

export function createAgentLoopApiClient(config: ClientServiceConfig): AgentLoopApiClient {
  return createPluginApiClient<typeof contract>("agent-loop", config);
}
