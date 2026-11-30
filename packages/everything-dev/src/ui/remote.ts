import type { ComponentType, LazyExoticComponent } from "react";
import { lazy } from "react";

const MF_MANIFEST_FILENAME = "mf-manifest.json";

const normalizeExpose = (expose: string): string => expose.replace(/^\.\//, "");

type ComposeRemote = { name: string; entry: string; manifestUrl?: string };

const isAbsoluteHttpUrl = (value: string): boolean =>
  value.startsWith("http://") || value.startsWith("https://");

const registeredProviders = new Set<string>();

const composeRemoteOf = (providerName: string): ComposeRemote => {
  const config = (
    window as { __RUNTIME_CONFIG__?: { ui?: { compose?: { remotes?: ComposeRemote[] } } } }
  ).__RUNTIME_CONFIG__;
  const remote = config?.ui?.compose?.remotes?.find((candidate) => candidate.name === providerName);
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
          : remote.entry.replace(/\/?remoteEntry\.js$/, `/${MF_MANIFEST_FILENAME}`),
    },
  ]);
  registeredProviders.add(providerName);
}

export async function remoteModule<T>(providerName: string, expose: string): Promise<T> {
  const { loadRemote } = await import("@module-federation/enhanced/runtime");
  const moduleId = `${providerName}/${normalizeExpose(expose)}`;
  try {
    await ensureProviderRegistered(providerName);
    return (await loadRemote<T>(moduleId, { from: "build" })) as T;
  } catch (error) {
    throw new Error(
      `remote module "${moduleId}" failed to load: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export function remoteComponentLoader<TProps>(
  providerName: string,
  expose: string,
  namedExport: string,
): () => Promise<{ default: ComponentType<TProps> }> {
  return async () => {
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

export function remoteComponent<TProps>(
  providerName: string,
  expose: string,
  namedExport: string,
): LazyExoticComponent<ComponentType<TProps>> {
  return lazy(remoteComponentLoader<TProps>(providerName, expose, namedExport));
}
