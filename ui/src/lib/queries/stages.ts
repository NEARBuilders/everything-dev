import { queryOptions } from "@tanstack/react-query";
import type { ApiClient } from "@/app";

const STAGE_STALE_TIME = 10 * 1000;
const NODES_STALE_TIME = 30 * 1000;

export const stageQueryKeys = {
  all: ["stages"] as const,
  list: ["stages", "list"] as const,
  status: (stage: string) => ["stages", "status", stage] as const,
};

export function stagesListQueryOptions(apiClient: ApiClient) {
  return queryOptions({
    queryKey: stageQueryKeys.list,
    queryFn: () => apiClient.hosting.stages.list(),
    staleTime: STAGE_STALE_TIME,
  });
}

export const nodeQueryKeys = {
  all: ["nodes"] as const,
  byZone: (zone: string) => ["nodes", "zone", zone] as const,
};

export function stageStatusQueryOptions(apiClient: ApiClient, stage: string) {
  return queryOptions({
    queryKey: stageQueryKeys.status(stage),
    queryFn: () => apiClient.hosting.stages.status({ stage }),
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
