import { createHash } from "node:crypto";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Fly from "@alchemy.run/fly";
import * as Neon from "@alchemy.run/neon";
import { type Credentials, CredentialsFromEnv } from "@distilled.cloud/fly-io";
import type { Machine } from "@distilled.cloud/fly-io/machines";
import * as machines from "@distilled.cloud/fly-io/machines";
import * as Alchemy from "alchemy";
import { AlchemyContext, AlchemyContextLive, Stage } from "alchemy";
import { AdoptPolicy } from "alchemy/AdoptPolicy";
import { ArtifactStore, createArtifactStore } from "alchemy/Artifacts";
import { AuthProvidersLive } from "alchemy/Auth/Registry";
import * as Deploy from "alchemy/Deploy";
import * as Destroy from "alchemy/Destroy";
import * as DnsAdapter from "alchemy/DNS/Adapter";
import * as Interaction from "alchemy/Interaction";
import * as State from "alchemy/State";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import { Clock, Context, Duration, Effect, Layer } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import {
  type DeployedInstance,
  DeployFailed,
  HealthTimeout,
  HostingAdapter,
  HostingOperationFailed,
  InstanceNotFound,
  type InstanceSnapshot,
  type RuntimeDescriptor,
  StageTeardown,
} from "./adapter";

export interface FlyHostingOptions {
  readonly region?: string | undefined;
  readonly internalPort?: number | undefined;
  readonly healthPath?: string | undefined;
  readonly healthTimeout?: Duration.Input | undefined;
  readonly healthInterval?: Duration.Input | undefined;
  readonly guest?: { readonly cpuKind: string; readonly cpus: number; readonly memoryMb: number };
  readonly data?: "pglite" | "neon" | undefined;
  readonly neonOrgId?: string | undefined;
  readonly neonHistoryRetentionSeconds?: number | undefined;
  readonly stateDir?: string | undefined;
  readonly adopt?: boolean | undefined;
}

const DEFAULT_INTERNAL_PORT = 4100;
const DEFAULT_HEALTH_PATH = "/health";
const DEFAULT_HEALTH_TIMEOUT: Duration.Input = "180 seconds";
const DEFAULT_HEALTH_INTERVAL: Duration.Input = "2 seconds";
const DEFAULT_REGION = "iad";
const STACK_NAME = "BosStages";
const DEFAULT_GUEST = { cpuKind: "shared", cpus: 2, memoryMb: 2048 };

export const flyAppName = (stage: string): string => {
  const sanitized = stage
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]/g, "-")
    .replaceAll(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 17);
  const suffix = createHash("sha256").update(stage).digest("hex").slice(0, 6);
  return `bos-${sanitized || "runtime"}-${suffix}`;
};

const flyPublicUrl = (appName: string): string => `https://${appName}.fly.dev`;

const isUnderOwnZone = (hostname: string): boolean => {
  const gateway = process.env.BOS_GATEWAY;
  if (!gateway) return false;
  return hostname === gateway || hostname.endsWith(`.${gateway}`);
};

