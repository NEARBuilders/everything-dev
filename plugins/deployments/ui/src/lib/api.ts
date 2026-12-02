import type { ContractRouterClient } from "@orpc/contract";
import { type ClientServiceConfig, createApiClient } from "everything-dev/ui/api";
import type { contract as apiContract } from "../../../../../api/src/contract";

export type ApiClient = ContractRouterClient<typeof apiContract>;

export function resolveClientConfig(runtimeConfig?: {
  hostUrl?: string;
  rpcBase?: string;
}): ClientServiceConfig {
  return {
    hostUrl:
      runtimeConfig?.hostUrl ?? (typeof window !== "undefined" ? window.location.origin : ""),
    rpcBase: (runtimeConfig?.rpcBase ?? "/api/rpc") as "/api/rpc",
  };
}

export type DeploymentsClientContext = {
  apiClient?: unknown;
  runtimeConfig?: { hostUrl?: string; rpcBase?: string };
};

export function resolveApiClient(context: DeploymentsClientContext): ApiClient {
  if (context.apiClient) return context.apiClient as ApiClient;
  return createApiClient<typeof apiContract>(resolveClientConfig(context.runtimeConfig));
}
