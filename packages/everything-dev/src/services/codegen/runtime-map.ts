/**
 * The composition inspector's generator (#591/#594): a *generated,
 * machine- and human-readable* effective route tree for a resolved runtime.
 *
 * Reads every ui source's route manifest (local `src/manifest.gen.json`, or
 * the published `<ui>/manifest.gen.json` for remote sources), applies the
 * same core-wins precedence the host's `constructTree` applies at runtime,
 * and emits:
 *
 *   .bos/generated/runtime-map.json   machine/human inventory
 *   ui/src/lib/runtime-map.gen.ts     typed REMOTE_ROUTES union + metadata
 *
 * This is a *static model* of composition: nav labels are runtime-only (they
 * live in route options, not manifests) and are reported as null.
 *
 * Loud degradation: a remote manifest that can't be fetched is reported as
 * UNRESOLVED and — in strict mode (`bos types gen`) — fails the run, so
 * typecheck catches an upstream rename instead of silently shrinking the
 * map. Dev/build/train paths run warn-mode (a flaky remote must not block a
 * boot; the runtime load fails loudly on its own). Set
 * BOS_MAP_ALLOW_UNRESOLVED=1 for offline work (the map is still written,
 * with the unresolved sources).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Clock, Data, Effect } from "effect";
import type { RouteTreeWideningResult } from "./route-tree-composed";
import { widenRouteTreeWithComposedRoutes } from "./route-tree-composed";

export class RuntimeMapError extends Data.TaggedError("RuntimeMapError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {
  override toString(): string {
    return this.message;
  }
}

const envBool = (name: string): boolean => process.env[name] === "1";

const isoNow = (ms: number): string => new Date(ms).toISOString();

const lineageOf = (chain: string[] | undefined): string | null => {
  const parents = (chain ?? []).slice(1);
  return parents.length > 0 ? parents.join(" → ") : null;
};

import {
  MANIFEST_VERSION,
  type PluginManifest,
  resolveMountSegment,
} from "every-plugin/ui/manifest";
import type { RuntimeConfig } from "../../types";
import type { CompositionLockfile } from "../lockfile/schema";

const CORE_UI_KEY = "ui";
const FETCH_TIMEOUT_MS = Number(process.env.BOS_MAP_FETCH_TIMEOUT_MS ?? 15_000);

export interface RouteRecord {
  id: string;
  type: string;
  path?: string;
  parentId?: string;
  mount?: string;
}

export interface MapSource {
  key: string;
  kind: "core" | "auth-ui" | "plugin-ui";
  source: "local" | "remote";
  location: string;
  manifestPath?: string;
  manifestUrl?: string;
  digest?: string;
  note?: string;
  manifest: PluginManifest;
}

export interface UnresolvedSource {
  key: string;
  kind: string;
  reason: string;
}

/** The placement origin stamped on plugin records (ADR 0057 rule 1): `"app"`
 * for entries beside `host`/`ui`/`api`, `"declared"` for `plugins`-map
 * entries — placement is the taxonomy, no marker flag. */
export type PlacementOrigin = "app" | "declared";

/** ADR 0057 rule 1 — placement is the taxonomy: where a plugin entry lives
 * is its origin. App-level entries flow through ordinary app-section
 * inheritance; the `plugins` map is declared usage. Core and fixed slots
 * (`ui`, `host`, `api`) are not plugins and carry none. */
function placementOrigin(
  kind: SourceDescriptor["kind"] | BackendRecord["kind"],
): PlacementOrigin | undefined {
  if (kind === "auth-ui" || kind === "auth") return "app";
  if (kind === "plugin-ui" || kind === "plugin") return "declared";
  return undefined;
}

export interface ComposedRoute {
  id: string;
  owner: string;
  mount: string;
  type: string;
  path: string | null;
  parentId: string | null;
  fullPath: string;
  core: boolean;
  nav: null;
}

export interface ComposedRuntimeMap {
  mounts: Array<{ id: string; declaredBy: string; recordId: string }>;
  routes: ComposedRoute[];
  declined: Array<{
    owner: string;
    id: string;
    cause: "core-wins" | "mount-not-declared" | "parent-declined" | "requirement-shadowed";
    detail: string;
  }>;
}

function joinPath(a: string, b?: string): string {
  const left = a && a !== "/" ? a.replace(/\/+$/, "") : "";
  const right = b && b !== "/" ? (b ?? "").replace(/^\/+/, "") : "";
  if (!left) return right ? `/${right}` : "/";
  if (!right) return left;
  return `${left}/${right}`;
}

function isHttp(value: string | undefined): value is string {
  return typeof value === "string" && /^https?:\/\//.test(value);
}

