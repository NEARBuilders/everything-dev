import "@orpc/openapi/extensions/route";
import { oc } from "@orpc/contract";
import {
  BAD_REQUEST,
  CONNECTION_ERROR,
  FORBIDDEN,
  NOT_FOUND,
  UNAUTHORIZED,
} from "every-plugin/errors";
import { z } from "zod";
import { ListDeploysInputSchema, ListDeploysOutputSchema } from "./lib/deploy-history";
import { ReconcilerStatusSchema } from "./lib/reconciler-schema";

const ErrorTestKindSchema = z.enum([
  "unauthorized",
  "forbidden",
  "not_found",
  "conflict",
  "bad_request",
  "internal",
]);

const NodeBindingSchema = z.object({
  hostname: z
    .string()
    .min(1)
    .describe(
      "Full node hostname (a bare slug is completed against the gateway domain by the host resolver)",
    ),
  tenantId: z.string().describe("The binding row id"),
  accountId: z.string().describe("The node's runtime account"),
  allowUiOverrides: z.boolean(),
  allowBackendOverrides: z.boolean(),
  allowSsr: z.boolean(),
  status: z.enum(["active", "pending", "suspended", "pending_deletion"]),
  parentId: z.string().uuid().nullish().describe("Nearest bound ancestor node"),
  tenancy: z.enum(["shared", "dedicated"]),
  hostingApp: z.string().nullish().describe("Fly app hosting the dedicated stage"),
  hostingUrl: z.string().nullish().describe("Public URL of the dedicated stage"),
  verificationToken: z
    .string()
    .nullish()
    .describe(
      "For a BYO domain pending proof: publish it as a TXT record at _bos-verify.<hostname>",
    ),
});

