import type { BetterFetchPlugin } from "@better-fetch/fetch";

const REMAPPED_PATHS = [
  { authPath: "/organization/list-members", restPath: "/v1/auth/members" },
  { authPath: "/organization/list-organizations", restPath: "/v1/auth/organizations" },
] as const;

const BETTER_AUTH_BASE_PATH = "/api/auth";

function remapUrl(rawUrl: string): URL | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  for (const { authPath, restPath } of REMAPPED_PATHS) {
    const authFullPath = `${BETTER_AUTH_BASE_PATH}${authPath}`;
    if (!url.pathname.endsWith(authFullPath)) continue;
    url.pathname = `${url.pathname.slice(0, url.pathname.length - authFullPath.length)}/api${restPath}`;
    return url;
  }
  return null;
}

function parseBodyObject(body: unknown): Record<string, unknown> {
  let candidate: unknown = body;
  if (typeof body === "string") {
    try {
      candidate = JSON.parse(body);
    } catch {
      candidate = body;
    }
  }
  if (typeof candidate === "object" && candidate !== null && !Array.isArray(candidate)) {
    return candidate as Record<string, unknown>;
  }
  throw new Error(`org-endpoint-remap: request body must be an args object, got ${typeof body}`);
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

        if (context.method !== "GET") {
          const args = parseBodyObject(context.body);
          for (const [key, value] of Object.entries(args)) {
            if (value === undefined) continue;
            if (
              typeof value !== "string" &&
              typeof value !== "number" &&
              typeof value !== "boolean"
            ) {
              throw new Error(
                `org-endpoint-remap: argument "${key}" must be a string, number, or boolean to fold into the query`,
              );
            }
            remapped.searchParams.set(key, String(value));
          }
          context.method = "GET";
          context.body = null;
        }

        context.url = remapped.toString();
      },
    },
  };
}
