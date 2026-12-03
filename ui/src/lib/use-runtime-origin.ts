import { useClientValue } from "@/hooks";
import { type RuntimeOriginSource, runtimeOrigin } from "@/lib/agent-handoff";

export function useRuntimeOrigin(runtimeConfig?: RuntimeOriginSource | null): string {
  const configured = runtimeConfig?.hostUrl ?? null;
  const clientOrigin = useClientValue(() => runtimeOrigin(runtimeConfig), "");
  return configured ? configured.replace(/\/+$/, "") : clientOrigin;
}
