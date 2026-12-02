import process from "node:process";
import type { TenantBinding } from "./binding-resolver";

export interface StageRoutingDirective {
  readonly mode: "replay" | "redirect";
  readonly app: string | undefined;
  readonly url: string | undefined;
}

export interface ResolvedStageRouting {
  readonly stageRouting?: StageRoutingDirective | undefined;
}

type StageRoutingMode = "replay" | "redirect" | "auto";

export function stageRoutingMode(): "replay" | "redirect" {
  const configured = (process.env.BOS_STAGE_ROUTING as StageRoutingMode | undefined)?.toLowerCase();
  if (configured === "replay" || configured === "redirect") return configured;
  return process.env.FLY_APP_NAME || process.env.FLY_MACHINE_ID ? "replay" : "redirect";
}

export function stageDirectiveFromBinding(
  binding: TenantBinding,
  mode: "replay" | "redirect" = stageRoutingMode(),
): StageRoutingDirective {
  return {
    mode,
    app: binding.hostingApp ?? undefined,
    url: binding.hostingUrl ?? undefined,
  };
}

export function stageRoutingResponse(
  resolved: ResolvedStageRouting,
  request: Request,
): Response | null {
  const directive = resolved.stageRouting;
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
