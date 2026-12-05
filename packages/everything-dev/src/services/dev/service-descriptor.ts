import { existsSync } from "node:fs";
import path from "node:path";
import { Context, Layer } from "effect";
import { MF_MANIFEST_FILENAME } from "every-plugin/build/artifact-names";
import { DEFAULT_HOST_PORT } from "../../infra/ports";
import type { JsonObject, RuntimeConfig, SourceMode } from "../../types";

export interface AuthRemoteShape {
  source: string;
  localPath?: string;
  url?: string;
}

/**
 * True when a `plugins.<id>` entry is the runtime-config mirror of the
 * app-slot auth plugin (same backend target) — the `auth` service already
 * spawns that backend, so the mirror contributes only its `ui` surface.
 * The single implementation; consumed by the service descriptors, the DAG,
 * the infra planner, and the dev session.
 */
export function isAuthMirrorPluginEntry(
  authEntry: AuthRemoteShape | undefined,
  pluginId: string,
  pluginConfig: AuthRemoteShape,
): boolean {
  if (pluginId !== "auth" || !authEntry) return false;
  if (pluginConfig === authEntry) return true;
  if (pluginConfig.localPath && pluginConfig.localPath === authEntry.localPath) return true;
  if (
    !pluginConfig.localPath &&
    pluginConfig.source === "remote" &&
    pluginConfig.url &&
    pluginConfig.url === authEntry.url
  ) {
    return true;
  }
  return false;
}

export interface ServiceDescriptor {
  key: string;
  source: SourceMode;
  url: string;
  remoteUrl?: string;
  entry: string;
  name: string;
  localPath?: string;
  port?: number;
  readinessPath: string;
  /** absolute readiness probe override — call-only entries probe the
   * traffic endpoint's rpc ping instead of federation bundle artifacts */
  readinessUrl?: string;
  /** readinessUrl verb — an rpc ping is POST */
  readinessMethod?: "GET" | "POST";
  defaultPort: number;
  integrity?: string;
  proxy?: string;
  variables?: JsonObject;
  secrets?: string[];
  ssr?: boolean;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  /** folder-form plugin UI port — the UI build is a child of this dev process (BOS_UI_PORT) */
  uiPort?: number;
}

export class ServiceDescriptorMap extends Context.Service<
  ServiceDescriptorMap,
  Map<string, ServiceDescriptor>
>()("ServiceDescriptorMap") {}

export class DevRuntimeConfig extends Context.Service<DevRuntimeConfig, RuntimeConfig>()(
  "DevRuntimeConfig",
) {}

export class DevGeneratedEnv extends Context.Service<DevGeneratedEnv, Record<string, string>>()(
  "DevGeneratedEnv",
) {}

export const DevGeneratedEnvLive = (env: Record<string, string>) =>
  Layer.succeed(DevGeneratedEnv, env);

const SERVICE_CONFIGS = {
  host: {
    command: "pnpm",
    args: ["run", "dev"],
    // The host dev server runs on tsx (TS-capable node), so it can consume
    // framework package sources directly — NODE_OPTIONS makes node's
    // resolver pick the `development` export condition. The env var rides
    // the spawn environment (ADR 0026 §2) and is inherited by the host's
    // tsx children. rsbuild/rspack config loaders must NOT rely on it:
    // their .mjs config evaluation resolves dist (freshness is the
    // prerequisite train's job, ADR 0022).
    env: { NODE_OPTIONS: "--conditions=development" },
    defaultPort: DEFAULT_HOST_PORT,
    readinessPath: "/health",
  },
  auth: {
    command: "pnpm",
    args: ["run", "dev"],
    defaultPort: 3002,
    readinessPath: "/remoteEntry.js",
  },
  ui: {
    command: "pnpm",
    args: ["run", "dev"],
    defaultPort: 3003,
    readinessPath: "/remoteEntry.js",
  },
  api: {
    command: "pnpm",
    args: ["run", "dev"],
    defaultPort: 3001,
    readinessPath: "/remoteEntry.js",
  },
} as const satisfies Record<
  string,
  Pick<ServiceDescriptor, "command" | "args" | "env" | "defaultPort" | "readinessPath">
>;

/**
 * KEEP: Static slots (plan 069 phase 1): `BOS_DEV_STATIC` opts local backend
 * slots into static delivery (built dist + health only, no plugin runtime —
 * the host executes the backend in-process). `*` = all local backend slots,
 * else a key list; the child serve handshake reuses the name with "1".
 */
