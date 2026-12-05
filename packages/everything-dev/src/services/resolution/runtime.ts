import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Effect } from "effect";
import {
  containerNameFromKey,
  MANIFEST_FILENAME,
  MF_MANIFEST_FILENAME,
  sanitizeContainerName,
} from "every-plugin/ui/manifest/contract";
import { getProcessEnv } from "../../env/process-env";
import { DEFAULT_HOST_PORT } from "../../infra/ports";
import type {
  BosConfig,
  BosPluginRef,
  JsonObject,
  JsonValue,
  PluginEntryValue,
  RuntimeConfig,
  RuntimePluginConfig,
} from "../../types";
import { fetchJsonOrNull } from "../../utils/http-client";
import { getNetworkIdForAccount } from "../../utils/network";
import { fetchApiPluginManifest } from "../codegen/api-contract";
import {
  type ResolvedRemoteVersion,
  resolvedIntegrityMap,
  resolveRemoteVersion,
} from "../deploy/version-manifest";
import { manifestPluginsToNodes } from "../registry/dag";
import {
  ConfigExtendsError,
  ConfigVersionManifestError,
  emitConfigWarning,
  getEntryAssociatedUi,
  LOCAL_PREFIX,
  type ResolvedComposableReference,
  resolveComposableReference,
  resolveContractOrigin,
} from "./load";
import { type BosEnv, isPlainObject, resolveExtendsRef } from "./merge";
import {
  type PublishedProduction,
  publishedProductionEffect,
  unresolvableProductionMessage,
} from "./published-config";

const warnOutsideEffect = (...args: unknown[]): void => {
  console.warn(...args);
};

interface RuntimeTarget {
  source: "local" | "remote";
  url: string;
  localPath?: string;
  port?: number;
}

export async function buildRuntimePluginsForConfig(
  config: BosConfig,
  baseDir: string,
  env: BosEnv,
  remotePlugins?: string[],
  authoredPluginKeys?: ReadonlySet<string>,
): Promise<Record<string, RuntimePluginConfig> | undefined> {
  const plugins = await resolveRuntimePlugins(
    config.plugins ?? {},
    baseDir,
    env,
    config,
    remotePlugins,
    authoredPluginKeys,
  );
  return Object.keys(plugins).length > 0 ? plugins : undefined;
}

function resolveDevelopmentTarget(
  development: string | undefined,
  production: string | undefined,
  baseDir: string,
  forceSource?: "local" | "remote",
  target?: string,
  extendsRef?: string,
): RuntimeTarget {
  if (forceSource === "remote") {
    return resolveRuntimeTarget(production, baseDir, "remote");
  }
  if (!development) {
    if (production && target) {
      if (extendsRef) {
        emitConfigWarning(`[Config] Resolving "${target}" from ${extendsRef}`);
      } else {
        emitConfigWarning(`[Config] No development target for "${target}", using production`);
      }
    }
    return resolveRuntimeTarget(production, baseDir, "remote");
  }
  const devTarget = resolveRuntimeTarget(development, baseDir);
  if (devTarget.source === "local" && (!devTarget.localPath || !existsSync(devTarget.localPath))) {
    if (production && target) {
      emitConfigWarning(`[Config] Could not load local target for "${target}", using production`);
    }
    return resolveRuntimeTarget(production, baseDir, "remote");
  }
  return devTarget;
}

export interface BuildRuntimeConfigOptions {
  plugins?: Record<string, RuntimePluginConfig>;
  hostSource?: "local" | "remote";
  uiSource?: "local" | "remote";
  apiSource?: "local" | "remote";
  authSource?: "local" | "remote";
  proxy?: string;
}

