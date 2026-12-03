import { useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { GeneratedRuntimeMap } from "../services/codegen/runtime-map";
import type { ClientRuntimeConfig } from "../types";

export type RuntimeMapData = Partial<GeneratedRuntimeMap>;
export type RuntimeWindowConfig = Partial<ClientRuntimeConfig>;

export interface VersionPayload {
  deploymentDigest?: string;
  bootId?: string;
  startedAt?: string;
  pointerDigest?: string;
  remotes?: Record<string, string>;
  restartRequired?: string[];
  pendingRestart?: string[];
  build?: {
    frameworkVersion?: string;
    everyPluginVersion?: string;
    gitSha?: string;
    image?: string;
  };
}

export interface HealthPayload {
  status?: string;
  restartRequired?: string[];
  pendingRestart?: string[];
  failures?: string[];
  warnings?: string[];
  devAdopt?: { generations?: Record<string, string> };
}

export type WindowStatus = "ok" | "pending" | "restart" | "unknown";

export function deriveWindowStatus(version: VersionPayload | null): WindowStatus {
  if (!version) return "unknown";
  if (version.restartRequired?.length) return "restart";
  if (version.pendingRestart?.length) return "pending";
  if (version.pointerDigest && version.deploymentDigest) {
    return version.pointerDigest === version.deploymentDigest ? "ok" : "pending";
  }
  return "unknown";
}

export function useHostEndpoint<T>(path: string, intervalMs?: number): T | null {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const load = () => {
      try {
        fetch(path, { signal: controller.signal })
          .then((res) =>
            res.ok ? (res.json() as Promise<T>) : Promise.reject(new Error(String(res.status))),
          )
          .then((payload) => {
            if (!cancelled) setData(payload);
          })
          .catch(() => {});
      } catch {
        if (!cancelled) setData(null);
      }
    };
    load();
    if (!intervalMs)
      return () => {
        cancelled = true;
        controller.abort();
      };
    const timer = setInterval(load, intervalMs);
    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(timer);
    };
  }, [path, intervalMs]);
  return data;
}

export interface RouteOwnership {
  owner: string;
  mount: string;
  path: string;
}

const segmentMatches = (routeSegment: string, pathSegment: string): boolean =>
  routeSegment === pathSegment || routeSegment.startsWith("$");

export function matchRouteOwner(
  pathname: string,
  routes: NonNullable<RuntimeMapData["routes"]>,
): RouteOwnership | null {
  const segments = pathname.split("/").filter(Boolean);
  let literal: RouteOwnership | null = null;
  let parameterized: RouteOwnership | null = null;
  for (const route of routes) {
    if (!route.path) continue;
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

export const shortDigest = (digest: string): string =>
  digest.length > 12 ? `${digest.slice(0, 12)}…` : digest;

const DIGEST_KEY = /digest|sha|integrity|pointer/i;

function redactJson(value: unknown, omitKeys: string[], key?: string): unknown {
  if (key !== undefined && DIGEST_KEY.test(key) && typeof value === "string")
    return shortDigest(value);
  if (Array.isArray(value)) return value.map((item) => redactJson(item, omitKeys));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([entryKey]) => !omitKeys.includes(entryKey))
        .map(([entryKey, entryValue]) => [entryKey, redactJson(entryValue, omitKeys, entryKey)]),
    );
  }
  return value;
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

const TABS = [
  { id: "summary", label: "Summary" },
  { id: "modules", label: "Modules" },
  { id: "routes", label: "Routes" },
  { id: "manifest", label: "Manifest" },
  { id: "config", label: "Config" },
] as const;

export type InspectorTab = (typeof TABS)[number]["id"];

export interface InspectorProps {
  runtimeConfig?: RuntimeWindowConfig;
  runtimeMap?: RuntimeMapData;
  status: WindowStatus;
  version: VersionPayload | null;
  composed?: readonly { key: string; name?: string }[];
  onClose: () => void;
}