const devStaticSlotFilter = (): { all: boolean; keys: Set<string> } | null => {
  const raw = process.env.BOS_DEV_STATIC?.trim();
  if (!raw) return null;
  const keys = raw
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean);
  if (keys.length === 0) return null;
  return { all: keys.includes("*"), keys: new Set(keys) };
};

const pluginIdOf = (key: string): string =>
  key.startsWith("plugin:") ? key.slice("plugin:".length) : key;

const staticServeBinFor = (localPath: string): string => {
  const candidate = path.join(
    localPath,
    "node_modules",
    "every-plugin",
    "bin",
    "every-plugin-serve.mjs",
  );
  if (existsSync(candidate)) return candidate;
  return path.join(process.cwd(), "node_modules", "every-plugin", "bin", "every-plugin-serve.mjs");
};

const applyDevStaticSlot = (
  descriptor: ServiceDescriptor,
  filter: ReturnType<typeof devStaticSlotFilter>,
): void => {
  if (!filter) return;
  if (descriptor.source !== "local" || !descriptor.localPath || !descriptor.command) return;
  const pluginId = pluginIdOf(descriptor.key);
  if (!filter.all && !filter.keys.has(descriptor.key) && !filter.keys.has(pluginId)) return;
  descriptor.command = process.execPath;
  descriptor.args = ["--import", "tsx", staticServeBinFor(descriptor.localPath)];
  descriptor.env = {
    ...descriptor.env,
    BOS_DEV_STATIC: "1",
    // KEEP: Skip the serve bin's tsx re-exec — a static slot pays a waiting parent otherwise.
    EVERY_PLUGIN_TSX: "1",
    PATH: `${path.join(descriptor.localPath, "node_modules", ".bin")}:${process.env.PATH ?? ""}`,
  };
};

/**
 * A folder-form plugin ui source (src/routes but no own package.json) is
 * built by its plugin's dev process child (BOS_UI_PORT) — it never spawns
 * its own service unit.
 */
export function isFolderFormUiSource(uiLocalPath: string | undefined): boolean {
  return Boolean(
    uiLocalPath &&
      existsSync(path.join(uiLocalPath, "src", "routes")) &&
      !existsSync(path.join(uiLocalPath, "package.json")),
  );
}

