import { queryOptions } from "@tanstack/react-query";
import type { ApiClient } from "@/app";

const STAGE_STALE_TIME = 10 * 1000;

export const stageQueryKeys = {
  all: ["stages"] as const,
  status: (stage: string) => ["stages", "status", stage] as const,
};

export function stageStatusQueryOptions(apiClient: ApiClient, stage: string) {
  return queryOptions({
    queryKey: stageQueryKeys.status(stage),
    queryFn: () => apiClient.hosting.stages.status({ stage }),
    staleTime: STAGE_STALE_TIME,
  });
}
