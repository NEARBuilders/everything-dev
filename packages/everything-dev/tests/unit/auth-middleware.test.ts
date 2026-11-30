import { call, os } from "@orpc/server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type AuthContextShape, createAuthMiddleware } from "../../src/api/auth-middleware";

describe("organization middleware", () => {
  const builder = os.$context<AuthContextShape>();
  const { requireOrganization, requireOrgRole } = createAuthMiddleware(builder);
  const routes = [
    builder
      .use(requireOrganization)
      .handler(({ context }) => context.organization.activeOrganizationId),
    builder
      .use(requireOrgRole("owner"))
      .handler(({ context }) => context.organization.activeOrganizationId),
  ];

  function context(status?: string): AuthContextShape {
    return {
      userId: "requester",
      user: { role: "admin" },
      organization: {
        activeOrganizationId: "requested-org",
        organization: { status },
        member: { id: "requester-membership", role: "owner" },
      },
    };
  }

  it("does not gate on organization status — that is application policy", async () => {
    for (const status of ["pending", "rejected", "active", undefined]) {
      for (const route of routes) {
        await expect(call(route, undefined, { context: context(status) })).resolves.toBe(
          "requested-org",
        );
      }
    }
  });

  it("requires authentication and a selected organization", async () => {
    await expect(call(routes[0], undefined, { context: {} })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(
      call(routes[0], undefined, { context: { userId: "requester", user: {} } }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("requireRole", () => {
  const builder = os.$context<AuthContextShape>();
  const { requireAdmin } = createAuthMiddleware(builder);

  const adminRoute = builder.use(requireAdmin).handler(({ context }) => context.user?.role);

  const keyPrincipal = {
    userId: "key-owner",
    user: { role: null },
    apiKey: { permissions: { platform: ["admin"] } },
  };

  it("admits a session user holding the role", async () => {
    await expect(
      call(adminRoute, undefined, { context: { userId: "u1", user: { role: "admin" } } }),
    ).resolves.toBe("admin");
  });

  it("admits an API-key principal that declares the platform-admin grant (ADR 0028 amendment)", async () => {
    await expect(call(adminRoute, undefined, { context: keyPrincipal })).resolves.toBeNull();
  });

  it("denies an API-key principal without the declared grant", async () => {
    for (const permissions of [null, {}, { platform: ["user"] }, { other: ["admin"] }]) {
      await expect(
        call(adminRoute, undefined, { context: { ...keyPrincipal, apiKey: { permissions } } }),
      ).rejects.toMatchObject({ code: "FORBIDDEN", data: { keyAdminGrant: false } });
    }
  });

  it("denies a session user without the role", async () => {
    await expect(
      call(adminRoute, undefined, { context: { userId: "u1", user: { role: "member" } } }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      data: { requiredRoles: ["admin"], currentRole: "member" },
    });
  });

  it("requires an authenticated principal", async () => {
    await expect(call(adminRoute, undefined, { context: {} })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });
});

describe("requirePermission", () => {
  const builder = os.$context<AuthContextShape>();
  const { requirePermission } = createAuthMiddleware(builder);

  const orgRoute = builder.use(requirePermission("proposal", "create")).handler(() => "ok");

  const orgContext = {
    userId: "requester",
    user: {},
    permissions: { proposal: ["create"], team: ["read"] },
    organization: {
      activeOrganizationId: "org-1",
      teams: [
        { id: "team-1", permissions: { team: ["update"] } },
        { id: "team-2", permissions: { team: [] } },
      ],
    },
  };

  it("allows org-scoped actions the effective permissions grant", async () => {
    await expect(call(orgRoute, undefined, { context: orgContext })).resolves.toBe("ok");
  });

  const teamRoute = builder
    .input(z.object({ teamId: z.string() }))
    .use(
      requirePermission("team", "update", {
        scope: "team",
        teamId: (input: { teamId?: string } | undefined) => input?.teamId,
      }),
    )
    .handler(() => "ok");

  it("allows team-scoped actions via the caller's team grants", async () => {
    await expect(call(teamRoute, { teamId: "team-1" }, { context: orgContext })).resolves.toBe(
      "ok",
    );
  });

  it("denies team-scoped actions when the team is not the caller's or lacks the grant", async () => {
    await expect(
      call(teamRoute, { teamId: "team-2" }, { context: orgContext }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      call(teamRoute, { teamId: "other-team" }, { context: orgContext }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("denies org-scoped actions with the missing grant in the data payload", async () => {
    await expect(
      call(orgRoute, undefined, {
        context: { ...orgContext, permissions: { proposal: ["read"] } },
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      data: { requiredPermissions: ["proposal:create"] },
    });
    await expect(call(orgRoute, undefined, { context: {} })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("pass-through middleware keeps the caller context intact", () => {
  type ChildContext = AuthContextShape & { "effect/context": { fiber: number } };
  const builder = os.$context<ChildContext>();
  const { requireAuth, requireAuthOrApiKey, requirePermission } =
    createAuthMiddleware<ChildContext>(builder);

  const authOrApiKeyRoute = builder
    .use(requireAuthOrApiKey)
    .handler(({ context }) => context["effect/context"].fiber);

  const permissionRoute = builder.use(requirePermission("thing", "read")).handler(() => "ok");

  const narrowedThenPassThroughRoute = builder
    .use(requireAuth)
    .use(requireAuthOrApiKey)
    .handler(({ context }) => context["effect/context"].fiber);

  const childContext: ChildContext = {
    userId: "requester",
    user: { role: "member" },
    "effect/context": { fiber: 7 },
  };

  it("passes the route context through unchanged from auth-or-api-key", async () => {
    await expect(call(authOrApiKeyRoute, undefined, { context: childContext })).resolves.toBe(7);
  });

  it("composes pass-through after narrowed middlewares without dropping context keys", async () => {
    await expect(
      call(narrowedThenPassThroughRoute, undefined, { context: childContext }),
    ).resolves.toBe(7);
  });

  it("still enforces the permission guard itself", async () => {
    const authedPermissionContext: ChildContext = { ...childContext };
    await expect(
      call(permissionRoute, undefined, { context: authedPermissionContext }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      data: { requiredPermissions: ["thing:read"] },
    });
  });
});
