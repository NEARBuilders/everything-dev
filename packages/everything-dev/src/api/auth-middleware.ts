/**
 * Server-side auth middleware factory — framework home for the factory that
 * used to live as five near-identical copies (`api/src/lib/auth.ts` and each
 * plugin's `src/lib/auth.ts`). See #207.
 *
 * Generic over the workspace's auth context (the generated `AuthPluginContext`
 * satisfies `AuthContextShape`), so each workspace imports the same factory and
 * passes its own context type for precise middleware narrowing:
 *
 *   const { requireAuth, requireAdmin, ... } = createAuthMiddleware<AuthContext>(builder);
 */

import process from "node:process";
import type { DecoratedMiddleware } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import type { StandardSchemaV1 } from "@standard-schema/spec";

/** Structural minimum the middlewares read — the generated `AuthPluginContext` satisfies it. */
export interface AuthContextShape {
  user?: { id?: string; role?: string | null } | null;
  userId?: string | null;
  apiKey?: {
    permissions?: Record<string, string[]> | null;
    metadata?: unknown;
  } | null;
  near?: {
    primaryAccountId?: string | null;
    linkedAccounts?:
      | { accountId: string; network: string; publicKey: string; isPrimary: boolean }[]
      | null;
    custodyAccounts?: string[] | null;
  } | null;
  permissions?: Record<string, string[]> | null;
  organization?: {
    activeOrganizationId?: string | null;
    member?: { id?: string | null; role?: string | null } | null;
    organization?: { metadata?: Record<string, unknown> | null; status?: string } | null;
    teams?: Array<{ id: string; permissions?: Record<string, string[]> }> | null;
  } | null;
}

type OrgMetaType<TSchema extends StandardSchemaV1 | undefined> = TSchema extends StandardSchemaV1
  ? StandardSchemaV1.InferOutput<TSchema>
  : Record<string, unknown>;

export function createAuthMiddleware<
  TContext extends AuthContextShape = AuthContextShape,
  TOrgMetaSchema extends StandardSchemaV1 | undefined = undefined,
