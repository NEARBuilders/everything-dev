import { and, asc, eq } from "drizzle-orm";
import { Clock, Context, Effect } from "effect";
import { attemptAuth, attemptDb } from "../attempts";
import type { InferOutput } from "../contract";
import * as schema from "../db/schema";
import { isPersonalOrganization } from "../personal-organization";
import type { PermissionRegistry, PluginServices } from "../service-types";
import {
  getActiveOrganizationId,
  getActiveTeamId,
  parseTeamAreas,
  sessionUserExtras,
  tryJsonParse,
} from "../utils";
import { verifyKeyAcrossConfigs } from "./api-key-verify";
import type { AuthFailure } from "./domain-errors";

type Auth = PluginServices["auth"];
type Db = PluginServices["db"];

type PreResolvedSession = NonNullable<InferOutput<"getContext">["session"]>;

const healthStamp = (millis: number) => ({
  status: "ok" as const,
  timestamp: new Date(millis).toISOString(),
});

async function listMemberTeams(
  db: Db,
  userId: string,
  organizationId: string,
  registry: PermissionRegistry,
) {
  const rows = await db
    .select({
      id: schema.team.id,
      name: schema.team.name,
      metadata: schema.team.metadata,
      teamRole: schema.teamMember.role,
    })
    .from(schema.teamMember)
    .innerJoin(schema.team, eq(schema.teamMember.teamId, schema.team.id))
    .where(
      and(eq(schema.teamMember.userId, userId), eq(schema.team.organizationId, organizationId)),
    )
    .orderBy(asc(schema.team.name));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    areas: parseTeamAreas(row.metadata),
    permissions: registry.roleGrants[row.teamRole] ?? {},
  }));
}

export class SessionService extends Context.Service<
  SessionService,
  {
    health: Effect.Effect<{ status: "ok"; timestamp: string }, never>;
    getSession: (headers: Headers) => Effect.Effect<InferOutput<"getSession">, AuthFailure>;
    getContext: (
      headers: Headers,
      resolved?: PreResolvedSession | null,
    ) => Effect.Effect<InferOutput<"getContext">, AuthFailure>;
  }
>()("auth/SessionService") {}

