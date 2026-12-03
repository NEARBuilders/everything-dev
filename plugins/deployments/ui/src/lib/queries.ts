import { queryOptions } from "@tanstack/react-query";
import type { AuthClient } from "everything-dev/ui/auth";
import type { ApiClient } from "./api";

const DEPLOYS_STALE_TIME = 30 * 1000;
const STAGE_STALE_TIME = 10 * 1000;
const NODES_STALE_TIME = 30 * 1000;
const SECRETS_STALE_TIME = 15 * 1000;
const CUSTODY_BALANCE_STALE_TIME = 15 * 1000;

export const deployQueryKeys = {
  all: ["deploys"] as const,
  byNamespace: (account: string, gateway: string) => ["deploys", account, gateway] as const,
};

export const custodyQueryKeys = {
  all: ["custody"] as const,
  balance: (network?: string) => ["custody", "balance", network ?? "default"] as const,
};

export const stageQueryKeys = {
  all: ["stages"] as const,
  list: ["stages", "list"] as const,
  status: (stage: string) => ["stages", "status", stage] as const,
};

export const nodeQueryKeys = {
  all: ["nodes"] as const,
  byZone: (zone: string) => ["nodes", "zone", zone] as const,
  byTenant: (tenantAccountId: string) => ["nodes", "tenant", tenantAccountId] as const,
};

export const secretQueryKeys = {
  all: ["secrets"] as const,
  byNamespace: (account: string, gateway: string) => ["secrets", account, gateway] as const,
};

export function deploysQueryOptions(apiClient: ApiClient, account: string, gateway: string) {
  return queryOptions({
    queryKey: deployQueryKeys.byNamespace(account, gateway),
    queryFn: () => apiClient.hosting.listDeploys({ account, gateway, limit: 50 }),
    staleTime: DEPLOYS_STALE_TIME,
  });
}

export function stageStatusQueryOptions(apiClient: ApiClient, stage: string) {
  return queryOptions({
    queryKey: stageQueryKeys.status(stage),
    queryFn: () => apiClient.hosting.stages.status({ stage }),
    staleTime: STAGE_STALE_TIME,
  });
}

export function stagesListQueryOptions(apiClient: ApiClient) {
  return queryOptions({
    queryKey: stageQueryKeys.list,
    queryFn: () => apiClient.hosting.stages.list(),
    staleTime: STAGE_STALE_TIME,
  });
}

export function nodesListQueryOptions(apiClient: ApiClient, zone: string) {
  return queryOptions({
    queryKey: nodeQueryKeys.byZone(zone),
    queryFn: () => apiClient.nodes.list({ zone }),
    staleTime: NODES_STALE_TIME,
  });
}

export function yourDomainsQueryOptions(apiClient: ApiClient, tenantAccountId: string) {
  return queryOptions({
    queryKey: nodeQueryKeys.byTenant(tenantAccountId),
    queryFn: () => apiClient.nodes.list({ tenantAccountId }),
    staleTime: NODES_STALE_TIME,
  });
}

export function secretsListQueryOptions(
  apiClient: ApiClient,
  account: string,
  gateway: string,
  declared: string[] | undefined,
) {
  return queryOptions({
    queryKey: secretQueryKeys.byNamespace(account, gateway),
    queryFn: () =>
      apiClient.secrets.list({
        account,
        gateway,
        ...(declared && declared.length > 0 ? { declared } : {}),
      }),
    staleTime: SECRETS_STALE_TIME,
  });
}

export function custodyBalanceQueryOptions(auth: AuthClient, network?: "mainnet" | "testnet") {
  return queryOptions({
    queryKey: custodyQueryKeys.balance(network),
    queryFn: async () => {
      const { data, error } = await auth.custody.balance(network ? { network } : undefined);
      if (error) throw new Error(error.message ?? "The custody balance check failed");
      return data;
    },
    staleTime: CUSTODY_BALANCE_STALE_TIME,
  });
}
