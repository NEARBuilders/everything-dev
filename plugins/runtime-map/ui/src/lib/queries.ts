import { queryOptions } from "@tanstack/react-query";
import type { HealthPayload, VersionPayload } from "everything-dev/ui/inspect";

const POLL_MS = 5000;

export function runtimeVersionQueryOptions(hostUrl: string) {
  return queryOptions({
    queryKey: ["runtime-map", "version", hostUrl],
    queryFn: async (): Promise<VersionPayload> => {
      const res = await fetch(`${hostUrl}/.well-known/version`);
      if (!res.ok) throw new Error(`/.well-known/version failed: ${res.status}`);
      return (await res.json()) as VersionPayload;
    },
    refetchInterval: POLL_MS,
  });
}

export function runtimeHealthQueryOptions(hostUrl: string) {
  return queryOptions({
    queryKey: ["runtime-map", "health", hostUrl],
    queryFn: async (): Promise<HealthPayload> => {
      const res = await fetch(`${hostUrl}/health`);
      if (!res.ok) throw new Error(`/health failed: ${res.status}`);
      return (await res.json()) as HealthPayload;
    },
    refetchInterval: POLL_MS,
  });
}
