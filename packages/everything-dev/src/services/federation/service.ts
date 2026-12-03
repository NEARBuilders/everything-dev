import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createInstance, getInstance } from "@module-federation/enhanced/runtime";
import { setGlobalFederationInstance } from "@module-federation/runtime-core";
import {
  createPluginRuntime as createManagedPluginRuntime,
  type InferRegistryFromEntries,
  type PluginRegistryEntry,
  type PluginRuntime,
  type PluginRuntimeConfig,
} from "every-plugin";
import { isEffectCriticalSharedDep } from "every-plugin/build/rspack";
import { CORE_UI_PLUGIN_KEY, CORE_UI_REQUIRED_CAPABILITIES } from "every-plugin/ui/manifest";
import {
  isManifestDocumentUrl,
  MF_MANIFEST_FILENAME,
  manifestBaseOf,
} from "every-plugin/ui/manifest/contract";
import type { BosConfig, BosPluginRef } from "../../types";
import { fetchRaw } from "../../utils/http-client";
import { satisfiesConstraint } from "../../utils/semver";
import type { IntegrityRegistry } from "../deploy/integrity";
import { pinnedManifestDocumentUrl, resolveRemoteVersion } from "../deploy/version-manifest";
import { readBundleCache, writeBundleCache } from "../registry/bundle-cache";
import { computeSri, IntegrityMismatch } from "../verify/engine";

type FederationInstance = ReturnType<typeof createInstance>;

let mfInstance: FederationInstance | null = null;

export function patchManifestFetchForSsrPublicPath(mf: FederationInstance): void {
  if (!mf || !(mf as any).loaderHook?.lifecycle?.fetch?.on) return;
  if ((mf as any).__everythingDevPatchedManifestFetch === true) return;
  (mf as any).__everythingDevPatchedManifestFetch = true;

  // Normalizes any manifest document (fixed or hash-named) so the Node-side
  // snapshot composes absolute URLs. A relative publicPath left in place gets
  // the runtime's blind `https:` prefix in Node and the entry fetch dies on a
  // DNS lookup of the file name.
  (mf as any).loaderHook.lifecycle.fetch.on((url: unknown, init: unknown) => {
    if (typeof url !== "string" || !isManifestDocumentUrl(url)) {
      return;
    }
    return fetchRaw(url as string, init as RequestInit, "15 seconds")
      .then((res) => res.json())
      .then((json: any) => {
        const base = manifestBaseOf(url as string);
        json.metaData = json.metaData ?? {};
        json.metaData.ssrPublicPath = json.metaData.ssrPublicPath ?? base;
        if (json.metaData.publicPath === "auto" || json.metaData.publicPath === "") {
          json.metaData.publicPath = "/";
        }
        return new Response(JSON.stringify(json), {
          headers: { "content-type": "application/json" },
        });
      });
  });
}

export function installIntegrityFetchHook(
  mf: FederationInstance,
  registry: IntegrityRegistry,
  options?: { cacheDir?: string },
): void {
  if (!mf || !(mf as any).loaderHook?.lifecycle?.fetch?.on) {
    console.warn("[SRI] MF lifecycle fetch hook not available, skipping integrity-in-pipeline");
    return;
  }
  if ((mf as any).__everythingDevIntegrityHook === true) return;
  (mf as any).__everythingDevIntegrityHook = true;

  (mf as any).loaderHook.lifecycle.fetch.on((url: unknown, init: unknown) => {
    if (typeof url !== "string") return;

    const expectedHash = registry.get(url);
    if (!expectedHash) return;

    return fetchRaw(url as string, init as RequestInit, "15 seconds").then(async (res) => {
      const buffer = Buffer.from(await res.arrayBuffer());
      const computed = computeSri(new Uint8Array(buffer));

      if (computed !== expectedHash) {
        // : an SRI mismatch is treated like an
        // origin failure — the last-known-good bytes (which satisfied the
        // same pin when cached) serve instead, and the corrupted bytes are
        // never written into the cache.
        const cached = await readBundleCache(url as string, { cacheDir: options?.cacheDir });
        if (cached && computeSri(new Uint8Array(cached)) === expectedHash) {
          console.warn(
            `[SRI] Origin bytes failed verification for ${url} — serving last-known-good from the bundle cache`,
          );
          return new Response(cached.slice().buffer, {
            status: 200,
            headers: { "x-bundle-cache": "stale" },
          });
        }
        const mismatch = new IntegrityMismatch({
          url,
          expected: expectedHash,
          actual: computed,
        });
        console.error(`[SRI] ${mismatch._tag} in the MF fetch pipeline — ${mismatch.message}`);
        return new Response(
          `${mismatch._tag}: integrity check failed for ${url} (expected ${expectedHash}, actual ${computed})`,
          {
            status: 500,
            statusText: "Integrity Check Failed",
          },
        );
      }

      // verified: pin-checked write-through
      await writeBundleCache(url as string, new Uint8Array(buffer), {
        cacheDir: options?.cacheDir,
      }).catch(() => {
        // write-through is best-effort
      });

      return new Response(buffer, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      });
    });
  });
}