function manifestUrlFor(base: string): string {
  return new URL("manifest.gen.json", base.endsWith("/") ? base : `${base}/`).toString();
}

interface SourceDescriptor {
  key: string;
  kind: "core" | "auth-ui" | "plugin-ui";
  source: "local" | "remote";
  location: string;
  manifestPath?: string;
  manifestUrl?: string;
  digest?: string;
  note?: string;
  origin?: PlacementOrigin;
}

function describeRemote(
  _root: string,
  key: string,
  kind: SourceDescriptor["kind"],
  remote:
    | { url?: string; localPath?: string; source?: string; digest?: { manifest?: string } }
    | undefined,
  unresolved: UnresolvedSource[],
): SourceDescriptor | null {
  if (!remote) return null;
  const digest = remote.digest?.manifest;
  if (remote.localPath) {
    const manifestPath = join(remote.localPath, "src/manifest.gen.json");
    if (existsSync(manifestPath)) {
      return { key, kind, source: "local", location: remote.localPath, manifestPath, digest };
    }
    if (isHttp(remote.url)) {
      return {
        key,
        kind,
        source: "remote",
        location: remote.url,
        manifestUrl: manifestUrlFor(remote.url),
        digest,
        note: `local path "${remote.localPath}" is absent; using the published bundle`,
      };
    }
    unresolved.push({
      key,
      kind,
      reason: `local path "${remote.localPath}" is absent and there is no production target`,
    });
    return null;
  }
  if (isHttp(remote.url)) {
    return {
      key,
      kind,
      source: "remote",
      location: remote.url,
      manifestUrl: manifestUrlFor(remote.url),
      digest,
    };
  }
  unresolved.push({ key, kind, reason: "no local workspace or remote target" });
  return null;
}

function validateManifest(source: SourceDescriptor, manifest: PluginManifest): void {
  if (!manifest || typeof manifest !== "object" || !Array.isArray(manifest.routes)) {
    throw new Error(`source "${source.key}": manifest is not a route manifest`);
  }
  if (manifest.manifestVersion !== MANIFEST_VERSION) {
    throw new Error(
      `source "${source.key}": manifest version ${manifest.manifestVersion} (expected ${MANIFEST_VERSION})`,
    );
  }
}

/**
 * Static model of every-plugin's `constructTree` precedence: core ui first,
 * then sources by key; core wins route/mount claims, peer collisions throw.
 */
