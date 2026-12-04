export interface RuntimeOriginSource {
  hostUrl?: string | null;
}

export function runtimeOrigin(runtimeConfig?: RuntimeOriginSource | null): string {
  const hostUrl = runtimeConfig?.hostUrl;
  if (hostUrl) return hostUrl.replace(/\/+$/, "");
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}

export function agentConnectorPrompt(origin: string): string {
  return [
    `Read ${origin}/llms.txt and connect to ${origin}/api/mcp.`,
    "Help me inspect, customize, and build on this runtime.",
    "Use bos login when needed; ask before publishing or spending.",
  ].join("\n");
}

export type CustomizeTask = "change-page" | "swap-capability" | "tenant-variant";

const SAFETY_LINE = "Use bos login when needed; ask before publishing or spending.";

export function customizeTaskPrompt(task: CustomizeTask, origin: string): string {
  switch (task) {
    case "change-page":
      return [
        `Read ${origin}/llms.txt and ${origin}/skills/everything-dev/ui-integration/SKILL.md.`,
        "Help me replace this page's UI in a child runtime while inheriting the rest of the platform.",
        SAFETY_LINE,
      ].join("\n");
    case "swap-capability":
      return [
        `Read ${origin}/llms.txt and ${origin}/skills/everything-dev/plugin-development/SKILL.md.`,
        "Help me replace one composed capability in a child runtime without forking the platform.",
        SAFETY_LINE,
      ].join("\n");
    case "tenant-variant":
      return [
        `Read ${origin}/llms.txt and ${origin}/api/docs/book/12-tenancy-and-direction.`,
        "Help me design a tenant-specific UI variant while keeping the shared host core fixed.",
        SAFETY_LINE,
      ].join("\n");
  }
}
