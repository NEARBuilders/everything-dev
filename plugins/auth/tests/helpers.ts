import "@orpc/experimental-effect/extensions/effect";
import { join } from "node:path";
import { call, implement } from "@orpc/server";
import { and, eq } from "drizzle-orm";
import { Effect, Layer } from "effect";
import {
  createDatabaseDriver,
  loadMigrations as loadSharedMigrations,
  runMigrations,
} from "everything-dev/db";
import type { AuthPermissionStatements } from "../src/auth-config";
import { type AuthConfig, createAuthInstance } from "../src/auth-instance";
import { type ContractType, contract, type InferInput, type InferOutput } from "../src/contract";
import * as schema from "../src/db/schema";
import { createAdminOrganizationHandlers } from "../src/handlers/admin-organizations";
import { createAdminUsersHandlers } from "../src/handlers/admin-users";
import { createApiKeyHandlers } from "../src/handlers/api-keys";
import { createInvitationHandlers } from "../src/handlers/invitations";
import { createMemberHandlers } from "../src/handlers/members";
import { createNearHandlers } from "../src/handlers/near";
import { createOnboardingHandlers } from "../src/handlers/onboarding";
import { createOrganizationHandlers } from "../src/handlers/organizations";
import { createPasskeyHandlers } from "../src/handlers/passkeys";
import { createPermissionHandlers } from "../src/handlers/permissions";
import { createProfileHandlers } from "../src/handlers/profiles";
import { createSessionHandlers } from "../src/handlers/session";
import { createTeamHandlers } from "../src/handlers/teams";
import { type AuthHandlerContext, createRequireAuth } from "../src/middleware";
import { createOnboardingCodeCipher } from "../src/onboarding-code-cipher";
import { createOrganizationMembershipPolicy } from "../src/organization-membership-policy";
import type { PluginServices } from "../src/service-types";
import { buildAuthServicesLayer } from "../src/service-wiring";
import { createRateLimiter } from "../src/services/rate-limit";

const TEST_DB_URL = "pglite::memory:";

const loadMigrations = loadSharedMigrations({
  fromDir: join(import.meta.dirname, "../src/db"),
  virtual: () => import("virtual:drizzle-migrations.sql"),
});

export const TEST_PERMISSIONS: AuthPermissionStatements = {
  statements: {
    organization: ["update", "delete"],
    member: ["create", "update", "delete"],
    invitation: ["create", "cancel"],
    team: ["create", "update", "delete"],
    ac: ["create", "read", "update", "delete"],
    apiKey: ["create", "read", "update", "delete"],
    email: ["read"],
  },
  roles: {
    owner: {
      organization: ["update", "delete"],
      member: ["create", "update", "delete"],
      invitation: ["create", "cancel"],
      team: ["create", "update", "delete"],
      ac: ["create", "read", "update", "delete"],
      apiKey: ["create", "read", "update", "delete"],
      email: ["read"],
    },
    admin: {
      organization: ["update"],
      member: ["create", "update", "delete"],
      invitation: ["create", "cancel"],
      team: ["create", "update", "delete"],
      ac: ["create", "read", "update", "delete"],
      apiKey: ["create", "read", "update", "delete"],
      email: ["read"],
    },
    member: {
      organization: [],
      member: [],
      invitation: [],
      team: [],
      ac: ["read"],
      apiKey: ["read"],
      email: [],
    },
  },
};

export const TEST_REGISTRY = {
  statements: TEST_PERMISSIONS.statements,
  areas: TEST_PERMISSIONS.areas ?? [],
  roleGrants: TEST_PERMISSIONS.roles,
};

process.env.BETTER_AUTH_SECRET =
  process.env.BETTER_AUTH_SECRET || "test-secret-do-not-use-in-production";

export async function createTestServices(
  configOverrides?: Partial<AuthConfig>,
  secrets?: { email?: { resend?: string } },
) {
  const driver = await createDatabaseDriver(TEST_DB_URL, schema);
  const { migrations } = await Effect.runPromise(loadMigrations);
  if (migrations.length > 0) {
    await Effect.runPromise(runMigrations(driver.db, migrations));
  }
  const auth = createAuthInstance(
    {
      secret: process.env.BETTER_AUTH_SECRET!,
      baseUrl: "http://localhost:3000",
      siwn: { recipient: "test.near", permissions: TEST_PERMISSIONS },
      ...configOverrides,
    },
    driver.db,
    secrets,
  );

  const handler = (req: Request) => auth.handler(req);
  const apiKeyHeaders = ["x-api-key"];
  const membershipPolicy = createOrganizationMembershipPolicy(
    configOverrides?.organizationMembershipLimit,
  );
  const onboardingCodeCipher = createOnboardingCodeCipher(process.env.BETTER_AUTH_SECRET!);

  const services: PluginServices = {
    auth,
    db: driver.db,
    handler,
    apiKeyHeaders,
    membershipPolicy,
    onboardingCodeCipher,
    permissionRegistry: configOverrides?.siwn
      ? {
          statements: configOverrides.siwn.permissions.statements,
          areas: configOverrides.siwn.permissions.areas ?? [],
          roleGrants: configOverrides.siwn.permissions.roles,
        }
      : TEST_REGISTRY,
    rateLimiter: createRateLimiter(configOverrides?.abuseControl?.rateLimits),
  };

  return { services, driver };
}

export interface TestUser {
  userId: string;
  email: string;
  name: string;
  token: string;
  cookie: string;
  headers: Headers;
  reqHeaders: Record<string, string>;
  personalOrgId: string;
  personalMemberId: string;
}

