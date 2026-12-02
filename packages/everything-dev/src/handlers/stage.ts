import { randomBytes } from "node:crypto";
import process from "node:process";
import * as p from "@clack/prompts";
import { Effect, Result } from "effect";
import type { StageListResult } from "../contract";
import { SessionStore } from "../services/auth/session-store";
import { parseSiteErrorDetail, SiteClient } from "../services/auth/site-client";
import { HostingAdapter, StageTeardown } from "../services/hosting/adapter";
import { ResolutionSessionService } from "../services/resolution/session";
import type { BosBuilder } from "./shared";

type StageSubstrate = "docker" | "fly";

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

const loadSubstrateLayers = (
  substrate: StageSubstrate,
  fly: { region?: string; data?: "pglite" | "neon" },
) =>
  Effect.tryPromise({
    try: async () => {
      if (substrate === "fly") {
        const mod = await import("../services/hosting/fly");
        return mod.flyHostingLayers({ region: fly.region, data: fly.data });
      }
      const mod = await import("../services/hosting/docker");
      return mod.dockerHostingLayers({ adopt: true });
    },
    catch: (error) =>
      new Error(
        `Substrate ${substrate} unavailable: ${error instanceof Error ? error.message : String(error)}`,
      ),
  });

const confirmDestroy = (stage: string) =>
  Effect.promise(() =>
    p.confirm({
      message: `Destroy stage ${stage}? This releases its machines and app.`,
      initialValue: false,
    }),
  );

export function registerStage(builder: BosBuilder) {
  return {
    stageDeploy: builder.stageDeploy.effect(function* (_opts, input) {
      const env = parseEnvEntries(input.env ?? []);
      if (env._tag === "left") {
        return { status: "error" as const, error: env.error };
      }
      const secret = input.secret ?? randomBytes(32).toString("base64url");
      const generatedSecret = input.secret ? undefined : secret;

      const layers = yield* Effect.result(
        loadSubstrateLayers(input.substrate, { region: input.region, data: input.data }),
      );
      if (Result.isFailure(layers)) {
        return { status: "error" as const, error: describeError(layers.failure) };
      }

      const adapter = yield* Effect.provide(HostingAdapter, layers.success);
      const deployed = yield* Effect.result(
        adapter.deploy({
          stage: input.stage,
          image: input.image,
          identityEnv: {
            BOS_ACCOUNT: input.account,
            BOS_GATEWAY: input.gateway,
            BETTER_AUTH_SECRET: secret,
            ...env.value,
            ...(input.domain ? { BASE_URL: `https://${input.domain}` } : {}),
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
        status: "deployed" as const,
        stage: deployed.success.stage,
        url: deployed.success.url,
        app,
        ...(generatedSecret
          ? {
              generatedSecret,
              warning:
                "Generated BETTER_AUTH_SECRET printed once — store it with `bos secrets set` before relying on it across deploys",
            }
          : {}),
      };
    }),

    stageList: builder.stageList.effect(function* (_opts, _input) {
      const session = yield* ResolutionSessionService;
      const sessions = yield* SessionStore;
      const siteClient = yield* SiteClient;

      const configDir = session?.root ?? process.cwd();
      const credential = sessions.read(configDir)?.credential;
      if (!credential?.apiKey) {
        return { status: "error" as const, error: "No CLI credential — run `bos login` first" };
      }
      const siteUrl = credential.siteUrl;
      if (!siteUrl) {
        return { status: "error" as const, error: "No runtime site — re-run `bos login`" };
      }

      const response = yield* Effect.promise(() =>
        siteClient.rpcPost(siteUrl, "/api/rpc/hosting/stages", {}, undefined, {
          "x-api-key": credential.apiKey,
        }),
      );
      if (response.status !== 200) {
        const detail = parseSiteErrorDetail(response.status, response.json);
        return {
          status: "error" as const,
          error: detail ?? `The runtime refused (${response.status})`,
        };
      }
      const body = (response.json as { json?: { stages?: StageListResult["stages"] } }).json;
      return { status: "listed" as const, stages: body?.stages ?? [] };
    }),

    stageStatus: builder.stageStatus.effect(function* (_opts, input) {
      const layers = yield* Effect.result(loadSubstrateLayers(input.substrate, {}));
      if (Result.isFailure(layers)) {
        return { status: "error" as const, error: describeError(layers.failure) };
      }
      const adapter = yield* Effect.provide(HostingAdapter, layers.success);
      const snapshot = yield* Effect.result(adapter.current(input.stage));
      if (Result.isFailure(snapshot)) {
        return { status: "error" as const, error: describeError(snapshot.failure) };
      }
      return {
        status: snapshot.success.running ? ("running" as const) : ("stopped" as const),
        stage: snapshot.success.stage,
        url: snapshot.success.url,
        image: snapshot.success.image,
      };
    }),

    stageStop: builder.stageStop.effect(function* (_opts, input) {
      const layers = yield* Effect.result(loadSubstrateLayers(input.substrate, {}));
      if (Result.isFailure(layers)) {
        return { status: "error" as const, error: describeError(layers.failure) };
      }
      const adapter = yield* Effect.provide(HostingAdapter, layers.success);
      const stopped = yield* Effect.result(adapter.stop(input.stage));
      if (Result.isFailure(stopped)) {
        return { status: "error" as const, error: describeError(stopped.failure) };
      }
      return { status: "stopped" as const, stage: input.stage };
    }),

    stageDestroy: builder.stageDestroy.effect(function* (_opts, input) {
      if (!input.yes && process.stdin.isTTY) {
        const confirmed = yield* confirmDestroy(input.stage);
        if (p.isCancel(confirmed) || !confirmed) {
          return { status: "error" as const, error: "Cancelled" };
        }
      }
      const layers = yield* Effect.result(loadSubstrateLayers(input.substrate, {}));
      if (Result.isFailure(layers)) {
        return { status: "error" as const, error: describeError(layers.failure) };
      }
      const teardown = yield* Effect.provide(StageTeardown, layers.success);
      const destroyed = yield* Effect.result(teardown.destroy(input.stage));
      if (Result.isFailure(destroyed)) {
        if (destroyed.failure._tag === "InstanceNotFound") {
          return { status: "not-found" as const, stage: input.stage };
        }
        return { status: "error" as const, error: describeError(destroyed.failure) };
      }
      return { status: "destroyed" as const, stage: input.stage };
    }),
  };
}
