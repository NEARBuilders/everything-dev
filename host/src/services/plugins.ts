import { createInstance, getInstance } from "@module-federation/enhanced/runtime";
import { setGlobalFederationInstance } from "@module-federation/runtime-core";
import { Cause, Config, Context, Data, Effect, Layer, Option, Redacted } from "effect";
import type { PluginLoadFailureInfo, PluginWarningInfo } from "every-plugin/errors";
import {
  classifyPluginFailure,
  defaultMissingSecretWarnings,
  PluginRuntimeError,
} from "every-plugin/errors";
import { loadRemoteWithRetry } from "every-plugin/remote-entry";
import {
  type HostSharedEntry,
  mergeSharedMaps,
  type SharedDependencyConfig,
  toHostSharedEntry,
} from "every-plugin/shared-deps-spec";
import type { BosEnv } from "everything-dev/config";
import { IntegrityRegistry, verifyConfigAgainstChain } from "everything-dev/deploy/integrity";
import { createPluginRuntime } from "everything-dev/federation";
import {
  buildDependencyDAG,
  type DependencyDAG,
  getDependenciesForNode,
  getSingletonKey,
} from "everything-dev/registry/dag";
import type { RuntimeConfig, RuntimePluginConfig, SharedConfig } from "everything-dev/types";
import { entryUrls, type RemoteEntry } from "everything-dev/ui/manifest";
import type { RuntimePlugin } from "../types";
import { logger } from "../utils/logger";
import { maskDbUrl } from "../utils/mask-db-url";
import { toProtocolUrl } from "../utils/normalize";
import { originMatches } from "../utils/origin-match";
import { ConfigService, readCorsOrigins } from "./config";
import { PluginError } from "./errors";
import { createRpcPluginClient } from "./rpc-plugin";

export class PluginBootstrapError extends Data.TaggedError("PluginBootstrapError")<{
  pluginKey: string;
  pluginUrl?: string;
  stage: "load" | "init" | "db-preflight" | "db-migration";
  dbSecret?: string;
  dbUrlMasked?: string;
  execution: "local-host-process";
  cause: unknown;
}> {
  /** The failing `PluginRuntimeError` stage ("register-remote" | … | "initialize-plugin"), when the cause carries one. */
  get operation(): string | undefined {
    return this.cause instanceof PluginRuntimeError ? this.cause.operation : undefined;
  }

  /** classification of the underlying cause (kind / retryable / suggestion) */
  get classification() {
    return classifyPluginFailure(this.cause);
  }

  get message() {
    const classification = this.classification;
    const detail = classification.suggestion
      ? `${classification.message} (${classification.kind}) → ${classification.suggestion}`
      : classification.message;
    return `Plugin ${this.pluginKey}${this.pluginUrl ? ` at ${this.pluginUrl}` : ""} failed: ${detail}`;
  }
}

/** Structured per-plugin failure surfaced through health endpoints. */
export type PluginFailureInfo = PluginLoadFailureInfo;

function dbUrlSummary(url: string | undefined): string {
  if (!url || url === "unset") return "unset";
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || 5432}/${u.pathname.split("/").filter(Boolean).pop() || "?"}`;
  } catch {
    return maskDbUrl(url);
  }
}

/**
 * The remote the federation runtime registers and loads a remote from —
 * resolution errors name the CONFIG KEY (e.g. "plugins.apps"), not the MF
 * container name.
 */
const pluginRemote = (config: RuntimePluginConfig, key: string): RemoteEntry => ({
  ...config,
  name: key,
});

export interface InitializedPluginResult {
  effectContext: unknown;
  plugin?: { servicesTag?: unknown; id?: string };
  warnings?: PluginWarningInfo[];
  [key: string]: unknown;
}

export interface HostPluginEntry {
  key: string;
  name: string;
  createClient: (context?: unknown) => unknown;
  router: unknown;
  metadata: { remoteUrl: string; version?: string };
  initialized?: InitializedPluginResult;
  /** non-fatal config warnings (plugin-declared, or the default missing-secret policy) */
  warnings: PluginWarningInfo[];
  /** call-only attachment (`proxy` + `contract`) — the routes layer forwards
   * `/api/rpc/{key}/*` to this target; composed plugins leave it unset. The
   * credential is redacted — unredact at the header-set site. */
  proxy?: { target: string; apiKey?: Redacted.Redacted<string> };
  /** The exact usePlugin args this instance loaded with — the dev adopt's
   * reload re-uses them so the eviction's cache key and the fresh
   * initialization see byte-identical inputs (issue #942). */
  loadArgs?: { runtimeId: string; config: unknown; plugins?: Record<string, unknown> };
}

/**
 * Sibling plugin entry passed to dependent plugins' initialize/createRouter.
 * Mirrors `PluginServicesEntry` from every-plugin: `client` creates an
 * in-process typed client, `router` is the raw router for merging.
 */
export interface PluginsClientEntry {
  client: (context?: unknown) => unknown;
  router: unknown;
}

export function failedPluginsClientEntry(message: string): PluginsClientEntry {
  return {
    client: () => {
      throw new Error(message);
    },
    router: new Proxy(
      {},
      {
        get() {
          throw new Error(message);
        },
      },
    ),
  };
}

