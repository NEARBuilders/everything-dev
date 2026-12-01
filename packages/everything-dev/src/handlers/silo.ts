import { randomBytes } from "node:crypto";
import process from "node:process";
import * as p from "@clack/prompts";
import { Effect, Result } from "effect";
import { HostingAdapter, SiloTeardown } from "../services/hosting/adapter";
import type { BosBuilder } from "./shared";

type SiloSubstrate = "docker" | "fly";

const describeError = (error: unknown): string => {
  const record = error as { message?: unknown; reason?: unknown } | null;
  if (typeof record?.message === "string" && record.message) return record.message;
  if (typeof record?.reason === "string" && record.reason) return record.reason;
  return error instanceof Error ? error.message : String(error);
};

const parseEnvEntries = (entries: readonly string[]) => {
  const parsed: Record<string, string> = {};
  for (const entry of entries) {
    const separator = entry.indexOf("=");
    if (separator <= 0) {
      return { _tag: "left" as const, error: `Malformed env entry (expected K=V): ${entry}` };
    }
    const key = entry.slice(0, separator);
    if (key.startsWith("BOS_") || key === "PORT") {
      return {
        _tag: "left" as const,
        error: `Env key ${key} is reserved (BOS_* and PORT are composed by the platform)`,
      };
    }
    parsed[key] = entry.slice(separator + 1);
  }
  return { _tag: "right" as const, value: parsed };
};

const loadSubstrateLayers = (substrate: SiloSubstrate, fly: { org?: string; region?: string }) =>
  Effect.tryPromise({
    try: async () => {
      if (substrate === "fly") {
        const mod = await import("../services/hosting/fly");
        return mod.flyHostingLayers({ orgSlug: fly.org, region: fly.region });
      }
      const mod = await import("../services/hosting/docker");
      return mod.dockerHostingLayers({ adopt: true });
    },
    catch: (error) =>
      new Error(
        `Substrate ${substrate} unavailable: ${error instanceof Error ? error.message : String(error)}`,
      ),
  });

const confirmDestroy = (instance: string) =>
  Effect.promise(() =>
    p.confirm({
      message: `Destroy silo ${instance}? This deletes its machines and app.`,
      initialValue: false,
    }),
  );

export function registerSilo(builder: BosBuilder) {
  return {
    siloSpawn: builder.siloSpawn.effect(function* (_opts, input) {
      const env = parseEnvEntries(input.env ?? []);
      if (env._tag === "left") {
        return { status: "error" as const, error: env.error };
      }
      const secret = input.secret ?? randomBytes(32).toString("base64url");
      const generatedSecret = input.secret ? undefined : secret;

      const layers = yield* Effect.result(
        loadSubstrateLayers(input.substrate, { org: input.org, region: input.region }),
      );
      if (Result.isFailure(layers)) {
        return { status: "error" as const, error: describeError(layers.failure) };
      }

      const adapter = yield* Effect.provide(HostingAdapter, layers.success);
      const deployed = yield* Effect.result(
        adapter.deploy({
          instance: input.instance,
          image: input.image,
          identityEnv: {
            BOS_ACCOUNT: input.account,
            BOS_GATEWAY: input.gateway,
            BETTER_AUTH_SECRET: secret,
            ...env.value,
          },
        }),
      );
      if (Result.isFailure(deployed)) {
        return { status: "error" as const, error: describeError(deployed.failure) };
      }
      const app = deployed.success.url
        ? new URL(deployed.success.url).hostname.replace(/\.fly\.dev$/, "") || undefined
        : undefined;
      return {
        status: "spawned" as const,
        instance: deployed.success.instance,
        url: deployed.success.url,
        app,
        ...(generatedSecret
          ? {
              generatedSecret,
              warning:
                "Generated BETTER_AUTH_SECRET printed once — store it with `bos secrets set` before relying on it across spawns",
            }
          : {}),
      };
    }),

    siloStatus: builder.siloStatus.effect(function* (_opts, input) {
      const layers = yield* Effect.result(loadSubstrateLayers(input.substrate, {}));
      if (Result.isFailure(layers)) {
        return { status: "error" as const, error: describeError(layers.failure) };
      }
      const adapter = yield* Effect.provide(HostingAdapter, layers.success);
      const snapshot = yield* Effect.result(adapter.current(input.instance));
      if (Result.isFailure(snapshot)) {
        return { status: "error" as const, error: describeError(snapshot.failure) };
      }
      return {
        status: snapshot.success.running ? ("running" as const) : ("stopped" as const),
        instance: snapshot.success.instance,
        url: snapshot.success.url,
        image: snapshot.success.image,
      };
    }),

    siloStop: builder.siloStop.effect(function* (_opts, input) {
      const layers = yield* Effect.result(loadSubstrateLayers(input.substrate, {}));
      if (Result.isFailure(layers)) {
        return { status: "error" as const, error: describeError(layers.failure) };
      }
      const adapter = yield* Effect.provide(HostingAdapter, layers.success);
      const stopped = yield* Effect.result(adapter.stop(input.instance));
      if (Result.isFailure(stopped)) {
        return { status: "error" as const, error: describeError(stopped.failure) };
      }
      return { status: "stopped" as const, instance: input.instance };
    }),

    siloDestroy: builder.siloDestroy.effect(function* (_opts, input) {
      if (!input.yes && process.stdin.isTTY) {
        const confirmed = yield* confirmDestroy(input.instance);
        if (p.isCancel(confirmed) || !confirmed) {
          return { status: "error" as const, error: "Cancelled" };
        }
      }
      const layers = yield* Effect.result(loadSubstrateLayers(input.substrate, {}));
      if (Result.isFailure(layers)) {
        return { status: "error" as const, error: describeError(layers.failure) };
      }
      const teardown = yield* Effect.provide(SiloTeardown, layers.success);
      const destroyed = yield* Effect.result(teardown.destroy(input.instance));
      if (Result.isFailure(destroyed)) {
        if (destroyed.failure._tag === "InstanceNotFound") {
          return { status: "not-found" as const, instance: input.instance };
        }
        return { status: "error" as const, error: describeError(destroyed.failure) };
      }
      return { status: "destroyed" as const, instance: input.instance };
    }),
  };
}
