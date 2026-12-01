import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useRouterState } from "@tanstack/react-router";
import type { ClientRuntimeConfig } from "@/app";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks";
import {
  DECLINED_CLAIMS,
  REMOTE_ROUTES,
  RUNTIME_BACKENDS,
  RUNTIME_CONTENT_SOURCES,
  RUNTIME_EXTENDS,
  RUNTIME_LOCKFILE,
  RUNTIME_MAP_ENV,
  RUNTIME_RELEASE,
  RUNTIME_SOURCES,
  UNRESOLVED_SOURCES,
} from "@/lib/runtime-map.gen";
import { matchRouteOwner, remoteSources, routesByOwner, shortDigest } from "./runtime-control-data";

interface RuntimeControlProps {
  runtimeConfig?: Partial<ClientRuntimeConfig>;
}

function RuntimeRow({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate font-mono text-xs" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <span className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
      {children}
    </span>
  );
}

function RuntimeSummary({ runtimeConfig }: RuntimeControlProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const ownership = matchRouteOwner(pathname);
  const routeCounts = routesByOwner();
  const repository = runtimeConfig?.repository;
  const servingDigest = runtimeConfig?.deploymentDigest ?? RUNTIME_LOCKFILE?.pointerDigest ?? null;
  const drifted = RUNTIME_LOCKFILE?.drift.length ?? 0;

  return (
    <div className="flex flex-col gap-4" data-testid="runtime-control-panel">
      <dl className="flex flex-col gap-2">
        <RuntimeRow
          label="Runtime"
          value={runtimeConfig?.runtime?.title ?? runtimeConfig?.account ?? "Unknown"}
        />
        <RuntimeRow label="Account" value={runtimeConfig?.account ?? "Unknown"} />
        {runtimeConfig?.runtime?.gatewayId && (
          <RuntimeRow label="Gateway" value={runtimeConfig.runtime.gatewayId} />
        )}
        {RUNTIME_EXTENDS && (
          <RuntimeRow label="Lineage" value={RUNTIME_EXTENDS} testId="runtime-control-lineage" />
        )}
        <RuntimeRow
          label="Release"
          value={RUNTIME_RELEASE ?? RUNTIME_MAP_ENV}
          testId="runtime-control-release"
        />
        {servingDigest && (
          <RuntimeRow
            label="Deploy"
            value={
              drifted > 0
                ? `${shortDigest(servingDigest)} · ${drifted} drifted`
                : shortDigest(servingDigest)
            }
            testId="runtime-control-deploy"
          />
        )}
        <RuntimeRow label="Path" value={pathname} testId="runtime-control-path" />
        <RuntimeRow
          label="Owner"
          value={
            ownership ? `${ownership.owner} (${ownership.mount}) — ${ownership.path}` : "core ui"
          }
          testId="runtime-control-owner"
        />
      </dl>

      <div className="flex flex-col gap-1.5">
        <SectionLabel>Composed sources</SectionLabel>
        <ul className="flex flex-col gap-1">
          {RUNTIME_SOURCES.map((source) => {
            const routes = source.kind === "core" ? null : (routeCounts.get(source.key) ?? 0);
            const suffix =
              source.source === "remote"
                ? `remote${source.digest ? ` · ${shortDigest(source.digest)}` : ""}`
                : "local";
            return (
              <li
                key={source.key}
                className="font-mono text-xs text-muted-foreground"
                data-testid="runtime-control-source"
              >
                {source.key} ({source.kind}) · {suffix}
                {routes ? ` · ${routes} ${routes === 1 ? "route" : "routes"}` : ""}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex flex-col gap-1.5">
        <SectionLabel>Backends</SectionLabel>
        <ul className="flex flex-col gap-1">
          {RUNTIME_BACKENDS.map((backend) => {
            const composed =
              backend.source === "remote"
                ? `${backend.pluginVersion ?? "unknown version"} · ${shortDigest(backend.contractSha256 ?? "")}`
                : "local";
            return (
              <li
                key={backend.key}
                className="font-mono text-xs text-muted-foreground"
                data-testid="runtime-control-backend"
              >
                {backend.key} ({backend.kind}) · {composed}
              </li>
            );
          })}
        </ul>
      </div>

      {RUNTIME_CONTENT_SOURCES.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <SectionLabel>Content sources</SectionLabel>
          <ul className="flex flex-col gap-1">
            {RUNTIME_CONTENT_SOURCES.map((content) => (
              <li key={content.name} className="font-mono text-xs text-muted-foreground">
                {content.name} → {content.mount} ({content.source})
              </li>
            ))}
          </ul>
        </div>
      )}

      {DECLINED_CLAIMS.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <SectionLabel>Declined claims</SectionLabel>
          <ul className="flex flex-col gap-1" data-testid="runtime-control-declined">
            {DECLINED_CLAIMS.map((claim) => (
              <li key={claim.id} className="font-mono text-xs text-muted-foreground">
                {claim.owner}/{claim.id} — {claim.cause} — {claim.detail}
              </li>
            ))}
          </ul>
        </div>
      )}

      {UNRESOLVED_SOURCES.length > 0 && (
        <div className="flex flex-col gap-1.5" data-testid="runtime-control-unresolved">
          <SectionLabel>Unresolved sources</SectionLabel>
          <ul className="flex flex-col gap-1">
            {UNRESOLVED_SOURCES.map((unresolved) => (
              <li key={unresolved.key} className="font-mono text-xs text-warning-foreground">
                {unresolved.key} ({unresolved.kind}) — {unresolved.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(repository || remoteSources().some((source) => source.manifestUrl)) && (
        <div className="flex flex-col gap-1.5">
          <SectionLabel>Links</SectionLabel>
          <ul className="flex flex-col gap-1">
            {repository && (
              <li>
                <a
                  href={repository}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-link underline-offset-2 hover:underline"
                  data-testid="runtime-control-repository"
                >
                  Repository
                </a>
              </li>
            )}
            {remoteSources()
              .filter((source) => source.manifestUrl)
              .map((source) => (
                <li key={source.key}>
                  <a
                    href={source.manifestUrl!}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-link underline-offset-2 hover:underline"
                  >
                    {source.key} manifest
                  </a>
                </li>
              ))}
          </ul>
        </div>
      )}

      {REMOTE_ROUTES.length === 0 && (
        <p className="text-xs text-muted-foreground">
          No composed plugin routes — the runtime map lists none.
        </p>
      )}
    </div>
  );
}

export function RuntimeControl({ runtimeConfig }: RuntimeControlProps) {
  const isDesktop = useMediaQuery("(min-width: 640px)");

  const trigger = (
    <Button
      variant="outline"
      size="icon"
      aria-label="Inspect runtime"
      data-testid="runtime-control"
    >
      <MagnifyingGlassIcon />
    </Button>
  );

  if (isDesktop) {
    return (
      <div className="host-control-position fixed z-40">
        <Popover>
          <PopoverTrigger render={trigger} />
          <PopoverContent align="end">
            <PopoverTitle>Runtime</PopoverTitle>
            <PopoverDescription>Public context for the active runtime.</PopoverDescription>
            <RuntimeSummary runtimeConfig={runtimeConfig} />
          </PopoverContent>
        </Popover>
      </div>
    );
  }

  return (
    <div className="host-control-position fixed z-40">
      <Sheet>
        <SheetTrigger render={trigger} />
        <SheetContent side="bottom">
          <SheetTitle className="sr-only">Inspect runtime</SheetTitle>
          <SheetDescription className="sr-only">
            Public context for the active runtime.
          </SheetDescription>
          <div className="px-6 pb-6">
            <RuntimeSummary runtimeConfig={runtimeConfig} />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