export interface PluginStatus {
  available: boolean;
  pluginName: string | null;
  error: string | null;
  errorDetails: string | null;
  loadedPlugins: string[];
  /** call-only attachments (`mode: "rpc"`) — proxied + client-held, never federation-loaded */
  rpcPlugins: string[];
  /** structured per-plugin failures (empty when all plugins loaded) */
  failures: PluginFailureInfo[];
  /** structured per-plugin warnings — non-fatal config gaps (empty when none) */
  warnings: PluginWarningInfo[];
}

export interface PluginResult {
  runtime: ReturnType<typeof createPluginRuntime> | null;
  auth: HostPluginEntry | null;
  api: HostPluginEntry | null;
  plugins: Record<string, HostPluginEntry>;
  authClient: ((ctx?: unknown) => unknown) | null;
  status: PluginStatus;
}

export const secretsFromEnv = Effect.fn("secretsFromEnv")(function* (keys: string[]) {
  const out: Record<string, Redacted.Redacted<string>> = {};
  for (const key of keys) {
    const value = yield* Config.Redacted(key).pipe(Config.option);
    if (Option.isSome(value) && Redacted.value(value.value).length > 0) {
      out[key] = value.value;
    }
  }
  return out;
});

/**
 * The platform root secret is every runtime's KEK seed (HKDF, runtime-scoped
 * salt) — every plugin's secrets schema requires it, but chain-composed
 * config remotes may not declare it (a published `app.auth` fragment carries
 * only the remote's own operational secrets). When the env provides it, it
 * rides into every plugin's secrets regardless of the declared list.
 */
const PLATFORM_ROOT_SECRET = "BETTER_AUTH_SECRET";

/**
 * Plugin `*_DATABASE_URL` secrets fall back to the shared API database — the
 * platform's two-database contract (`AUTH_DATABASE_URL` + `API_DATABASE_URL`
 * only; plugins isolate their tables in `plugin_<slug>` schemas). Explicit
 * per-plugin values always win.
 *
 * The fallback only applies to real postgres (`postgres://`): on the
 * per-identity PGlite default, handing plugins the API's data dir would put
 * multiple live PGlite instances on one dir — they don't coordinate and
 * silently corrupt committed data (ADR 0044). On pglite every workspace
 * keeps its own `.bos/db/<slug>` default.
 */
export function resolveSecretsWithDatabaseFallback(
  keys: string[],
): Effect.Effect<Record<string, string>, Config.ConfigError> {
  return Effect.gen(function* () {
    const secrets = unredactSecrets(yield* secretsFromEnv(keys));
    if (!secrets[PLATFORM_ROOT_SECRET]) {
      const rootSecret = yield* Config.Redacted(PLATFORM_ROOT_SECRET).pipe(Config.option);
      if (Option.isSome(rootSecret) && Redacted.value(rootSecret.value).length > 0) {
        secrets[PLATFORM_ROOT_SECRET] = Redacted.value(rootSecret.value);
      }
    }
    const missingDbKeys = keys.filter((k) => k.endsWith("_DATABASE_URL") && !secrets[k]);
    if (missingDbKeys.length === 0) return secrets;

    const apiDbUrl = yield* Config.Redacted("API_DATABASE_URL").pipe(Config.option);
    if (Option.isNone(apiDbUrl)) return secrets;
    const fallback = Redacted.value(apiDbUrl.value);
    if (!/^postgres(ql)?:\/\//.test(fallback)) return secrets;

    for (const key of missingDbKeys) secrets[key] = fallback;
    return secrets;
  });
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    let msg = error.message || error.name || "Error";
    if (error.cause instanceof Error) {
      msg += ` (caused by: ${error.cause.message || error.cause.name})`;
    } else if (error.cause) {
      msg += ` (caused by: ${error.cause instanceof Error ? error.cause.message : (JSON.stringify(error.cause) ?? "[Unserializable cause]")})`;
    }
    return msg;
  }
  if (typeof error === "object" && error !== null) {
    const err = error as Record<string, unknown>;
    if (typeof err.message === "string") return err.message;
    if (typeof err._tag === "string") return `[${err._tag}] ${JSON.stringify(error)}`;
    return JSON.stringify(error);
  }
  return String(error);
}

/**
 * Normalized, version-validated registration entries (minus `get`) for the
 * Module Federation runtime — derived from the SharedDependencySpec's
 * normalization policy, so config-declared shared deps cannot enter the
 * runtime with an unresolved version ("*"/"latest") or drifted defaults.
 */
export function buildSharedRegistrationEntries(
  appShared: Record<string, SharedDependencyConfig> | undefined,
): Record<string, HostSharedEntry> {
  if (!appShared || Object.keys(appShared).length === 0) return {};
  return Object.fromEntries(
    Object.entries(appShared).map(([name, config]) => [name, toHostSharedEntry(name, config)]),
  );
}

/**
 * Pre-registers app-specific shared dependencies in the Module Federation runtime.
 * This runs in the host scope before every-plugin initializes its own core-only MF instance.
 */