export const isHostPathSlotUrl = (url: string): boolean => url.includes("/__dev/slots/");
export function buildServiceDescriptorMap(
  runtimeConfig: RuntimeConfig,
  options?: { ssr?: boolean; proxy?: boolean },
): Map<string, ServiceDescriptor> {
  const map = new Map<string, ServiceDescriptor>();
  const ssr = options?.ssr ?? false;
  const staticFilter = devStaticSlotFilter();

  const hostIsRemote = runtimeConfig.host.source === "remote";
  const hostProbeUrl = hostIsRemote
    ? (runtimeConfig.host.remoteUrl ?? runtimeConfig.host.url)
    : runtimeConfig.host.url;
  map.set("host", {
    key: "host",
    source: runtimeConfig.host.source,
    url: hostProbeUrl,
    remoteUrl: runtimeConfig.host.remoteUrl,
    entry: hostIsRemote
      ? hostProbeUrl
        ? `${hostProbeUrl}/${MF_MANIFEST_FILENAME}`
        : `/${MF_MANIFEST_FILENAME}`
      : runtimeConfig.host.entry,
    name: runtimeConfig.host.name,
    localPath: runtimeConfig.host.localPath,
    port: runtimeConfig.host.port,
    integrity: runtimeConfig.host.integrity,
    secrets: runtimeConfig.host.secrets,
    ...SERVICE_CONFIGS.host,
    env: {
      ...SERVICE_CONFIGS.host.env,
      BOS_DEV_SSR_INTENT: ssr ? "1" : "0",
      BOS_DEV_ERROR_INGEST: runtimeConfig.env === "development" ? "1" : "0",
    },
  });

  map.set("ui", {
    key: "ui",
    source: runtimeConfig.ui.source,
    url: runtimeConfig.ui.url,
    remoteUrl: runtimeConfig.ui.source === "remote" ? runtimeConfig.ui.url : undefined,
    entry: runtimeConfig.ui.entry,
    name: runtimeConfig.ui.name,
    localPath: runtimeConfig.ui.localPath,
    port: runtimeConfig.ui.port,
    integrity: runtimeConfig.ui.integrity,
    ssr,
    ...SERVICE_CONFIGS.ui,
    env: { BOS_DEV_SERVER: "1", BOS_UI_SSR_BUILD: ssr ? "1" : "0" },
    // BOS_NO_WATCH stacks (regression/CI) build once and serve the built dist
    // via rsbuild preview — no watcher, no HMR.
    args: process.env.BOS_NO_WATCH === "1" ? ["run", "dev:built"] : SERVICE_CONFIGS.ui.args,
  });

  map.set("api", {
    key: "api",
    source: runtimeConfig.api.source,
    url: runtimeConfig.api.url,
    remoteUrl: runtimeConfig.api.source === "remote" ? runtimeConfig.api.url : undefined,
    entry: runtimeConfig.api.entry,
    name: runtimeConfig.api.name,
    localPath: runtimeConfig.api.localPath,
    port: runtimeConfig.api.port,
    integrity: runtimeConfig.api.integrity,
    proxy: runtimeConfig.api.proxy,
    variables: runtimeConfig.api.variables,
    secrets: runtimeConfig.api.secrets,
    ...SERVICE_CONFIGS.api,
  });
  applyDevStaticSlot(map.get("api")!, staticFilter);

  if (runtimeConfig.auth) {
    map.set("auth", {
      key: "auth",
      source: runtimeConfig.auth.source,
      url: runtimeConfig.auth.url,
      remoteUrl: runtimeConfig.auth.source === "remote" ? runtimeConfig.auth.url : undefined,
      entry: runtimeConfig.auth.entry,
      name: runtimeConfig.auth.name,
      localPath: runtimeConfig.auth.localPath,
      port: runtimeConfig.auth.port,
      integrity: runtimeConfig.auth.integrity,
      proxy: runtimeConfig.auth.proxy,
      variables: runtimeConfig.auth.variables,
      secrets: runtimeConfig.auth.secrets,
      ...SERVICE_CONFIGS.auth,
    });
    applyDevStaticSlot(map.get("auth")!, staticFilter);
  }

  if (runtimeConfig.plugins) {
    let pluginBasePort = 3010;
    for (const [pluginId, pluginConfig] of Object.entries(runtimeConfig.plugins)) {
      const isAuthMirror = isAuthMirrorPluginEntry(runtimeConfig.auth, pluginId, pluginConfig);
      const pluginKey = `plugin:${pluginId}`;
      const resolvedPort = pluginConfig.port ?? pluginBasePort;
      pluginBasePort = resolvedPort + 1;

      // Folder-form ui source: the ui dir lives inside the plugin workspace
      // (no own package.json) — `every-plugin dev` spawns its UI build as a
      // child (BOS_UI_PORT), so no separate plugin-ui service is spawned.
      const uiLocalPath = pluginConfig.ui?.localPath;
      const isFolderFormUi =
        pluginConfig.ui?.source === "local" && isFolderFormUiSource(uiLocalPath);
      const folderUiPort = pluginConfig.ui?.port ?? pluginBasePort;
      if (isFolderFormUi) pluginBasePort = folderUiPort + 1;

      if (!isAuthMirror) {
        const callOnly = Boolean(pluginConfig.contractUrl);
        map.set(pluginKey, {
          key: pluginKey,
          source: pluginConfig.source,
          url: pluginConfig.url,
          remoteUrl: pluginConfig.source === "remote" ? pluginConfig.url : undefined,
          entry: pluginConfig.entry,
          name: pluginConfig.name,
          localPath: pluginConfig.localPath,
          port: resolvedPort,
          integrity: pluginConfig.integrity,
          proxy: pluginConfig.proxy,
          variables: pluginConfig.variables,
          secrets: pluginConfig.secrets,
          command: callOnly ? undefined : "pnpm",
          args: callOnly ? undefined : ["run", "dev"],
          env: isFolderFormUi
            ? { BOS_UI_PORT: String(folderUiPort), BOS_UI_SSR_BUILD: ssr ? "1" : "0" }
            : undefined,
          uiPort: isFolderFormUi ? folderUiPort : undefined,
          defaultPort: resolvedPort,
          readinessPath: callOnly ? "/" : "/remoteEntry.js",
          // call-only entries probe the TRAFFIC endpoint (the live app
          // origin's rpc ping) — a manifest-200 from the artifact CDN says
          // nothing about whether the API serves.
          ...(callOnly
            ? {
                readinessUrl: `${pluginConfig.url.replace(/\/$/, "")}/api/rpc/ping`,
                readinessMethod: "POST" as const,
              }
            : {}),
        });
        applyDevStaticSlot(map.get(pluginKey)!, staticFilter);
      } else if (isFolderFormUi) {
        // Folder-form ui for the auth mirror: the `auth` app slot owns the
        // dev process (plugin:auth is not spawned), so BOS_UI_PORT rides on
        // the auth descriptor. folderUiPort is the same port the runtime
        // config wired into the mirror's ui.url (withLocalRuntimeUrl).
        const authDescriptor = map.get("auth");
        if (authDescriptor) {
          map.set("auth", {
            ...authDescriptor,
            // KEEP: merge, not replace — applyDevStaticSlot already seeded this
            // env; a wholesale set would drop BOS_DEV_STATIC and respawn a full
            // runtime, recreating the double-init the static slots exist to kill.
            env: {
              ...authDescriptor.env,
              BOS_UI_PORT: String(folderUiPort),
              BOS_UI_SSR_BUILD: ssr ? "1" : "0",
            },
            uiPort: folderUiPort,
          });
        }
      }

      if (pluginConfig.ui?.localPath && pluginConfig.ui.source === "local" && !isFolderFormUi) {
        const uiKey = `plugin-ui:${pluginId}`;
        const uiPort = pluginConfig.ui.port ?? pluginBasePort;
        pluginBasePort = uiPort + 1;

        map.set(uiKey, {
          key: uiKey,
          source: pluginConfig.ui.source,
          url: pluginConfig.ui.url,
          entry: pluginConfig.ui.entry,
          name: pluginConfig.ui.name,
          localPath: pluginConfig.ui.localPath,
          port: uiPort,
          integrity: pluginConfig.ui.integrity,
          command: "pnpm",
          args: ["run", "dev"],
          env: { BOS_UI_SSR_BUILD: ssr ? "1" : "0" },
          defaultPort: uiPort,
          readinessPath: "/remoteEntry.js",
        });
      }
    }
  }

  // KEEP: fail loud on gate typos — `BOS_DEV_STATIC=vots` matching
  // nothing otherwise silently leaves every slot on the full runtime.
  if (staticFilter && !staticFilter.all) {
    const served = new Set<string>();
    for (const key of map.keys()) {
      served.add(key);
      served.add(pluginIdOf(key));
    }
    for (const wanted of staticFilter.keys) {
      if (!served.has(wanted)) {
        console.warn(
          `[dev] BOS_DEV_STATIC key "${wanted}" matched no local backend slot — check the spelling ("*" opts every local backend slot in)`,
        );
      }
    }
  }
  return map;
}

