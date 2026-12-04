import { UI_REMOTE_ENTRY_FILENAME } from "every-plugin/ui/manifest/contract";
import type { ComponentType, FunctionComponent } from "react";
import { createElement, lazy, Suspense } from "react";
import { currentSsrExposeResolver } from "./ssr-registry";

const MF_MANIFEST_FILENAME = "mf-manifest.json";

const normalizeExpose = (expose: string): string => expose.replace(/^\.\//, "");

type ComposeRemote = { key?: string; name: string; entry: string; manifestUrl?: string };

const isAbsoluteHttpUrl = (value: string): boolean =>
  value.startsWith("http://") || value.startsWith("https://");
const deriveManifestUrl = (entry: string): string => {
  if (!entry.endsWith(`/${UI_REMOTE_ENTRY_FILENAME}`)) {
    throw new Error(
      `remote entry "${entry}" is not a fixed-name remoteEntry.js — cannot derive the manifest URL; the compose payload must carry manifestUrl for hashed entries`,
    );
  }
  return entry.replace(/\/?remoteEntry\.js$/, `/${MF_MANIFEST_FILENAME}`);
};

const registeredProviders = new Set<string>();

const warmScheduled = new Set<string>();

const LOAD_STALL_TIMEOUT_MS = 8_000;

const LOAD_STALL_ATTEMPTS = 3;

export function warmComponents(providerName: string, expose: string): void {
  if (typeof window === "undefined") return;
  const id = `${providerName}/${normalizeExpose(expose)}`;
  if (warmScheduled.has(id)) return;
  warmScheduled.add(id);
  const schedule =
    typeof window.requestIdleCallback === "function"
      ? (cb: () => void) => window.requestIdleCallback(cb, { timeout: 3000 })
      : (cb: () => void) => window.setTimeout(cb, 1500);
  schedule(() => {
    remoteModule(providerName, expose).catch(() => {});
  });
}

const composeRemoteOf = (providerName: string): ComposeRemote => {
  const config = (
    window as { __RUNTIME_CONFIG__?: { ui?: { compose?: { remotes?: ComposeRemote[] } } } }
  ).__RUNTIME_CONFIG__;
  const remotes = config?.ui?.compose?.remotes ?? [];
  const remote = remotes.find(
    (candidate) => candidate.name === providerName || candidate.key === providerName,
  );
  if (!remote) {
    throw new Error(
      `remote module "${providerName}" is not in the runtime compose payload — cannot resolve its entry`,
    );
  }
  return remote;
};

async function ensureProviderRegistered(providerName: string): Promise<void> {
  if (registeredProviders.has(providerName)) return;
  const remote = composeRemoteOf(providerName);
  const { registerRemotes } = await import("@module-federation/enhanced/runtime");
  registerRemotes([
    {
      name: remote.name,
      alias: remote.name,
      entry:
        remote.manifestUrl && isAbsoluteHttpUrl(remote.manifestUrl)
          ? remote.manifestUrl
          : deriveManifestUrl(remote.entry),
    },
  ]);
  registeredProviders.add(providerName);
}

async function resolveServerModule<T>(
  providerName: string,
  expose: string,
): Promise<T | undefined> {
  const resolver = currentSsrExposeResolver();
  if (!resolver) return undefined;
  const loaded = await resolver(providerName, expose);
  if (loaded === undefined || loaded === null) {
    throw new Error(
      `remote module "${providerName}/${normalizeExpose(expose)}" resolved empty on the server — expose "${expose}" has no value in the SSR container`,
    );
  }
  return loaded as T;
}

async function loadRemoteWatched<T>(moduleId: string): Promise<T> {
  const { loadRemote } = await import("@module-federation/enhanced/runtime");
  for (let attempt = 1; attempt <= LOAD_STALL_ATTEMPTS; attempt += 1) {
    try {
      const loaded = await Promise.race([
        loadRemote<T>(moduleId, { from: "build" }),
        new Promise<never>((_, reject) => {
          window.setTimeout(
            () => reject(new Error(`load stalled past ${LOAD_STALL_TIMEOUT_MS}ms`)),
            LOAD_STALL_TIMEOUT_MS,
          );
        }),
      ]);
      if (loaded === undefined || loaded === null) {
        throw new Error(`remote module "${moduleId}" loaded empty`);
      }
      return loaded as T;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const stalled = message.startsWith("load stalled");
      if (attempt === LOAD_STALL_ATTEMPTS) {
        if (!stalled) throw error instanceof Error ? error : new Error(message);
        console.error(
          `[RemoteComponent] "${moduleId}" kept stalling (${message}) — holding its server-rendered markup; interactions inside it stay inert until a reload`,
        );
        return new Promise<T>(() => {});
      }
      console.warn(
        `[RemoteComponent] "${moduleId}" load attempt ${attempt} failed (${message}), retrying`,
      );
    }
  }
  throw new Error(`remote module "${moduleId}" could not load`);
}

export async function remoteModule<T>(providerName: string, expose: string): Promise<T> {
  if (typeof window === "undefined") {
    const loaded = await resolveServerModule<T>(providerName, expose);
    if (loaded === undefined) {
      throw new Error(
        `remote module "${providerName}/${normalizeExpose(expose)}" cannot load on the server — no SSR compose session is registered; read non-component values in a client effect`,
      );
    }
    return loaded;
  }
  const moduleId = `${composeRemoteOf(providerName).name}/${normalizeExpose(expose)}`;
  try {
    await ensureProviderRegistered(providerName);
    const loaded = await loadRemoteWatched<T>(moduleId);
    if (loaded === undefined || loaded === null) {
      throw new Error(`remote module "${moduleId}" loaded empty — expose "${expose}" has no value`);
    }
    return loaded as T;
  } catch (error) {
    throw new Error(
      `remote module "${providerName}/${normalizeExpose(expose)}" failed to load as "${moduleId}": ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

export function remoteComponentLoader<TProps>(
  providerName: string,
  expose: string,
  namedExport: string,
): () => Promise<{ default: ComponentType<TProps> }> {
  return async () => {
    if (typeof window === "undefined") {
      const loaded = await resolveServerModule<Record<string, unknown>>(providerName, expose);
      if (loaded === undefined) {
        return new Promise<{ default: ComponentType<TProps> }>(() => {});
      }
      const Component = loaded[namedExport];
      if (typeof Component !== "function") {
        throw new Error(
          `remote module "${providerName}/${normalizeExpose(expose)}" has no export "${namedExport}"`,
        );
      }
      return { default: Component as ComponentType<TProps> };
    }
    const mod = await remoteModule<Record<string, unknown>>(providerName, expose);
    const Component = mod[namedExport];
    if (typeof Component !== "function") {
      throw new Error(
        `remote module "${providerName}/${normalizeExpose(expose)}" has no export "${namedExport}"`,
      );
    }
    return { default: Component as ComponentType<TProps> };
  };
}

export function remoteComponent<TProps extends object>(
  providerName: string,
  expose: string,
  namedExport: string,
): ComponentType<TProps> {
  const Inner = lazy(
    remoteComponentLoader<TProps>(providerName, expose, namedExport),
  ) as FunctionComponent<TProps>;
  return function RemoteComponent(props: TProps) {
    return createElement(Suspense, { fallback: null }, createElement(Inner, props));
  };
}