async function registerAppSharedDeps(
  appShared: Record<string, SharedDependencyConfig> | undefined,
): Promise<void> {
  const normalizedEntries = buildSharedRegistrationEntries(appShared);
  if (Object.keys(normalizedEntries).length === 0) return;

  const sharedEntries: Record<string, HostSharedEntry & { get: () => Promise<() => unknown> }> = {};

  for (const [name, entry] of Object.entries(normalizedEntries)) {
    try {
      // Import from host scope — this is where app-specific deps are installed
      const mod = await import(/* webpackIgnore: true */ name);
      sharedEntries[name] = { ...entry, get: () => Promise.resolve(() => mod) };
    } catch (error) {
      logger.error(`[Plugins] Failed to preload shared dependency ${name}: ${formatError(error)}`);
      throw new Error(
        `Shared dependency "${name}" is configured in bos.config.json but could not be resolved. ` +
          `Ensure it is installed in the host workspace.`,
      );
    }
  }

  let instance = getInstance();
  if (!instance) {
    instance = createInstance({
      name: "host",
      remotes: [],
      shared: sharedEntries,
    });
    setGlobalFederationInstance(instance);
    logger.info(
      `[Plugins] Pre-registered ${Object.keys(sharedEntries).length} app-specific shared dep(s)`,
    );
  } else {
    instance.registerShared(sharedEntries);
    logger.info(
      `[Plugins] Augmented existing MF instance with ${Object.keys(sharedEntries).length} app-specific shared dep(s)`,
    );
  }
}

const unavailableResult = (
  pluginName: string | null,
  error: string | null,
  errorDetails: string | null,
  loadedPlugins: string[] = [],
  failures: PluginFailureInfo[] = [],
  warnings: PluginWarningInfo[] = [],
): PluginResult => ({
  runtime: null,
  auth: null,
  api: null,
  plugins: {},
  authClient: null,
  status: {
    available: false,
    pluginName,
    error,
    errorDetails,
    loadedPlugins,
    rpcPlugins: [],
    failures,
    warnings,
  },
});

interface RuntimePluginEntry {
  key: string;
  runtimeId: string;
  config: RuntimeConfig["api"] | RuntimePlugin;
}

/**
 * Everything decided BEFORE any mechanism runs — the pure policy half of
 * plugin initialization, and its test surface. `initializePlugins` consumes
 * this plan; nothing here builds runtimes, reads the environment, or effects
 * the world.
 */
export interface AttachmentPlan {
  /** slot-level `app.api.proxy` — the host composes nothing and forwards
   * /api/* verbatim */
  proxyMode: boolean;
  /** nothing federation-loadable and no auth slot — the host serves without
   * plugins (the unavailable early-return predicate) */
  idle: boolean;
  /** federation entries in DAG order (auth, api, composed plugins) */
  loadable: RuntimePluginEntry[];
  /** call-only attachments in DAG order — clients wire before the load loop */
  callOnly: Array<{ key: string; config: RuntimePlugin }>;
  /** the dependency DAG the load loop consults (singleton keys, per-node deps) */
  dag: DependencyDAG;
}

/**
 * The policy: which configured entries federation-load (in DAG order), which
 * are call-only attachments (client wiring, never loaded), and whether the
 * host has nothing to load at all. The auth mirror contributes nothing here —
 * the auth slot owns that backend.
 */
export function planAttachments(config: RuntimeConfig): AttachmentPlan {
  const dag = buildDependencyDAG(config);
  const entryMap = new Map<string, RuntimePluginEntry>();
  const callOnly: Array<{ key: string; config: RuntimePlugin }> = [];
  if (config.auth?.url) {
    entryMap.set("auth", { key: "auth", runtimeId: config.auth.name, config: config.auth });
  }
  if (config.api?.url) {
    entryMap.set("api", { key: "api", runtimeId: config.api.name, config: config.api });
  }
  for (const [key, plugin] of Object.entries(config.plugins ?? {})) {
    if (!plugin.url) continue;
    // call-only attachments are wired as clients, not federation-loaded —
    // the plan carries them separately so the load loop never sees them.
    if (plugin.contractUrl) {
      callOnly.push({ key, config: plugin });
      continue;
    }
    if (
      key === "auth" &&
      config.auth &&
      (plugin === config.auth ||
        (plugin.localPath && plugin.localPath === config.auth.localPath) ||
        (!plugin.localPath && plugin.source === "remote" && plugin.url === config.auth.url))
    ) {
      continue;
    }
    entryMap.set(key, { key, runtimeId: plugin.name, config: plugin });
  }
  const loadable = [...dag.sorted].filter((k) => entryMap.has(k)).map((k) => entryMap.get(k)!);
  const callOnlyByKey = new Map(callOnly.map((entry) => [entry.key, entry]));
  const callOnlyOrdered = [...dag.sorted]
    .filter((k) => callOnlyByKey.has(k))
    .map((k) => callOnlyByKey.get(k)!);
  return {
    proxyMode: Boolean(config.api.proxy),
    idle: loadable.length === 0 && !config.auth,
    loadable,
    callOnly: callOnlyOrdered,
    dag,
  };
}

/** The federation-loadable local slots whose boot load failed (no record; call-onlys carry records, the auth mirror is not loadable). */
export const failedLoadableSlots = (
  config: RuntimeConfig,
  loaded: PluginResult["plugins"],
): string[] =>
  planAttachments(config)
    .loadable.filter((entry) => entry.config.source === "local" && entry.config.localPath)
    .map((entry) => entry.key)
    .filter((key) => {
      const record = loaded[key];
      return !record || record.proxy;
    });