export function composeRuntimeMap(
  sources: Array<SourceDescriptor & { manifest: PluginManifest }>,
): ComposedRuntimeMap {
  const ordered = [
    ...sources.filter((source) => source.key === CORE_UI_KEY),
    ...sources
      .filter((source) => source.key !== CORE_UI_KEY)
      .sort((a, b) => a.key.localeCompare(b.key)),
  ];

  const mounts = new Map<string, { key: string; recordId: string }>();
  const mountByLayoutId = new Map<string, string>();
  const declined: ComposedRuntimeMap["declined"] = [];

  for (const source of ordered) {
    for (const record of source.manifest.routes) {
      if (!record.mount) continue;
      const existing = mounts.get(record.mount);
      if (existing) {
        if (existing.key === CORE_UI_KEY && source.key !== CORE_UI_KEY) {
          declined.push({
            owner: source.key,
            id: record.id,
            cause: "core-wins",
            detail: `mount "${record.mount}" is declared by core ui`,
          });
          mountByLayoutId.set(record.id, record.mount);
          continue;
        }
        throw new Error(
          `mount "${record.mount}" declared by multiple sources: "${existing.key}" and "${source.key}"`,
        );
      }
      mounts.set(record.mount, { key: source.key, recordId: record.id });
      mountByLayoutId.set(record.id, record.mount);
    }
  }

  const routes: ComposedRoute[] = [];
  const claims = new Map<string, Map<string, string>>();

  for (const source of ordered) {
    const pending = source.manifest.routes.filter((record) => !record.mount);
    const byId = new Map<string, { fullPath: string; mount: string }>();
    const shadowedIds = new Set<string>();
    let progressed = true;

    while (pending.length > 0 && progressed) {
      progressed = false;
      for (let index = 0; index < pending.length; index += 1) {
        const record = pending[index]!;

        let parent: { fullPath: string; mount: string; key: string };
        if (record.parentId) {
          if (shadowedIds.has(record.parentId)) {
            shadowedIds.add(record.id);
            declined.push({
              id: record.id,
              owner: source.key,
              cause: "parent-declined",
              detail: `parent "${record.parentId}" is declined`,
            });
            pending.splice(index, 1);
            index -= 1;
            progressed = true;
            continue;
          }
          const local = byId.get(record.parentId);
          if (local) {
            parent = {
              fullPath: local.fullPath,
              mount: local.mount,
              key: `${source.key}:${record.parentId}`,
            };
          } else if (mountByLayoutId.has(record.parentId)) {
            const mount = mountByLayoutId.get(record.parentId)!;
            parent = { fullPath: "", mount, key: `mount:${mount}` };
          } else {
            continue;
          }
        } else {
          const firstSegment = record.id.split("/")[0] ?? "";
          if (!firstSegment.startsWith("_")) {
            throw new Error(`route "${record.id}" in "${source.key}" must live under a mount`);
          }
          const mount = resolveMountSegment(firstSegment.slice(1));
          if (!mount) {
            throw new Error(
              `unknown mount "_${firstSegment.slice(1)}" (route "${record.id}" in "${source.key}")`,
            );
          }
          if (!mounts.has(mount)) {
            if (source.kind !== "core") {
              // Inherited plugin routes mounting into an area this runtime
              // does not declare (the simple level strips _authenticated,
              // #935): omit the subtree instead of failing composition —
              // they cannot render here. Core sources keep the throw: a
              // mount typo in the runtime's own ui is a genuine config
              // error. Mirrors the engine-side omit in construct.ts.
              shadowedIds.add(record.id);
              declined.push({
                id: record.id,
                owner: source.key,
                cause: "mount-not-declared",
                detail: `mount "${mount}" is not declared by this runtime`,
              });
              pending.splice(index, 1);
              index -= 1;
              progressed = true;
              continue;
            }
            throw new Error(
              `mount "${mount}" is not declared by any source (route "${record.id}" in "${source.key}")`,
            );
          }
          parent = { fullPath: "", mount, key: `mount:${mount}` };
        }

        pending.splice(index, 1);
        index -= 1;
        progressed = true;

        const isLayoutRoute = record.type === "layout" || record.path === undefined;
        if (!isLayoutRoute) {
          const siblings = claims.get(parent.key) ?? new Map<string, string>();
          const claimant = siblings.get(record.path!);
          if (claimant) {
            if (source.key !== CORE_UI_KEY && claimant.startsWith(`${CORE_UI_KEY}:`)) {
              shadowedIds.add(record.id);
              declined.push({
                id: record.id,
                owner: source.key,
                cause: "core-wins",
                detail: `path "${record.path}" is claimed by core ui`,
              });
              continue;
            }
            throw new Error(
              `path collision: "${source.key}" route "${record.id}" declares "${record.path}" already claimed by "${claimant}"`,
            );
          }
          siblings.set(record.path!, `${source.key}:${record.id}`);
          claims.set(parent.key, siblings);
        }

        const fullPath = joinPath(parent.fullPath, record.path);
        byId.set(record.id, { fullPath, mount: parent.mount });
        routes.push({
          id: record.id,
          owner: source.key,
          mount: parent.mount,
          type: record.type,
          path: record.path ?? null,
          parentId: record.parentId ?? null,
          fullPath,
          core: source.key === CORE_UI_KEY,
          nav: null,
        });
      }
    }

    if (pending.length > 0) {
      throw new Error(
        `unresolvable parentage in "${source.key}": ${pending.map((record) => record.id).join(", ")}`,
      );
    }
  }

  return {
    mounts: [...mounts.entries()].map(([id, value]) => ({
      id,
      declaredBy: value.key,
      recordId: value.recordId,
    })),
    routes,
    declined,
  };
}

async function fetchRemoteManifest(url: string): Promise<PluginManifest> {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  return (await response.json()) as PluginManifest;
}

function runtimeIdentity(config: RuntimeConfig): string {
  return config.domain ? `bos://${config.account}/${config.domain}` : config.account;
}

function slotOrigin(config: RuntimeConfig, descriptor: SourceDescriptor): string {
  const extendsRef =
    descriptor.kind === "plugin-ui"
      ? config.plugins?.[descriptor.key]?.extendsRef
      : descriptor.kind === "auth-ui"
        ? config.auth?.extendsRef
        : undefined;
  return extendsRef ? `slot inherited from ${extendsRef} via extends` : "slot declared by this app";
}

function attributedFetchFailure(config: RuntimeConfig, descriptor: SourceDescriptor): string {
  return `runtime ${runtimeIdentity(config)}, ${slotOrigin(config, descriptor)}`;
}

async function fetchPluginManifestAsset(url: string): Promise<PluginManifestAsset> {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  const asset = (await response.json()) as PluginManifestAsset;
  if (!asset || typeof asset !== "object" || asset.kind !== "every-plugin/manifest") {
    throw new Error("not a plugin manifest");
  }
  return asset;
}

function pluginManifestUrlFor(base: string): string {
  return new URL("plugin.manifest.json", base.endsWith("/") ? base : `${base}/`).toString();
}

