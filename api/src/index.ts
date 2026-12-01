import process from "node:process";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import { createPlugin } from "every-plugin";
import { z } from "zod";
import { contract } from "./contract";
import { type Database, DatabaseLive, DatabaseTag } from "./db/layer";
import { nodes } from "./db/schema";
import { ContextSchema } from "./lib/context";
import { DeployHistoryService } from "./lib/deploy-history";
import type { PluginsClient } from "./lib/plugins-types.gen";
import {
  DEFAULT_POLL_INTERVAL_MS,
  ReconcilerDisabled,
  ReconcilerLive,
  ReconcilerService,
} from "./lib/reconciler";
import { RollbackService, RollbackServiceLive } from "./lib/rollback-service";
import {
  isValidSecretName,
  SecretsStore,
  type SecretsStoreError,
  SecretsStoreLive,
} from "./lib/secrets-store";

export default createPlugin.withPlugins<PluginsClient>()({
  variables: z.object({
    hosting: z
      .object({
        reconciler: z
          .object({
            watch: z
              .array(
                z.object({
                  account: z.string().min(1).describe("Runtime account (NEAR account id)"),
                  gateway: z.string().min(1).describe("Runtime gateway id (its public domain)"),
                  instance: z
                    .string()
                    .min(1)
                    .optional()
                    .describe("Override the derived instance name"),
                  image: z
                    .string()
                    .min(1)
                    .optional()
                    .describe("Explicit image — overrides the platform-manifest pin in force"),
                }),
              )
              .default([])
              .describe(
                "Platform-hosted namespaces to converge. Never include the runtime this api shell runs in.",
              ),
            pollIntervalMs: z
              .number()
              .int()
              .min(1000)
              .max(600000)
              .default(15000)
              .describe("Bounded poll cadence for digest checks"),
            substrate: z
              .enum(["docker", "fly"])
              .default("docker")
              .describe(
                "Hosting substrate the reconciler converges on — docker (dev/CI) or fly (dedicated tenant stages on Fly Machines)",
              ),
            fly: z
              .object({
                region: z.string().default("iad").describe("Fly region for new machines"),
                data: z
                  .enum(["pglite", "neon"])
                  .default("pglite")
                  .describe(
                    "Stage data — pglite in-machine, or a Neon project per stage (needs NEON_API_KEY in the api process's environment)",
                  ),
              })
              .optional()
              .describe(
                "Fly wiring — credentials come from FLY_API_TOKEN in the api process's environment; the org resolves from the token",
              ),
          })
          .optional()
          .describe(
            "Reconciler: converges hosted instances to each namespace's latest published pointer digest via the hosting adapter.",
          ),
        rollback: z
          .object({
            account: z.string().min(1).describe("The account this runtime may roll back"),
            gateway: z.string().min(1).describe("The gateway this runtime may roll back"),
          })
          .optional()
          .describe(
            "Server-side rollback (ADR 0035): the namespace whose snapshots this runtime's console may republish. Absent — the rollback route refuses.",
          ),
      })
      .optional(),
  }),

  secrets: z.object({
    API_DATABASE_URL: z
      .string()
      .default("pglite:.bos/db/api")
      .describe(
        "Database connection string. pglite: is a persistent local data dir (.bos/db/<workspace>); postgres:// for production or shared access.",
      ),
    BETTER_AUTH_SECRET: z
      .string()
      .describe(
        "Platform root secret — the secrets vault derives each runtime's KEK from it (HKDF, runtime-scoped salt).",
      ),
    ROLLBACK_PRIVATE_KEY: z
      .string()
      .optional()
      .describe(
        "NEAR private key (ed25519:/secp256k1:) signing this runtime's rollback republishes. Generate with `bos login --key`. Absent — the rollback route refuses.",
      ),
  }),

  context: ContextSchema,

  contract,

  initialize: (config) =>
    Effect.gen(function* () {
      yield* Effect.logInfo("[API] Initialized");
      const base = Layer.mergeAll(
        DeployHistoryService.layer,
        SecretsStoreLive(config.secrets.BETTER_AUTH_SECRET).pipe(
          Layer.provideMerge(DatabaseLive(config)),
        ),
      );
      const reconciler = config.variables.hosting?.reconciler;
      const watch = reconciler?.watch ?? [];
      const rollbackLayer = RollbackServiceLive(
        config.variables.hosting?.rollback,
        config.secrets.ROLLBACK_PRIVATE_KEY,
      );
      if (watch.length === 0) {
        return Layer.mergeAll(base, ReconcilerDisabled, rollbackLayer);
      }
      const substrate = reconciler?.substrate ?? "docker";
      if (substrate === "fly") {
        const fly = yield* Effect.tryPromise({
          try: () => import("everything-dev/hosting/fly"),
          catch: () =>
            new Error(
              "The fly hosting adapter failed to load — it ships with the framework package",
            ),
        });
        return ReconcilerLive(
          { watch, pollIntervalMs: reconciler?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS },
          config.secrets.API_DATABASE_URL,
        ).pipe(
          Layer.provideMerge(
            fly.flyHostingAdapterLayer({
              region: reconciler?.fly?.region,
              data: reconciler?.fly?.data,
            }),
          ),
          Layer.provideMerge(base),
          Layer.provideMerge(rollbackLayer),
        );
      }
      // eslint-disable-next-line effecttsgo/global-error-in-effect-catch -- initialize contract's error channel is plain Error
      const docker = yield* Effect.tryPromise({
        try: () => import("everything-dev/hosting/docker"),
        catch: () =>
          new Error(
            "The reconciler watch list is configured but the docker hosting adapter's optional peer is missing — install alchemy in the api workspace",
          ),
      });
      return ReconcilerLive(
        { watch, pollIntervalMs: reconciler?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS },
        config.secrets.API_DATABASE_URL,
      ).pipe(
        Layer.provideMerge(docker.dockerHostingAdapterLayer({ adopt: true })),
        Layer.provideMerge(base),
        Layer.provideMerge(rollbackLayer),
      );
    }),

  createRouter: (builder, plugins) => {
    const requireAuthOrApiKey = builder.middleware(async ({ context, next }) => {
      if (!context.user && !context.userId && !context.apiKey) {
        throw new ORPCError("UNAUTHORIZED", {
          message: "Authentication required",
          data: { apiKeyProvided: Boolean(context.apiKey) },
        });
      }
      return next({ context });
    });

    const router = {
      ping: builder.ping.handler(async () => ({
        status: "ok",
        timestamp: new Date().toISOString(),
      })),

      testError: builder.testError.handler(async ({ input }) => {
        switch (input.kind) {
          case "unauthorized":
            throw new ORPCError("UNAUTHORIZED", {
              message: "test unauthorized error",
            });
          case "forbidden":
            throw new ORPCError("FORBIDDEN", {
              message: "test forbidden error",
            });
          case "not_found":
            throw new ORPCError("NOT_FOUND", {
              message: "test not found error",
            });
          case "conflict":
            throw new ORPCError("CONFLICT", { message: "test conflict error" });
          case "bad_request":
            throw new ORPCError("BAD_REQUEST", { message: "test bad request error" });
          default:
            throw new Error("test internal server error");
        }
      }),

      hosting: {
        listDeploys: builder.hosting.listDeploys.use(requireAuthOrApiKey).effect(function* ({
          input,
          errors,
        }) {
          const history = yield* DeployHistoryService;
          const deploys = yield* history.listDeploys(input).pipe(
            Effect.mapError((error) =>
              errors.CONNECTION_ERROR({
                message: error.message,
                data: { errorCode: "fastkv_history_read_failed" },
              }),
            ),
          );
          return { deploys };
        }),

        reconcilerStatus: builder.hosting.reconcilerStatus
          .use(requireAuthOrApiKey)
          .effect(function* () {
            const reconciler = yield* ReconcilerService;
            return yield* reconciler.status();
          }),

        rollback: builder.hosting.rollback.use(requireAuthOrApiKey).effect(function* ({ input }) {
          const rollback = yield* RollbackService;
          return yield* rollback.rollback(input);
        }),
      },

      tenants: {
        bindings: builder.tenants.bindings.effect(function* ({ context, errors }) {
          const expected = process.env.BOS_TENANTS_TOKEN;
          if (expected) {
            const headers = (context as { reqHeaders?: Record<string, string> }).reqHeaders;
            if (headers?.["x-bos-tenants-token"] !== expected) {
              return yield* Effect.fail(
                errors.UNAUTHORIZED({
                  message: "Missing or invalid x-bos-tenants-token",
                  data: { apiKeyProvided: false },
                }),
              );
            }
          }
          const db = yield* DatabaseTag;
          const rows = yield* Effect.tryPromise({
            try: () => db.select().from(nodes),
            catch: (cause) =>
              new Error(
                `Failed to read node bindings: ${cause instanceof Error ? cause.message : String(cause)}`,
              ),
          }).pipe(
            Effect.mapError((error) =>
              errors.CONNECTION_ERROR({
                message: error.message,
                data: { errorCode: "nodes_read_failed" },
              }),
            ),
          );
          return rows.map((row) => ({
            hostname: row.hostname,
            tenantId: row.id,
            accountId: row.tenantAccountId,
            allowUiOverrides: row.allowUiOverrides,
            allowBackendOverrides: row.allowBackendOverrides,
            allowSsr: row.allowSsr,
            status: row.status as "active" | "pending" | "suspended" | "pending_deletion",
            parentId: row.parentId ?? null,
            tenancy: row.tenancy as "shared" | "dedicated",
            hostingApp: row.hostingApp ?? null,
            hostingUrl: row.hostingUrl ?? null,
          }));
        }),
      },

      nodes: {
        create: builder.nodes.create.use(requireAuthOrApiKey).effect(function* ({ input, errors }) {
          const db: Database = yield* DatabaseTag;
          const inserted = yield* Effect.tryPromise({
            try: () =>
              db
                .insert(nodes)
                .values({
                  hostname: input.hostname.toLowerCase(),
                  zone: input.zone.toLowerCase(),
                  tenantAccountId: input.tenantAccountId,
                  gateway: input.gateway,
                  parentId: input.parentId ?? null,
                  tenancy: input.tenancy,
                  status: input.status,
                  hostingApp: input.hostingApp ?? null,
                  hostingUrl: input.hostingUrl ?? null,
                  allowUiOverrides: input.allowUiOverrides,
                  allowBackendOverrides: input.allowBackendOverrides,
                  allowSsr: input.allowSsr,
                })
                .onConflictDoNothing({ target: nodes.hostname })
                .returning(),
            catch: (cause) =>
              new Error(
                `Failed to create node binding: ${cause instanceof Error ? cause.message : String(cause)}`,
              ),
          }).pipe(
            Effect.mapError((error) =>
              errors.CONNECTION_ERROR({
                message: error.message,
                data: { errorCode: "nodes_write_failed" },
              }),
            ),
          );
          const row = inserted[0];
          if (!row) {
            return yield* Effect.fail(
              errors.BAD_REQUEST({
                message: `A binding for ${input.hostname} already exists`,
                data: {},
              }),
            );
          }
          return {
            hostname: row.hostname,
            tenantId: row.id,
            accountId: row.tenantAccountId,
            allowUiOverrides: row.allowUiOverrides,
            allowBackendOverrides: row.allowBackendOverrides,
            allowSsr: row.allowSsr,
            status: row.status as "active" | "pending" | "suspended" | "pending_deletion",
            parentId: row.parentId ?? null,
            tenancy: row.tenancy as "shared" | "dedicated",
            hostingApp: row.hostingApp ?? null,
            hostingUrl: row.hostingUrl ?? null,
          };
        }),

        remove: builder.nodes.remove.use(requireAuthOrApiKey).effect(function* ({ input, errors }) {
          const db: Database = yield* DatabaseTag;
          const deleted = yield* Effect.tryPromise({
            try: () =>
              db.delete(nodes).where(eq(nodes.hostname, input.hostname.toLowerCase())).returning(),
            catch: (cause) =>
              new Error(
                `Failed to remove node binding: ${cause instanceof Error ? cause.message : String(cause)}`,
              ),
          }).pipe(
            Effect.mapError((error) =>
              errors.CONNECTION_ERROR({
                message: error.message,
                data: { errorCode: "nodes_write_failed" },
              }),
            ),
          );
          return { removed: deleted.length > 0 };
        }),
      },

      secrets: {
        set: builder.secrets.set.use(requireAuthOrApiKey).effect(function* ({
          input,
          errors,
          context,
        }) {
          if (!isValidSecretName(input.name)) {
            return yield* Effect.fail(
              errors.BAD_REQUEST({
                message:
                  "Secret name must be UPPER_SNAKE_CASE; BOS_* and PORT are reserved (the platform composes them)",
                data: {},
              }),
            );
          }
          const store = yield* SecretsStore;
          const result = yield* store
            .set({
              account: input.account,
              gateway: input.gateway,
              name: input.name,
              value: input.value,
              setBy: context.user?.id ?? context.apiKey?.id ?? undefined,
            })
            .pipe(
              Effect.mapError((error: SecretsStoreError) =>
                errors.CONNECTION_ERROR({
                  message: error.message,
                  data: { errorCode: "secrets_store_failed" },
                }),
              ),
            );
          return result;
        }),

        list: builder.secrets.list.use(requireAuthOrApiKey).effect(function* ({ input, errors }) {
          const store = yield* SecretsStore;
          return yield* store
            .list({ account: input.account, gateway: input.gateway, declared: input.declared })
            .pipe(
              Effect.mapError((error: SecretsStoreError) =>
                errors.CONNECTION_ERROR({
                  message: error.message,
                  data: { errorCode: "secrets_store_failed" },
                }),
              ),
            );
        }),

        remove: builder.secrets.remove.use(requireAuthOrApiKey).effect(function* ({
          input,
          errors,
        }) {
          const store = yield* SecretsStore;
          return yield* store
            .remove({ account: input.account, gateway: input.gateway, name: input.name })
            .pipe(
              Effect.mapError((error: SecretsStoreError) =>
                errors.CONNECTION_ERROR({
                  message: error.message,
                  data: { errorCode: "secrets_store_failed" },
                }),
              ),
            );
        }),
      },
    };

    const templateRouter = (plugins as Record<string, { router?: unknown } | undefined>).template
      ?.router;
    if (templateRouter) {
      (router as Record<string, unknown>).things = templateRouter;
    }

    const docsRouter = plugins.docs?.router;
    if (docsRouter) {
      (router as Record<string, unknown>).docs = docsRouter;
    }

    return router;
  },
});