function unredactSecrets(
  secrets: Record<string, Redacted.Redacted<string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(secrets).map(([key, value]) => [key, Redacted.value(value)]),
  );
}

/** An origin string is a usable BASE_URL override only when it parses as an
 * http(s) URL — anything else (vitest's "/" base, missing scheme, blank)
 * falls through to the next candidate in the precedence chain. */
function asOrigin(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return undefined;
  try {
    const url = new URL(trimmed);
    return url.origin === "null" ? undefined : `${url.origin}`;
  } catch {
    return undefined;
  }
}

export function hostOriginCovered(
  hostOrigin: string,
  corsOrigins: string[],
  baseUrlOrigin: string | undefined,
): boolean {
  if (baseUrlOrigin && originMatches(baseUrlOrigin, hostOrigin)) return true;
  return corsOrigins.some((origin) => originMatches(origin, hostOrigin));
}

export const buildAuthBaseVariables = Effect.fn("buildAuthBaseVariables")(function* (
  config: RuntimeConfig,
  corsOrigins: string[],
) {
  const rawHostUrl =
    config.env === "development"
      ? (config.host?.url ?? `http://localhost:${config.host?.port ?? 3000}`)
      : config.domain;
  const hostUrl = toProtocolUrl(rawHostUrl, config.env);

  // Reachable-origin precedence: BASE_URL env (the deployment context —
  // generated by `bos dev` infra planning, injected by the regression
  // container harness) beats the authored config variable, which beats the
  // derivation from the bos config. Without any of them the plugin's
  // parseTrustedOrigins owns the localhost:3000 fallback. A BASE_URL value
  // that is not a usable origin is ignored (vitest sets "/" as its Vite
  // base; an operator typo must not take the auth origin down).
  const envRaw = yield* Config.String("BASE_URL").pipe(
    Config.withDefault(""),
    Config.map((value) => value.trim() || undefined),
    Effect.orElseSucceed(() => undefined),
  );
  const envBaseUrl = asOrigin(envRaw);
  if (envRaw && !envBaseUrl) {
    yield* Effect.logWarning(
      `[Auth] Ignoring BASE_URL="${envRaw}" — not an http(s) origin; using the derived origin.`,
    );
  }
  const authVariables = config.auth?.variables;
  const authoredBaseUrl = asOrigin(
    typeof authVariables?.baseUrl === "string" ? authVariables.baseUrl : undefined,
  );
  const baseUrl = envBaseUrl ?? authoredBaseUrl ?? hostUrl;

  const base: Record<string, unknown> = {
    account: config.account,
    domain: hostUrl,
    hostUrl,
    // The plugin's Better Auth baseURL — invite-email links, passkey RP-id
    // derivation, and callback URLs all derive from it.
    baseUrl,
  };
  if (corsOrigins.length > 0) {
    base.trustedOrigins = corsOrigins;
  }

  // Origin truth: an empty baseUrl in production is a misconfiguration —
  // fail loud rather than masquerading as localhost. In development the
  // empty case is deliberate: the auth plugin's parseTrustedOrigins owns
  // the localhost:3000 fallback (pinned by auth-base-variables.test.ts).
  const originSource = baseUrl || hostUrl;
  if (!originSource && config.env !== "development") {
    throw new Error(
      "[Auth] No reachable origin — BASE_URL, the authored baseUrl, and the host url are all unset. Set BASE_URL or the config domain; Better Auth cannot derive its own origin in production.",
    );
  }
  const effectiveOrigin = originSource ? new URL(originSource).origin : "http://localhost:3000";
  yield* Effect.logInfo(
    `[Auth] Better Auth origin: ${effectiveOrigin}${baseUrl === envBaseUrl && envBaseUrl ? " (BASE_URL)" : ""}${corsOrigins.length > 0 ? ` · trustedOrigins: ${corsOrigins.join(", ")}` : " · trustedOrigins: (none — only baseURL trusted)"}`,
  );

  if (hostUrl) {
    const hostOrigin = new URL(hostUrl).origin;
    const baseUrlOrigin = baseUrl ? new URL(baseUrl).origin : undefined;
    if (corsOrigins.length > 0 && !hostOriginCovered(hostOrigin, corsOrigins, baseUrlOrigin)) {
      const fixHint =
        config.env === "development"
          ? "fix CORS_ORIGIN in .env or let bos dev regenerate it"
          : "add the host origin to CORS_ORIGIN in the deployment environment";
      yield* Effect.logWarning(
        `[Auth] CORS_ORIGIN (${corsOrigins.join(", ")}) does not cover the host origin ${hostOrigin}. Sign-in may fail after login redirects — ${fixHint}.`,
      );
    }
  }

  return base;
});

