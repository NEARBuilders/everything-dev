import { createHash } from "node:crypto";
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
  SiloTeardown,
} from "./adapter";
import { FlyApi, type FlyClientDeps, type FlyMachine, flyApiLayer } from "./fly-client";

export interface FlyHostingOptions {
  readonly apiToken?: string | undefined;
  readonly orgSlug?: string | undefined;
  readonly region?: string | undefined;
  readonly internalPort?: number | undefined;
  readonly healthPath?: string | undefined;
  readonly healthTimeout?: Duration.Input | undefined;
  readonly healthInterval?: Duration.Input | undefined;
  readonly machinesBaseUrl?: string | undefined;
  readonly graphqlBaseUrl?: string | undefined;
}

const DEFAULT_INTERNAL_PORT = 3000;
const DEFAULT_HEALTH_PATH = "/health";
const DEFAULT_HEALTH_TIMEOUT: Duration.Input = "180 seconds";
const DEFAULT_HEALTH_INTERVAL: Duration.Input = "2 seconds";
const DEFAULT_REGION = "iad";
const MACHINE_START_TIMEOUT_MS = 120_000;

export const flyAppName = (instance: string): string => {
  const sanitized = instance
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]/g, "-")
    .replaceAll(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 30);
  const suffix = createHash("sha256").update(instance).digest("hex").slice(0, 6);
  return `bos-silo-${sanitized || "runtime"}-${suffix}`;
};

export const flyPublicUrl = (appName: string): string => `https://${appName}.fly.dev`;

const describeFlyError = (error: unknown): string => {
  const record = error as {
    reason?: unknown;
    operation?: unknown;
    status?: unknown;
  } | null;
  if (record && (typeof record.reason === "string" || typeof record.operation === "string")) {
    const reason = typeof record.reason === "string" ? record.reason : String(error);
    const status = typeof record.status === "number" ? ` (HTTP ${record.status})` : "";
    const operation = typeof record.operation === "string" ? `${record.operation}: ` : "";
    return `${operation}${reason}${status}`;
  }
  return error instanceof Error ? error.message : String(error);
};

export const flyDepsFromOptions = (options: FlyHostingOptions): FlyClientDeps => ({
  apiToken: options.apiToken ?? process.env.FLY_API_TOKEN ?? "",
  orgSlug: options.orgSlug ?? process.env.FLY_ORG ?? "",
  region: options.region ?? process.env.FLY_REGION ?? DEFAULT_REGION,
  machinesBaseUrl: options.machinesBaseUrl,
  graphqlBaseUrl: options.graphqlBaseUrl,
});

const flyClientLayer = (deps: FlyClientDeps): Layer.Layer<FlyApi, Error> => {
  if (!deps.apiToken || !deps.orgSlug) {
    return Layer.effect(
      FlyApi,
      Effect.fail(
        new Error("FLY_API_TOKEN and FLY_ORG (org slug) are required for the Fly hosting adapter"),
      ),
    );
  }
  return flyApiLayer(deps);
};

const machineServices = (internalPort: number) => [
  {
    protocol: "tcp",
    internalPort,
    ports: [{ port: 443, handlers: ["http", "tls"], forceHttps: true }],
  },
];

const envMatches = (
  desired: Readonly<Record<string, string>>,
  observed: Readonly<Record<string, string>> | undefined,
): boolean => {
  if (!observed) return Object.keys(desired).length === 0;
  return Object.entries(desired).every(([key, value]) => observed[key] === value);
};

const converges = (descriptor: RuntimeDescriptor, machine: FlyMachine): boolean =>
  machine.config.image === descriptor.image &&
  envMatches(descriptor.identityEnv, machine.config.env);

const startedMachines = (machines: readonly FlyMachine[]): FlyMachine[] =>
  machines
    .filter((machine) => machine.state === "started")
    .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));

const isAdapterError = (
  error: unknown,
): error is InstanceNotFound | HealthTimeout | HostingOperationFailed =>
  error instanceof InstanceNotFound ||
  error instanceof HealthTimeout ||
  error instanceof HostingOperationFailed;

