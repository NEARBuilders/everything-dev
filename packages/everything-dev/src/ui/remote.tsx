import { UI_REMOTE_ENTRY_FILENAME } from "every-plugin/ui/manifest/contract";
import type { ComponentType, FunctionComponent } from "react";
import { createElement, lazy, Suspense, useSyncExternalStore } from "react";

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

export async function remoteModule<T>(providerName: string, expose: string): Promise<T> {
  if (typeof window === "undefined") {
    throw new Error(
      `remote module "${providerName}/${normalizeExpose(expose)}" cannot load on the server — remote exposes are client-loaded; read non-component values in a client effect`,
    );
  }
  const { loadRemote } = await import("@module-federation/enhanced/runtime");
  const moduleId = `${providerName}/${normalizeExpose(expose)}`;
  try {
    await ensureProviderRegistered(providerName);
    const loaded = await loadRemote<T>(moduleId, { from: "build" });
    if (loaded === undefined || loaded === null) {
      throw new Error(`remote module "${moduleId}" loaded empty — expose "${expose}" has no value`);
    }
    return loaded as T;
  } catch (error) {
    throw new Error(
      `remote module "${moduleId}" failed to load: ${error instanceof Error ? error.message : String(error)}`,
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
      return new Promise<{ default: ComponentType<TProps> }>(() => {});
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

const clientOnlySubscribe = () => () => {};

function useClientOnly(): boolean {
  return useSyncExternalStore(
    clientOnlySubscribe,
    () => true,
    () => false,
  );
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
    if (!useClientOnly()) return null;
    return createElement(Suspense, { fallback: null }, createElement(Inner, props));
  };
}