const logBootstrapError = Effect.fn("logBootstrapError")(function* (err: PluginBootstrapError) {
  const operation = err.operation ? ` (${err.operation})` : "";
  const retryable = err.classification.retryable ? "retryable" : "permanent";
  yield* Effect.logError(
    `[Plugins][${err.pluginKey}] Failed to load plugin${operation} — ${retryable}: ${err.message}`,
  );
  if (err.dbSecret) {
    if (err.dbUrlMasked) {
      const dbLabel =
        err.pluginKey === "auth"
          ? "Auth"
          : err.pluginKey === "api"
            ? "API"
            : `${err.pluginKey} (${err.dbSecret})`;
      yield* Effect.logError(
        `[Plugins][${err.pluginKey}] ${dbLabel} DB URL: ${err.dbUrlMasked} (${dbUrlSummary(err.dbUrlMasked)})`,
      );
    }
    if (err.stage === "init") {
      yield* Effect.logError(
        `[Plugins][${err.pluginKey}] Set ${err.dbSecret} in your .env file or ensure local postgres is running for ${err.pluginKey} plugin initialization`,
      );
    }
  }
});

/**
 * Normalize any per-plugin failure — a typed `PluginBootstrapError`, a foreign
 * typed failure (config reads, auth origin derivation), or a thrown defect —
 * into the `PluginBootstrapError` the load loop records. A typed
 * `PluginBootstrapError` passes through unchanged so stage attribution and
 * failure classification are preserved.
 */
export function pluginFailureCause(
  entry: { key: string; config: { url?: string } },
  cause: Cause.Cause<unknown>,
): PluginBootstrapError {
  const fail = cause.reasons.find(Cause.isFailReason);
  if (fail?.error instanceof PluginBootstrapError) return fail.error;
  return new PluginBootstrapError({
    pluginKey: entry.key,
    pluginUrl: entry.config?.url ?? "unknown",
    stage: "init",
    execution: "local-host-process",
    cause: Cause.squash(cause),
  });
}

export const loadPluginEntryEffect = Effect.fn("loadPluginEntryEffect")(function* (params: {
  runtime: any;
  entry: RuntimePluginEntry;
  integrityRegistry: IntegrityRegistry;
  env: BosEnv;
  config: RuntimeConfig;
  corsOrigins: string[];
  pluginsClient?: Record<string, unknown>;
}) {
  const { runtime, entry, integrityRegistry, env, config, corsOrigins, pluginsClient } = params;
  if (entry.config.integrityMap) {
    for (const [url, integrity] of Object.entries(entry.config.integrityMap)) {
      integrityRegistry.register(url, integrity);
    }
  } else if (entry.config.integrity) {
    integrityRegistry.registerEntry(entry.config.url, entry.config.integrity);
  }

  const isAuthOrApi = entry.key === "auth" || entry.key === "api";
  const pluginDbSecretKey = isAuthOrApi
    ? null
    : ((entry.config.secrets ?? []).find((k) => k.endsWith("_DATABASE_URL")) ?? null);
  const secretKey = isAuthOrApi
    ? entry.key === "auth"
      ? "AUTH_DATABASE_URL"
      : "API_DATABASE_URL"
    : pluginDbSecretKey;

  const variables: Record<string, unknown> = {
    ...(entry.key === "auth" ? yield* buildAuthBaseVariables(config, corsOrigins) : undefined),
    ...entry.config.variables,
  };
  const secrets = yield* resolveSecretsWithDatabaseFallback(entry.config.secrets ?? []).pipe(
    Effect.mapError(
      (cause) =>
        new PluginBootstrapError({
          pluginKey: entry.key,
          pluginUrl: entry.config.url,
          stage: "init",
          execution: "local-host-process",
          cause,
        }),
    ),
  );
  const dbSecret = secretKey
    ? secrets[secretKey]
      ? Redacted.make(secrets[secretKey])
      : null
    : null;
  const args: [unknown, unknown?] = [{ variables, secrets }];
  if (pluginsClient) args.push(pluginsClient);

  const remoteUrl = entryUrls(pluginRemote(entry.config, entry.key), env).ui;
  const result = yield* loadRemoteWithRetry<Omit<HostPluginEntry, "key" | "name" | "warnings">>({
    label: entry.key,
    remoteUrl,
    load: () => runtime.usePlugin(entry.runtimeId, ...args),
  }).pipe(
    Effect.mapError((error) => {
      if (dbSecret !== null && secretKey) {
        return new PluginBootstrapError({
          pluginKey: entry.key,
          pluginUrl: entry.config.url,
          stage: "db-migration",
          dbSecret: secretKey,
          dbUrlMasked: maskDbUrl(Redacted.value(dbSecret)),
          execution: "local-host-process",
          cause: error,
        });
      }
      return new PluginBootstrapError({
        pluginKey: entry.key,
        pluginUrl: entry.config?.url ?? "unknown",
        stage: "init",
        execution: "local-host-process",
        cause: error,
      });
    }),
  );

  const pluginWarnings: PluginWarningInfo[] =
    result.initialized?.warnings && result.initialized.warnings.length > 0
      ? result.initialized.warnings
      : defaultMissingSecretWarnings(entry.key, entry.config.secrets ?? [], Object.keys(secrets));

  return {
    key: entry.key,
    name: entry.config.name,
    warnings: pluginWarnings,
    ...result,
    loadArgs: {
      runtimeId: entry.runtimeId,
      config: args[0],
      plugins: pluginsClient,
    },
  };
});