const describeFlyError = (error: unknown): string => {
  const record = error as { message?: unknown; reason?: unknown; detail?: unknown } | null;
  for (const key of ["message", "reason", "detail"] as const) {
    const value = record?.[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return error instanceof Error ? error.message : String(error);
};

const isNotFoundTag = (error: unknown): boolean => (error as { _tag?: string })._tag === "NotFound";

const alchemyContextLayer = (options: FlyHostingOptions) =>
  Layer.effect(
    AlchemyContext,
    Layer.build(AlchemyContextLive).pipe(
      Effect.map((context) => Context.get(context, AlchemyContext)),
      Effect.orDie,
      Effect.map((context) =>
        AlchemyContext.of({
          ...context,
          dev: false,
          adopt: options.adopt ?? false,
          dotAlchemy: options.stateDir ?? context.dotAlchemy ?? ".alchemy",
        }),
      ),
    ),
  );

const platformLayer = Layer.mergeAll(PlatformServices, FetchHttpClient.layer);

const runtimeLayer = (options: FlyHostingOptions, stage: string) =>
  Layer.mergeAll(
    alchemyContextLayer(options),
    Interaction.layerNonInteractive(),
    Layer.succeed(ArtifactStore, createArtifactStore()),
    Layer.succeed(AdoptPolicy, options.adopt ?? false),
    Layer.succeed(Stage, stage),
    AuthProvidersLive,
    State.localState(),
  ).pipe(Layer.provideMerge(platformLayer));

const machineServices = (internalPort: number) => [
  {
    protocol: "tcp" as const,
    internalPort,
    ports: [
      { port: 80, handlers: ["http" as const], forceHttps: true },
      { port: 443, handlers: ["tls" as const, "http" as const] },
    ],
    checks: [
      {
        type: "http" as const,
        port: internalPort,
        path: DEFAULT_HEALTH_PATH,
        interval: "10s",
        timeout: "2s",
        gracePeriod: "30s",
      },
    ],
  },
];

const stageStack = (stage: string, descriptor: RuntimeDescriptor, options: FlyHostingOptions) =>
  Alchemy.Stack(
    STACK_NAME,
    {
      providers: Layer.mergeAll(
        Fly.providers(),
        ...(options.data === "neon" ? [Neon.providers()] : []),
        Cloudflare.providers(),
      ).pipe(Layer.provide(Layer.succeed(Stage, stage))) as any,
      state: State.localState(),
    },
    Effect.gen(function* () {
      const app = yield* Fly.App("Runtime", { name: flyAppName(stage) });
      const publicIp = yield* Fly.IpAssignment("Public", { app, type: "shared_v4" });

      const domain = descriptor.identityEnv.BASE_URL
        ? new URL(descriptor.identityEnv.BASE_URL).hostname
        : undefined;
      if (domain) {
        if (isUnderOwnZone(domain)) {
          const dns = yield* DnsAdapter.resolve(Cloudflare.DNS.Adapter());
          yield* dns.alias("Dns", { name: domain, target: { ipv4: [publicIp.ip] } });
        }
        yield* Fly.Certificate("Cert", { app, hostname: domain, kind: "acme" });
      }

      const dataEnv =
        options.data === "neon"
          ? yield* Effect.gen(function* () {
              const project = yield* Neon.Project("Data", {
                name: `${flyAppName(stage)}-db`,
                orgId: options.neonOrgId ?? process.env.NEON_ORG_ID,
                historyRetentionSeconds: options.neonHistoryRetentionSeconds ?? 21600,
              });
              const api = yield* Neon.Branch("Api", { project });
              const auth = yield* Neon.Branch("Auth", { project });
              return {
                API_DATABASE_URL: api.connectionUri,
                AUTH_DATABASE_URL: auth.connectionUri,
              };
            })
          : {};

      const stageSecret = descriptor.identityEnv.BETTER_AUTH_SECRET
        ? undefined
        : yield* Effect.map(Alchemy.Random("auth-secret"), (rand) => rand.text);
      if (stageSecret) {
        yield* Fly.Secret("BETTER_AUTH_SECRET", { app, value: stageSecret });
      }

      const machine = yield* Fly.Machine("Runtime", {
        app,
        region: options.region ?? DEFAULT_REGION,
        image: descriptor.image,
        env: {
          ...descriptor.identityEnv,
          ...dataEnv,
          BASE_URL: descriptor.identityEnv.BASE_URL ?? flyPublicUrl(flyAppName(stage)),
        },
        guest: options.guest ?? DEFAULT_GUEST,
        services: machineServices(options.internalPort ?? DEFAULT_INTERNAL_PORT),
        deploy: { strategy: "bluegreen", healthTimeout: "300 seconds" },
      });
      return { url: app.url, appName: app.appName, machineId: machine.machineId };
    }),
  );

const opsLayer = Layer.mergeAll(CredentialsFromEnv, FetchHttpClient.layer);

const withOps = <A, E>(
  effect: Effect.Effect<A, E, Credentials | HttpClient.HttpClient>,
): Effect.Effect<A, E> => Effect.provide(effect, opsLayer) as Effect.Effect<A, E>;

const observedImage = (machine: Machine): string | undefined => {
  const ref = machine.image_ref;
  if (!ref?.repository) return undefined;
  return ref.tag ? `${ref.repository}:${ref.tag}` : ref.repository;
};

export const flyStageTeardownLayer = (
  options: FlyHostingOptions = {},
): Layer.Layer<StageTeardown> =>
  Layer.effect(
    StageTeardown,
    Effect.gen(function* () {
      return StageTeardown.of({
        destroy: (stage) =>
          Destroy.destroy({
            stack: stageStack(stage, { stage, image: "", identityEnv: {} }, options),
            stage,
            dev: false,
          }).pipe(
            Effect.provide(runtimeLayer(options, stage)),
            Effect.asVoid,
            Effect.mapError(
              (error) =>
                new HostingOperationFailed({
                  stage,
                  operation: "destroy",
                  reason: describeFlyError(error),
                }),
            ),
          ),
      });
    }),
  );

export const flyHostingAdapterLayer = (options: FlyHostingOptions = {}) => {
  const healthPath = options.healthPath ?? DEFAULT_HEALTH_PATH;
  const healthTimeoutMs = Duration.toMillis(
    Duration.fromInputUnsafe(options.healthTimeout ?? DEFAULT_HEALTH_TIMEOUT),
  );
  const healthInterval = Duration.fromInputUnsafe(
    options.healthInterval ?? DEFAULT_HEALTH_INTERVAL,
  );

  return Layer.effect(
    HostingAdapter,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;

      const waitForHealth = Effect.fn("FlyHostingAdapter.waitForHealth")(function* (
        stage: string,
        url: string,
      ) {
        const deadline = (yield* Clock.currentTimeMillis) + healthTimeoutMs;
        let attempts = 0;
        while (true) {
          attempts += 1;
          const healthy = yield* http.execute(HttpClientRequest.get(`${url}${healthPath}`)).pipe(
            Effect.map((response) => response.status >= 200 && response.status < 300),
            Effect.orElseSucceed(() => false),
          );
          if (healthy) return url;
          if ((yield* Clock.currentTimeMillis) >= deadline) {
            return yield* new HealthTimeout({ stage, url, attempts });
          }
          yield* Effect.sleep(healthInterval);
        }
      });

      const deployDescriptor = (
        descriptor: RuntimeDescriptor,
      ): Effect.Effect<DeployedInstance, DeployFailed | HealthTimeout, never> =>
        Effect.gen(function* () {
          const stack = stageStack(descriptor.stage, descriptor, options);
          yield* Deploy.deploy({ stack, stage: descriptor.stage, dev: false }).pipe(
            Effect.provide(runtimeLayer(options, descriptor.stage)),
            Effect.mapError(
              (error) =>
                new DeployFailed({
                  stage: descriptor.stage,
                  reason: describeFlyError(error),
                }),
            ),
          );
          const url = flyPublicUrl(flyAppName(descriptor.stage));
          yield* waitForHealth(descriptor.stage, url);
          return { stage: descriptor.stage, url };
        }) as Effect.Effect<DeployedInstance, DeployFailed | HealthTimeout, never>;

      const current = (stage: string): Effect.Effect<InstanceSnapshot, HostingOperationFailed> =>
        Effect.gen(function* () {
          const appName = flyAppName(stage);
          const listMachines = yield* machines.listMachines;
          const rows = yield* listMachines({ app_name: appName });
          const live = rows.filter((row) => row.state === "started");
          const active = live[live.length - 1] ?? rows[0];
          return {
            stage,
            running: live.length > 0,
            url: live.length > 0 ? flyPublicUrl(appName) : undefined,
            image: active ? observedImage(active) : undefined,
          } satisfies InstanceSnapshot;
        }).pipe(
          withOps,
          Effect.catchIf(isNotFoundTag, () =>
            Effect.succeed({
              stage,
              running: false,
              url: undefined,
              image: undefined,
            } satisfies InstanceSnapshot),
          ),
          Effect.mapError(
            (error) =>
              new HostingOperationFailed({
                stage,
                operation: "current",
                reason: describeFlyError(error),
              }),
          ),
        );

      const restart = (
        stage: string,
      ): Effect.Effect<
        DeployedInstance,
        InstanceNotFound | HealthTimeout | HostingOperationFailed
      > =>
        Effect.gen(function* () {
          const appName = flyAppName(stage);
          const listMachines = yield* machines.listMachines;
          const rows = yield* listMachines({ app_name: appName });
          if (rows.length === 0) {
            return yield* new InstanceNotFound({ stage });
          }
          for (const machine of rows) {
            const restartMachine = yield* machines.restartMachine;
            yield* restartMachine({ app_name: appName, machine_id: machine.id ?? "" });
          }
          const url = flyPublicUrl(appName);
          yield* waitForHealth(stage, url);
          return { stage, url };
        }).pipe(
          withOps,
          Effect.mapError((error): InstanceNotFound | HealthTimeout | HostingOperationFailed => {
            if (isNotFoundTag(error)) return new InstanceNotFound({ stage });
            if (error instanceof InstanceNotFound || error instanceof HealthTimeout) return error;
            return new HostingOperationFailed({
              stage,
              operation: "restart",
              reason: describeFlyError(error),
            });
          }),
        );

      const stop = (
        stage: string,
      ): Effect.Effect<void, InstanceNotFound | HostingOperationFailed> =>
        Effect.gen(function* () {
          const appName = flyAppName(stage);
          const listMachines = yield* machines.listMachines;
          const rows = yield* listMachines({ app_name: appName });
          const live = rows.filter((row) => row.state === "started");
          if (live.length === 0) {
            return yield* new InstanceNotFound({ stage });
          }
          for (const machine of live) {
            const stopMachine = yield* machines.stopMachine;
            yield* stopMachine({ app_name: appName, machine_id: machine.id ?? "" });
          }
        }).pipe(
          withOps,
          Effect.mapError((error): InstanceNotFound | HostingOperationFailed => {
            if (isNotFoundTag(error)) return new InstanceNotFound({ stage });
            if (error instanceof InstanceNotFound) return error;
            return new HostingOperationFailed({
              stage,
              operation: "stop",
              reason: describeFlyError(error),
            });
          }),
        );

      return HostingAdapter.of({ deploy: deployDescriptor, current, restart, stop });
    }),
  ).pipe(Layer.provide(opsLayer)) as Layer.Layer<HostingAdapter>;
};

export const flyHostingLayers = (
  options: FlyHostingOptions = {},
): Layer.Layer<HostingAdapter | StageTeardown> =>
  Layer.mergeAll(
    flyHostingAdapterLayer(options) as Layer.Layer<HostingAdapter>,
    flyStageTeardownLayer(options) as Layer.Layer<StageTeardown>,
  );