/** The backend inventory (#594 review): host, api, the auth server, and every
 * plugin backend — the "who serves this runtime, from where" analog of the ui
 * sources list. Local backends are their own truth (workspace path); remote
 * backends fetch their published `plugin.manifest.json` for the version +
 * contract hash drift signal. The host is source-level only (it ships no
 * manifest asset — it is not an every-plugin module). */
function describeBackend(
  root: string,
  key: string,
  kind: BackendRecord["kind"],
  remote:
    | {
        name?: string;
        url?: string;
        localPath?: string;
        source?: string;
        remoteUrl?: string;
        remoteEntry?: string;
        digest?: { manifest?: string };
        integrity?: string;
        requires?: string[];
        contractUrl?: string;
      }
    | undefined,
): BackendRecord | null {
  if (!remote) return null;
  const name = typeof remote.name === "string" ? remote.name : null;
  const digest = remote.digest?.manifest;
  const requires = remote.requires;
  const origin = placementOrigin(kind);
  if (remote.localPath) {
    return {
      key,
      kind,
      name,
      source: "local",
      location: remote.localPath.startsWith(root)
        ? remote.localPath.slice(root.length + 1)
        : remote.localPath,
      ...(digest ? { digest } : {}),
      ...(remote.integrity ? { integrity: remote.integrity } : {}),
      ...(requires ? { requires } : {}),
      ...(origin ? { origin } : {}),
    };
  }
  const base = remote.remoteUrl ?? remote.url;
  if (isHttp(base)) {
    return {
      key,
      kind,
      name,
      source: "remote",
      location: base,
      // the host ships no plugin manifest asset (it is not an every-plugin
      // module) — probing it 404s on every real host and, in strict mode,
      // fails types gen in every scaffolded child
      ...(kind !== "host" ? { pluginManifestUrl: pluginManifestUrlFor(base) } : {}),
      ...(digest ? { digest } : {}),
      ...(remote.integrity ? { integrity: remote.integrity } : {}),
      ...(requires ? { requires } : {}),
      ...(origin ? { origin } : {}),
      // call-only attachments: location is the traffic endpoint (the live
      // app origin), but the plugin-manifest inventory reads from the
      // CONTRACT origin (the stamped artifact base) — that is where the
      // manifest actually serves.
      ...(remote.contractUrl
        ? {
            callOnly: true as const,
            pluginManifestUrl: pluginManifestUrlFor(remote.contractUrl),
          }
        : {}),
    };
  }
  return null;
}

export interface RuntimeMapResult {
  routeCount: number;
  remoteCount: number;
  sourceCount: number;
  backendCount: number;
  unresolved: UnresolvedSource[];
  jsonPath: string;
  tsPath: string | undefined;
  /** composed plugin paths the core route tree's types were widened with (#346) */
  widenedPaths?: number;
  widenedNodes?: number;
}

/** The published `plugin.manifest.json` (EmitPluginManifest asset) — the
 * backend inventory's remote drift signal: which plugin version, and which
 * contract bytes, is this runtime actually composing? */
export interface PluginManifestAsset {
  schemaVersion: number;
  kind: string;
  plugin?: { name?: string; version?: string };
  contract?: { types?: { sha256?: string } };
  docs?: { dir?: string };
}

export interface BackendRecord {
  key: string;
  kind: "host" | "api" | "auth" | "plugin";
  name: string | null;
  source: "local" | "remote";
  /** Workspace-relative path (local) or URL (remote). */
  location: string;
  digest?: string;
  integrity?: string;
  requires?: string[];
  requirementStates?: Array<{ key: string; satisfiedBy: string | null }>;
  /** Plugin backends only (ADR 0057 rule 1): `"app"` for the app-level auth
   * slot, `"declared"` for `plugins`-map entries. */
  origin?: PlacementOrigin;
  /** Remote backends only: the composed plugin bundle's version + contract
   * hash, from its published `plugin.manifest.json`. */
  pluginVersion?: string;
  contractSha256?: string;
  /** Where the remote manifest asset was fetched from. */
  pluginManifestUrl?: string;
  /** call-only attachment (`proxy` + `contract`) — no federation bundle is
   * composed; location is the traffic endpoint */
  callOnly?: true;
  note?: string;
}

/** The TS emission requires a local core ui workspace (`ui/src/lib/`); a
 * remote-only core ui skips it with a note. */