/** Retry load for one boot-failed slot — plan-recomputed entry, live siblings, throwaway registry (the boot registry already holds its integrity; ADR 0051). */
export const loadFailedSlot = (
  plugins: PluginResult,
  config: RuntimeConfig,
  key: string,
): Effect.Effect<HostPluginEntry, unknown, ConfigService> =>
  Effect.gen(function* () {
    if (!plugins.runtime) {
      return yield* Effect.fail(new Error(`no plugin runtime — ${key} cannot load`));
    }
    const plan = planAttachments(config);
    const entry = plan.loadable.find((candidate) => candidate.key === key);
    if (!entry) {
      return yield* Effect.fail(new Error(`${key} is not a federation-loadable slot`));
    }
    const node = plan.dag.nodes.get(key);
    const nodePluginsClient: Record<string, unknown> = {};
    if (node) {
      for (const dep of getDependenciesForNode(node, plan.dag.nodes)) {
        const current = plugins.plugins[dep.key];
        if (current && !current.proxy) {
          nodePluginsClient[dep.key] = { client: current.createClient, router: current.router };
        }
      }
    }
    return yield* loadPluginEntryEffect({
      runtime: plugins.runtime,
      entry,
      integrityRegistry: new IntegrityRegistry(),
      env: config.env,
      config,
      corsOrigins: yield* readCorsOrigins,
      pluginsClient: Object.keys(nodePluginsClient).length > 0 ? nodePluginsClient : undefined,
    });
  });

