import process from "node:process";
import type { TenantBinding } from "./binding-resolver";

export interface SiloRoutingDirective {
  readonly mode: "replay" | "redirect";
  readonly app: string | undefined;
  readonly url: string | undefined;
}

export interface ResolvedSiloRouting {
  readonly siloRouting?: SiloRoutingDirective | undefined;
}

type SiloRoutingMode = "replay" | "redirect" | "auto";

export function siloRoutingMode(): "replay" | "redirect" {
  const configured = (process.env.BOS_SILO_ROUTING as SiloRoutingMode | undefined)?.toLowerCase();
  if (configured === "replay" || configured === "redirect") return configured;
  return process.env.FLY_APP_NAME || process.env.FLY_MACHINE_ID ? "replay" : "redirect";
}

export function siloDirectiveFromBinding(
  binding: TenantBinding,
  mode: "replay" | "redirect" = siloRoutingMode(),
): SiloRoutingDirective {
  return {
    mode,
    app: binding.siloApp ?? undefined,
    url: binding.siloUrl ?? undefined,
  };
}

/**
 * The response that hands the request to the silo, or null when the request is
 * the shared host's to serve. The host never proxies request bodies (the
 * #1010 amendment): on Fly the handoff is substrate-level replay
 * (`fly-replay: app=…`, edge-terminated TLS, original Host preserved); off
 * substrate it is a 302 to the silo's public URL.
 */
export function siloRoutingResponse(
  resolved: ResolvedSiloRouting,
  request: Request,
): Response | null {
  const directive = resolved.siloRouting;
  if (!directive) return null;

  if (directive.mode === "replay" && directive.app) {
    return new Response(null, {
      status: 200,
      headers: { "fly-replay": `app=${directive.app}` },
    });
  }

  const target = directive.url;
  if (!target) return null;
  const incoming = new URL(request.url);
  const targetUrl = new URL(target);
  targetUrl.pathname = incoming.pathname;
  targetUrl.search = incoming.search;
  return new Response(null, {
    status: 302,
    headers: { location: targetUrl.toString() },
  });
}