export const contract = oc.router({
  ping: oc.route({ method: "GET", path: "/ping" }).output(
    z.object({
      status: z.literal("ok"),
      timestamp: z.iso.datetime(),
    }),
  ),

  testError: oc
    .route({
      method: "GET",
      path: "/errors",
      summary: "Trigger a specific error kind",
      description:
        "Regression-test helper that throws the requested error kind so the host error surface can be validated.",
      tags: ["Testing"],
    })
    .input(
      z.object({
        kind: ErrorTestKindSchema.describe("Which error kind to trigger"),
      }),
    )
    .output(
      z.object({
        ok: z.literal(true).describe("Always true when no error is thrown"),
      }),
    )
    .errors({ UNAUTHORIZED, FORBIDDEN, NOT_FOUND, BAD_REQUEST, CONNECTION_ERROR }),

  hosting: oc.router({
    listDeploys: oc
      .route({
        method: "GET",
        path: "/hosting/deploys",
        summary: "List deploy history",
        description:
          "One row per published deploy, resolved from the namespace's per-deploy audit manifests on the FastKV registry (public reads, any account/gateway namespace).",
        tags: ["Hosting"],
      })
      .input(ListDeploysInputSchema)
      .output(ListDeploysOutputSchema)
      .errors({ UNAUTHORIZED, CONNECTION_ERROR }),

    reconcilerStatus: oc
      .route({
        method: "POST",
        path: "/hosting/reconciler/status",
        summary: "Reconciler status",
        description:
          "Per-namespace reconciliation state for the platform-side watcher: last-seen and converged digests, boot assumptions, drift reasons, and stage URLs. Disabled (empty watch list) reports no namespaces.",
        tags: ["Hosting"],
      })
      .input(z.object({}))
      .output(ReconcilerStatusSchema)
      .errors({ UNAUTHORIZED }),

    stages: oc.router({
      list: oc
        .route({
          method: "GET",
          path: "/hosting/stages",
          summary: "List deployed stages",
          description:
            "The fleet inventory: every stage this runtime has deployed, with its namespace, last URL, image pin, data mode, and last status. The console renders this — stages are discovered, not remembered.",
          tags: ["Hosting"],
        })
        .output(
          z.object({
            stages: z.array(
              z.object({
                stage: z.string(),
                account: z.string(),
                gateway: z.string(),
                url: z.string().nullish(),
                image: z.string().nullish(),
                domain: z.string().nullish(),
                actor: z.string().nullish(),
                data: z.enum(["pglite", "neon"]),
                lastStatus: z.string(),
                lastDeployedAt: z.string(),
              }),
            ),
          }),
        )
        .errors({ UNAUTHORIZED, CONNECTION_ERROR }),

      deploy: oc
        .route({
          method: "POST",
          path: "/hosting/stages/deploy",
          summary: "Deploy a runtime stage",
          description:
            "Converge a named stage for a namespace to an image: the universal image boots env-only (BOS_ACCOUNT/BOS_GATEWAY + vault secrets) on the hosting substrate — docker (dev/CI) or fly machines (blue/green). Image omitted resolves the namespace's latest published pointer. This is the route the deployment console calls; the reconciler runs the same adapter on its poll cadence.",
          tags: ["Hosting"],
        })
        .input(
          z.object({
            stage: z.string().min(1).describe("Stage name (the alchemy stage / fly app base)"),
            account: z.string().min(1).describe("Runtime account (BOS_ACCOUNT)"),
            gateway: z.string().min(1).describe("Runtime gateway (BOS_GATEWAY)"),
            image: z
              .string()
              .min(1)
              .optional()
              .describe("Image ref — defaults to the namespace's latest published pointer"),
            data: z.enum(["pglite", "neon"]).default("pglite"),
            region: z.string().optional(),
            domain: z
              .string()
              .optional()
              .describe("Custom domain for the stage — DNS record + certificate + BASE_URL"),
          }),
        )
        .output(
          z.object({
            status: z.enum(["deployed", "error"]),
            stage: z.string().optional(),
            url: z.string().optional(),
            image: z.string().optional(),
            domain: z.string().optional(),
            error: z.string().optional(),
          }),
        )
        .errors({ UNAUTHORIZED, BAD_REQUEST, CONNECTION_ERROR }),

      status: oc
        .route({
          method: "POST",
          path: "/hosting/stages/status",
          summary: "Observe a stage",
          tags: ["Hosting"],
        })
        .input(z.object({ stage: z.string().min(1) }))
        .output(
          z.object({
            status: z.enum(["running", "stopped", "error"]),
            stage: z.string(),
            url: z.string().optional(),
            image: z.string().optional(),
            error: z.string().optional(),
          }),
        )
        .errors({ UNAUTHORIZED }),

      destroy: oc
        .route({
          method: "POST",
          path: "/hosting/stages/destroy",
          summary: "Destroy a stage",
          description:
            "Release the stage's substrate residue (fly machines + app; docker: remove the container). Binding rows are separate — remove them via /api/nodes/remove.",
          tags: ["Hosting"],
        })
        .input(z.object({ stage: z.string().min(1) }))
        .output(
          z.object({
            status: z.enum(["destroyed", "not-found", "error"]),
            stage: z.string(),
            error: z.string().optional(),
          }),
        )
        .errors({ UNAUTHORIZED }),
    }),

    rollback: oc
      .route({
        method: "POST",
        path: "/hosting/rollback",
        summary: "Roll back to a previous deploy snapshot",
        description:
          "Republishes the config snapshot at the given block height with the CLI's verification semantics (pinned-remote SRI checks, refuse rather than half-execute), stamping rolledBackFrom; the config and the deploy record ride one atomic write signed by this runtime's own key. Own namespace only — other namespaces roll back from their own runtime's console. Refused outcomes are results (status: refused), not errors.",
        tags: ["Hosting"],
      })
      .input(
        z.object({
          account: z.string().min(1).describe("Runtime account (must be this runtime's own)"),
          gateway: z.string().min(1).describe("Runtime gateway (must be this runtime's own)"),
          blockHeight: z.number().int().min(1).describe("Block height of the target deploy row"),
        }),
      )
      .output(
        z.object({
          status: z.enum(["published", "refused"]),
          txHash: z.string().optional(),
          blockHeight: z.number().int().optional(),
          reason: z.string().optional(),
          verification: z
            .array(
              z.object({
                remote: z.string(),
                ok: z.boolean(),
                reason: z.string().optional(),
              }),
            )
            .optional(),
        }),
      )
      .errors({ UNAUTHORIZED }),
  }),

  tenants: oc.router({
    bindings: oc
      .route({
        method: "GET",
        path: "/tenants/bindings",
        summary: "Tenant bindings",
        description:
          "The framework-owned binding contract (#1046): the array the host's BindingResolver consumes per request. Self-gated — when BOS_TENANTS_TOKEN is set, the fetch must carry it as x-bos-tenants-token; unset serves (local dev posture, #665's resolution).",
        tags: ["Tenants"],
      })
      .output(z.array(NodeBindingSchema))
      .errors({ UNAUTHORIZED, CONNECTION_ERROR }),
  }),

  nodes: oc.router({
    create: oc
      .route({
        method: "POST",
        path: "/nodes",
        summary: "Create a node binding",
        description:
          "One binding row plus a published config is a node (#1046). Omit hostname to auto-assign: the account's first label under the zone (efiz.near under everything.dev → efiz.everything.dev). A custom hostname maps a domain you control to the same stage — a hostname outside this runtime's zone starts pending until its ownership is proven (a TXT record at _bos-verify.<hostname> carrying the returned token). Spawn authorization (organization role) rides on this route's gate; namespace ownership hardening is #1120's surface.",
        tags: ["Tenants"],
      })
      .input(
        z.object({
          hostname: z
            .string()
            .min(1)
            .optional()
            .describe("Node hostname — omitted derives <account-first-label>.<zone>"),
          zone: z.string().min(1).describe("The parent zone hostname"),
          tenantAccountId: z.string().min(1).describe("The node's runtime account"),
          gateway: z.string().min(1).describe("The node's config gateway"),
          parentId: z.string().uuid().optional().describe("Nearest bound ancestor node id"),
          tenancy: z.enum(["shared", "dedicated"]).default("shared"),
          status: z.enum(["active", "pending", "suspended", "pending_deletion"]).default("active"),
          hostingApp: z.string().optional(),
          hostingUrl: z.string().optional(),
          allowUiOverrides: z.boolean().default(true),
          allowBackendOverrides: z.boolean().default(false),
          allowSsr: z.boolean().default(false),
        }),
      )
      .output(NodeBindingSchema)
      .errors({ UNAUTHORIZED, FORBIDDEN, BAD_REQUEST, CONNECTION_ERROR }),

    verify: oc
      .route({
        method: "POST",
        path: "/nodes/verify",
        summary: "Verify a pending BYO domain",
        description:
          "Resolves _bos-verify.<hostname> TXT and compares it to the pending row's token; a match flips the binding active (and the stage deploy under it becomes possible).",
        tags: ["Tenants"],
      })
      .input(z.object({ hostname: z.string().min(1) }))
      .output(
        z.object({
          status: z.enum(["verified", "pending", "not-found", "error"]),
          hostname: z.string(),
          message: z.string().optional(),
        }),
      )
      .errors({ UNAUTHORIZED, BAD_REQUEST, CONNECTION_ERROR }),

    list: oc
      .route({
        method: "GET",
        path: "/nodes",
        summary: "List node bindings",
        description:
          "The zone's (or tenant's) node rows — the domain inventory the console renders.",
        tags: ["Tenants"],
      })
      .input(
        z.object({
          zone: z.string().optional(),
          tenantAccountId: z.string().optional(),
        }),
      )
      .output(z.object({ nodes: z.array(NodeBindingSchema) }))
      .errors({ UNAUTHORIZED, CONNECTION_ERROR }),

    remove: oc
      .route({
        method: "POST",
        path: "/nodes/remove",
        summary: "Remove a node binding",
        tags: ["Tenants"],
      })
      .input(z.object({ hostname: z.string().min(1) }))
      .output(z.object({ removed: z.boolean() }))
      .errors({ UNAUTHORIZED, FORBIDDEN, BAD_REQUEST, CONNECTION_ERROR }),
  }),

  secrets: oc.router({
    set: oc
      .route({
        method: "POST",
        path: "/secrets/set",
        summary: "Store a runtime secret",
        description:
          "Seals the value with the runtime's KEK (derived from the platform root secret) and stores it keyed by (account, gateway, name). Values are never echoed back after set.",
        tags: ["Secrets"],
      })
      .input(
        z.object({
          account: z.string().min(1).describe("Runtime account (NEAR account id)"),
          gateway: z.string().min(1).describe("Runtime gateway id (its public domain)"),
          name: z
            .string()
            .regex(/^[A-Z][A-Z0-9_]*$/)
            .describe("Secret name, UPPER_SNAKE_CASE — BOS_* and PORT are reserved"),
          value: z.string().min(1).describe("The secret value (plaintext in transit over TLS)"),
        }),
      )
      .output(
        z.object({
          name: z.string(),
        }),
      )
      .errors({ UNAUTHORIZED, BAD_REQUEST, CONNECTION_ERROR }),

    list: oc
      .route({
        method: "POST",
        path: "/secrets/list",
        summary: "List runtime secret status",
        description:
          "Names + set/missing/undeclared status only — never values. `declared` reconciles the stored rows against the runtime's declared secrets.",
        tags: ["Secrets"],
      })
      .input(
        z.object({
          account: z.string().min(1),
          gateway: z.string().min(1),
          declared: z.array(z.string()).optional(),
        }),
      )
      .output(
        z.object({
          secrets: z.array(
            z.object({
              name: z.string(),
              state: z.enum(["set", "missing", "undeclared"]),
            }),
          ),
          missing: z.array(z.string()),
        }),
      )
      .errors({ UNAUTHORIZED, CONNECTION_ERROR }),

    rotate: oc
      .route({
        method: "POST",
        path: "/secrets/rotate",
        summary: "Re-seal the vault under the current root secret",
        description:
          "The KEK rotation job (ADR 0061): every row is opened under the caller-supplied previous root secret and re-sealed under this runtime's current one. Idempotent — rows already under the current KEK are skipped. The previous secret is the proof; a wrong one opens nothing and rotates nothing.",
        tags: ["Secrets"],
      })
      .input(z.object({ previousSecret: z.string().min(1) }))
      .output(
        z.object({
          rotated: z.number().int(),
          failed: z.number().int(),
        }),
      )
      .errors({ UNAUTHORIZED, CONNECTION_ERROR }),

    remove: oc
      .route({
        method: "POST",
        path: "/secrets/remove",
        summary: "Remove a runtime secret",
        tags: ["Secrets"],
      })
      .input(
        z.object({
          account: z.string().min(1),
          gateway: z.string().min(1),
          name: z.string().min(1),
        }),
      )
      .output(z.object({ removed: z.boolean() }))
      .errors({ UNAUTHORIZED, CONNECTION_ERROR }),
  }),
});

export type ContractType = typeof contract;
