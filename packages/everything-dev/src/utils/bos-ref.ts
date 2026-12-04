import { resolveExtendsRef } from "../services/resolution/merge";

export function getExtendsRef(config: Record<string, unknown>): string | undefined {
  if (typeof config.extends === "string") {
    return config.extends;
  }

  if (config.extends && typeof config.extends === "object") {
    return resolveExtendsRef(config.extends as Record<string, string>, "production");
  }

  return undefined;
}

import { parseRuntimeRef } from "../services/registry/keys";

export function parseBosRef(ref: string): { account: string; gateway: string } | null {
  try {
    const { accountId, gatewayId } = parseRuntimeRef(ref as `bos://${string}`);
    return { account: accountId, gateway: gatewayId };
  } catch {
    return null;
  }
}