function renderTypeScript(map: GeneratedRuntimeMap): string {
  const remoteRoutes = map.routes
    .filter((route) => !route.core)
    .map((route) => ({
      id: route.id,
      path: route.fullPath,
      segment: route.path,
      parentId: route.parentId,
      mount: route.mount,
      owner: route.owner,
      type: route.type,
    }));
  const json = (value: unknown) => JSON.stringify(value, null, 2);

  return `// Generated by bos types gen — do not edit.
// Regenerate with \`bos types gen\` (or \`pnpm run types:gen\`). A static model of the
// composed runtime: core ui wins route/mount claims; plugin routes are listed
// below. Nav labels are runtime-only (route options, not manifests).
// See docs/agents/runtime-map.md for the investigation workflows.

export const RUNTIME_MAP_GENERATED_AT = ${JSON.stringify(map.generatedAt)};
export const RUNTIME_MAP_ENV = ${JSON.stringify(map.env)};
export const RUNTIME_RELEASE = ${JSON.stringify(map.release)};
export const RUNTIME_EXTENDS = ${JSON.stringify(map.extends)};

/** Frozen-composition provenance from a committed lockfile — the deploy
 * digest, the locked release, and where serving drifts from frozen. Null
 * without a lockfile. */
export interface RuntimeLockfileProvenance {
  pointerDigest: string;
  release: string | null;
  resolvedAt: string;
  drift: Array<{ key: string; kind: string; serving: string | null; frozen: string | null }>;
}
export const RUNTIME_LOCKFILE: RuntimeLockfileProvenance | null = ${JSON.stringify(
    map.lockfile ?? null,
  )};

/** Typed against the composition contract, not this runtime's local values —
 * a composed child carries remote sources and backends this workspace may
 * never see. */
export interface RuntimeSourceEntry {
  key: string;
  kind: string;
  origin: "app" | "declared" | null;
  source: "local" | "remote";
  location: string;
  manifestUrl: string | null;
  digest: string | null;
  note: string | null;
}
export interface RuntimeBackendEntry {
  key: string;
  kind: string;
  name: string | null;
  source: "local" | "remote";
  location: string;
  origin?: "app" | "declared";
  digest?: string;
  pluginManifestUrl?: string;
  pluginVersion?: string;
  contractSha256?: string;
  integrity?: string;
  requires?: string[];
  requirementStates?: Array<{ key: string; satisfiedBy: string | null }>;
}

export const RUNTIME_SOURCES: RuntimeSourceEntry[] = ${json(map.sources)};

/** The serving side: host, api, the auth server, and every plugin backend —
 * source-level inventory; remote entries carry the composed plugin version
 * and contract hash. */
export const RUNTIME_BACKENDS: RuntimeBackendEntry[] = ${json(map.backends)};
export type RuntimeBackend = RuntimeBackendEntry;

export const RUNTIME_CONTENT_SOURCES: RuntimeContentSourceEntry[] = ${json(map.content)};
export type RuntimeContentSource = RuntimeContentSourceEntry;

/** Routes owned by a plugin/remote ui source: path is the composed full path, segment the route's own path (null for pathless layouts), parentId the same-source parent record id. */
export interface RemoteRouteEntry {
  id: string;
  path: string;
  segment: string | null;
  parentId: string | null;
  mount: string;
  owner: string;
  type: string;
}
export interface RuntimeContentSourceEntry {
  name: string;
  mount: string;
  source: "local" | "remote";
  location: string;
}
export interface DeclinedClaimEntry {
  owner: string;
  id: string;
  cause: "core-wins" | "mount-not-declared" | "parent-declined";
  detail: string;
}export interface UnresolvedSourceEntry {
  key: string;
  kind: string;
  reason: string;
}

export const REMOTE_ROUTES: RemoteRouteEntry[] = ${json(remoteRoutes)};
export type RemoteRoute = RemoteRouteEntry;
/** The composed plugin full paths as a literal union — the native "to" vocabulary for plugin-owned routes (#346, ADR 0066). */
export type RemotePath = ${[...new Set(remoteRoutes.map((route) => route.path))]
    .map((path) => JSON.stringify(path))
    .join(" |\n  ")};

export interface RuntimeMountEntry {
  id: string;
  declaredBy: string;
  recordId: string;
}

export const RUNTIME_MOUNTS: RuntimeMountEntry[] = ${json(map.mounts)};
export const DECLINED_CLAIMS: DeclinedClaimEntry[] = ${json(map.declined)};

export const UNRESOLVED_SOURCES: UnresolvedSourceEntry[] = ${json(map.unresolved)};
export type UnresolvedSource = (typeof UNRESOLVED_SOURCES)[number];
`;
}

