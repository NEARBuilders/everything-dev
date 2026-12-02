import { useApiClient as useFrameworkApiClient } from "everything-dev/ui/api";
import { getRuntimeConfig } from "everything-dev/ui/runtime";
import type { contract as apiContract } from "../../../../../api/src/contract";

export const useApiClient = useFrameworkApiClient<typeof apiContract>;

interface RuntimeConfigLike {
  account?: string | undefined;
  runtime?: { gatewayId?: string | undefined; title?: string | null | undefined } | undefined;
}

export function getAccount(config?: RuntimeConfigLike): string {
  if (config) return config.account ?? "every.near";
  if (typeof window === "undefined") return "every.near";
  try {
    return getRuntimeConfig().account ?? "every.near";
  } catch {
    return "every.near";
  }
}

export function getGatewayId(config?: RuntimeConfigLike): string | null {
  if (config) return config.runtime?.gatewayId ?? null;
  if (typeof window === "undefined") return null;
  try {
    return getRuntimeConfig().runtime?.gatewayId ?? null;
  } catch {
    return null;
  }
}

function fallbackAppName(): string {
  if (typeof window === "undefined") return "everything.dev";
  try {
    const runtime = getRuntimeConfig();
    return runtime.runtime?.title ?? runtime.account ?? "everything.dev";
  } catch {
    return "everything.dev";
  }
}

export function pageTitle(label: string, config?: RuntimeConfigLike): string {
  const appName = config?.runtime?.title ?? config?.account ?? fallbackAppName();
  return label ? `${label} · ${appName}` : appName;
}