export function Inspector({
  runtimeConfig,
  runtimeMap,
  status,
  version,
  composed,
  onClose,
}: InspectorProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const health = useHostEndpoint<HealthPayload>("/health");
  const [tab, setTab] = useState<InspectorTab>("summary");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ownership = matchRouteOwner(pathname, runtimeMap?.routes ?? []);
  const routeCounts = new Map<string, number>();
  for (const route of runtimeMap?.routes ?? []) {
    routeCounts.set(route.owner, (routeCounts.get(route.owner) ?? 0) + 1);
  }
  const sources = runtimeMap?.sources ?? [];
  const remoteSources = sources.filter((source) => source.source === "remote");
  const repository = runtimeConfig?.repository;
  const servingDigest =
    runtimeConfig?.deploymentDigest ?? runtimeMap?.lockfile?.pointerDigest ?? null;
  const drifted = runtimeMap?.lockfile?.drift.length ?? 0;
  const devGenerations = Object.keys(health?.devAdopt?.generations ?? {});

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-background text-foreground"
      role="dialog"
      aria-modal="true"
      aria-label="Runtime inspector"
      data-testid="inspect.panel"
    >
      <div className="shrink-0 border-b border-border/60 pt-[env(safe-area-inset-top,0px)]">
        <div className="flex h-10 items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">Inspector</span>
            <span
              className={`size-2 rounded-full ${
                status === "ok"
                  ? "bg-success"
                  : status === "pending"
                    ? "bg-warning"
                    : status === "restart"
                      ? "bg-destructive"
                      : "bg-muted-foreground/50"
              }`}
              data-testid="inspect.status"
              data-status={status}
            />
            {version?.bootId && (
              <span
                className="font-mono text-xs text-muted-foreground"
                data-testid="inspect.boot-id"
              >
                boot {shortDigest(version.bootId)}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label="Close inspector"
            data-testid="inspect.close"
            onClick={onClose}
            className="rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            Close
          </button>
        </div>
        {(version?.restartRequired?.length || version?.pendingRestart?.length) && (
          <div
            className="border-t border-border/60 px-4 py-1.5 text-xs text-warning-foreground"
            data-testid="inspect.restart-banner"
          >
            {version?.restartRequired?.length
              ? "restartRequired — boot-frozen slots changed pin; restart to serve the adopted generation"
              : "pendingRestart — a published generation is held; restart to serve UI and backends together"}
          </div>
        )}
        <div className="flex items-center gap-1 border-t border-border/60 px-2" role="tablist">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              data-testid={`inspect.tab.${entry.id}`}
              onClick={() => setTab(entry.id)}
              className={`rounded-t-md px-3 py-1.5 text-sm ${
                tab === entry.id
                  ? "border-b-2 border-primary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "summary" && (
          <div className="flex flex-col gap-4" data-testid="inspect.summary">
            <dl className="flex flex-col gap-2">
              <RuntimeRow
                label="Runtime"
                value={runtimeConfig?.runtime?.title ?? runtimeConfig?.account ?? "Unknown"}
              />
              <RuntimeRow label="Account" value={runtimeConfig?.account ?? "Unknown"} />
              {runtimeConfig?.runtime?.gatewayId && (
                <RuntimeRow label="Gateway" value={runtimeConfig.runtime.gatewayId} />
              )}
              {runtimeMap?.extends && (
                <RuntimeRow
                  label="Lineage"
                  value={runtimeMap.extends}
                  testId="inspect.summary.lineage"
                />
              )}
              <RuntimeRow
                label="Release"
                value={runtimeMap?.release ?? runtimeMap?.env ?? "Unknown"}
                testId="inspect.summary.release"
              />
              {servingDigest && (
                <RuntimeRow
                  label="Deploy"
                  value={
                    drifted > 0
                      ? `${shortDigest(servingDigest)} · ${drifted} drifted`
                      : shortDigest(servingDigest)
                  }
                  testId="inspect.summary.deploy"
                />
              )}
              {version?.pointerDigest && version?.deploymentDigest && (
                <RuntimeRow
                  label="Parity"
                  value={
                    version.pointerDigest === version.deploymentDigest
                      ? "serving = pinned"
                      : "serving ≠ pinned"
                  }
                  testId="inspect.summary.parity"
                />
              )}
              <RuntimeRow label="Path" value={pathname} testId="inspect.summary.path" />
              <RuntimeRow
                label="Owner"
                value={
                  ownership
                    ? `${ownership.owner} (${ownership.mount}) — ${ownership.path}`
                    : "core ui"
                }
                testId="inspect.summary.owner"
              />
            </dl>

            <div className="flex flex-col gap-1.5">
              <SectionLabel>Composed remotes</SectionLabel>
              {(composed ?? []).length > 0 ? (
                <ul className="flex flex-col gap-1">
                  {(composed ?? []).map((remote) => (
                    <li
                      key={remote.key}
                      className="font-mono text-xs text-muted-foreground"
                      data-testid={`inspect.summary.remote.${remote.key}`}
                    >
                      {remote.key}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">No composed remotes.</p>
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <SectionLabel>Composed sources</SectionLabel>
              <ul className="flex flex-col gap-1">
                {sources.map((source) => {
                  const routes = source.kind === "core" ? null : (routeCounts.get(source.key) ?? 0);
                  const suffix =
                    source.source === "remote"
                      ? `remote${source.digest ? ` · ${shortDigest(source.digest)}` : ""}`
                      : "local";
                  return (
                    <li
                      key={source.key}
                      className="font-mono text-xs text-muted-foreground"
                      data-testid={`inspect.summary.source.${source.key}`}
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
                {(runtimeMap?.backends ?? []).map((backend) => {
                  const composed =
                    backend.source === "remote"
                      ? `${backend.pluginVersion ?? "unknown version"} · ${shortDigest(backend.contractSha256 ?? "")}`
                      : "local";
                  return (
                    <li
                      key={backend.key}
                      className="font-mono text-xs text-muted-foreground"
                      data-testid={`inspect.summary.backend.${backend.key}`}
                    >
                      {backend.key} ({backend.kind}) · {composed}
                    </li>
                  );
                })}
              </ul>
            </div>

            {(runtimeMap?.content?.length ?? 0) > 0 && (
              <div className="flex flex-col gap-1.5">
                <SectionLabel>Content sources</SectionLabel>
                <ul className="flex flex-col gap-1">
                  {(runtimeMap?.content ?? []).map((content) => (
                    <li key={content.name} className="font-mono text-xs text-muted-foreground">
                      {content.name} → {content.mount} ({content.source})
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(runtimeMap?.declined?.length ?? 0) > 0 && (
              <div className="flex flex-col gap-1.5">
                <SectionLabel>Declined claims</SectionLabel>
                <ul className="flex flex-col gap-1" data-testid="inspect.summary.declined">
                  {(runtimeMap?.declined ?? []).map((claim) => (
                    <li
                      key={claim.id + claim.owner}
                      className="font-mono text-xs text-muted-foreground"
                    >
                      {claim.owner}/{claim.id} — {claim.cause} — {claim.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(runtimeMap?.unresolved?.length ?? 0) > 0 && (
              <div className="flex flex-col gap-1.5" data-testid="inspect.summary.unresolved">
                <SectionLabel>Unresolved sources</SectionLabel>
                <ul className="flex flex-col gap-1">
                  {(runtimeMap?.unresolved ?? []).map((unresolved) => (
                    <li key={unresolved.key} className="font-mono text-xs text-warning-foreground">
                      {unresolved.key} ({unresolved.kind}) — {unresolved.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {devGenerations.length > 0 && (
              <div className="flex flex-col gap-1.5" data-testid="inspect.summary.dev-generations">
                <SectionLabel>Dev adopt generations</SectionLabel>
                <ul className="flex flex-col gap-1">
                  {devGenerations.map((key) => (
                    <li key={key} className="font-mono text-xs text-muted-foreground">
                      {key} → {health?.devAdopt?.generations?.[key]}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(repository || remoteSources.some((source) => source.manifestUrl)) && (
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
                        data-testid="inspect.summary.repository"
                      >
                        Repository
                      </a>
                    </li>
                  )}
                  {remoteSources
                    .filter((source) => source.manifestUrl)
                    .map((source) => (
                      <li key={source.key}>
                        <a
                          href={source.manifestUrl ?? "#"}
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

            {(runtimeMap?.routes?.length ?? 0) === 0 && (
              <p className="text-xs text-muted-foreground">
                No composed plugin routes — the runtime map lists none.
              </p>
            )}
          </div>
        )}

        {tab === "modules" && (
          <div className="flex flex-col gap-1" data-testid="inspect.modules">
            {sources.map((source) => {
              const serving = version?.remotes?.[source.key];
              const parity =
                source.digest && serving
                  ? source.digest === serving
                    ? "build = serving"
                    : "build ≠ serving"
                  : null;
              return (
                <div
                  key={source.key}
                  className="flex items-baseline justify-between gap-3 border-b border-border/40 py-1.5 font-mono text-xs"
                  data-testid={`inspect.modules.${source.key}`}
                >
                  <span>
                    {source.key} ({source.kind}) · {source.source}
                  </span>
                  <span className="text-muted-foreground">
                    {source.digest ? `build ${shortDigest(source.digest)}` : "build —"}
                    {serving ? ` · serving ${shortDigest(serving)}` : ""}
                    {parity ? ` · ${parity}` : ""}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {tab === "routes" && (
          <div className="flex flex-col gap-1" data-testid="inspect.routes">
            {(runtimeMap?.routes ?? []).map((route) => {
              const current = ownership?.path === route.path;
              return (
                <div
                  key={route.id}
                  className={`flex items-baseline justify-between gap-3 border-b border-border/40 py-1.5 font-mono text-xs ${
                    current ? "text-foreground" : "text-muted-foreground"
                  }`}
                  data-testid={`inspect.routes.${route.id}`}
                >
                  <span>
                    {route.path}
                    {current ? " ·" + " you are here" : ""}
                  </span>
                  <span>
                    {route.owner} ({route.mount})
                  </span>
                </div>
              );
            })}
            {(runtimeMap?.routes?.length ?? 0) === 0 && (
              <p className="text-xs text-muted-foreground">No composed plugin routes.</p>
            )}
          </div>
        )}

        {tab === "manifest" && (
          <pre
            className="overflow-x-auto rounded-md border border-border/60 bg-card p-3 font-mono text-xs"
            data-testid="inspect.manifest"
          >
            {JSON.stringify(redactJson(runtimeMap ?? {}, []), null, 2)}
          </pre>
        )}

        {tab === "config" && (
          <pre
            className="overflow-x-auto rounded-md border border-border/60 bg-card p-3 font-mono text-xs"
            data-testid="inspect.config"
          >
            {JSON.stringify(redactJson(runtimeConfig ?? {}, ["compose"]), null, 2)}
          </pre>
        )}
      </div>
    </div>
  );
}

export interface InspectorLiveProps {
  version: VersionPayload | null;
  health: HealthPayload | null;
  composed?: readonly { key: string; name?: string }[];
}

export function InspectorLive({ version, health, composed }: InspectorLiveProps) {
  const parity =
    version?.pointerDigest && version?.deploymentDigest
      ? version.pointerDigest === version.deploymentDigest
        ? "serving = pinned"
        : "serving ≠ pinned"
      : "unknown";
  const serving = version?.remotes ?? {};
  const composedKeys = (composed ?? []).map((remote) => remote.key);
  const remoteKeys = [...new Set([...composedKeys, ...Object.keys(serving)])];
  const devGenerations = Object.entries(health?.devAdopt?.generations ?? {});
  const restartRequired = version?.restartRequired?.length || health?.restartRequired?.length;
  const pendingRestart = version?.pendingRestart?.length || health?.pendingRestart?.length;

  return (
    <div className="flex flex-col gap-4" data-testid="runtime-map">
      {(restartRequired || pendingRestart) && (
        <div
          className="rounded-md border border-border/60 px-3 py-2 text-xs text-warning-foreground"
          data-testid="runtime-map.restart-banner"
        >
          {restartRequired
            ? "restartRequired — boot-frozen slots changed pin; restart to serve the adopted generation"
            : "pendingRestart — a published generation is held; restart to serve UI and backends together"}
        </div>
      )}

      <dl className="flex flex-col gap-2">
        <RuntimeRow
          label="Generation"
          value={version?.bootId ? shortDigest(version.bootId) : "unknown"}
          testId="runtime-map.generation"
        />
        {version?.deploymentDigest && (
          <RuntimeRow
            label="Serving"
            value={shortDigest(version.deploymentDigest)}
            testId="runtime-map.serving"
          />
        )}
        <RuntimeRow label="Parity" value={parity} testId="runtime-map.parity" />
        {health?.status && (
          <RuntimeRow label="Health" value={health.status} testId="runtime-map.health" />
        )}
      </dl>

      <div className="flex flex-col gap-1.5">
        <SectionLabel>Remotes</SectionLabel>
        {remoteKeys.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {remoteKeys.map((slot) => (
              <li
                key={slot}
                className="font-mono text-xs text-muted-foreground"
                data-testid={`runtime-map.remote-row.${slot}`}
              >
                {slot}
                {serving[slot] ? ` · serving ${shortDigest(serving[slot]!)}` : " · serving —"}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            No remotes in the composition or the serving pointer.
          </p>
        )}
      </div>

      {devGenerations.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <SectionLabel>Dev adopt generations</SectionLabel>
          <ul className="flex flex-col gap-1" data-testid="runtime-map.dev-generations">
            {devGenerations.map(([slot, generation]) => (
              <li key={slot} className="font-mono text-xs text-muted-foreground">
                {slot} → {generation}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