export interface AppOrchestrator {
  packages: string[];
  description: string;
  env: Record<string, string>;
  port?: number;
}

export const ServiceDescriptorMapLive = (map: Map<string, ServiceDescriptor>) =>
  Layer.succeed(ServiceDescriptorMap, map);

export const DevRuntimeConfigLive = (config: RuntimeConfig) =>
  Layer.succeed(DevRuntimeConfig, config);

export function buildServiceDescriptorMapFromPlan(
  plan: {
    runtimeConfig: RuntimeConfig;
    resolvedPorts: { host?: number; api?: number; auth?: number; ui?: number };
  },
  options?: { ssr?: boolean; proxy?: boolean },
): Map<string, ServiceDescriptor> {
  return buildServiceDescriptorMap(plan.runtimeConfig, options);
}

interface ServiceDescriptorInfo {
  key: string;
  source: string;
  proxy?: string;
}

export function buildDescription(map: Map<string, ServiceDescriptorInfo>): string {
  const descriptors = [...map.values()].filter((d) => !d.key.startsWith("plugin:"));

  const allLocal = descriptors.every((d) => d.source === "local");
  const hasProxy = [...map.values()].some((d) => d.proxy && d.source === "local");
  if (allLocal && !hasProxy) return "Full Local Development";

  const parts: string[] = [];
  for (const d of descriptors) {
    if (d.source === "remote") {
      const label =
        d.key === "host"
          ? "Remote Host"
          : d.key === "ui"
            ? "Remote UI"
            : d.key === "api"
              ? hasProxy
                ? undefined
                : "Remote API"
              : d.key === "auth"
                ? "Remote Auth"
                : undefined;
      if (label) parts.push(label);
    }
  }
  if (hasProxy) parts.push("Proxy API → Production");
  return parts.join(" + ") || "Remote Mode";
}