export const initializePlugins = Effect.fn("initializePlugins")(
  function* () {
    const config: RuntimeConfig = yield* ConfigService;
    // The policy stage can throw (a dependency cycle in the authored config)
    // — as a raw throw it would be a DEFECT, escaping the Effect.catch below
    // and killing the boot. Typed here so whole-init failures stay failures:
    // the host degrades instead of dying.
    const plan = yield* Effect.try({
      try: () => planAttachments(config),
      catch: (cause) =>
        new PluginError({
          pluginName: config.api.name,
          pluginUrl: config.api.url,
          cause,
        }),
    });

    if (plan.proxyMode) {
      yield* Effect.logInfo(`[Plugins] Proxy mode enabled, skipping plugin initialization`);
      yield* Effect.logInfo(`[Plugins] API requests will be proxied to: ${config.api.proxy}`);
      return {
        runtime: null,
        auth: null,
        api: null,
        plugins: {},
        authClient: null,
        status: {
          available: false,
          pluginName: config.api.name,
          error: null,
          errorDetails: null,
          loadedPlugins: [],
          rpcPlugins: [],
          failures: [],
          warnings: [],
        },
      } satisfies PluginResult;
    }

    if (plan.idle) {
      yield* Effect.logInfo("[Plugins] No remote plugins configured, using host API only");
      return unavailableResult(config.api.name, null, null);
    }

    yield* Effect.logInfo(
      `[Plugins] Loading ${plan.loadable.length} plugin(s) in DAG order: ${plan.loadable.map((entry) => entry.key).join(" → ")}`,
    );

    if (config.env === "production" && config.account) {
      const bosUrl = `bos://${config.account}/${config.domain ?? "everything.dev"}`;
      // Scope-owned: the fiber lives with the plugins service — an abandoned
      // attestation used to float outside any fiber's lifetime.
      yield* Effect.forkScoped(
        Effect.gen(function* () {
          const { verified, mismatches } = yield* Effect.tryPromise({
            try: () =>
              verifyConfigAgainstChain(config as unknown as Record<string, unknown>, bosUrl),
            catch: (cause) => new PluginError({ pluginName: "config attestation", cause }),
          });
          if (!verified) {
            logger.error(
              `[Attestation] Config integrity does not match on-chain anchor. Mismatches: ${mismatches.join(", ")}`,
            );
          }
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              logger.warn("[Attestation] On-chain config check failed", { cause: error }),
            ),
          ),
        ),
      );
    }

    const corsOrigins = yield* readCorsOrigins;

    const { runtime, integrityRegistry } = yield* Effect.tryPromise({
      try: async () => {
        const allEntries = plan.loadable;

        const integrityRegistry = new IntegrityRegistry();

        logger.info(
          `[Plugins] Registry entries: ${allEntries.map((e) => `${e.key}=${e.config.url}`).join(", ") || "none"}`,
        );

        const pluginSharedMaps = Object.values(config.plugins ?? {})
          .map((plugin) => plugin.shared)
          .filter((shared): shared is Record<string, SharedConfig> =>
            Boolean(shared && Object.keys(shared).length > 0),
          );

        await registerAppSharedDeps(
          mergeSharedMaps(config.api.shared, config.auth?.shared, ...pluginSharedMaps),
        );

        const runtime = createPluginRuntime(
          {
            registry: Object.fromEntries(
              allEntries.map((entry) => {
                const remoteUrl = entryUrls(pluginRemote(entry.config, entry.key), config.env).ui;
                return [entry.runtimeId, { remote: remoteUrl }];
              }),
            ),
            secrets: {},
          },
          { integrityRegistry },
        );

        return { runtime, integrityRegistry };
      },
      catch: (error) =>
        new PluginError({
          pluginName: config.api.name,
          pluginUrl: config.api.url,
          cause: error,
        }),
    });

    const errors: string[] = [];
    const failures: PluginFailureInfo[] = [];
    const warnings: PluginWarningInfo[] = [];
    const loadedPlugins: Record<string, HostPluginEntry> = {};
    const loadedPluginKeys: string[] = [];
    const rpcPluginKeys: string[] = [];
    const pluginsClient: Record<string, unknown> = {};
    const singletonCache = new Map<string, HostPluginEntry>();
    let authPlugin: HostPluginEntry | null = null;
    let authClient: ((ctx?: unknown) => unknown) | null = null;
    let baseApi: HostPluginEntry | null = null;

    // call-only attachments wire their clients BEFORE the load loop: the DAG
    // makes them implicit api dependencies, so the api plugin's phase-2
    // initialize receives working clients. They are never federation-loaded —
    // no registry entry, no usePlugin, no routes composed from a router
    // (traffic goes through the /api/rpc/{key} proxy the routes layer mounts
    // off the attachment's proxy fact). Secrets resolve through the
    // Config-backed seam, staying redacted until the outgoing header.
    const callOnlyClients = yield* Effect.forEach(
      plan.callOnly,
      ({ key, config: plugin }) =>
        Effect.gen(function* () {
          const secrets = yield* secretsFromEnv(plugin.secrets ?? []);
          const rpc = yield* createRpcPluginClient(key, plugin, {
            resolveSecret: (name) => Effect.succeed(secrets[name]),
          });
          yield* Effect.logInfo(
            `[Plugins][${key}] call-only attachment → ${rpc.proxy.target}${rpc.proxy.apiKey ? " (x-api-key)" : ""}`,
          );
          return rpc;
        }),
      { concurrency: 1 },
    );
    for (const rpc of callOnlyClients) {
      loadedPlugins[rpc.key] = rpc;
      loadedPluginKeys.push(rpc.key);
      rpcPluginKeys.push(rpc.key);
      pluginsClient[rpc.key] = { client: rpc.createClient, router: undefined };
    }

    const recordPluginFailure = Effect.fn("recordPluginFailure")(function* (
      err: PluginBootstrapError,
    ) {
      yield* logBootstrapError(err);
      errors.push(err.message);
      failures.push({
        pluginKey: err.pluginKey,
        pluginUrl: err.pluginUrl,
        operation: err.operation,
        kind: err.classification.kind,
        retryable: err.classification.retryable,
        message: err.message,
        suggestion: err.classification.suggestion,
        dbSecret: err.dbSecret,
        dbUrlMasked: err.dbUrlMasked,
      });
      pluginsClient[err.pluginKey] = failedPluginsClientEntry(err.message);
      return null;
    });

    for (const entry of plan.loadable) {
      const key = entry.key;
      const node = plan.dag.nodes.get(key)!;

      const sKey = getSingletonKey(node);
      const cached = singletonCache.get(sKey);
      if (cached) {
        yield* Effect.logInfo(`[Plugins] Reusing singleton ${key} from ${cached.key}`);
        warnings.push(...cached.warnings);
        loadedPlugins[key] = cached;
        loadedPluginKeys.push(key);
        pluginsClient[key] = { client: cached.createClient, router: cached.router };

        if (node.kind === "auth") {
          authPlugin = cached;
          authClient = cached.createClient;
        } else if (node.kind === "api") {
          baseApi = cached;
        }
        continue;
      }

      const deps = getDependenciesForNode(node, plan.dag.nodes);
      const nodePluginsClient: Record<string, unknown> = {};
      for (const dep of deps) {
        if (pluginsClient[dep.key]) {
          nodePluginsClient[dep.key] = pluginsClient[dep.key];
        }
      }

      yield* Effect.logInfo(`[Plugins][${key}] Loading (${entry.config.name})`);

      const result = yield* loadPluginEntryEffect({
        runtime,
        entry,
        integrityRegistry,
        env: config.env,
        config,
        corsOrigins,
        pluginsClient: Object.keys(nodePluginsClient).length > 0 ? nodePluginsClient : undefined,
      }).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) => recordPluginFailure(pluginFailureCause(entry, cause)),
        ),
      );

      if (result) {
        for (const warning of result.warnings) {
          warnings.push(warning);
          yield* Effect.logWarning(
            `[Plugins][${warning.pluginKey}] ⚠ ${warning.message}${warning.hint ? ` — ${warning.hint}` : ""}`,
          );
        }
        singletonCache.set(sKey, result);
        loadedPlugins[key] = result;
        loadedPluginKeys.push(key);
        pluginsClient[key] = { client: result.createClient, router: result.router };

        if (node.kind === "auth") {
          authPlugin = result;
          authClient = result.createClient;
          yield* Effect.logInfo(`[Plugins][auth] loaded: ${result.name}`);
        } else if (node.kind === "api") {
          baseApi = result;
          yield* Effect.logInfo(`[Plugins][api] loaded: ${result.name}`);
        } else {
          yield* Effect.logInfo(`[Plugins][${key}] loaded`);
        }
      }
    }

    const totalPlugins = Object.values(loadedPlugins).filter(Boolean).length;
    yield* Effect.logInfo(
      `[Plugins] ${totalPlugins} plugin(s) loaded${rpcPluginKeys.length > 0 ? ` (${rpcPluginKeys.length} rpc)` : ""}`,
    );

    if (errors.length > 0) {
      const failedKeys = plan.loadable
        .map((entry) => entry.key)
        .filter((key) => !loadedPlugins[key]);
      yield* Effect.logWarning(
        `[Plugins] ⚠ ${errors.length} plugin(s) failed to load — available: ${loadedPluginKeys.join(", ") || "none"}; failed: ${failedKeys.join(", ") || "unknown"}`,
      );
      if (!baseApi) {
        yield* Effect.logWarning(
          "[Plugins] ⚠ Serving without the API: all /api/* routes return 503 and tenant bindings cannot be resolved (tenant-domain SSR and asset proxying fail). Inspect GET /api/_health and the per-plugin errors above.",
        );
      }
    }

    return {
      runtime,
      auth: authPlugin,
      api: baseApi,
      plugins: loadedPlugins,
      authClient,
      status: {
        available: Boolean(baseApi),
        pluginName: config.api.name,
        error: errors.length > 0 ? errors.join("; ") : null,
        errorDetails: errors.length > 0 ? errors.join("\n") : null,
        loadedPlugins: loadedPluginKeys,
        rpcPlugins: rpcPluginKeys,
        failures,
        warnings,
      },
    } satisfies PluginResult;
  },
  Effect.catch((error) =>
    Effect.gen(function* () {
      const pluginName = error instanceof PluginError ? error.pluginName : null;
      const pluginUrl = error instanceof PluginError ? error.pluginUrl : null;
      const errorMessage = formatError(error);
      const errorStack = error instanceof Error ? error.stack : undefined;

      yield* Effect.logError("[Plugins] ❌ Failed to initialize plugin");
      yield* Effect.logError(`[Plugins] Plugin: ${pluginName}`);
      yield* Effect.logError(`[Plugins] URL: ${pluginUrl}`);
      yield* Effect.logError(`[Plugins] Error: ${errorMessage}`);
      yield* Effect.logWarning("[Plugins] Server will continue without plugin functionality");

      return unavailableResult(pluginName ?? null, errorMessage, errorStack ?? null);
    }),
  ),
);