>(builder: any, options?: { orgMetaSchema?: TOrgMetaSchema }) {
  // TContext is used as-is (no intersection) so the narrowed middleware
  // outputs stay exactly the workspace's own types when it passes its
  // AuthPluginContext — the constraint only guarantees the guards can read
  // the structural props.
  type Ctx = TContext;
  type TOrgMeta = OrgMetaType<TOrgMetaSchema>;
  type UserMiddleware = DecoratedMiddleware<
    Ctx,
    { userId: string; user: NonNullable<Ctx["user"]> },
    any,
    any,
    any
  >;
  type OrgMiddleware = DecoratedMiddleware<
    Ctx,
    {
      userId: string;
      user: NonNullable<Ctx["user"]>;
      organization: NonNullable<Ctx["organization"]> & {
        activeOrganizationId: string;
        organization:
          | (NonNullable<NonNullable<Ctx["organization"]>["organization"]> & {
              metadata: TOrgMeta | null;
            })
          | null;
      };
    },
    any,
    any,
    any
  >;
  type MemberMiddleware = DecoratedMiddleware<
    Ctx,
    {
      userId: string;
      user: NonNullable<Ctx["user"]>;
      organization: NonNullable<Ctx["organization"]> & {
        activeOrganizationId: string;
        member: NonNullable<NonNullable<Ctx["organization"]>["member"]>;
        organization:
          | (NonNullable<NonNullable<Ctx["organization"]>["organization"]> & {
              metadata: TOrgMeta | null;
            })
          | null;
      };
    },
    any,
    any,
    any
  >;
  type ApiKeyMiddleware = DecoratedMiddleware<
    Ctx,
    { apiKey: NonNullable<Ctx["apiKey"]> },
    any,
    any,
    any
  >;

  const requireAuth = builder.middleware(async ({ context, next }: { context: Ctx; next: any }) => {
    if (!context.user || !context.userId) {
      throw new ORPCError("UNAUTHORIZED", {
        message: "Authentication required",
        data: { hint: "Sign in to continue" },
      });
    }
    return next({ context: { userId: context.userId, user: context.user } });
  }) as UserMiddleware;

  const requireAuthOrApiKey = builder.middleware(
    async ({ context, next }: { context: Ctx; next: any }) => {
      if (!context.user && !context.userId && !context.apiKey) {
        throw new ORPCError("UNAUTHORIZED", {
          message: "Authentication required",
          data: { hint: "Sign in or provide an API key" },
        });
      }
      return next({ context });
    },
  ) as DecoratedMiddleware<Ctx, Record<never, never>, any, any, any>;

  const requireRole = <TRoles extends readonly string[]>(...roles: TRoles) =>
    builder.middleware(async ({ context, next }: { context: Ctx; next: any }) => {
      if (!context.user || !context.userId) {
        throw new ORPCError("UNAUTHORIZED", {
          message: "Authentication required",
          data: { authType: "session", hint: "Sign in to continue" },
        });
      }
      const keyAdminGrant = context.apiKey?.permissions?.platform?.includes("admin") ?? false;
      const currentRole = context.user.role;
      if (!keyAdminGrant && (!currentRole || !roles.includes(currentRole))) {
        throw new ORPCError("FORBIDDEN", {
          message: `Requires role: ${roles.join(" or ")}`,
          data: { requiredRoles: roles, currentRole, keyAdminGrant },
        });
      }
      return next({ context: { userId: context.userId, user: context.user } });
    }) as UserMiddleware;

  const requireAdmin = requireRole("admin");

  const requireOrganization = builder.middleware(
    async ({ context, next }: { context: Ctx; next: any }) => {
      if (!context.user || !context.userId) {
        throw new ORPCError("UNAUTHORIZED", {
          message: "Authentication required",
          data: { authType: "session", hint: "Sign in to continue" },
        });
      }
      if (!context.organization?.activeOrganizationId) {
        throw new ORPCError("FORBIDDEN", {
          message: "Active organization required",
          data: { hint: "Select or create an organization" },
        });
      }
      const org = context.organization;
      return next({
        context: {
          userId: context.userId,
          user: context.user,
          organization: {
            ...org,
            activeOrganizationId: org.activeOrganizationId,
            organization: org.organization
              ? {
                  ...org.organization,
                  metadata: await parseOrgMetadata(
                    org.organization.metadata,
                    options?.orgMetaSchema,
                  ),
                }
              : null,
          },
        },
      });
    },
  ) as OrgMiddleware;

  const requireOrgRole = <TRoles extends readonly string[]>(...roles: TRoles) =>
    builder.middleware(async ({ context, next }: { context: Ctx; next: any }) => {
      if (!context.user || !context.userId) {
        throw new ORPCError("UNAUTHORIZED", {
          message: "Authentication required",
          data: { authType: "session", hint: "Sign in to continue" },
        });
      }
      if (!context.organization?.activeOrganizationId) {
        throw new ORPCError("FORBIDDEN", {
          message: "Active organization required",
          data: { hint: "Select or create an organization" },
        });
      }
      const member = context.organization?.member;
      if (!member?.id || !member?.role || !roles.includes(member.role)) {
        throw new ORPCError("FORBIDDEN", {
          message: `Requires organization role: ${roles.join(" or ")}`,
          data: { requiredRoles: roles, currentRole: member?.role ?? null },
        });
      }
      const org = context.organization;
      return next({
        context: {
          userId: context.userId,
          user: context.user,
          organization: {
            ...org,
            activeOrganizationId: org.activeOrganizationId,
            member: { id: member.id, role: member.role },
            organization: org.organization
              ? {
                  ...org.organization,
                  metadata: await parseOrgMetadata(
                    org.organization.metadata,
                    options?.orgMetaSchema,
                  ),
                }
              : null,
          },
        },
      });
    }) as MemberMiddleware;

  const requireApiKey = (requiredPermissions?: Record<string, string[]>) =>
    builder.middleware(async ({ context, next }: { context: Ctx; next: any }) => {
      if (!context.apiKey) {
        throw new ORPCError("UNAUTHORIZED", {
          message: "API key required",
          data: { authType: "apiKey", hint: "Provide a valid API key via x-api-key header" },
        });
      }
      if (requiredPermissions) {
        const keyPerms = context.apiKey.permissions ?? {};
        for (const [resource, actions] of Object.entries(requiredPermissions)) {
          const allowed = keyPerms[resource] ?? [];
          const missing = actions.filter((a: string) => !allowed.includes(a));
          if (missing.length > 0) {
            throw new ORPCError("FORBIDDEN", {
              message: `API key lacks permission: ${resource}:${missing.join(",")}`,
              data: { requiredPermissions, keyPermissions: keyPerms },
            });
          }
        }
      }
      return next({ context: { apiKey: context.apiKey } });
    }) as ApiKeyMiddleware;

  const requirePermission = (
    resource: string,
    action: string,
    scope?: { scope?: "organization" | "team"; teamId?: (input: any) => string | undefined },
  ) =>
    builder.middleware(async ({ context, next }: { context: Ctx; next: any }, input: any) => {
      let granted: string[] | undefined;
      if (scope?.scope === "team") {
        const teamId = scope.teamId?.(input);
        const team = context.organization?.teams?.find((t) => t.id === teamId);
        granted = team?.permissions?.[resource];
      } else {
        granted = context.permissions?.[resource];
      }
      if (!granted?.includes(action)) {
        throw new ORPCError("FORBIDDEN", {
          message: `Requires permission: ${resource}:${action}`,
          data: { requiredPermissions: [`${resource}:${action}`] },
        });
      }
      return next({ context });
    }) as DecoratedMiddleware<Ctx, Record<never, never>, any, any, any>;

  type NamespaceTarget = {
    account: (input: any) => string | undefined;
    gateway: (input: any) => string | undefined;
  };

  const requireNamespace = (target: NamespaceTarget, options?: { allowLinkedAccount?: boolean }) =>
    builder.middleware(async ({ context, next }: { context: Ctx; next: any }, input: any) => {
      const account = target.account(input);
      const gateway = target.gateway(input);
      if (!account || !gateway) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Namespace required — pass the account and gateway the action targets",
        });
      }
      if (context.apiKey) {
        const scope = parseNamespaceScope(context.apiKey.metadata);
        if (!scope) {
          throw new ORPCError("FORBIDDEN", {
            message: "API key is missing namespace scope metadata",
            data: { namespace: `${account}/${gateway}` },
          });
        }
        if (scope.account !== account || scope.gateway !== gateway) {
          throw new ORPCError("FORBIDDEN", {
            message: `API key is not scoped to this namespace (${account}/${gateway})`,
            data: { namespace: `${account}/${gateway}`, keyScope: scope },
          });
        }
        return next({ context });
      }
      const linked = options?.allowLinkedAccount
        ? (context.near?.linkedAccounts ?? []).some((entry) => entry.accountId === account) ||
          (context.near?.primaryAccountId !== undefined &&
            context.near?.primaryAccountId === account) ||
          (context.near?.custodyAccounts ?? []).includes(account)
        : false;
      if (linked) {
        return next({ context });
      }
      const ownAccount = process.env.BOS_ACCOUNT;
      const ownGateway = process.env.BOS_GATEWAY;
      if (!ownAccount || !ownGateway) {
        throw new ORPCError("FORBIDDEN", {
          message:
            "This runtime's own namespace is unknown (BOS_ACCOUNT/BOS_GATEWAY unset) — namespace-scoped actions are refused",
        });
      }
      if (account !== ownAccount || gateway !== ownGateway) {
        throw new ORPCError("FORBIDDEN", {
          message: `This namespace is not yours — signed-in callers manage the runtime's own namespace (${ownAccount}/${ownGateway}) or the namespaces of their linked NEAR and custody accounts`,
          data: { namespace: `${account}/${gateway}`, own: `${ownAccount}/${ownGateway}` },
        });
      }
      return next({ context });
    }) as DecoratedMiddleware<Ctx, Record<never, never>, any, any, any>;

  return {
    requireAuth,
    requireAuthOrApiKey,
    requireRole,
    requireAdmin,
    requireOrganization,
    requireOrgRole,
    requireApiKey,
    requirePermission,
    requireNamespace,
  };
}

function parseNamespaceScope(metadata: unknown): { account: string; gateway: string } | null {
  const candidate = typeof metadata === "string" ? tryParseJson(metadata) : metadata;
  if (typeof candidate !== "object" || candidate === null) return null;
  const record = candidate as Record<string, unknown>;
  const account = record.account;
  const gateway = record.gateway;
  if (typeof account !== "string" || account.length === 0) return null;
  if (typeof gateway !== "string" || gateway.length === 0) return null;
  return { account, gateway };
}

function tryParseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function parseOrgMetadata<TSchema extends StandardSchemaV1 | undefined>(
  raw: Record<string, unknown> | null | undefined,
  schema: TSchema | undefined,
): Promise<OrgMetaType<TSchema> | null> {
  if (!raw) return null;
  if (!schema) return raw as OrgMetaType<TSchema>;
  const result = await schema["~standard"].validate(raw);
  if (result.issues) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Invalid organization metadata",
      data: { errors: result.issues },
    });
  }
  return result.value as OrgMetaType<TSchema>;
}
