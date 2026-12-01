import { Effect, type Layer } from "effect";
import type { HostingAdapter, StageTeardown } from "everything-dev/hosting";

export type HostingSubstrate = "docker" | "fly";

export interface FlyStageOptions {
  readonly region?: string | undefined;
  readonly data?: "pglite" | "neon" | undefined;
}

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