export const buildSessionService = ({
  auth,
  apiKeyHeaders,
  db,
  registry,
}: {
  auth: Auth;
  apiKeyHeaders: string[];
  db: Db;
  registry: PermissionRegistry;
}) =>
  SessionService.of({
    health: Effect.map(Clock.currentTimeMillis, healthStamp),

    getSession: (headers) =>
      attemptAuth(() => auth.api.getSession({ headers })).pipe(
        Effect.map((session) => {
          const s = session?.session ?? null;
          const u = session?.user ?? null;
          return {
            session: s
              ? {
                  id: s.id,
                  token: s.token,
                  userId: s.userId,
                  expiresAt: s.expiresAt,
                  activeOrganizationId: getActiveOrganizationId(s),
                }
              : null,
            user: u
              ? {
                  id: u.id,
                  name: u.name,
                  email: u.email,
                  emailVerified: u.emailVerified,
                  image: u.image ?? null,
                  role: u.role ?? null,
                  ...sessionUserExtras(u),
                }
              : null,
          };
        }),
      ),

    getContext: Effect.fn("SessionService.getContext")(function* (
      headers: Headers,
      resolved?: PreResolvedSession | null,
    ) {
      let apiKeyValue: string | null = null;
      for (const headerName of apiKeyHeaders) {
        const value = headers.get(headerName.toLowerCase())?.trim();
        if (value) {
          apiKeyValue = value;
          break;
        }
      }

      if (!apiKeyValue) {
        const authHeader = headers.get("authorization");
        const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
        if (bearerToken && (bearerToken.startsWith("api_") || bearerToken.startsWith("org_"))) {
          apiKeyValue = bearerToken;
        }
      }

      let user: typeof schema.user.$inferSelect | null = null;
      let authMethod: "session" | "apiKey" | "anonymous" | "none" = "none";
      let principal:
        | {
            type: "user";
            userId: string;
            user: NonNullable<typeof schema.user.$inferSelect>;
          }
        | { type: "organization"; organizationId: string }
        | null = null;
      let apiKeyInfo: {
        id: string;
        name: string | null;
        permissions: Record<string, string[]> | null;
      } | null = null;
      let permissions: Record<string, string[]> | null = null;
      let resolvedOrganizationId: string | null = null;
      let session: {
        session: {
          id: string;
          token: string;
          userId: string;
          expiresAt: Date;
          activeOrganizationId: string | null;
          activeTeamId?: string | null;
        } | null;
        user: unknown;
      } | null = null;

      if (apiKeyValue) {
        const verifyHeaders = new Headers(headers);
        for (const headerName of apiKeyHeaders) {
          verifyHeaders.delete(headerName.toLowerCase());
        }
        verifyHeaders.delete("authorization");

        const keyResult = yield* attemptAuth(() =>
          verifyKeyAcrossConfigs(auth, verifyHeaders, { key: apiKeyValue }),
        );

        if (keyResult) {
          authMethod = "apiKey";

          const key = keyResult.key;
          const parsedPermissions =
            typeof key.permissions === "string"
              ? (tryJsonParse<Record<string, string[]>>(key.permissions) ?? null)
              : (key.permissions ?? null);

          apiKeyInfo = {
            id: key.id,
            name: key.name ?? null,
            permissions: parsedPermissions,
          };
          permissions = parsedPermissions ?? {};

          if (key.configId === "user-keys") {
            const dbUser = yield* attemptDb(() =>
              db.query.user.findFirst({
                where: eq(schema.user.id, key.referenceId),
              }),
            );

            if (dbUser) {
              user = { ...dbUser, role: null };
              principal = {
                type: "user",
                userId: key.referenceId,
                user: { ...dbUser, role: null },
              };
            }
          } else if (key.configId === "org-keys") {
            principal = {
              type: "organization",
              organizationId: key.referenceId,
            };
            resolvedOrganizationId = key.referenceId;
          }
        } else {
          authMethod = "none";
        }
      }

      if (!apiKeyValue && !principal) {
        if (resolved) {
          const resolvedUser = resolved.user as typeof schema.user.$inferSelect;
          user = resolvedUser;
          authMethod = "session";
          principal = {
            type: "user",
            userId: resolved.userId,
            user: resolvedUser,
          };
          session = {
            session: {
              id: resolved.id,
              token: resolved.token,
              userId: resolved.userId,
              expiresAt: resolved.expiresAt,
              activeOrganizationId: resolved.activeOrganizationId,
              activeTeamId: resolved.activeTeamId,
            },
            user: resolved.user,
          };
        } else if (resolved === null) {
          authMethod = "none";
        } else {
          const rawSession = yield* attemptAuth(() => auth.api.getSession({ headers }));
          const rawUser = rawSession?.user ?? null;
          session = rawSession
            ? {
                session: rawSession.session
                  ? {
                      ...rawSession.session,
                      activeOrganizationId: getActiveOrganizationId(rawSession.session),
                    }
                  : null,
                user: rawSession.user,
              }
            : null;

          if (rawUser) {
            user = rawUser as typeof schema.user.$inferSelect;
            authMethod = "session";
            principal = {
              type: "user",
              userId: rawUser.id,
              user: rawUser as typeof schema.user.$inferSelect,
            };
          }
        }
      }

      const isAuthenticated = !!principal;

      let nearCapabilities = {
        primaryAccountId: null as string | null,
        linkedAccounts: [] as Array<{
          accountId: string;
          network: string;
          publicKey: string;
          isPrimary: boolean;
        }>,
        custodyAccounts: [] as string[],
        hasNearAccount: false,
      };

      if (user?.id) {
        const nearAccounts = yield* attemptDb(() =>
          db.query.nearAccount.findMany({
            where: eq(schema.nearAccount.userId, user.id),
          }),
        );

        if (nearAccounts.length > 0) {
          const linkedAccounts = nearAccounts.map((acc) => ({
            accountId: acc.accountId,
            network: acc.network,
            publicKey: acc.publicKey,
            isPrimary: acc.isPrimary ?? false,
          }));

          const primary = nearAccounts.find((acc) => acc.isPrimary) ?? nearAccounts[0];

          nearCapabilities = {
            primaryAccountId: primary?.accountId ?? null,
            linkedAccounts,
            custodyAccounts: nearCapabilities.custodyAccounts,
            hasNearAccount: true,
          };
        }

        const custodyWallets = yield* attemptDb(() =>
          db.query.custodyWallet.findMany({
            where: eq(schema.custodyWallet.userId, user.id),
          }),
        );
        if (custodyWallets.length > 0) {
          nearCapabilities = {
            ...nearCapabilities,
            custodyAccounts: custodyWallets.map((wallet) => wallet.nearAccountId),
          };
        }
      }

      let organizationContext = {
        activeOrganizationId: null as string | null,
        organization: null as {
          id: string;
          name: string;
          slug: string;
          logo: string | null | undefined;
          status: "active" | "pending" | "rejected";
          metadata?: Record<string, unknown>;
        } | null,
        member: null as { id: string; role: string } | null,
        isPersonal: false,
        hasOrganization: false,
        teams: [] as Array<{
          id: string;
          name: string;
          areas: string[];
          permissions: Record<string, string[]>;
        }>,
        activeTeamId: null as string | null,
      };

      const organizations: Array<{
        id: string;
        role: string;
        name?: string;
        slug?: string;
      }> = [];

      if (principal?.type === "organization" && resolvedOrganizationId) {
        const org = yield* attemptDb(() =>
          db.query.organization.findFirst({
            where: eq(schema.organization.id, resolvedOrganizationId),
          }),
        );

        if (org) {
          organizationContext = {
            activeOrganizationId: resolvedOrganizationId,
            organization: {
              id: org.id,
              name: org.name,
              slug: org.slug,
              logo: org.logo,
              status: org.status,
              metadata: tryJsonParse<Record<string, unknown>>(org.metadata),
            },
            member: null,
            isPersonal: false,
            hasOrganization: true,
            teams: [],
            activeTeamId: null,
          };
        }
      } else if (user?.id) {
        const memberships = yield* attemptDb(() =>
          db.query.member.findMany({
            where: eq(schema.member.userId, user.id),
            with: { organization: true },
          }),
        );

        for (const m of memberships) {
          if (m.organization) {
            organizations.push({
              id: m.organization.id,
              role: m.role,
              name: m.organization.name,
              slug: m.organization.slug,
            });
          }
        }

        const activeOrgId = session?.session?.activeOrganizationId;

        if (activeOrgId) {
          const activeMembership = memberships.find((m) => m.organization?.id === activeOrgId);

          if (activeMembership?.organization) {
            const org = activeMembership.organization;
            const teams = yield* attemptDb(() => listMemberTeams(db, user.id, org.id, registry));
            const sessionTeamId = getActiveTeamId(session?.session);
            organizationContext = {
              activeOrganizationId: activeOrgId,
              organization: {
                id: org.id,
                name: org.name,
                slug: org.slug,
                logo: org.logo,
                status: org.status,
                metadata: tryJsonParse<Record<string, unknown>>(org.metadata),
              },
              member: {
                id: activeMembership.id,
                role: activeMembership.role,
              },
              isPersonal: isPersonalOrganization(org, user.id),
              hasOrganization: true,
              teams,
              activeTeamId: teams.some((team) => team.id === sessionTeamId) ? sessionTeamId : null,
            };
          }
        }
      }

      if (authMethod === "session" && organizationContext.member) {
        permissions = registry.roleGrants[organizationContext.member.role] ?? {};
      }

      const serializedPrincipal = principal
        ? principal.type === "user"
          ? {
              type: "user" as const,
              userId: principal.userId,
              user: {
                id: principal.user.id,
                name: principal.user.name,
                email: principal.user.email,
                emailVerified: principal.user.emailVerified ?? false,
                image: principal.user.image ?? null,
                role: principal.user.role ?? null,
                isAnonymous: principal.user.isAnonymous ?? null,
                locale: principal.user.locale ?? null,
              },
            }
          : principal.type === "organization"
            ? {
                type: "organization" as const,
                organizationId: principal.organizationId,
              }
            : null
        : null;

      const serializedUser = user
        ? {
            id: user.id,
            name: user.name,
            email: user.email,
            emailVerified: user.emailVerified,
            image: user.image ?? null,
            role: user.role ?? null,
            isAnonymous: user.isAnonymous ?? null,
            locale: user.locale ?? null,
          }
        : null;

      const serializedSession =
        session?.session && serializedUser
          ? {
              id: session.session.id,
              token: session.session.token,
              userId: session.session.userId,
              expiresAt: session.session.expiresAt,
              activeOrganizationId: session.session.activeOrganizationId,
              activeTeamId: getActiveTeamId(session.session) ?? null,
              user: serializedUser,
            }
          : null;

      return {
        user: serializedUser,
        userId: user?.id ?? null,
        isAuthenticated,
        authMethod,
        principal: serializedPrincipal,
        apiKey: apiKeyInfo,
        permissions,
        session: serializedSession,
        near: nearCapabilities,
        organization: organizationContext,
        organizations: organizations.length > 0 ? organizations : undefined,
      };
    }),
  });