interface HostPluginRuntimeOptions {
  /** The integrity-in-pipeline registry: resolved artifact URLs → pin SRI.
   * When present, the MF fetch hook installs inside this factory — the
   * loader verifies every registered byte at fetch time (#642 revival). */
  readonly integrityRegistry?: IntegrityRegistry;
  readonly cacheDir?: string;
}

export function createPluginRuntime<TRegistry extends Record<string, PluginRegistryEntry>>(
  config: PluginRuntimeConfig<TRegistry>,
  options?: HostPluginRuntimeOptions,
): PluginRuntime<InferRegistryFromEntries<TRegistry>> {
  const runtime = createManagedPluginRuntime(config);
  if (options?.integrityRegistry) {
    try {
      installIntegrityFetchHook(getFederationInstance(), options.integrityRegistry, {
        cacheDir: options.cacheDir,
      });
    } catch (error) {
      console.warn(
        `[SRI] MF instance unavailable for the integrity hook — verification degrades to the entry gates: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return runtime;
}

export function getFederationInstance(): FederationInstance {
  if (mfInstance) return mfInstance;

  const existing = getInstance();
  if (existing) {
    mfInstance = existing as FederationInstance;
    setGlobalFederationInstance(mfInstance as any);
    patchManifestFetchForSsrPublicPath(mfInstance);
    return mfInstance;
  }

  mfInstance = createInstance({
    name: "host",
    remotes: [],
  }) as FederationInstance;
  setGlobalFederationInstance(mfInstance as any);
  patchManifestFetchForSsrPublicPath(mfInstance);
  return mfInstance;
}

export async function registerRemote(opts: {
  name: string;
  entry: string;
  type?: "manifest" | "script";
}): Promise<void> {
  const instance = getFederationInstance();

  const inferType = (): "manifest" | "script" => {
    if (opts.type) return opts.type;
    if (isManifestDocumentUrl(opts.entry)) return "manifest";
    if (/\/remoteEntry(\.[a-f0-9]{8,})?\.js$/.test(opts.entry)) return "script";
    return typeof window === "undefined" ? "script" : "manifest";
  };

  const remoteType = inferType();

  instance.registerRemotes([
    {
      name: opts.name,
      entry: opts.entry,
      type: remoteType,
    },
  ]);
}

export async function loadRemoteModule<T>(
  specifier: string,
  options?: { loadFactory?: boolean; from?: "build" | "runtime" },
): Promise<T> {
  const instance = getFederationInstance();

  const isServer = typeof window === "undefined";
  if (isServer) {
    await (instance as any).initializeSharing?.("default");
  }

  const mod = await instance.loadRemote<T>(specifier, options as any);
  if (!mod) {
    throw new Error(`Failed to load remote module: ${specifier}`);
  }
  return mod;
}

interface FederationCompatRemote {
  role: string;
  url: string;
  reachable: boolean;
  pluginVersion: string | null;
  ok: boolean;
  reason?: string;
}

interface FederationCompatReport {
  ok: boolean;
  hostVersion: string | null;
  hostReachable: boolean;
  hostReason?: string;
  remotes: FederationCompatRemote[];
}

function manifestUrl(remoteUrl: string): string {
  return remoteUrl.endsWith("/")
    ? `${remoteUrl}${MF_MANIFEST_FILENAME}`
    : `${remoteUrl}/${MF_MANIFEST_FILENAME}`;
}

async function fetchManifest(url: string, timeoutMs: number): Promise<unknown> {
  // A pinned remote's resolved `browserManifestUrl` IS the manifest document
  // (hashed name); plain remote URLs are bases that the fixed name appends to.
  const target = url.endsWith(".json") ? url : manifestUrl(url);
  const res = await fetchRaw(target, {}, timeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  return res.json();
}

function listFederationRemotes(bosConfig: BosConfig): Array<{ role: string; url: string }> {
  const out: Array<{ role: string; url: string }> = [];
  for (const role of ["api", "auth"] as const) {
    const url = readProductionUrl((bosConfig?.app as Record<string, unknown> | undefined)?.[role]);
    if (url) out.push({ role, url });
  }
  for (const [id, remote] of Object.entries(bosConfig?.plugins ?? {})) {
    const url = readProductionUrl(remote);
    if (url) out.push({ role: id, url });
  }
  return out;
}

interface UiCompositionRemote {
  remote: string;
  url: string;
  reachable: boolean;
  ok: boolean;
  reason?: string;
}

interface UiCompositionReport {
  ok: boolean;
  remotes: UiCompositionRemote[];
}

/**
 * The UI composition compat check (#546) — mf check's mirror of the host's
 * boot guard. The core UI remote is the composition's shared-singleton
 * provider; plugin UI remotes are consumers. Any singleton named by two or
 * more UI manifests at different versions fails the composition at
 * `mf.loadRemote` with the federation runtime's cryptic negotiation error —
 * this names the remotes and versions instead. Server remotes (api/auth) are
 * intentionally out of scope: the host-side `checkFederationCompat` covers
 * them against the host's own core map.
 */
export async function checkUiCompositionCompat(
  bosConfig: BosConfig | null,
  opts: { timeoutMs?: number } = {},
): Promise<UiCompositionReport> {
  const timeoutMs = opts.timeoutMs ?? 15_000;

  const uiRemotes: Array<{ remote: string; url: string }> = [];
  const pushRemote = (remote: string, entry: unknown): void => {
    const asRef = entry as { browserManifestUrl?: string; production?: string };
    const url =
      typeof asRef?.browserManifestUrl === "string" && asRef.browserManifestUrl
        ? asRef.browserManifestUrl
        : readProductionUrl(entry);
    if (url) uiRemotes.push({ remote, url });
  };
  pushRemote("app.ui", (bosConfig?.app as Record<string, unknown> | undefined)?.ui);
  for (const [id, remote] of Object.entries(bosConfig?.plugins ?? {})) {
    if (!remote || typeof remote === "string") continue;
    const ui = (remote as BosPluginRef).ui;
    if (ui) pushRemote(`plugins.${id}.ui`, ui);
  }

  if (uiRemotes.length === 0) return { ok: true, remotes: [] };

  const resolved = await Promise.all(
    uiRemotes.map(async ({ remote, url }) => {
      try {
        const manifest = (await fetchManifest(url, timeoutMs)) as RemoteManifest;
        return { remote, url, reachable: true, shared: manifest.shared ?? [] };
      } catch (e) {
        return {
          remote,
          url,
          reachable: false,
          shared: [] as Array<{ name: string; version?: string }>,
          reason: e instanceof Error ? e.message : String(e),
        };
      }
    }),
  );

  const byName = new Map<string, Array<{ remote: string; version: string }>>();
  for (const entry of resolved) {
    for (const dep of entry.shared) {
      if (typeof dep.version !== "string") continue;
      const uses = byName.get(dep.name) ?? [];
      uses.push({ remote: entry.remote, version: dep.version });
      byName.set(dep.name, uses);
    }
  }

  const remotes: UiCompositionRemote[] = resolved.map((entry) => {
    if (!entry.reachable) {
      return {
        remote: entry.remote,
        url: uiRemotes.find((s) => s.remote === entry.remote)!.url,
        reachable: false,
        ok: false,
        reason: entry.reason,
      };
    }
    const skewed = [...byName.entries()].flatMap(([name, uses]) => {
      const first = uses[0]!;
      const diverged = uses.find((use) => use.version !== first.version);
      return diverged ? [name] : [];
    });
    if (skewed.length === 0) {
      return {
        remote: entry.remote,
        url: uiRemotes.find((s) => s.remote === entry.remote)!.url,
        reachable: true,
        ok: true,
      };
    }
    return {
      remote: entry.remote,
      url: uiRemotes.find((s) => s.remote === entry.remote)!.url,
      reachable: true,
      ok: false,
      reason: `shared singleton skew across UI remotes: ${skewed
        .map((name) => {
          const uses = byName.get(name)!;
          return `${name} is ${uses.map((use) => `${use.remote}=${use.version}`).join(", ")}`;
        })
        .join("; ")}`,
    };
  });

  return { ok: remotes.every((remote) => remote.ok), remotes };
}

function readProductionUrl(entry: unknown): string | null {
  if (typeof entry === "string") return entry.length > 0 ? entry : null;
  if (entry && typeof (entry as BosPluginRef).production === "string") {
    const url = (entry as BosPluginRef).production!;
    return url.length > 0 ? url : null;
  }
  return null;
}

interface RemoteManifest {
  metaData?: { pluginVersion?: string };
  shared?: Array<{ name: string; version?: string; requiredVersion?: string | null }>;
  exposes?: Array<{ name?: string; id?: string }>;
}

export interface UiCapabilityExpose {
  name: string;
  present: boolean;
}

export interface UiCapabilityReport {
  ok: boolean;
  reachable: boolean;
  web: UiCapabilityExpose[];
  node: UiCapabilityExpose[];
  reason?: string;
}

const mfManifestUrlOf = (entryUrl: string): string | null => {
  const slash = entryUrl.lastIndexOf("/");
  return slash < 0 ? null : `${entryUrl.slice(0, slash + 1)}mf-manifest.json`;
};

export async function checkUiCapabilities(
  bosConfig: BosConfig | null,
  opts: { timeoutMs?: number } = {},
): Promise<UiCapabilityReport | null> {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const entry = (bosConfig?.app as Record<string, unknown> | undefined)?.ui;
  const production = readProductionUrl(entry);
  if (!production) return null;

  const ssrUrl =
    entry && typeof entry === "object" && typeof (entry as { ssr?: unknown }).ssr === "string"
      ? (entry as { ssr: string }).ssr
      : null;

  const webUrl = mfManifestUrlOf(production);
  const nodeUrl = ssrUrl ? mfManifestUrlOf(ssrUrl) : null;

  const exposesOf = (manifest: unknown): string[] =>
    ((manifest as { exposes?: Array<{ name?: string; id?: string }> }).exposes ?? [])
      .map((expose) => (expose.name ?? expose.id ?? "").replace(/^\.\//, ""))
      .filter(Boolean);

  const required = CORE_UI_REQUIRED_CAPABILITIES;
  const exposeName = (name: string): string => name.replace(/^\.\//, "");
  const report = (web: UiCapabilityExpose[], node: UiCapabilityExpose[]): UiCapabilityReport => ({
    ok: [...web, ...node].every((expose) => expose.present),
    reachable: true,
    web,
    node,
  });

  let webManifest: unknown;
  try {
    if (!webUrl) throw new Error(`cannot derive the mf-manifest URL from "${production}"`);
    webManifest = await fetchManifest(webUrl, timeoutMs);
  } catch (e) {
    return {
      ok: false,
      reachable: false,
      web: required.web.map((name) => ({ name, present: false })),
      node: [],
      reason: `web mf-manifest unreachable (${webUrl ?? production}): ${e instanceof Error ? e.message : String(e)}`,
    };
  }

  const webNames = new Set(exposesOf(webManifest));
  const web = required.web.map((name) => ({
    name: exposeName(name),
    present: webNames.has(exposeName(name)),
  }));

  let node: UiCapabilityExpose[] = [];
  if (nodeUrl) {
    try {
      const nodeManifest = await fetchManifest(nodeUrl, timeoutMs);
      const nodeNames = new Set(exposesOf(nodeManifest));
      node = required.node.map((name) => ({
        name: exposeName(name),
        present: nodeNames.has(exposeName(name)),
      }));
    } catch (e) {
      return {
        ok: false,
        reachable: false,
        web,
        node: required.node.map((name) => ({ name: exposeName(name), present: false })),
        reason: `ssr mf-manifest unreachable (${nodeUrl}): ${e instanceof Error ? e.message : String(e)}`,
      };
    }
  }

  return report(web, node);
}

export async function checkFederationCompat(
  bosConfig: BosConfig | null,
  opts: { timeoutMs?: number } = {},
): Promise<FederationCompatReport> {
  const timeoutMs = opts.timeoutMs ?? 15_000;

  if (!bosConfig?.app?.host?.production) {
    return { ok: true, hostVersion: null, hostReachable: false, remotes: [] };
  }

  const hostUrl = bosConfig.app.host.production;
  // Probe the pin's immutable coordinates when the slot pins one (#874) —
  // the fixed name at the mutable slot root answers with the newest bytes,
  // so the check would grade the composition the boot will never load.
  // Resolution failure keeps the floating probe (diagnostic surface stays
  // best-effort; the boot path is where the pin is a contract).
  let probeUrl = hostUrl;
  const hostPin = bosConfig.app.host.digest;
  if (hostPin) {
    // Same probe as above (#874): the pin's immutable manifest document.
    try {
      const resolvedPin = await resolveRemoteVersion({ base: hostUrl, digest: hostPin });
      probeUrl = pinnedManifestDocumentUrl(hostUrl, resolvedPin);
    } catch {
      probeUrl = hostUrl;
    }
  }
  let hostManifest: RemoteManifest | null = null;
  let hostReason: string | undefined;
  try {
    hostManifest = (await fetchManifest(probeUrl, timeoutMs)) as RemoteManifest;
  } catch (e) {
    hostReason = e instanceof Error ? e.message : String(e);
  }

  const hostVersion = hostManifest?.metaData?.pluginVersion ?? null;
  const hostShared = (hostManifest?.shared ?? []).filter(
    (s) => typeof s.requiredVersion === "string",
  );

  const remotes = listFederationRemotes(bosConfig);
  const settled = await Promise.allSettled(
    remotes.map(async ({ role, url }) => {
      let manifest: RemoteManifest | null = null;
      let reason: string | undefined;
      try {
        manifest = (await fetchManifest(url, timeoutMs)) as RemoteManifest;
      } catch (e) {
        reason = e instanceof Error ? e.message : String(e);
      }

      const version = manifest?.metaData?.pluginVersion ?? null;
      const versionOk = version !== null && version === hostVersion;

      if (!manifest) {
        return {
          role,
          url,
          reachable: false,
          pluginVersion: null,
          ok: false,
          reason: reason ?? "unreachable",
        } satisfies FederationCompatRemote;
      }

      if (!versionOk) {
        return {
          role,
          url,
          reachable: true,
          pluginVersion: version,
          ok: false,
          reason: hostVersion
            ? `expected pluginVersion=${hostVersion} (host), got ${version ?? "missing"} — redeploy this plugin`
            : `host manifest missing pluginVersion`,
        } satisfies FederationCompatRemote;
      }

      const missingShared: string[] = [];
      const mismatchedShared: string[] = [];
      for (const hostDep of hostShared) {
        const remDep = manifest.shared?.find((s) => s.name === hostDep.name);
        if (!remDep) {
          missingShared.push(`${hostDep.name}@${hostDep.requiredVersion}`);
          continue;
        }
        if (!satisfiesConstraint(remDep.version ?? "", hostDep.requiredVersion!)) {
          mismatchedShared.push(
            `${hostDep.name}: remote=${remDep.version ?? "?"} hostReq=${hostDep.requiredVersion}`,
          );
        }
        if (isEffectCriticalSharedDep(hostDep.name)) {
          const hostVersion = hostDep.version ?? "";
          const remoteVersion = remDep.version ?? "";
          if (remoteVersion && remoteVersion !== hostVersion) {
            mismatchedShared.push(
              `${hostDep.name}: exact-version skew — remote=${remoteVersion} host=${hostVersion} — bundle was built against a different prerelease build; redeploy host and plugin together`,
            );
          }
          const remoteRequired =
            typeof remDep.requiredVersion === "string" ? remDep.requiredVersion.trim() : "";
          if (
            remoteRequired.length > 0 &&
            remoteRequired[0] !== "^" &&
            !satisfiesConstraint(hostVersion, remoteRequired)
          ) {
            mismatchedShared.push(
              `${hostDep.name}: train skew — host=${hostVersion} vs remote requiredVersion=${remoteRequired}`,
            );
          }
        }
      }

      const reasons = [
        ...missingShared.map((d) => `missing shared "${d}" required by host`),
        ...mismatchedShared,
      ];
      return {
        role,
        url,
        reachable: true,
        pluginVersion: version,
        ok: reasons.length === 0,
        reason: reasons[0],
      } satisfies FederationCompatRemote;
    }),
  );

  const remoteReports = settled.map((s, i) => {
    const placeholder = {
      role: remotes[i]!.role,
      url: remotes[i]!.url,
      reachable: false,
      pluginVersion: null,
      ok: false,
    };
    return s.status === "fulfilled" ? s.value : { ...placeholder, reason: String(s.reason) };
  });

  const ok =
    hostManifest !== null &&
    remoteReports.every((r) => r.ok && r.reachable && r.pluginVersion !== null);

  return {
    ok,
    hostVersion,
    hostReachable: hostManifest !== null,
    hostReason,
    remotes: remoteReports,
  };
}

export interface ConsumerUiCapabilityEntry {
  consumer: string;
  source: string;
  expose: string;
  consumed: string[];
  published: string[];
  /** consumed minus published */
  missing: string[];
  reason?: string;
}

export interface ConsumerUiCapabilitiesReport {
  ok: boolean;
  consumers: ConsumerUiCapabilityEntry[];
}

const FORWARD_FACADE = "src/ui.gen.ts";
const REVERSE_FACADE_DIR = "src/ui-remote.gen";
const FACADE_CONSUMED_RE = [
  /export const (\w+) = remoteComponent/g,
  /export type \{([^}]+)\}/g,
  /export \{([^}]+)\}\s*from/g,
];

export function consumedExportsOf(facadeSource: string): string[] {
  const names = new Set<string>();
  for (const regex of FACADE_CONSUMED_RE) {
    regex.lastIndex = 0;
    for (const match of facadeSource.matchAll(regex)) {
      for (const raw of (match[1] ?? "").split(",")) {
        const name = raw
          .trim()
          .replace(/^type\s+/, "")
          .replace(/\s+as\s+.*$/, "");
        if (name && name !== "loadComponents") names.add(name);
      }
    }
  }
  return [...names].sort();
}

interface FacadeSourceRef {
  consumer: string;
  consumerRoot: string;
  facadePath: string;
  sourceKey: string;
  sourceExpose: string;
}

const facadeSourcesOfProject = (
  projectDir: string,
  authored: { app?: Record<string, unknown>; plugins?: Record<string, unknown> },
): FacadeSourceRef[] => {
  const refs: FacadeSourceRef[] = [];
  const pushDir = (consumer: string, consumerRoot: string): void => {
    const forward = join(consumerRoot, FORWARD_FACADE);
    if (existsSync(forward)) {
      refs.push({
        consumer,
        consumerRoot,
        facadePath: forward,
        sourceKey: CORE_UI_PLUGIN_KEY,
        sourceExpose: "./components",
      });
    }
    const reverseDir = join(consumerRoot, REVERSE_FACADE_DIR);
    if (existsSync(reverseDir)) {
      for (const entry of readdirSync(reverseDir)) {
        if (!entry.startsWith("$")) continue;
        const facadePath = join(reverseDir, entry, "ui", "index.ts");
        if (existsSync(facadePath)) {
          refs.push({
            consumer,
            consumerRoot,
            facadePath,
            sourceKey: entry.slice(1),
            sourceExpose: "./ui",
          });
        }
      }
    }
  };
  const coreUi = authored.app?.ui as { path?: string } | undefined;
  const coreRoot = join(projectDir, coreUi?.path ?? "ui");
  if (existsSync(coreRoot)) pushDir("ui", coreRoot);
  const authUi = authored.app?.auth as { ui?: { path?: string; development?: string } } | undefined;
  const authUiRef = authUi?.ui?.development?.replace(/^local:/, "") ?? authUi?.ui?.path;
  const authRoot = authUiRef ? join(projectDir, authUiRef) : null;
  if (authRoot && existsSync(authRoot)) pushDir(authRoot.split(/[\\/]/).pop() ?? "auth", authRoot);
  for (const [key, plugin] of Object.entries(authored.plugins ?? {})) {
    const ui = (plugin as { ui?: { path?: string } }).ui;
    const root = join(projectDir, ui?.path ?? `plugins/${key}/ui`);
    if (existsSync(root)) pushDir(`plugins/${key}/ui`, root);
  }
  return refs;
};

interface SourceCapability {
  expose: string;
  exports: string[];
}

const sourceCapabilityOf = (
  projectDir: string,
  authored: { app?: Record<string, unknown>; plugins?: Record<string, unknown> },
  sourceKey: string,
): SourceCapability | null => {
  const coreUi = authored.app?.ui as { path?: string } | undefined;
  const plugin = (authored.plugins ?? {})[sourceKey] as { ui?: { path?: string } } | undefined;
  const root =
    sourceKey === CORE_UI_PLUGIN_KEY
      ? join(projectDir, coreUi?.path ?? "ui")
      : join(projectDir, plugin?.ui?.path ?? `plugins/${sourceKey}/ui`);
  const manifestPath = join(root, "src", "manifest.gen.json");
  if (!existsSync(manifestPath)) return null;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      components?: Array<{ expose: string; exports: string[] }>;
    };
    const capability = manifest.components?.[0];
    if (!capability) return null;
    return capability;
  } catch {
    return null;
  }
};

export function checkConsumerUiCapabilities(
  projectDir: string,
  authored: BosConfig,
): ConsumerUiCapabilitiesReport {
  const consumers: ConsumerUiCapabilityEntry[] = [];
  let ok = true;
  const loose = authored as unknown as {
    app?: Record<string, unknown>;
    plugins?: Record<string, unknown>;
  };
  for (const ref of facadeSourcesOfProject(projectDir, authored)) {
    const consumed = consumedExportsOf(readFileSync(ref.facadePath, "utf8"));
    const composed =
      ref.sourceKey === CORE_UI_PLUGIN_KEY || Boolean(loose.plugins?.[ref.sourceKey]);
    const sourceCapability = composed ? sourceCapabilityOf(projectDir, loose, ref.sourceKey) : null;
    const relFacade = relative(projectDir, ref.facadePath).split("\\").join("/");
    if (!composed) {
      ok = false;
      consumers.push({
        consumer: relFacade,
        source: ref.sourceKey,
        expose: ref.sourceExpose,
        consumed,
        published: [],
        missing: consumed,
        reason: `source "${ref.sourceKey}" is not composed in this runtime — remove the facade or compose the source`,
      });
      continue;
    }
    if (!sourceCapability) {
      consumers.push({
        consumer: relFacade,
        source: ref.sourceKey,
        expose: ref.sourceExpose,
        consumed,
        published: [],
        missing: [],
        reason: `source "${ref.sourceKey}" publishes no components capability (no src/manifest.gen.json components block)`,
      });
      continue;
    }
    const published = [...sourceCapability.exports].sort();
    const missing = consumed.filter((name) => !published.includes(name));
    if (missing.length > 0) ok = false;
    consumers.push({
      consumer: relFacade,
      source: ref.sourceKey,
      expose: ref.sourceExpose,
      consumed,
      published,
      missing,
    });
  }
  return { ok: ok && consumers.every((c) => !c.reason), consumers };
}
