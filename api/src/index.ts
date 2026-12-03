import { randomBytes } from "node:crypto";
import * as dnsPromises from "node:dns/promises";
import process from "node:process";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";
import { Effect, Layer, Result } from "effect";
import { createPlugin } from "every-plugin";
import { createAuthMiddleware } from "everything-dev/api";
import { withSecrets } from "everything-dev/hosting/secrets";
import { z } from "zod";
import { contract } from "./contract";
import { type Database, DatabaseLive, DatabaseTag } from "./db/layer";
import { nodes, stageDeployments } from "./db/schema";
import { ContextSchema } from "./lib/context";
import { DeployHistoryService } from "./lib/deploy-history";
import { hostingLayers, unavailableHostingLayers } from "./lib/hosting-adapter";
import type { PluginsClient } from "./lib/plugins-types.gen";
import {
  DEFAULT_POLL_INTERVAL_MS,
  ReconcilerDisabled,
  ReconcilerLive,
  ReconcilerService,
} from "./lib/reconciler";
import { RollbackService, RollbackServiceLive } from "./lib/rollback-service";
import { provisionRuntimeDatabases } from "./lib/runtime-databases";
import {
  isValidSecretName,
  SecretsStore,
  type SecretsStoreError,
  SecretsStoreLive,
} from "./lib/secrets-store";

const parseNamespaceScope = (metadata: unknown): { account: string; gateway: string } | null => {
  const candidate = typeof metadata === "string" ? parseJsonOrUndefined(metadata) : metadata;
  if (typeof candidate !== "object" || candidate === null) return null;
  const record = candidate as Record<string, unknown>;
  return typeof record.account === "string" && typeof record.gateway === "string"
    ? { account: record.account, gateway: record.gateway }
    : null;
};

