import { Context, Layer } from "effect";
import {
  type RegistryClientShape,
  registryClientShape,
  registryNamespaceForNetwork,
} from "everything-dev/registry";

/**
 * The plugin's configuration — the namespace override. There is no transport
 * here: reads flow through the primitive's client (`everything-dev/registry`),
 * pre-bound to the namespace override by {@link bindRegistryClient}. Relay
 * submission rides the auth plugin's relayer — no local relay credentials.
 */
export interface RegistryConfig {
  namespace: string;
}

export const DEFAULT_REGISTRY_NAMESPACE = registryNamespaceForNetwork("mainnet");

export class RegistryConfigService extends Context.Service<RegistryConfigService, RegistryConfig>()(
  "registry/RegistryConfigService",
) {
  static Live = (config: { namespace?: string }) =>
    Layer.succeed(RegistryConfigService, {
      namespace: config.namespace ?? DEFAULT_REGISTRY_NAMESPACE,
    });
}

/**
 * The plugin's client binding: the primitive's client shape with the
 * namespace override applied to every call — the plugin never builds a
 * registry URL and never reads without the override.
 */
export function bindRegistryClient(
  namespace: string,
  shape: RegistryClientShape = registryClientShape,
): RegistryClientShape {
  const opts = { registry: namespace };
  return {
    read: (key, readOpts) => shape.read(key, { ...opts, ...readOpts }),
    readOrNull: (key, readOpts) => shape.readOrNull(key, { ...opts, ...readOpts }),
    list: (input, listOpts) => shape.list(input, { ...opts, ...listOpts }),
    history: (key, limit, readOpts) => shape.history(key, limit, { ...opts, ...readOpts }),
  };
}