export const buildRuntimeConfigEffect = Effect.fn("buildRuntimeConfig")(function* (
  config: BosConfig,
  baseDir: string,
  env: BosEnv,
  options?: BuildRuntimeConfigOptions,
): Effect.fn.Return<RuntimeConfig, ConfigExtendsError | ConfigVersionManifestError> {
  const uiConfig = config.app.ui;
  const apiConfig = config.app.api;
  const authConfig = config.app.auth;
  const forcedRemote = {
    ui: options?.uiSource === "remote",
    api: options?.apiSource === "remote",
    auth: options?.authSource === "remote",
    host: options?.hostSource === "remote",
  };
  const published: PublishedProduction | null =
    env === "development" && Object.values(forcedRemote).some(Boolean)
      ? yield* publishedProductionEffect(config)
      : null;
  const resolveProduction = (key: keyof typeof forcedRemote, authored: string | undefined) =>
    forcedRemote[key] && !authored ? published?.[key] : authored;
  const uiRuntime =
    env === "development"
      ? resolveDevelopmentTarget(
          uiConfig.development,
          resolveProduction("ui", uiConfig.production),
          baseDir,
          options?.uiSource,
          "app.ui",
        )
      : resolveRuntimeTarget(uiConfig.production, baseDir, "remote");
  const apiRuntime =
    env === "development"
      ? resolveDevelopmentTarget(
          apiConfig.development,
          resolveProduction("api", apiConfig.production),
          baseDir,
          options?.apiSource,
          "app.api",
        )
      : resolveRuntimeTarget(apiConfig.production, baseDir, "remote");
  const authExtendsRef = authConfig?.extends
    ? resolveExtendsRef(authConfig.extends, env)
    : undefined;
  const authRuntime = authConfig
    ? env === "development"
      ? resolveDevelopmentTarget(
          authConfig.development,
          resolveProduction("auth", authConfig.production),
          baseDir,
          options?.authSource,
          "app.auth",
          authExtendsRef,
        )
      : resolveRuntimeTarget(authConfig.production, baseDir, "remote")
    : undefined;

  const hostConfig = config.app.host;
  const hostRuntime =
    env === "development"
      ? resolveDevelopmentTarget(
          hostConfig.development,
          resolveProduction("host", hostConfig.production),
          baseDir,
          options?.hostSource,
          "app.host",
        )
      : resolveRuntimeTarget(hostConfig.production, baseDir, "remote");
  if (env === "development") {
    if (forcedRemote.ui && !uiRuntime.url) {
      return yield* new ConfigExtendsError({
        message: unresolvableProductionMessage("app.ui", "--ui remote", config, published),
      });
    }
    if (forcedRemote.api && !apiRuntime.url) {
      return yield* new ConfigExtendsError({
        message: unresolvableProductionMessage("app.api", "--api remote", config, published),
      });
    }
    if (authConfig && authRuntime && forcedRemote.auth && !authRuntime.url) {
      return yield* new ConfigExtendsError({
        message: unresolvableProductionMessage("app.auth", "--auth remote", config, published),
      });
    }
    if (forcedRemote.host && !hostRuntime.url) {
      return yield* new ConfigExtendsError({
        message: unresolvableProductionMessage("app.host", "--host remote", config, published),
      });
    }
  }

  const hostListeningUrl =
    env === "development"
      ? resolveDevelopmentHostUrl(hostConfig.development)
      : `http://localhost:${getProcessEnv("PORT") ?? DEFAULT_HOST_PORT}`;

  const hostIsRemote = hostRuntime.source === "remote";
  const uiIsRemote = uiRuntime.source === "remote";
  const apiIsRemote = apiRuntime.source === "remote";
  const resolvedApiName = resolvePluginRuntimeName(apiConfig.name, apiRuntime.localPath, "api");

  const authEntry = yield* Effect.tryPromise({
    try: async () => {
      if (!authConfig || !authRuntime) return undefined;
      if (!authRuntime.localPath && !authRuntime.url) return undefined;
      let authName = resolvePluginRuntimeName(authConfig.name, authRuntime.localPath, "auth");
      if (
        authRuntime.source === "remote" &&
        authRuntime.url &&
        !authRuntime.localPath &&
        typeof authConfig.name !== "string"
      ) {
        authName = await resolveRemotePluginRuntimeName(authRuntime.url, authName);
      }
      return {
        name: authName,
        extendsRef: authExtendsRef,
        url: authRuntime.url,
        entry: authRuntime.url
          ? `${authRuntime.url}/${MF_MANIFEST_FILENAME}`
          : `/${MF_MANIFEST_FILENAME}`,
        localPath: authRuntime.localPath,
        port: authRuntime.port,
        source: authRuntime.source,
        proxy: authConfig.proxy,
        variables: authConfig.variables,
        secrets: authConfig.secrets,
        integrity: authRuntime.source === "remote" ? authConfig.integrity : undefined,
        shared: authConfig.shared,
        ui: buildRuntimeUiConfig(
          "auth",
          env,
          getEntryAssociatedUi(authConfig as Partial<BosPluginRef>),
          baseDir,
          options?.authSource,
        ),
      };
    },
    catch: (cause) => new ConfigExtendsError({ message: String(cause), cause }),
  });

  const explicitPlugins =
    options?.plugins && Object.keys(options.plugins).length > 0 ? options.plugins : undefined;
  const runtimePlugins: Record<string, RuntimePluginConfig> = { ...explicitPlugins };
  if (authEntry && !runtimePlugins.auth) {
    runtimePlugins.auth = authEntry;
  }

  const result: RuntimeConfig = {
    env,
    account: config.account,
    domain: config.domain,
    title: config.title,
    description: config.description,
    networkId: getNetworkIdForAccount(config.account),
    repository: config.repository,
    host: {
      name: "host",
      url: hostListeningUrl,
      entry: `${hostListeningUrl}/${MF_MANIFEST_FILENAME}`,
      localPath: hostRuntime.localPath,
      port:
        env === "development"
          ? parsePort(hostListeningUrl)
          : Number(getProcessEnv("PORT")) || DEFAULT_HOST_PORT,
      secrets: hostConfig.secrets,
      integrity: hostIsRemote ? hostConfig.integrity : undefined,
      source: hostRuntime.source,
      remoteUrl: hostIsRemote ? hostRuntime.url : undefined,
    },
    ui: {
      name: resolvePluginRuntimeName(uiConfig.name, uiRuntime.localPath, "ui"),
      url: uiRuntime.url,
      entry: uiRuntime.url
        ? `${uiRuntime.url}/${MF_MANIFEST_FILENAME}`
        : `/${MF_MANIFEST_FILENAME}`,
      publicUrl: typeof uiConfig.publicUrl === "string" ? uiConfig.publicUrl : undefined,
      localPath: uiRuntime.localPath,
      port: uiRuntime.port,
      ssrUrl: uiIsRemote ? uiConfig.ssr : undefined,
      ssrIntegrity: uiIsRemote ? uiConfig.ssrIntegrity : undefined,
      integrity: uiIsRemote ? uiConfig.integrity : undefined,
      source: uiRuntime.source,
    },
    api: {
      name: resolvedApiName,
      url: apiRuntime.url,
      entry: apiRuntime.url
        ? `${apiRuntime.url}/${MF_MANIFEST_FILENAME}`
        : `/${MF_MANIFEST_FILENAME}`,
      localPath: apiRuntime.localPath,
      port: apiRuntime.port,
      source: apiRuntime.source,
      proxy: options?.proxy ?? apiConfig.proxy,
      variables: apiConfig.variables,
      secrets: apiConfig.secrets,
      integrity: apiIsRemote ? apiConfig.integrity : undefined,
      shared: apiConfig.shared,
      requires: apiConfig.requires ? normalizeStringArray(apiConfig.requires) : undefined,
    },
    auth: authEntry,
    plugins: Object.keys(runtimePlugins).length > 0 ? runtimePlugins : undefined,
  };

  yield* Effect.tryPromise({
    try: async () => {
      // catch-all diagnostics: a failed discovery fetch degrades to a
      // warning, never fails the runtime config build
      try {
        if (result.api.source !== "remote" || !result.api.url) return;
        const manifest = await fetchApiPluginManifest(result.api.url);
        const manifestPluginEntries: Array<{ key: string; config: RuntimePluginConfig }> = [];
        if (manifest.plugins?.length) {
          for (const node of manifestPluginsToNodes(manifest.plugins)) {
            if (!result.plugins?.[node.key]) {
              manifestPluginEntries.push({
                key: node.key,
                config: {
                  name: node.name,
                  url: node.url,
                  entry: node.entry,
                  source: "remote",
                  requires: node.requires,
                  secrets: node.secrets,
                  variables: node.variables,
                },
              });
              if (node.secrets) {
                for (const secretName of node.secrets) {
                  if (!getProcessEnv(secretName)) {
                    warnOutsideEffect(
                      `[Config] Plugin "${node.key}" (discovered from manifest) expects secret "${secretName}" but it is not set in the environment.`,
                    );
                  }
                }
              }
            }
          }
        }
        if (manifest.requires?.length) {
          const existing = new Set(result.api.requires ?? []);
          for (const dep of manifest.requires) {
            if (!existing.has(dep)) {
              result.api.requires = [...(result.api.requires ?? []), dep];
            }
          }
        }
        if (manifestPluginEntries.length > 0) {
          if (!result.plugins) result.plugins = {};
          for (const { key, config: pluginConfig } of manifestPluginEntries) {
            if (!result.plugins[key]) {
              result.plugins[key] = pluginConfig;
            }
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warnOutsideEffect(`[Config] Failed to fetch API plugin manifest for discovery: ${message}`);
      }
    },
    catch: (cause) => new ConfigExtendsError({ message: String(cause), cause }),
  });

  yield* Effect.tryPromise({
    try: () => deriveVersionManifestFields(result, config, env, published),
    catch: (cause) => new ConfigVersionManifestError({ message: String(cause), cause }),
  });

  return result;
});

/**
 * Version-manifest derivation: for every remote remote,
 * resolve its `pin` (fetch + SRI-verify the pinned manifest, process-cached
 * per pin) and stamp the derived entry-level fields — `entryUrl` (hashed
 * container entry), the browser-manifest `entry`, and entry-level
 * `integrity`/`ssrIntegrity`/`ssrEntryUrl` — so consumers load immutable
 * hashed bytes without knowing the pointer indirection.
 *
 * Pinned remote remotes derive in every environment, development included —
 * hash-canonical bundles never serve the fixed-name dev entry, so a dev
 * consumer pointing at remote production remotes needs the same `entryUrl`
 * stamps or its readiness probe 404s forever. Unpinned remote remotes skip
 * silently in development (a local-links resolution has nothing to pin);
 * outside development they fail loud — the deploy train pins every
 * workspace it uploads, so a manifest-less remote there is a
 * pre-atomic-deploy config.
 */
async function deriveVersionManifestFields(
  result: RuntimeConfig,
  config: BosConfig,
  env: BosEnv,
  published: PublishedProduction | null = null,
): Promise<void> {
  const isDev = env === "development";

  const slotConfigFor = (
    key: string,
    slotConfig: { digest?: unknown; production?: unknown } | undefined,
  ): { digest?: unknown; production?: unknown } | undefined => {
    if (slotConfig?.production !== undefined) return slotConfig;
    const pin = published?.pins[key];
    if (!pin) return slotConfig;
    return { ...(slotConfig ?? {}), production: pin.url, digest: pin.digest };
  };

  const derive = async (
    label: string,
    rawSlotConfig: { digest?: unknown; production?: unknown } | undefined,
    remote:
      | {
          url?: string;
          remoteUrl?: string;
          source?: string;
          digest?: { manifest: string; integrity: string };
        }
      | undefined,
    apply: (resolved: ResolvedRemoteVersion) => void,
  ): Promise<void> => {
    if (!remote || remote.source !== "remote" || !remote.url) return;
    const pinKey = label.startsWith("app.")
      ? label.slice(4)
      : label.startsWith("plugins.")
        ? label.slice(8)
        : label;
    const slotConfig = slotConfigFor(pinKey, rawSlotConfig);
    // A config without a production form (a dev resolution materialized
    // under NODE_ENV=production) has no deployment artifacts to pin — the
    // remote URL is the local listening fallback. Pin enforcement is for
    // published configs.
    const slotWithProduction = slotConfig as { production?: unknown } | undefined;
    if (!slotWithProduction || slotWithProduction.production === undefined) return;
    const rawDigest = slotConfig?.digest as { manifest?: unknown; integrity?: unknown } | undefined;
    const digest =
      rawDigest &&
      typeof rawDigest.manifest === "string" &&
      rawDigest.manifest &&
      typeof rawDigest.integrity === "string" &&
      rawDigest.integrity
        ? { manifest: rawDigest.manifest, integrity: rawDigest.integrity }
        : undefined;
    if (!digest) {
      if (isDev) return;
      throw new Error(
        `remote "${label}" (${remote.url}) carries no version-manifest digest — remote remotes must pin ` +
          `a version manifest outside development (pre-atomic-deploy config; redeploy required)`,
      );
    }
    // The pin resolves against the remote's REMOTE base — the host remote's `url`
    // is its own listening origin (the bytes it would serve don't exist
    // there); its `remoteUrl` carries the deployment bundle base.
    let resolved: ResolvedRemoteVersion;
    try {
      resolved = await resolveRemoteVersion({ base: remote.remoteUrl ?? remote.url, digest });
    } catch (cause) {
      if (isDev) {
        warnOutsideEffect(
          `[Config] Version-manifest digest for "${label}" (${digest.manifest}) failed to resolve, ` +
            `continuing unpinned (development): ${cause instanceof Error ? cause.message : String(cause)}`,
        );
        return;
      }
      throw cause;
    }
    // The serving-generation digest derives from the pointer inputs — stamp
    // the normalized pin coordinates onto the slot so the runtime config is
    // self-describing (ADR 0046).
    remote.digest = { manifest: digest.manifest, integrity: digest.integrity };
    apply(resolved);
  };

  const applyUi = (ui: RuntimePluginConfig["ui"], r: ResolvedRemoteVersion): void => {
    if (!ui) return;
    ui.entryUrl = r.entryUrl;
    ui.entry = r.browserManifestUrl ?? ui.entry;
    ui.browserManifestUrl = r.browserManifestUrl;
    ui.integrity = r.entryIntegrity;
    ui.ssrEntryUrl = r.ssrEntryUrl;
    ui.ssrIntegrity = r.ssrIntegrity ?? ui.ssrIntegrity;
    ui.manifestIntegrity = r.files?.[MANIFEST_FILENAME] ?? ui.manifestIntegrity;
    // The compose manifest rides the pin's immutable version directory (#826)
    // — reading the fixed name at the mutable slot root re-introduces the
    // generation skew the parity check exists to catch. Legacy pins (no dir)
    // leave it unset: the compose falls back to the slot root.
    if (r.dir) {
      ui.manifestUrl = `${r.base.replace(/\/$/, "")}/${r.dir}/${MANIFEST_FILENAME}`;
    }
    ui.sharedVersions = r.sharedVersions;
  };

  await derive("app.host", config.app.host, result.host, (r) => {
    result.host.entryUrl = r.entryUrl;
    result.host.integrity = r.entryIntegrity;
  });
  await derive("app.ui", config.app.ui, result.ui, (r) => applyUi(result.ui, r));
  await derive("app.api", config.app.api, result.api, (r) => {
    result.api.entryUrl = r.entryUrl;
    result.api.integrity = r.entryIntegrity;
    result.api.integrityMap = resolvedIntegrityMap(r);
  });
  if (result.auth) {
    await derive("app.auth", config.app.auth ?? undefined, result.auth, (r) => {
      result.auth!.entryUrl = r.entryUrl;
      result.auth!.integrity = r.entryIntegrity;
      result.auth!.integrityMap = resolvedIntegrityMap(r);
    });
    await derive(
      "app.auth.ui",
      getEntryAssociatedUi((config.app.auth ?? {}) as Partial<BosPluginRef>),
      result.auth.ui,
      (r) => applyUi(result.auth!.ui, r),
    );
  }
  for (const [key, plugin] of Object.entries(result.plugins ?? {})) {
    let pluginConfig = config.plugins?.[key];
    // The auth mirror (config.ts adds plugins.auth when the authored config
    // has no plugins.auth entry) derives from the app.auth remote — it is the
    // only compose surface for the auth ui, and its pins live on app.auth.
    const isAuthMirror =
      key === "auth" && result.auth && (plugin === result.auth || plugin.url === result.auth.url);
    if ((!pluginConfig || typeof pluginConfig === "string") && isAuthMirror) {
      pluginConfig = config.app.auth ?? undefined;
    }
    if (!pluginConfig || typeof pluginConfig === "string") continue;
    await derive(`plugins.${key}`, pluginConfig, plugin, (r) => {
      plugin.entryUrl = r.entryUrl;
      plugin.integrity = r.entryIntegrity;
      plugin.integrityMap = resolvedIntegrityMap(r);
    });
    await derive(
      `plugins.${key}.ui`,
      getEntryAssociatedUi(pluginConfig as Partial<BosPluginRef>),
      plugin.ui,
      (r) => applyUi(plugin.ui, r),
    );
  }
}

export async function buildRuntimeConfig(
  config: BosConfig,
  baseDir: string,
  env: BosEnv,
  options?: BuildRuntimeConfigOptions,
): Promise<RuntimeConfig> {
  return Effect.runPromise(buildRuntimeConfigEffect(config, baseDir, env, options));
}

type PluginOverrideValue = PluginEntryValue | null | false;

function normalizePluginEntry(raw: PluginOverrideValue): BosPluginRef | null | false {
  if (raw === null || raw === false) return raw;
  if (typeof raw === "string") {
    return { extends: raw };
  }
  return raw;
}

const resolveRuntimePluginsEffect = Effect.fn("resolveRuntimePlugins")(function* (
  plugins: Record<string, PluginOverrideValue>,
  baseDir: string,
  env: BosEnv,
  config: BosConfig,
  remotePlugins?: string[],
  authoredPluginKeys?: ReadonlySet<string>,
): Effect.fn.Return<Record<string, RuntimePluginConfig>, ConfigExtendsError> {
  const entries = Object.entries(plugins)
    .map(([pluginId, rawInput]) => ({
      pluginId,
      normalized: normalizePluginEntry(rawInput),
    }))
    .filter(
      (entry): entry is { pluginId: string; normalized: BosPluginRef } =>
        entry.normalized !== null && entry.normalized !== false,
    );

  const forcedRemote = (pluginId: string): boolean =>
    remotePlugins !== undefined && (remotePlugins.length === 0 || remotePlugins.includes(pluginId));
  const published: PublishedProduction | null =
    remotePlugins !== undefined &&
    entries.some(({ pluginId, normalized }) => forcedRemote(pluginId) && !normalized.production)
      ? yield* publishedProductionEffect(config)
      : null;

  const droppedInherited: string[] = [];
  const resolved = yield* Effect.forEach(
    entries,
    ({ pluginId, normalized }) =>
      Effect.gen(function* () {
        const hasProxy = typeof normalized.proxy === "string" && normalized.proxy.length > 0;
        const conflicted = (["extends", "development", "production", "ui"] as const).filter(
          (field) => normalized[field] !== undefined,
        );
        if (hasProxy && conflicted.length > 0) {
          throw new ConfigExtendsError({
            message: `Plugin "${pluginId}" declares proxy (call-only) alongside ${conflicted.join(", ")} — a call-only entry declares proxy + contract (+ secrets) only; the proxy value is the traffic endpoint.`,
          });
        }
        if (normalized.contract && !hasProxy) {
          throw new ConfigExtendsError({
            message: `Plugin "${pluginId}" declares contract without proxy — contract is the call-only types locator; add proxy: "<live app origin>" to point the client at the traffic endpoint.`,
          });
        }

        if (hasProxy) {
          return yield* resolveCallOnlyEntry(pluginId, normalized, baseDir, env);
        }

        const resolvedReference = yield* Effect.tryPromise({
          try: () => resolveComposableReference(normalized, baseDir, env, `plugins.${pluginId}`),
          catch: (cause) => new ConfigExtendsError({ message: String(cause), cause }),
        });

        const forceSource =
          remotePlugins === undefined
            ? undefined
            : remotePlugins.length === 0 || remotePlugins.includes(pluginId)
              ? ("remote" as const)
              : undefined;
        const publishedUrl =
          forceSource === "remote" && typeof resolvedReference.entry.production !== "string"
            ? published?.plugins[pluginId]
            : undefined;
        const pluginRuntime = buildRuntimePluginConfig(
          pluginId,
          env,
          publishedUrl
            ? {
                ...resolvedReference,
                entry: { ...resolvedReference.entry, production: publishedUrl },
              }
            : resolvedReference,
          forceSource,
        );

        if (!pluginRuntime.localPath && !pluginRuntime.url) {
          if (forceSource === "remote") {
            throw new ConfigExtendsError({
              message: unresolvableProductionMessage(
                `Plugin "${pluginId}"`,
                "--remote-plugins",
                config,
                published,
              ),
            });
          }
          if (authoredPluginKeys?.has(pluginId)) {
            // KEEP: warn per-entry, never throw — declaring children (ADR 0057) author
            // local refs whose workspaces may be absent; the hard refusal lives in the
            // plugin-add write gate, where the broken entry is written.
            if (typeof normalized.development === "string") {
              emitConfigWarning(
                `plugins.${pluginId} is authored as a local plugin but resolves to nothing — check the path exists, or pin a production URL`,
              );
            }
            return null;
          }
          droppedInherited.push(pluginId);
          return null;
        }

        if (
          pluginRuntime.source === "remote" &&
          pluginRuntime.url &&
          !pluginRuntime.localPath &&
          typeof resolvedReference.entry.name !== "string"
        ) {
          pluginRuntime.name = yield* Effect.tryPromise({
            try: () => resolveRemotePluginRuntimeName(pluginRuntime.url, pluginRuntime.name),
            catch: (cause) => new ConfigExtendsError({ message: String(cause), cause }),
          });
        }

        return [pluginId, pluginRuntime] as const;
      }),
    { concurrency: "unbounded" },
  );

  const out: Record<string, RuntimePluginConfig> = {};
  for (const entry of resolved) {
    if (entry) {
      out[entry[0]] = entry[1];
    }
  }

  const dropped = [...droppedInherited].sort();
  if (dropped.length > 0) {
    emitConfigWarning(
      `dropped ${dropped.length} inherited plugins that resolve to nothing: ${dropped.join(", ")}`,
    );
  }

  return out;
});

function resolveRuntimePlugins(
  plugins: Record<string, PluginOverrideValue>,
  baseDir: string,
  env: BosEnv,
  config: BosConfig,
  remotePlugins?: string[],
  authoredPluginKeys?: ReadonlySet<string>,
): Promise<Record<string, RuntimePluginConfig>> {
  return Effect.runPromise(
    resolveRuntimePluginsEffect(plugins, baseDir, env, config, remotePlugins, authoredPluginKeys),
  );
}

async function resolveRemotePluginRuntimeName(baseUrl: string, fallback: string): Promise<string> {
  const manifest = await fetchJsonOrNull<{
    plugin?: { name?: unknown };
  }>(`${baseUrl.replace(/\/$/, "")}/plugin.manifest.json`, { retries: 2 });

  return typeof manifest?.plugin?.name === "string" && manifest.plugin.name.length > 0
    ? manifest.plugin.name
    : fallback;
}

function buildRuntimePluginConfig(
  pluginId: string,
  env: BosEnv,
  resolved: ResolvedComposableReference,
  forceSource?: "local" | "remote",
): RuntimePluginConfig {
  const source = resolved.entry;
  const development = typeof source.development === "string" ? source.development : undefined;
  const production = typeof source.production === "string" ? source.production : undefined;

  if (production?.startsWith("bos://")) {
    throw new ConfigExtendsError({
      message: `Plugin "${pluginId}" has unsupported production target "${production}". Use extends: "bos://account/domain" for plugin configs or a CDN URL for production.`,
    });
  }

  const pluginExtendsRef = source.extends ? resolveExtendsRef(source.extends, env) : undefined;

  const runtimeTarget =
    env === "development"
      ? resolveDevelopmentTarget(
          development,
          production,
          resolved.providerBaseDir,
          forceSource,
          `plugins.${pluginId}`,
          pluginExtendsRef,
        )
      : resolveRuntimeTarget(production, resolved.providerBaseDir, "remote");
  const apiName = resolvePluginRuntimeName(source.name, runtimeTarget.localPath, pluginId);

  const ui = buildRuntimeUiConfig(
    pluginId,
    env,
    resolved.associatedUi,
    resolved.providerBaseDir,
    forceSource,
  );

  const routes = source.routes;

  return {
    name: apiName,
    url: runtimeTarget.url,
    entry: runtimeTarget.url
      ? `${runtimeTarget.url.replace(/\/$/, "")}/${MF_MANIFEST_FILENAME}`
      : `/${MF_MANIFEST_FILENAME}`,
    source: runtimeTarget.source,
    extendsRef: pluginExtendsRef,
    localPath: runtimeTarget.localPath,
    port: runtimeTarget.port,
    proxy: typeof source.proxy === "string" ? source.proxy : undefined,
    variables: normalizeJsonRecord(source.variables),
    secrets: normalizeStringArray(source.secrets),
    shared: source.shared,
    connectSrc: normalizeStringArray(source.connectSrc),
    integrity: runtimeTarget.source === "remote" ? source.integrity : undefined,
    ui,
    routes,
    requires: source.requires ? normalizeStringArray(source.requires) : undefined,
  };
}

/**
 * Resolve one call-only entry: the proxy value is the traffic endpoint and
 * the `contract` locator resolves to the types origin. The structural guards
 * (conflicting fields, contract presence) run in the resolution loop; this
 * assumes they passed.
 */
const resolveCallOnlyEntry = Effect.fn("resolveCallOnlyEntry")(function* (
  pluginId: string,
  source: BosPluginRef,
  baseDir: string,
  env: BosEnv,
): Effect.fn.Return<[string, RuntimePluginConfig], ConfigExtendsError> {
  if (typeof source.contract !== "string" || source.contract.length === 0) {
    throw new ConfigExtendsError({
      message: `Plugin "${pluginId}" declares proxy (call-only) without a contract locator — add contract: "bos://account/gateway#app.api" pointing at the deployed app whose API it consumes.`,
    });
  }

  const contractUrl = yield* Effect.tryPromise({
    try: () => resolveContractOrigin(source.contract!, baseDir, env),
    catch: (cause) =>
      new ConfigExtendsError({
        message: `Plugin "${pluginId}" contract locator failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      }),
  });

  const proxyUrl = source.proxy!.replace(/\/$/, "");
  return [
    pluginId,
    {
      name: resolvePluginRuntimeName(source.name, undefined, pluginId),
      url: proxyUrl,
      // "" is the honest "no artifact": call-only entries federation-load
      // nothing, so there is no mf-manifest to point at — but the entry
      // field itself is required by FederationEntrySchema.
      entry: "",
      source: "remote",
      port: parsePort(proxyUrl),
      proxy: proxyUrl,
      contractUrl,
      secrets: normalizeStringArray(source.secrets),
      connectSrc: normalizeStringArray(source.connectSrc),
      requires: source.requires ? normalizeStringArray(source.requires) : undefined,
    },
  ] as [string, RuntimePluginConfig];
});

/**
 * Resolve a plugin entry's associated ui surface (`plugins.<id>.ui` / legacy
 * `plugins.<id>.app.ui`) into the runtime ui config. Extracted so app-remote
 * entries (app.auth) resolve their ui the same way.
 */
function buildRuntimeUiConfig(
  pluginId: string,
  env: BosEnv,
  uiConfig: Record<string, unknown> | undefined,
  providerBaseDir: string,
  forceSource?: "local" | "remote",
): RuntimePluginConfig["ui"] {
  const uiDevelopment =
    typeof uiConfig?.development === "string" ? uiConfig.development : undefined;
  const uiProduction = typeof uiConfig?.production === "string" ? uiConfig.production : undefined;
  const uiRuntime =
    uiConfig && (uiDevelopment || uiProduction)
      ? env === "development"
        ? resolveDevelopmentTarget(
            uiDevelopment,
            uiProduction,
            providerBaseDir,
            forceSource,
            `plugins.${pluginId}.ui`,
          )
        : resolveRuntimeTarget(uiProduction, providerBaseDir, "remote")
      : undefined;
  if (!uiRuntime) return undefined;
  // A remote ui target with no URL is not a deployable surface (e.g. a
  // plugin ui entry with only a development key) — dropping it here keeps
  // the phantom source out of runtime resolution and client payloads.
  if (uiRuntime.source === "remote" && !uiRuntime.url) return undefined;

  return {
    name: resolveUiRuntimeName(uiConfig, uiRuntime.localPath, pluginId),
    url: uiRuntime.url,
    entry: uiRuntime.url
      ? `${uiRuntime.url.replace(/\/$/, "")}/${MF_MANIFEST_FILENAME}`
      : `/${MF_MANIFEST_FILENAME}`,
    source: uiRuntime.source,
    publicUrl: typeof uiConfig?.publicUrl === "string" ? uiConfig.publicUrl : undefined,
    localPath: uiRuntime.localPath,
    port: uiRuntime.port,
    integrity:
      uiRuntime.source === "remote" && typeof uiConfig?.integrity === "string"
        ? uiConfig.integrity
        : undefined,
    ssrUrl:
      uiRuntime.source === "remote" && typeof uiConfig?.ssr === "string"
        ? uiConfig.ssr
        : uiRuntime.source === "local"
          ? uiRuntime.url
          : undefined,
    ssrIntegrity:
      uiRuntime.source === "remote" && typeof uiConfig?.ssrIntegrity === "string"
        ? uiConfig.ssrIntegrity
        : undefined,
  };
}

/**
 * MF container identity must match the build (folder-form plugin ui sources
 * build under the sanitized plugin workspace package name): the built
 * package name wins, then the authored name, then a sanitized per-app
 * fallback — never a remote's self-reported name (#1036).
 */
export function resolveUiRuntimeName(
  uiConfig: Record<string, unknown> | undefined,
  localPath: string | undefined,
  key: string,
): string {
  if (localPath) {
    const uiPkgPath = join(localPath, "package.json");
    const pkgPath = existsSync(uiPkgPath) ? uiPkgPath : join(dirname(localPath), "package.json");
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf-8")) as { name?: unknown };
      if (typeof pkg.name === "string" && pkg.name.length > 0) {
        return sanitizeContainerName(pkg.name);
      }
    } catch (e) {
      console.warn(`[Config] Could not read package.json at ${pkgPath}: ${String(e)}`);
    }
  }
  return typeof uiConfig?.name === "string" ? uiConfig.name : containerNameFromKey(key);
}

export function resolvePluginRuntimeName(
  explicitName: string | undefined,
  localPath: string | undefined,
  fallback: string,
): string {
  if (explicitName) {
    return explicitName;
  }

  if (!localPath) {
    return fallback;
  }

  try {
    const packageJsonPath = join(localPath, "package.json");
    const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf-8")) as { name?: unknown };
    if (typeof packageJson.name === "string" && packageJson.name.length > 0) {
      return packageJson.name;
    }
  } catch (e) {
    console.warn(`[Config] Could not read package.json at ${localPath}: ${String(e)}`);
  }

  return fallback;
}

function normalizeJsonValue(value: unknown): JsonValue | undefined {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    return value
      .map((item) => normalizeJsonValue(item))
      .filter((item): item is JsonValue => item !== undefined);
  }

  if (isPlainObject(value)) {
    const out: JsonObject = {};
    for (const [key, raw] of Object.entries(value)) {
      const normalized = normalizeJsonValue(raw);
      if (normalized !== undefined) {
        out[key] = normalized;
      }
    }
    return out;
  }

  return undefined;
}

function normalizeJsonRecord(value: unknown): JsonObject | undefined {
  if (!isPlainObject(value)) return undefined;
  const out: JsonObject = {};
  for (const [key, raw] of Object.entries(value)) {
    const normalized = normalizeJsonValue(raw);
    if (normalized !== undefined) {
      out[key] = normalized;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.filter((item): item is string => typeof item === "string" && item.length > 0);
  return out.length > 0 ? out : undefined;
}

function resolveRuntimeTarget(
  value: string | undefined,
  baseDir: string,
  defaultSource: "local" | "remote" = "remote",
): RuntimeTarget {
  if (!value) {
    return { source: defaultSource, url: "" };
  }

  if (value.startsWith(LOCAL_PREFIX)) {
    const localTarget = value?.slice(LOCAL_PREFIX.length).trim();
    if (!localTarget) {
      throw new ConfigExtendsError({ message: `Invalid local development target: ${value}` });
    }

    const localPath = resolve(baseDir, localTarget);
    if (!existsSync(localPath)) {
      return { source: "local", url: "" };
    }

    return {
      source: "local",
      url: "",
      localPath,
    };
  }

  return {
    source: defaultSource,
    url: value.replace(/\/$/, ""),
    port: parsePort(value),
  };
}

export function isLocalDevelopmentTarget(
  value: string | undefined,
): value is `${typeof LOCAL_PREFIX}${string}` {
  return typeof value === "string" && value.startsWith(LOCAL_PREFIX);
}

export function resolveLocalDevelopmentPath(
  value: string | undefined,
  baseDir: string,
): string | null {
  if (!isLocalDevelopmentTarget(value)) {
    return null;
  }

  const localTarget = value.slice(LOCAL_PREFIX.length).trim();
  return localTarget ? resolve(baseDir, localTarget) : null;
}

export function resolveDevelopmentHostUrl(value: string | undefined): string {
  if (!value || isLocalDevelopmentTarget(value)) {
    return `http://localhost:${DEFAULT_HOST_PORT}`;
  }

  return value.replace(/\/$/, "");
}

export function getHostDevelopmentPort(value: string | undefined): number {
  return parsePort(resolveDevelopmentHostUrl(value));
}

export function parsePort(url: string): number {
  try {
    const parsed = new URL(url);
    return parsed.port ? parseInt(parsed.port, 10) : parsed.protocol === "https:" ? 443 : 80;
  } catch {
    return DEFAULT_HOST_PORT;
  }
}