export const flyTeardownLayer = (
  options: FlyHostingOptions = {},
): Layer.Layer<SiloTeardown, Error> =>
  Layer.effect(
    SiloTeardown,
    Effect.gen(function* () {
      const fly = yield* FlyApi;
      return SiloTeardown.of({
        destroy: (instance) =>
          Effect.gen(function* () {
            const appName = flyAppName(instance);
            const machines = yield* fly.listMachines(appName);
            if (machines.length === 0) {
              return yield* new InstanceNotFound({ instance });
            }
            for (const machine of machines) {
              yield* fly.deleteMachine(appName, machine.id);
            }
            yield* fly.deleteApp(appName);
          }).pipe(
            Effect.mapError((error): InstanceNotFound | HostingOperationFailed =>
              error instanceof InstanceNotFound
                ? error
                : new HostingOperationFailed({
                    instance,
                    operation: "destroy",
                    reason: describeFlyError(error),
                  }),
            ),
          ),
      });
    }),
  ).pipe(Layer.provide(flyClientLayer(flyDepsFromOptions(options))));

export const flyHostingAdapterLayer = (options: FlyHostingOptions = {}) => {
  const deps = flyDepsFromOptions(options);
  return Layer.effect(
    HostingAdapter,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      const fly = yield* FlyApi;
      const internalPort = options.internalPort ?? DEFAULT_INTERNAL_PORT;
      const healthPath = options.healthPath ?? DEFAULT_HEALTH_PATH;
      const healthTimeout = Duration.toMillis(
        Duration.fromInputUnsafe(options.healthTimeout ?? DEFAULT_HEALTH_TIMEOUT),
      );
      const healthInterval = Duration.fromInputUnsafe(
        options.healthInterval ?? DEFAULT_HEALTH_INTERVAL,
      );

      const deployFailure = (instance: string, error: unknown) =>
        new DeployFailed({ instance, reason: describeFlyError(error) });

      const waitForMachineStarted = (appName: string, machineId: string) =>
        Effect.gen(function* () {
          const deadline = (yield* Clock.currentTimeMillis) + MACHINE_START_TIMEOUT_MS;
          while (true) {
            const machine = yield* fly.getMachine(appName, machineId);
            if (machine && (machine.state === "started" || machine.state === "running")) return;
            if (machine && machine.state === "failed") {
              return yield* new DeployFailed({
                instance: appName,
                reason: `machine ${machineId} entered state failed`,
              });
            }
            if ((yield* Clock.currentTimeMillis) >= deadline) {
              return yield* new DeployFailed({
                instance: appName,
                reason: `machine ${machineId} never reached started within ${MACHINE_START_TIMEOUT_MS / 1000}s`,
              });
            }
            yield* Effect.sleep(healthInterval);
          }
        });

      const waitForHealth = Effect.fn("FlyHostingAdapter.waitForHealth")(function* (
        instance: string,
        url: string,
      ) {
        const deadline = (yield* Clock.currentTimeMillis) + healthTimeout;
        let attempts = 0;
        while (true) {
          attempts += 1;
          const healthy = yield* http.execute(HttpClientRequest.get(`${url}${healthPath}`)).pipe(
            Effect.map((response) => response.status >= 200 && response.status < 300),
            Effect.orElseSucceed(() => false),
          );
          if (healthy) return url;
          if ((yield* Clock.currentTimeMillis) >= deadline) {
            return yield* new HealthTimeout({ instance, url, attempts });
          }
          yield* Effect.sleep(healthInterval);
        }
      });

      const bootAndGate = Effect.fn("FlyHostingAdapter.bootAndGate")(function* (
        instance: string,
        appName: string,
      ) {
        const url = flyPublicUrl(appName);
        yield* waitForHealth(instance, url);
        return { instance, url } satisfies DeployedInstance;
      });

      const deployDescriptor = (
        descriptor: RuntimeDescriptor,
      ): Effect.Effect<DeployedInstance, DeployFailed | HealthTimeout, never> =>
        Effect.gen(function* () {
          const appName = flyAppName(descriptor.instance);
          yield* fly
            .ensureApp(appName)
            .pipe(Effect.mapError((error) => deployFailure(descriptor.instance, error)));
          const machines = yield* fly
            .listMachines(appName)
            .pipe(Effect.mapError((error) => deployFailure(descriptor.instance, error)));

          const live = startedMachines(machines);
          const candidate = live[live.length - 1] ?? machines[0];

          if (candidate && converges(descriptor, candidate)) {
            if (candidate.state !== "started") {
              yield* fly
                .startMachine(appName, candidate.id)
                .pipe(Effect.mapError((error) => deployFailure(descriptor.instance, error)));
              yield* waitForMachineStarted(appName, candidate.id);
            }
            return yield* bootAndGate(descriptor.instance, appName);
          }

          const created = yield* fly
            .createMachine(appName, {
              image: descriptor.image,
              env: { ...descriptor.identityEnv },
              services: machineServices(internalPort),
            })
            .pipe(Effect.mapError((error) => deployFailure(descriptor.instance, error)));
          yield* waitForMachineStarted(appName, created.id);

          const deployed = yield* bootAndGate(descriptor.instance, appName);

          for (const machine of machines) {
            yield* fly.deleteMachine(appName, machine.id).pipe(Effect.ignore);
          }
          return deployed;
        }) as Effect.Effect<DeployedInstance, DeployFailed | HealthTimeout, never>;

      const current = (instance: string): Effect.Effect<InstanceSnapshot, HostingOperationFailed> =>
        Effect.gen(function* () {
          const appName = flyAppName(instance);
          const machines = yield* fly.listMachines(appName);
          const live = startedMachines(machines);
          const active = live[live.length - 1] ?? machines[0];
          return {
            instance,
            running: live.length > 0,
            url: live.length > 0 ? flyPublicUrl(appName) : undefined,
            image: active?.config.image,
          } satisfies InstanceSnapshot;
        }).pipe(
          Effect.mapError(
            (error) =>
              new HostingOperationFailed({
                instance,
                operation: "current",
                reason: describeFlyError(error),
              }),
          ),
        );

      const restart = (
        instance: string,
      ): Effect.Effect<
        DeployedInstance,
        InstanceNotFound | HealthTimeout | HostingOperationFailed
      > =>
        Effect.gen(function* () {
          const appName = flyAppName(instance);
          const machines = yield* fly.listMachines(appName);
          if (machines.length === 0) {
            return yield* new InstanceNotFound({ instance });
          }
          for (const machine of machines) {
            yield* fly.stopMachine(appName, machine.id);
            yield* fly.startMachine(appName, machine.id);
          }
          return yield* bootAndGate(instance, appName);
        }).pipe(
          Effect.mapError((error): InstanceNotFound | HealthTimeout | HostingOperationFailed =>
            isAdapterError(error)
              ? error
              : new HostingOperationFailed({
                  instance,
                  operation: "restart",
                  reason: describeFlyError(error),
                }),
          ),
        );

      const stop = (
        instance: string,
      ): Effect.Effect<void, InstanceNotFound | HostingOperationFailed> =>
        Effect.gen(function* () {
          const appName = flyAppName(instance);
          const machines = yield* fly.listMachines(appName);
          const live = startedMachines(machines);
          if (live.length === 0) {
            return yield* new InstanceNotFound({ instance });
          }
          for (const machine of live) {
            yield* fly.stopMachine(appName, machine.id);
          }
        }).pipe(
          Effect.mapError((error): InstanceNotFound | HostingOperationFailed =>
            error instanceof InstanceNotFound
              ? error
              : new HostingOperationFailed({
                  instance,
                  operation: "stop",
                  reason: describeFlyError(error),
                }),
          ),
        );

      return HostingAdapter.of({ deploy: deployDescriptor, current, restart, stop });
    }),
  ).pipe(
    Layer.provide(flyClientLayer(deps)),
    Layer.provide(FetchHttpClient.layer),
  ) as Layer.Layer<HostingAdapter>;
};

export const flyHostingLayers = (
  options: FlyHostingOptions = {},
): Layer.Layer<HostingAdapter | SiloTeardown> =>
  Layer.mergeAll(
    flyHostingAdapterLayer(options) as Layer.Layer<HostingAdapter>,
    flyTeardownLayer(options) as Layer.Layer<SiloTeardown>,
  );
