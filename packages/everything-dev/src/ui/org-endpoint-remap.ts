import type { BetterFetchPlugin } from "@better-fetch/fetch";

const REMAPPED_PATHS = [
  { authPath: "/organization/list-members", restPath: "/v1/auth/members" },
  { authPath: "/organization/list-organizations", restPath: "/v1/auth/organizations" },
] as const;

const BETTER_AUTH_BASE_PATH = "/api/auth";

function remapUrl(rawUrl: string): URL | null {
  const url = new URL(rawUrl);
  for (const { authPath, restPath } of REMAPPED_PATHS) {
    const authFullPath = `${BETTER_AUTH_BASE_PATH}${authPath}`;
    if (!url.pathname.endsWith(authFullPath)) continue;
    url.pathname = `${url.pathname.slice(0, url.pathname.length - authFullPath.length)}/api${restPath}`;
    return url;
  }
  return null;
}

function parseBodyObject(body: unknown): Record<string, unknown> | null {
  if (typeof body !== "string") return null;
  try {
    const parsed = JSON.parse(body);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function orgEndpointRemapPlugin(): BetterFetchPlugin {
  return {
    id: "org-endpoint-remap",
    name: "org-endpoint-remap",
    hooks: {
      onRequest: (context) => {
        const rawUrl = typeof context.url === "string" ? context.url : context.url.href;
        const remapped = remapUrl(rawUrl);
        if (!remapped) return;

        const body = parseBodyObject(context.body) ?? context.body;
        if (context.method !== "GET" && typeof body === "object" && body !== null) {
          for (const [key, value] of Object.entries(body)) {
            if (value !== undefined) remapped.searchParams.set(key, String(value));
          }
          context.method = "GET";
          context.body = null;
        }

        context.url = remapped.toString();
      },
    },
  };
}
