import { Context, Data, Effect, Layer, Result } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

export class FlyApiError extends Data.TaggedError("FlyApiError")<{
  operation: string;
  status: number | undefined;
  reason: string;
}> {}

export interface FlyMachineServicePort {
  readonly port: number;
  readonly handlers?: readonly string[];
  readonly forceHttps?: boolean;
}

export interface FlyMachineService {
  readonly protocol: string;
  readonly internalPort: number;
  readonly ports?: readonly FlyMachineServicePort[];
}

export interface FlyMachineConfig {
  readonly image: string;
  readonly env: Readonly<Record<string, string>>;
  readonly services: readonly FlyMachineService[];
  readonly guest?:
    | {
        readonly cpuKind: string;
        readonly cpus: number;
        readonly memoryMb: number;
      }
    | undefined;
}

export interface FlyMachine {
  readonly id: string;
  readonly name: string;
  readonly state: string;
  readonly region: string;
  readonly config: {
    readonly image?: string | undefined;
    readonly env?: Readonly<Record<string, string>> | undefined;
  };
  readonly createdAt?: string | undefined;
}

export interface FlyClientDeps {
  readonly apiToken: string;
  readonly orgSlug: string;
  readonly region: string;
  readonly machinesBaseUrl?: string | undefined;
  readonly graphqlBaseUrl?: string | undefined;
}

const MACHINES_BASE = "https://api.machines.dev/v1";
const GRAPHQL_BASE = "https://api.fly.io/graphql";

const describeCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

const extractErrorBody = (text: string): string => {
  try {
    const parsed = JSON.parse(text) as {
      error?: string | { message?: string };
      errors?: Array<{ message?: string }>;
    };
    if (typeof parsed.error === "string") return parsed.error;
    if (parsed.error && typeof parsed.error === "object" && parsed.error.message) {
      return parsed.error.message;
    }
    if (Array.isArray(parsed.errors) && parsed.errors[0]?.message) {
      return parsed.errors[0].message as string;
    }
  } catch {
    return text;
  }
  return text;
};

export class FlyApi extends Context.Service<
  FlyApi,
  {
    readonly orgSlug: string;
    readonly region: string;
    ensureApp(appName: string): Effect.Effect<void, FlyApiError>;
    listMachines(appName: string): Effect.Effect<readonly FlyMachine[], FlyApiError>;
    getMachine(
      appName: string,
      machineId: string,
    ): Effect.Effect<FlyMachine | undefined, FlyApiError>;
    createMachine(
      appName: string,
      config: FlyMachineConfig,
    ): Effect.Effect<FlyMachine, FlyApiError>;
    startMachine(appName: string, machineId: string): Effect.Effect<void, FlyApiError>;
    stopMachine(appName: string, machineId: string): Effect.Effect<void, FlyApiError>;
    deleteMachine(appName: string, machineId: string): Effect.Effect<void, FlyApiError>;
    deleteApp(appName: string): Effect.Effect<void, FlyApiError>;
  }
>()("hosting/FlyApi") {}

const httpError = (operation: string, status: number | undefined, cause: unknown): FlyApiError =>
  new FlyApiError({ operation, status, reason: describeCause(cause) });