export async function createTestUser(
  services: PluginServices,
  options?: { email?: string; name?: string },
): Promise<TestUser> {
  const email = options?.email ?? `test-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const name = options?.name ?? "Test User";

  await services.auth.api.signUpEmail({
    body: { email, password: "Test1234!", name },
  });

  await services.db
    .update(schema.user)
    .set({ emailVerified: true })
    .where(eq(schema.user.email, email));

  const signInReq = new Request("http://localhost:3000/api/auth/sign-in/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "Test1234!" }),
  });
  const signInRes = await services.auth.handler(signInReq);
  const cookie = signInRes.headers.get("set-cookie") || "";
  const signInBody = (await signInRes.json()) as Record<string, unknown>;
  const token = signInBody?.token as string | undefined;
  const userId = (signInBody?.user as Record<string, string> | undefined)?.id;

  const dbUser = await services.db.query.user.findFirst({
    where: eq(schema.user.email, email),
  });

  const personalOrg = await services.db.query.organization.findFirst({
    where: eq(schema.organization.slug, dbUser?.id ?? ""),
  });
  const personalMember = personalOrg
    ? await services.db.query.member.findFirst({
        where: and(
          eq(schema.member.userId, dbUser?.id ?? ""),
          eq(schema.member.organizationId, personalOrg.id),
        ),
      })
    : null;

  const headers = new Headers();
  headers.set("cookie", cookie);
  const reqHeaders: Record<string, string> = { cookie };

  return {
    userId: userId ?? dbUser?.id ?? "",
    email,
    name,
    token: token ?? "",
    cookie,
    headers,
    reqHeaders,
    personalOrgId: personalOrg?.id ?? "",
    personalMemberId: personalMember?.id ?? "",
  };
}

export async function createTestOrg(
  services: PluginServices,
  ownerUserId: string,
  options?: { name?: string; slug?: string; metadata?: Record<string, unknown> },
): Promise<{ id: string; name: string; slug: string; memberId: string }> {
  const slug = options?.slug ?? `org-${crypto.randomUUID().slice(0, 8)}`;
  const name = options?.name ?? "Test Org";

  const result = (await services.auth.api.createOrganization({
    body: {
      name,
      slug,
      userId: ownerUserId,
      metadata: options?.metadata,
    },
  })) as {
    id: string;
    name: string;
    slug: string;
    members: Array<{ id: string } | undefined>;
  };

  const memberId = result.members[0]?.id ?? "";

  return { id: result.id, name: result.name, slug: result.slug, memberId };
}

export async function addTestMember(
  services: PluginServices,
  orgId: string,
  userId: string,
  role: "member" | "owner" | "admin" = "member",
): Promise<string> {
  const result = (await services.auth.api.addMember({
    body: {
      userId,
      role,
      organizationId: orgId,
    },
  })) as { id: string };
  return result.id;
}

export async function createTestApiKey(
  services: PluginServices,
  options: {
    userId: string;
    configId?: string;
    name?: string;
    organizationId?: string;
  },
): Promise<{ key: string; id: string }> {
  const configId = options.configId ?? (options.organizationId ? "org-keys" : "user-keys");
  const result = (await services.auth.api.createApiKey({
    body: {
      userId: options.userId,
      configId,
      name: options.name ?? "Test Key",
      organizationId: options.organizationId,
    },
  })) as { key: string; id: string };
  return { key: result.key, id: result.id };
}

type HandlerCallOpts<K extends keyof ContractType> = {
  input?: InferInput<K>;
  context?: { reqHeaders?: Record<string, string> };
};

type WrappedRouter<T extends Record<string, unknown>> = {
  [K in keyof T & keyof ContractType]: (
    opts?: HandlerCallOpts<K & keyof ContractType>,
  ) => Promise<InferOutput<K & keyof ContractType>>;
};

export function createTestHandlers(services: PluginServices) {
  const effectContext = Effect.runSync(
    Effect.scoped(Layer.build(buildAuthServicesLayer(services))),
  );
  const builder = implement(contract).$context<AuthHandlerContext>();
  const requireAuth = createRequireAuth(builder);

  const wrap = <T extends Record<string, unknown>>(router: T): WrappedRouter<T> =>
    Object.fromEntries(
      Object.entries(router).map(
        ([key, procedure]): [string, (opts?: HandlerCallOpts<never>) => Promise<unknown>] => [
          key,
          (opts?: HandlerCallOpts<never>) =>
            call(procedure as never, opts?.input as never, {
              context: { ...opts?.context, "effect/context": effectContext },
            }),
        ],
      ),
    ) as WrappedRouter<T>;

  return {
    session: wrap(createSessionHandlers(builder)),
    organizations: wrap(createOrganizationHandlers(builder, requireAuth)),
    passkeys: wrap(createPasskeyHandlers(builder, requireAuth)),
    members: wrap(createMemberHandlers(builder, requireAuth)),
    invitations: wrap(createInvitationHandlers(builder, requireAuth)),
    apiKeys: wrap(createApiKeyHandlers(builder, requireAuth)),
    teams: wrap(createTeamHandlers(builder, requireAuth)),
    adminUsers: wrap(createAdminUsersHandlers(builder, requireAuth)),
    adminOrganizations: wrap(createAdminOrganizationHandlers(builder, requireAuth)),
    permissions: wrap(createPermissionHandlers(builder, requireAuth)),
    near: wrap(createNearHandlers(builder, requireAuth)),
    onboarding: wrap(createOnboardingHandlers(builder, requireAuth)),
    profiles: wrap(createProfileHandlers(builder)),
  };
}