function parseJsonOrUndefined(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

const toNodeBinding = (row: typeof nodes.$inferSelect) => ({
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
});

const isUnderOwnZone = (hostname: string): boolean => {
  const gateway = process.env.BOS_GATEWAY;
  if (!gateway) return false;
  return hostname === gateway || hostname.endsWith(`.${gateway}`);
};

const isCallersAccount = (
  near:
    | {
        primaryAccountId?: string | null;
        linkedAccounts?: { accountId: string }[] | null;
        custodyAccounts?: string[] | null;
      }
    | null
    | undefined,
  accountId: string,
): boolean =>
  (near?.linkedAccounts ?? []).some((entry) => entry.accountId === accountId) ||
  near?.primaryAccountId === accountId ||
  (near?.custodyAccounts ?? []).includes(accountId);

const VERIFICATION_TXT_PREFIX = "_bos-verify.";

const verifyDomainOwnership = (hostname: string, token: string) =>
  Effect.tryPromise({
    try: async () => {
      const records = await dnsPromises.resolveTxt(`${VERIFICATION_TXT_PREFIX}${hostname}`);
      return records.flat().includes(token);
    },
    catch: (cause) =>
      new Error(`DNS lookup failed: ${cause instanceof Error ? cause.message : String(cause)}`),
  });

const recordStage = (
  db: Database,
  stage: string,
  account: string,
  gateway: string,
  patch: {
    actor?: string | null | undefined;
    url?: string | undefined;
    image?: string | undefined;
    domain?: string | undefined;
    data?: string | undefined;
    lastStatus: string;
  },
) =>
  Effect.tryPromise({
    try: () =>
      db
        .insert(stageDeployments)
        .values({
          stage,
          account,
          gateway,
          url: patch.url ?? null,
          image: patch.image ?? null,
          domain: patch.domain ?? null,
          actor: patch.actor ?? null,
          data: patch.data ?? "pglite",
          lastStatus: patch.lastStatus,
          lastDeployedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: stageDeployments.stage,
          set: {
            ...(account ? { account } : {}),
            ...(gateway ? { gateway } : {}),
            url: patch.url ?? null,
            image: patch.image ?? null,
            domain: patch.domain ?? null,
            actor: patch.actor ?? null,
            ...(patch.data ? { data: patch.data } : {}),
            lastStatus: patch.lastStatus,
            lastDeployedAt: new Date(),
          },
        }),
    catch: (cause) =>
      new Error(
        `Failed to record the stage deployment: ${cause instanceof Error ? cause.message : String(cause)}`,
      ),
  });

const describeStageError = (error: unknown): string => {
  const record = error as { message?: unknown; reason?: unknown } | null;
  if (typeof record?.message === "string" && record.message) return record.message;
  if (typeof record?.reason === "string" && record.reason) return record.reason;
  return error instanceof Error ? error.message : String(error);
};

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
      const substrate = reconciler?.substrate ?? "docker";
      const loaded = yield* Effect.result(
        hostingLayers(substrate, {
          region: reconciler?.fly?.region,
          data: reconciler?.fly?.data,
        }),
      );
      const adapterLayer = Result.isSuccess(loaded)
        ? loaded.success
        : unavailableHostingLayers(describeStageError(loaded.failure));
      const reconcilerLayer =
        watch.length === 0
          ? ReconcilerDisabled
          : ReconcilerLive(
              { watch, pollIntervalMs: reconciler?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS },
              config.secrets.API_DATABASE_URL,
            );
      return reconcilerLayer.pipe(
        Layer.provideMerge(adapterLayer),
        Layer.provideMerge(base),
        Layer.provideMerge(rollbackLayer),
      );
    }),

  createRouter: (builder, plugins) => {
    const { requireAuthOrApiKey, requireNamespace } = createAuthMiddleware(builder);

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

        rollback: builder.hosting.rollback
          .use(requireAuthOrApiKey)
          .use(
            requireNamespace(
              { account: (i) => i.account, gateway: (i) => i.gateway },
              { allowLinkedAccount: true },
            ),
          )
          .effect(function* ({ input }) {
            const rollback = yield* RollbackService;
            return yield* rollback.rollback(input);
          }),

        stages: {
          list: builder.hosting.stages.list.use(requireAuthOrApiKey).effect(function* ({ errors }) {
            const db: Database = yield* DatabaseTag;
            const rows = yield* Effect.tryPromise({
              try: () => db.select().from(stageDeployments).orderBy(stageDeployments.stage),
              catch: (cause) =>
                new Error(
                  `Failed to list stages: ${cause instanceof Error ? cause.message : String(cause)}`,
                ),
            }).pipe(
              Effect.mapError((error) =>
                errors.CONNECTION_ERROR({
                  message: error.message,
                  data: { errorCode: "stages_read_failed" },
                }),
              ),
            );
            return {
              stages: rows.map((row) => ({
                stage: row.stage,
                account: row.account,
                gateway: row.gateway,
                url: row.url,
                image: row.image,
                domain: row.domain,
                actor: row.actor,
                data: row.data as "pglite" | "neon",
                lastStatus: row.lastStatus,
                lastDeployedAt: row.lastDeployedAt.toISOString(),
              })),
            };
          }),

          deploy: builder.hosting.stages.deploy
            .use(requireAuthOrApiKey)
            .use(
              requireNamespace(
                { account: (i) => i.account, gateway: (i) => i.gateway },
                { allowLinkedAccount: true },
              ),
            )
            .effect(function* ({ input, errors }) {
              const history = yield* DeployHistoryService;
              const store = yield* SecretsStore;
              const latest = yield* history
                .listDeploys({ account: input.account, gateway: input.gateway, limit: 1 })
                .pipe(
                  Effect.map((rows) => rows[0]),
                  Effect.mapError((error) =>
                    errors.CONNECTION_ERROR({
                      message: error.message,
                      data: { errorCode: "fastkv_history_read_failed" },
                    }),
                  ),
                );
              const image = input.image ?? latest?.imageRef;
              if (!image) {
                return yield* Effect.fail(
                  errors.BAD_REQUEST({
                    message: `No image pin in force for ${input.account}/${input.gateway} — publish the namespace or pass an image`,
                    data: {},
                  }),
                );
              }
              const domain = input.domain?.toLowerCase();
              if (domain && !isUnderOwnZone(domain)) {
                const db: Database = yield* DatabaseTag;
                const mapped = yield* Effect.tryPromise({
                  try: () => db.select().from(nodes).where(eq(nodes.hostname, domain)).limit(1),
                  catch: (cause) =>
                    new Error(
                      `Failed to read the domain mapping: ${cause instanceof Error ? cause.message : String(cause)}`,
                    ),
                }).pipe(
                  Effect.mapError((error) =>
                    errors.CONNECTION_ERROR({
                      message: error.message,
                      data: { errorCode: "nodes_read_failed" },
                    }),
                  ),
                );
                const row = mapped[0];
                if (!row || row.status !== "active") {
                  return yield* Effect.fail(
                    errors.BAD_REQUEST({
                      message: `The domain ${domain} is not verified for this runtime — map it (creating the pending binding) and publish the _bos-verify TXT record first`,
                      data: {},
                    }),
                  );
                }
              }
              const provisioned = yield* provisionRuntimeDatabases({
                account: input.account,
                gateway: input.gateway,
                platformUrl: process.env.PLATFORM_DATABASE_URL ?? "",
              }).pipe(Effect.orElseSucceed(() => ({})));
              const stored = yield* store
                .resolve({ account: input.account, gateway: input.gateway })
                .pipe(Effect.orElseSucceed(() => ({})));
              const descriptor = withSecrets(
                {
                  stage: input.stage,
                  image,
                  identityEnv: {
                    BOS_ACCOUNT: input.account,
                    BOS_GATEWAY: input.gateway,
                    ...provisioned,
                    ...(input.domain ? { BASE_URL: `https://${input.domain}` } : {}),
                  },
                },
                stored,
              );
              const orchestration = plugins.deployments?.client();
              if (!orchestration) {
                return yield* Effect.fail(
                  errors.BAD_REQUEST({
                    message:
                      "The deployments plugin is not composed — add it to the runtime config",
                    data: {},
                  }),
                );
              }
              const deployed = yield* Effect.result(
                Effect.tryPromise({
                  try: () => orchestration.deploy(descriptor),
                  catch: (cause) =>
                    new Error(cause instanceof Error ? cause.message : String(cause)),
                }),
              );
              if (Result.isFailure(deployed)) {
                return {
                  status: "error" as const,
                  stage: input.stage,
                  image,
                  error: describeStageError(deployed.failure),
                };
              }
              return {
                status: "deployed" as const,
                stage: deployed.success.stage,
                url: deployed.success.url,
                image,
              };
            }),

          status: builder.hosting.stages.status.use(requireAuthOrApiKey).effect(function* ({
            input,
          }) {
            const orchestration = plugins.deployments?.client();
            if (!orchestration) {
              return {
                status: "error" as const,
                stage: input.stage,
                error: "The deployments plugin is not composed",
              };
            }
            const snapshot = yield* Effect.result(
              Effect.tryPromise({
                try: () => orchestration.status({ stage: input.stage }),
                catch: (cause) => new Error(cause instanceof Error ? cause.message : String(cause)),
              }),
            );
            if (Result.isFailure(snapshot)) {
              return {
                status: "error" as const,
                stage: input.stage,
                error: describeStageError(snapshot.failure),
              };
            }
            return {
              status:
                snapshot.success.status === "running" ? ("running" as const) : ("stopped" as const),
              stage: input.stage,
              url: snapshot.success.url,
              image: snapshot.success.image,
            };
          }),

          destroy: builder.hosting.stages.destroy.use(requireAuthOrApiKey).effect(function* ({
            input,
            context,
          }) {
            const orchestration = plugins.deployments?.client();
            if (!orchestration) {
              return {
                status: "error" as const,
                stage: input.stage,
                error: "The deployments plugin is not composed",
              };
            }
            const actor = context.user?.id ?? context.apiKey?.id ?? null;
            const destroyed = yield* Effect.result(
              Effect.tryPromise({
                try: () => orchestration.destroy({ stage: input.stage }),
                catch: (cause) => new Error(cause instanceof Error ? cause.message : String(cause)),
              }),
            );
            if (Result.isFailure(destroyed)) {
              return {
                status: "error" as const,
                stage: input.stage,
                error: describeStageError(destroyed.failure),
              };
            }
            if (destroyed.success.status === "not-found") {
              return { status: "not-found" as const, stage: input.stage };
            }
            const db: Database = yield* DatabaseTag;
            yield* recordStage(db, input.stage, "", "", {
              actor,
              lastStatus: "destroyed",
            }).pipe(Effect.ignore);
            return { status: "destroyed" as const, stage: input.stage };
          }),
        },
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
        create: builder.nodes.create.use(requireAuthOrApiKey).effect(function* ({
          input,
          errors,
          context,
        }) {
          const db: Database = yield* DatabaseTag;
          const zoneIsOwn = input.zone.toLowerCase() === process.env.BOS_GATEWAY;
          const accountIsLinked = isCallersAccount(context.near, input.tenantAccountId);
          if (!zoneIsOwn && !accountIsLinked) {
            return yield* Effect.fail(
              errors.FORBIDDEN({
                message: `Mapping into the zone ${input.zone} requires it to be this runtime's own zone, or the tenant account to be linked to your login`,
                data: {},
              }),
            );
          }
          const hostname =
            input.hostname ?? `${input.tenantAccountId.split(".")[0]}.${input.zone}`.toLowerCase();
          const byoDomain = !isUnderOwnZone(hostname);
          const status = byoDomain ? "pending" : input.status;
          const verificationToken = byoDomain ? randomBytes(24).toString("base64url") : null;
          const inserted = yield* Effect.tryPromise({
            try: () =>
              db
                .insert(nodes)
                .values({
                  hostname,
                  zone: input.zone.toLowerCase(),
                  tenantAccountId: input.tenantAccountId,
                  gateway: input.gateway,
                  parentId: input.parentId ?? null,
                  tenancy: input.tenancy,
                  status,
                  verificationToken,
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
            ...toNodeBinding(row),
            verificationToken: row.verificationToken,
          };
        }),

        verify: builder.nodes.verify.use(requireAuthOrApiKey).effect(function* ({ input, errors }) {
          const db: Database = yield* DatabaseTag;
          const hostname = input.hostname.toLowerCase();
          const rows = yield* Effect.tryPromise({
            try: () => db.select().from(nodes).where(eq(nodes.hostname, hostname)).limit(1),
            catch: (cause) =>
              new Error(
                `Failed to read the node binding: ${cause instanceof Error ? cause.message : String(cause)}`,
              ),
          }).pipe(
            Effect.mapError((error) =>
              errors.CONNECTION_ERROR({
                message: error.message,
                data: { errorCode: "nodes_read_failed" },
              }),
            ),
          );
          const row = rows[0];
          if (!row) {
            return { status: "not-found" as const, hostname };
          }
          if (!row.verificationToken) {
            return {
              status: "error" as const,
              hostname,
              message: "This binding has no verification pending",
            };
          }
          const lookup = yield* Effect.result(
            verifyDomainOwnership(hostname, row.verificationToken),
          );
          if (Result.isFailure(lookup)) {
            return {
              status: "pending" as const,
              hostname,
              message: `Publish the token as a TXT record at ${VERIFICATION_TXT_PREFIX}${hostname} — the lookup failed: ${describeStageError(lookup.failure)}`,
            };
          }
          if (!lookup.success) {
            return {
              status: "pending" as const,
              hostname,
              message: `The TXT record at ${VERIFICATION_TXT_PREFIX}${hostname} does not carry the token yet — DNS propagation can take a few minutes`,
            };
          }
          const updated = yield* Effect.tryPromise({
            try: () =>
              db
                .update(nodes)
                .set({ status: "active", updatedAt: new Date() })
                .where(eq(nodes.hostname, hostname))
                .returning(),
            catch: (cause) =>
              new Error(
                `Failed to activate the binding: ${cause instanceof Error ? cause.message : String(cause)}`,
              ),
          }).pipe(
            Effect.mapError((error) =>
              errors.CONNECTION_ERROR({
                message: error.message,
                data: { errorCode: "nodes_write_failed" },
              }),
            ),
          );
          return { status: "verified" as const, hostname: updated[0]?.hostname ?? hostname };
        }),

        list: builder.nodes.list.use(requireAuthOrApiKey).effect(function* ({ input, errors }) {
          const db: Database = yield* DatabaseTag;
          const rows = yield* Effect.tryPromise({
            try: () =>
              db
                .select()
                .from(nodes)
                .where(
                  input.zone
                    ? eq(nodes.zone, input.zone.toLowerCase())
                    : input.tenantAccountId
                      ? eq(nodes.tenantAccountId, input.tenantAccountId)
                      : undefined,
                ),
            catch: (cause) =>
              new Error(
                `Failed to list node bindings: ${cause instanceof Error ? cause.message : String(cause)}`,
              ),
          }).pipe(
            Effect.mapError((error) =>
              errors.CONNECTION_ERROR({
                message: error.message,
                data: { errorCode: "nodes_read_failed" },
              }),
            ),
          );
          return { nodes: rows.map(toNodeBinding) };
        }),

        remove: builder.nodes.remove.use(requireAuthOrApiKey).effect(function* ({
          input,
          errors,
          context,
        }) {
          const db: Database = yield* DatabaseTag;
          const hostname = input.hostname.toLowerCase();
          const existing = yield* Effect.tryPromise({
            try: () => db.select().from(nodes).where(eq(nodes.hostname, hostname)).limit(1),
            catch: (cause) =>
              new Error(
                `Failed to read the node binding: ${cause instanceof Error ? cause.message : String(cause)}`,
              ),
          }).pipe(
            Effect.mapError((error) =>
              errors.CONNECTION_ERROR({
                message: error.message,
                data: { errorCode: "nodes_read_failed" },
              }),
            ),
          );
          const owned = existing[0];
          if (owned) {
            const ownAccount = process.env.BOS_ACCOUNT;
            const ownGateway = process.env.BOS_GATEWAY;
            const ownedAccount = owned.tenantAccountId;
            const ownedGateway = owned.gateway;
            const zoneIsOwn = owned.zone === process.env.BOS_GATEWAY;
            const isOperator = ownAccount === ownedAccount && ownGateway === ownedGateway;
            const isLinked = isCallersAccount(context.near, ownedAccount);
            const keyScope = parseNamespaceScope(
              (context.apiKey as { metadata?: unknown } | null | undefined)?.metadata,
            );
            const isKeyScoped =
              context.apiKey &&
              keyScope?.account === ownedAccount &&
              keyScope?.gateway === ownedGateway;
            if (!zoneIsOwn && !isOperator && !isLinked && !isKeyScoped) {
              return yield* Effect.fail(
                errors.FORBIDDEN({
                  message: `This binding (${ownedAccount}/${ownedGateway}) is not yours`,
                  data: {},
                }),
              );
            }
          }
          const deleted = yield* Effect.tryPromise({
            try: () => db.delete(nodes).where(eq(nodes.hostname, hostname)).returning(),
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
        set: builder.secrets.set
          .use(requireAuthOrApiKey)
          .use(
            requireNamespace(
              { account: (i) => i.account, gateway: (i) => i.gateway },
              { allowLinkedAccount: true },
            ),
          )
          .effect(function* ({ input, errors, context }) {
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

        list: builder.secrets.list
          .use(requireAuthOrApiKey)
          .use(
            requireNamespace(
              { account: (i) => i.account, gateway: (i) => i.gateway },
              { allowLinkedAccount: true },
            ),
          )
          .effect(function* ({ input, errors }) {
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

        rotate: builder.secrets.rotate.use(requireAuthOrApiKey).effect(function* ({
          input,
          errors,
        }) {
          const store = yield* SecretsStore;
          return yield* store.rotate({ previousSecret: input.previousSecret }).pipe(
            Effect.mapError((error: SecretsStoreError) =>
              errors.CONNECTION_ERROR({
                message: error.message,
                data: { errorCode: "secrets_rotation_failed" },
              }),
            ),
          );
        }),

        remove: builder.secrets.remove
          .use(requireAuthOrApiKey)
          .use(
            requireNamespace(
              { account: (i) => i.account, gateway: (i) => i.gateway },
              { allowLinkedAccount: true },
            ),
          )
          .effect(function* ({ input, errors }) {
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