export class PluginsService extends Context.Service<PluginsService, PluginResult>()(
  "host/PluginsService",
) {
  static Live = Layer.effect(
    PluginsService,
    Effect.gen(function* () {
      const plugins = yield* initializePlugins();

      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          if (plugins.runtime) {
            logger.info("[Plugins] Shutting down plugin runtime...");
            await plugins.runtime.shutdown();
          }
        }),
      );

      return plugins;
    }),
  );
}

export interface PluginsClientOptions {
  /**
   * Per-call deadline for oRPC plugin procedures. A hung plugin call rejects
   * with a named timeout error instead of suspending the caller (an SSR
   * stream) forever. Opt-in: unset means no deadline.
   */
  callTimeoutMs?: number;
}

/**
 * Deadline-wrap every callable leaf of a nested oRPC client (namespaces are
 * plain objects, procedures are functions). The underlying call keeps running
 * after a deadline rejection — in-process, so a stray late settle is
 * harmless; the point is that the CALLER (an SSR route loader) fails fast
 * and the stream closes.
 */
function withCallDeadline(client: unknown, timeoutMs: number, path = "plugin"): unknown {
  if (client === null || typeof client !== "object") return client;
  const wrap = (fn: unknown, key: string) => {
    if (typeof fn !== "function") return fn;
    return (...args: unknown[]) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`[SSR] ${path}.${key}() exceeded ${timeoutMs}ms call deadline`)),
          timeoutMs,
        );
        Promise.resolve(Reflect.apply(fn, target, args)).then(
          (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          (error) => {
            clearTimeout(timer);
            reject(error);
          },
        );
      });
  };
  const target = client as Record<string, unknown>;
  return new Proxy(target, {
    get(t, key, receiver) {
      if (typeof key === "symbol") return Reflect.get(t, key, receiver);
      const value = Reflect.get(t, key, receiver);
      if (typeof value === "function") return wrap(value, key);
      if (value !== null && typeof value === "object") {
        return withCallDeadline(value, timeoutMs, `${path}.${key}`);
      }
      return value;
    },
  });
}

export function createPluginsClient(
  result: PluginResult,
  context?: unknown,
  options?: PluginsClientOptions,
): unknown {
  const deadline = options?.callTimeoutMs;
  const apiClient = result.api?.createClient(context);
  const scoped = (client: unknown) => (deadline ? withCallDeadline(client, deadline) : client);

  // Do NOT Object.assign the result — apiClient is a Proxy and assign would copy
  // only static own-properties, silently dropping Proxy-resolved RPC methods.

  const pluginClients: Record<string, unknown> = {};
  for (const [key, plugin] of Object.entries(result.plugins)) {
    if (key === "api") continue;
    pluginClients[key] = scoped(plugin.createClient(context));
  }

  if (result.authClient) {
    // The better-auth client surface carries non-call function-valued
    // members (atoms/markers) — leave it unwrapped; deadline only guards
    // oRPC procedure calls.
    pluginClients.auth = result.authClient(context);
  }

  if (!apiClient) {
    return pluginClients;
  }

  return new Proxy(scoped(apiClient) as Record<string, unknown>, {
    get(target, key) {
      if (typeof key === "string" && key in pluginClients) {
        return pluginClients[key];
      }
      return Reflect.get(target, key);
    },
    has(target, key) {
      if (key in pluginClients) return true;
      return Reflect.has(target, key);
    },
  });
}
