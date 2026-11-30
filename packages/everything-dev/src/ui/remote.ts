import type { ComponentType, LazyExoticComponent } from "react";
import { lazy } from "react";

const MF_MANIFEST_FILENAME = "mf-manifest.json";

const normalizeExpose = (expose: string): string => expose.replace(/^\.\//, "");

type ComposeRemote = { name: string; entry: string; manifestUrl?: string };

const isAbsoluteHttpUrl = (value: string): boolean =>
  value.startsWith("http://") || value.startsWith("https://");

// KEEP: the manifest URL is derived from a fixed-name dev entry — a hashed
// entry (remoteEntry.<hash>.js) must fail loud here instead of silently
// registering the raw entry as its own manifest.
const deriveManifestUrl = (entry: string): string => {
  if (!/\/remoteEntry\.js$/.test(entry)) {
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
          : deriveManifestUrl(remote.entry),
    },
  ]);
  registeredProviders.add(providerName);
}

export async function remoteModule<T>(providerName: string, expose: string): Promise<T> {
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
    // KEEP: forward the cause — the wrapped message alone hides the loader's
    // own diagnostic chain.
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