export interface RuntimeSourceEntry {
  key: string;
  kind: string;
  origin?: "app" | "declared" | null;
  source: string;
  location: string;
  manifestUrl: string | null;
  digest: string | null;
  note?: string | null;
}
export interface RuntimeBackendEntry {
  key: string;
  kind: string;
  name?: string | null;
  source: string;
  location: string;
  origin?: "app" | "declared";
  digest?: string;
  integrity?: string;
  pluginManifestUrl?: string;
  pluginVersion?: string;
  contractSha256?: string;
  callOnly?: boolean;
  note?: string | null;
  requires?: string[];
  requirementStates?: Array<{ key: string; satisfiedBy: string | null }>;
}
export interface RuntimeContentSourceEntry {
  name: string;
  mount: string;
  source: string;
  location: string;
}
export interface RemoteRouteEntry {
  id: string;
  path: string | null;
  parentId: string | null;
  fullPath?: string;
  mount: string;
  owner: string;
  type: string;
  core?: boolean;
  nav?: null;
}
export interface RuntimeMountEntry {
  id: string;
  declaredBy: string;
  recordId: string;
}
export interface DeclinedClaimEntry {
  owner: string;
  id: string;
  cause: string;
  detail: string;
}
export interface UnresolvedSourceEntry {
  key: string;
  kind: string;
  reason: string;
}
export interface RuntimeLockfileProvenance {
  pointerDigest: string;
  release: string | null;
  resolvedAt: string;
  drift: Array<{ key: string; kind: string; serving: string | null; frozen: string | null }>;
}

export interface GeneratedRuntimeMap {
  generatedAt: string;
  env: string;
  release: string | null;
  extends: string | null;
  sources: RuntimeSourceEntry[];
  backends: RuntimeBackendEntry[];
  content: RuntimeContentSourceEntry[];
  unresolved: UnresolvedSourceEntry[];
  mounts: RuntimeMountEntry[];
  routes: RemoteRouteEntry[];
  declined: DeclinedClaimEntry[];
  lockfile?: RuntimeLockfileProvenance | null;
}

export interface ContentSourceRecord {
  name: string;
  mount: string;
  source: "local" | "remote";
  location: string;
  declaredByManifest?: true;
}

/** The lockfile's dotted config path for a map source key (ui sources). */
function lockfileKeyFor(key: string, kind: SourceDescriptor["kind"]): string {
  if (kind === "core") return "app.ui";
  if (kind === "auth-ui") return "app.auth.ui";
  return `plugins.${key}.ui`;
}

/** The lockfile's dotted config path for a backend key. */
function lockfileKeyForBackend(key: string): string {
  if (key === "host") return "app.host";
  if (key === "api") return "app.api";
  if (key === "auth") return "app.auth";
  return `plugins.${key}`;
}

function frozenDigestFor(lockfile: CompositionLockfile, lockfileKey: string): string | null {
  const entry = lockfile.remotes[lockfileKey];
  return entry?.kind === "descriptor" && entry.digest ? entry.digest.manifest : null;
}

function lockfileProvenance(
  lockfile: CompositionLockfile | null | undefined,
  sources: Array<{ key: string; kind: string; digest?: string }>,
  backends: BackendRecord[],
): GeneratedRuntimeMap["lockfile"] {
  if (!lockfile) return undefined;
  const drift: NonNullable<GeneratedRuntimeMap["lockfile"]>["drift"] = [];
  const check = (key: string, kind: string, lockfileKey: string, serving?: string) => {
    const frozen = frozenDigestFor(lockfile, lockfileKey);
    if (frozen && serving && frozen !== serving) {
      drift.push({ key, kind, serving: serving ?? null, frozen });
    }
  };
  for (const source of sources) {
    check(source.key, source.kind, lockfileKeyFor(source.key, source.kind as never), source.digest);
  }
  for (const backend of backends) {
    check(
      backend.key,
      `backend/${backend.kind}`,
      lockfileKeyForBackend(backend.key),
      backend.digest,
    );
  }
  return {
    pointerDigest: lockfile.pointerDigest,
    release: lockfile.release,
    resolvedAt: lockfile.resolvedAt,
    drift,
  };
}

