import { Effect, type Layer } from "effect";
import type { HostingAdapter, StageTeardown } from "everything-dev/hosting";

export type HostingSubstrate = "docker" | "fly";

export interface FlyStageOptions {
  readonly region?: string | undefined;
  readonly data?: "pglite" | "neon" | undefined;
}

/**
 * The hosting adapter layer for this runtime's substrate. The dynamic
 * imports stay in this module — the api shell's plugin types should not
 * reach into the substrate packages' type graphs (tsgo TS2719 identity
 * quirks surface when the alchemy type graph rides the plugin generics).
 */
export const hostingLayers = (
  substrate: HostingSubstrate,
  fly: FlyStageOptions,
): Effect.Effect<Layer.Layer<HostingAdapter | StageTeardown>, Error> =>
  Effect.tryPromise({
    try: async () => {
      if (substrate === "fly") {
        const mod = await import("everything-dev/hosting/fly");
        return mod.flyHostingLayers({ region: fly.region, data: fly.data });
      }
      const mod = await import("everything-dev/hosting/docker");
      return mod.dockerHostingLayers({ adopt: true });
    },
    catch: (error) =>
      new Error(
        `The ${substrate} hosting adapter failed to load: ${error instanceof Error ? error.message : String(error)}`,
      ),
  });