export const flyApiLayer = (deps: FlyClientDeps) =>
  Layer.effect(
    FlyApi,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      const machinesBase = (deps.machinesBaseUrl ?? MACHINES_BASE).replace(/\/$/, "");
      const graphqlBase = deps.graphqlBaseUrl ?? GRAPHQL_BASE;

      const request = (operation: string, request_: HttpClientRequest.HttpClientRequest) =>
        http.execute(HttpClientRequest.bearerToken(request_, deps.apiToken)).pipe(
          Effect.mapError((cause) => httpError(operation, undefined, cause)),
          Effect.flatMap((response) =>
            response.text.pipe(
              Effect.mapError((cause) => httpError(operation, response.status, cause)),
              Effect.flatMap((body) => {
                if (response.status >= 400) {
                  return Effect.fail(
                    new FlyApiError({
                      operation,
                      status: response.status,
                      reason: `HTTP ${response.status}: ${extractErrorBody(body)}`,
                    }),
                  );
                }
                if (body.trim() === "") return Effect.succeed(undefined);
                try {
                  return Effect.succeed(JSON.parse(body) as unknown);
                } catch {
                  return Effect.succeed(body as unknown);
                }
              }),
            ),
          ),
        );

      const jsonRequest = (
        operation: string,
        request_: HttpClientRequest.HttpClientRequest,
        body: unknown,
      ) => request(operation, HttpClientRequest.bodyJsonUnsafe(request_, body));

      const ensureApp = (appName: string): Effect.Effect<void, FlyApiError> =>
        Effect.gen(function* () {
          const probe = yield* Effect.result(
            request(`getApp(${appName})`, HttpClientRequest.get(`${machinesBase}/apps/${appName}`)),
          );
          if (Result.isSuccess(probe)) return;
          if (probe.failure.status !== undefined && probe.failure.status !== 404) {
            return yield* probe.failure;
          }
          const created = yield* Effect.result(
            jsonRequest(`createApp(${appName})`, HttpClientRequest.post(`${machinesBase}/apps`), {
              app_name: appName,
              org_slug: deps.orgSlug,
            }),
          );
          if (Result.isSuccess(created)) return;
          yield* request(
            `appCreate(${appName})`,
            HttpClientRequest.bodyJsonUnsafe(HttpClientRequest.post(graphqlBase), {
              query:
                "mutation($input: AppCreateInput!) { appCreate(input: $input) { app { name } } }",
              variables: { input: { name: appName, orgSlug: deps.orgSlug } },
            }),
          );
        });

      const listMachines = (appName: string) =>
        request(
          `listMachines(${appName})`,
          HttpClientRequest.get(`${machinesBase}/apps/${appName}/machines`),
        ).pipe(Effect.map((result) => (Array.isArray(result) ? (result as FlyMachine[]) : [])));

      const getMachine = (appName: string, machineId: string) =>
        request(
          `getMachine(${appName}/${machineId})`,
          HttpClientRequest.get(`${machinesBase}/apps/${appName}/machines/${machineId}`),
        ).pipe(
          Effect.map((result) => (result ?? undefined) as FlyMachine | undefined),
          Effect.catchIf(
            (error) => error instanceof FlyApiError && error.status === 404,
            () => Effect.succeed(undefined),
          ),
        );

      const createMachine = (appName: string, config: FlyMachineConfig) =>
        jsonRequest(
          `createMachine(${appName})`,
          HttpClientRequest.post(`${machinesBase}/apps/${appName}/machines`),
          {
            region: deps.region,
            config: {
              image: config.image,
              env: { ...config.env },
              services: config.services.map((service) => ({
                protocol: service.protocol,
                internal_port: service.internalPort,
                ...(service.ports ? { ports: service.ports } : {}),
              })),
              ...(config.guest
                ? {
                    guest: {
                      cpu_kind: config.guest.cpuKind,
                      cpus: config.guest.cpus,
                      memory_mb: config.guest.memoryMb,
                    },
                  }
                : {}),
            },
          },
        ).pipe(Effect.map((result) => result as FlyMachine));

      const machineAction = (
        operation: string,
        request_: HttpClientRequest.HttpClientRequest,
      ): Effect.Effect<void, FlyApiError> => request(operation, request_).pipe(Effect.asVoid);

      const startMachine = (appName: string, machineId: string) =>
        machineAction(
          `startMachine(${appName}/${machineId})`,
          HttpClientRequest.post(`${machinesBase}/apps/${appName}/machines/${machineId}/start`),
        );

      const stopMachine = (appName: string, machineId: string) =>
        machineAction(
          `stopMachine(${appName}/${machineId})`,
          HttpClientRequest.post(`${machinesBase}/apps/${appName}/machines/${machineId}/stop`),
        );

      const deleteMachine = (appName: string, machineId: string) =>
        machineAction(
          `deleteMachine(${appName}/${machineId})`,
          HttpClientRequest.delete(
            `${machinesBase}/apps/${appName}/machines/${machineId}?kill=true`,
          ),
        );

      const deleteApp = (appName: string) =>
        machineAction(
          `deleteApp(${appName})`,
          HttpClientRequest.delete(`${machinesBase}/apps/${appName}`),
        ).pipe(
          Effect.catchIf(
            (error) => error instanceof FlyApiError && error.status === 404,
            () => Effect.void,
          ),
        );

      return FlyApi.of({
        orgSlug: deps.orgSlug,
        region: deps.region,
        ensureApp,
        listMachines,
        getMachine,
        createMachine,
        startMachine,
        stopMachine,
        deleteMachine,
        deleteApp,
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer)) as Layer.Layer<FlyApi>;