export const generateRuntimeMapEffect = Effect.fn("generateRuntimeMap")(function* (
  configDir: string,
  runtimeConfig: RuntimeConfig,
  opts?: {
    strict?: boolean;
    env?: string;
    release?: string | null;
    extendsChain?: string[];
    lockfile?: CompositionLockfile | null;
  },
): Effect.fn.Return<RuntimeMapResult | null, Error> {
  const allowUnresolved = envBool("BOS_MAP_ALLOW_UNRESOLVED");
  const unresolved: UnresolvedSource[] = [];

  const descriptors = [
    describeRemote(configDir, CORE_UI_KEY, "core", runtimeConfig.ui, unresolved),
    describeRemote(configDir, "auth", "auth-ui", runtimeConfig.auth?.ui, unresolved),
  ];
  for (const [key, plugin] of Object.entries(runtimeConfig.plugins ?? {})) {
    // `plugins.auth` is the auth mirror (the auth app remote's backend owns
    // it — planner isAuthMirrorFor): its ui is the same source already
    // described under the "auth" key — describing it twice collides with
    // its own claims.
    if (key === "auth" && runtimeConfig.auth !== undefined) continue;
    descriptors.push(describeRemote(configDir, key, "plugin-ui", plugin.ui, unresolved));
  }

  const sources: Array<SourceDescriptor & { manifest: PluginManifest }> = [];
  for (const descriptor of descriptors) {
    if (!descriptor) continue;
    if (descriptor.source === "local" && descriptor.manifestPath) {
      const manifest = JSON.parse(readFileSync(descriptor.manifestPath, "utf8")) as PluginManifest;
      validateManifest(descriptor, manifest);
      sources.push({ ...descriptor, origin: placementOrigin(descriptor.kind), manifest });
    } else if (descriptor.manifestUrl) {
      // Effect generators cannot await — the fetch failure degrades to an
      // unresolved entry inside the promise.
      yield* Effect.tryPromise({
        try: async () => {
          try {
            const manifest = await fetchRemoteManifest(descriptor.manifestUrl!);
            validateManifest(descriptor, manifest);
            sources.push({ ...descriptor, origin: placementOrigin(descriptor.kind), manifest });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            unresolved.push({
              key: descriptor.key,
              kind: descriptor.kind,
              reason: `fetch ${descriptor.manifestUrl} failed: ${message} — ${attributedFetchFailure(runtimeConfig, descriptor)}`,
            });
          }
        },
        catch: (cause) => new RuntimeMapError({ message: String(cause) }),
      });
    }
  }

  // Backend inventory (#594 review): the auth mirror dedupes against the
  // auth app remote's backend (same source, same key collision rule). Effect
  // generators cannot await — the fetch loop runs inside the promise.
  const backendManifestAssets = new Map<string, PluginManifestAsset>();
  const described: Array<BackendRecord | null> = [
    describeBackend(configDir, "host", "host", runtimeConfig.host),
    describeBackend(configDir, "api", "api", runtimeConfig.api),
    describeBackend(configDir, "auth", "auth", runtimeConfig.auth),
  ];
  for (const [key, plugin] of Object.entries(runtimeConfig.plugins ?? {})) {
    if (key === "auth" && runtimeConfig.auth !== undefined) continue;
    described.push(describeBackend(configDir, key, "plugin", plugin));
  }
  const backends: BackendRecord[] = yield* Effect.tryPromise({
    try: async () => {
      const collected: BackendRecord[] = [];
      for (const backend of described) {
        if (!backend) continue;
        if (backend.pluginManifestUrl) {
          try {
            const asset = await fetchPluginManifestAsset(backend.pluginManifestUrl);
            backendManifestAssets.set(backend.key, asset);
            collected.push({
              ...backend,
              pluginVersion: asset.plugin?.version,
              contractSha256: asset.contract?.types?.sha256,
            });
          } catch (error) {
            const reason = `plugin manifest ${backend.pluginManifestUrl} failed: ${error instanceof Error ? error.message : String(error)}`;
            unresolved.push({ key: backend.key, kind: backend.kind, reason });
            collected.push({ ...backend, note: reason });
          }
        } else {
          collected.push(backend);
        }
      }
      return collected;
    },
    catch: (cause) => new RuntimeMapError({ message: String(cause) }),
  });

  const content: ContentSourceRecord[] = [];
  if (existsSync(join(configDir, "docs"))) {
    content.push({ name: "app", mount: "/", source: "local", location: "docs" });
  }
  for (const [key, plugin] of Object.entries(runtimeConfig.plugins ?? {})) {
    if (plugin?.source !== "local" || !plugin.localPath) continue;
    if (!existsSync(join(plugin.localPath, "docs"))) continue;
    content.push({
      name: key,
      mount: `plugins/${key}`,
      source: "local",
      location:
        plugin.localPath.startsWith(configDir) === true
          ? plugin.localPath.slice(configDir.length + 1).replace(/\\/g, "/")
          : plugin.localPath,
    });
  }
  for (const backend of backends) {
    if (backend.source !== "remote" || backend.kind !== "plugin") continue;
    const asset = backendManifestAssets.get(backend.key);
    if (!asset?.docs?.dir) continue;
    content.push({
      name: backend.key,
      mount: `plugins/${backend.key}`,
      source: "remote",
      location: backend.location,
      declaredByManifest: true,
    });
  }

  if (sources.length === 0 && unresolved.length === 0 && backends.length === 0) return null;

  if (unresolved.length > 0 && !allowUnresolved) {
    for (const entry of unresolved) {
      yield* Effect.logError(
        `[runtime-map] UNRESOLVED ${entry.key} (${entry.kind}): ${entry.reason}`,
      );
    }
    if (opts?.strict) {
      // the reasons ride in the error — the wire (e.g. the typesGen JSON)
      // only sees this message, never the console.error lines above
      return yield* new RuntimeMapError({
        message: `runtime map is incomplete — ${unresolved.map((entry) => `${entry.key} (${entry.kind}): ${entry.reason}`).join("; ")} — fix the source or set BOS_MAP_ALLOW_UNRESOLVED=1 for offline work`,
      });
    }
  }

  const composed = composeRuntimeMap(sources);
  const backendKeys = new Set(backends.map((backend) => backend.key));
  const declined = [...composed.declined];
  for (const backend of backends) {
    if (!backend.requires) continue;
    const unsatisfied: string[] = [];
    backend.requirementStates = backend.requires.map((key) => {
      const satisfiedBy = backendKeys.has(key) ? key : null;
      if (!satisfiedBy) unsatisfied.push(key);
      return { key, satisfiedBy };
    });
    for (const key of unsatisfied) {
      declined.push({
        owner: backend.key,
        id: `requires:${key}`,
        cause: "requirement-shadowed",
        detail: `requirement "${key}" has no backend in the composed set — dropped by composition policy or not authored`,
      });
    }
  }
  const map: GeneratedRuntimeMap = {
    generatedAt: isoNow(yield* Clock.currentTimeMillis),
    env: opts?.env ?? "unknown",
    release: opts?.release ?? null,
    extends: lineageOf(opts?.extendsChain),
    sources: sources.map((source) => ({
      key: source.key,
      kind: source.kind,
      origin: source.origin ?? null,
      source: source.source,
      // workspace-relative for local sources — no absolute paths in the
      // committed/generated surface
      location:
        source.source === "local" && source.location.startsWith(configDir)
          ? source.location.slice(configDir.length + 1)
          : source.location,
      manifestUrl: source.manifestUrl ?? null,
      digest: source.digest ?? null,
      note: source.note ?? null,
    })),
    backends,
    content,
    unresolved,
    mounts: composed.mounts,
    routes: composed.routes,
    declined,
    lockfile: lockfileProvenance(opts?.lockfile, sources, backends),
  };

  const jsonPath = join(configDir, ".bos/generated/runtime-map.json");
  mkdirSync(dirname(jsonPath), { recursive: true });
  writeFileSync(jsonPath, `${JSON.stringify(map, null, 2)}\n`);

  // The TS emission requires a local core ui workspace; a remote-only core
  // ui skips it with a note.
  let tsPath: string | undefined;
  const uiLocalPath = runtimeConfig.ui?.source === "local" ? runtimeConfig.ui.localPath : undefined;
  let widened: RouteTreeWideningResult | null = null;
  if (uiLocalPath && existsSync(join(uiLocalPath, "src"))) {
    tsPath = join(uiLocalPath, "src/lib/runtime-map.gen.ts");
    mkdirSync(dirname(tsPath), { recursive: true });
    writeFileSync(tsPath, renderTypeScript(map));

    // #346/ADR 0066: widen the core route tree types with the composed plugin paths
    try {
      widened = widenRouteTreeWithComposedRoutes(
        uiLocalPath,
        composed.routes.filter((route) => !route.core),
        { strict: opts?.strict === true },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (opts?.strict === true) {
        throw new Error(`route-tree widening: ${message}`);
      }
      yield* Effect.logWarning(`[runtime-map] route-tree widening skipped: ${message}`);
    }
  }

  const remoteCount = map.routes.filter((route) => !route.core).length;
  const remoteBackends = backends.filter((backend) => backend.source === "remote").length;
  yield* Effect.log(
    `[runtime-map] ${map.routes.length} routes (${remoteCount} remote) from ${sources.length} sources; ${backends.length} backends (${remoteBackends} remote)`,
  );
  for (const entry of unresolved) {
    yield* Effect.logWarning(`[runtime-map] unresolved ${entry.key}: ${entry.reason}`);
  }
  if (map.lockfile && map.lockfile.drift.length > 0) {
    yield* Effect.logWarning(
      `[runtime-map] composition lockfile drift — ${map.lockfile.drift
        .map((entry) => `${entry.key} (${entry.frozen} frozen, ${entry.serving} serving)`)
        .join("; ")} — run \`bos lock\` and commit the result`,
    );
  }
  yield* Effect.log(
    `[runtime-map] wrote ${jsonPath}${tsPath ? ` + ${tsPath}` : " (no local core ui — ts emission skipped)"}`,
  );

  return {
    routeCount: map.routes.length,
    remoteCount,
    sourceCount: sources.length,
    backendCount: backends.length,
    unresolved,
    jsonPath,
    tsPath,
    ...(widened ? { widenedPaths: widened.paths, widenedNodes: widened.nodes } : {}),
  };
});
