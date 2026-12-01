import { REMOTE_ROUTES, RUNTIME_SOURCES } from "@/lib/runtime-map.gen";

export interface RouteOwnership {
  owner: string;
  mount: string;
  path: string;
}

const segmentMatches = (routeSegment: string, pathSegment: string): boolean =>
  routeSegment === pathSegment || routeSegment.startsWith("$");

export function matchRouteOwner(pathname: string): RouteOwnership | null {
  const segments = pathname.split("/").filter(Boolean);
  let literal: RouteOwnership | null = null;
  let parameterized: RouteOwnership | null = null;
  for (const route of REMOTE_ROUTES) {
    const routeSegments = route.path.split("/").filter(Boolean);
    if (routeSegments.length !== segments.length) continue;
    if (!routeSegments.every((segment, index) => segmentMatches(segment, segments[index]!))) {
      continue;
    }
    const ownership = { owner: route.owner, mount: route.mount, path: route.path };
    if (routeSegments.every((segment) => !segment.startsWith("$"))) literal ??= ownership;
    else parameterized ??= ownership;
  }
  return literal ?? parameterized;
}

export const shortDigest = (digest: string): string => `${digest.slice(0, 12)}…`;

export const remoteSources = () => RUNTIME_SOURCES.filter((source) => source.source === "remote");

export const routesByOwner = (): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const route of REMOTE_ROUTES) {
    counts.set(route.owner, (counts.get(route.owner) ?? 0) + 1);
  }
  return counts;
};
