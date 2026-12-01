import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../../src/db/schema";
import {
  addTestMember,
  createTestHandlers,
  createTestOrg,
  createTestServices,
  createTestUser,
} from "../helpers";

let services: Awaited<ReturnType<typeof createTestServices>>;

beforeAll(async () => {
  services = await createTestServices();
}, 30000);

afterAll(async () => {
  await services.driver.close();
}, 30000);

describe("organization handlers", () => {
  describe("listOrganizations", () => {
    it("returns organizations for user", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId, { name: "Team Org" });

      const handlers = createTestHandlers(services.services);
      const result = (await handlers.organizations.listOrganizations({
        context: { reqHeaders: user.reqHeaders },
      })) as Array<{ id: string; name: string; slug: string }>;

      const orgIds = result.map((o) => o.id);
      expect(orgIds).toContain(user.personalOrgId);
      expect(orgIds).toContain(org.id);
    });

    it("includes the caller's role and memberId per organization", async () => {
      const user = await createTestUser(services.services);
      await createTestOrg(services.services, user.userId, { name: "Role Org" });

      const handlers = createTestHandlers(services.services);
      const result = (await handlers.organizations.listOrganizations({
        context: { reqHeaders: user.reqHeaders },
      })) as Array<{
        id: string;
        name: string;
        role: string | null;
        memberId: string | null;
      }>;

      const personalOrg = result.find((o) => o.id === user.personalOrgId);
      expect(personalOrg?.role).toBe("owner");
      expect(personalOrg?.memberId).toBe(user.personalMemberId);

      const created = result.find((o) => o.name === "Role Org");
      expect(created?.role).toBe("owner");
      expect(created?.memberId).toBeTruthy();
    });
  });

  describe("getPublicOrganization", () => {
    it("returns public identity fields by id without a session", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId, {
        name: "Public Org",
        slug: "public-org",
      });

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.getPublicOrganization({
        input: { organizationId: org.id },
      });

      expect(result).toEqual({
        id: org.id,
        name: "Public Org",
        slug: "public-org",
        logo: null,
      });
      expect(Object.keys(result!).sort()).toEqual(["id", "logo", "name", "slug"]);
    });

    it("resolves by slug without a session", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId, { slug: "by-slug-org" });

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.getPublicOrganization({
        input: { organizationSlug: "by-slug-org" },
      });

      expect(result?.id).toBe(org.id);
      expect(result?.slug).toBe("by-slug-org");
    });

    it("returns null for unknown ids and slugs, and rejects empty input", async () => {
      const handlers = createTestHandlers(services.services);

      expect(
        await handlers.organizations.getPublicOrganization({
          input: { organizationId: "nonexistent" },
        }),
      ).toBeNull();
      expect(
        await handlers.organizations.getPublicOrganization({
          input: { organizationSlug: "no-such-slug" },
        }),
      ).toBeNull();
      await expect(handlers.organizations.getPublicOrganization({ input: {} })).rejects.toThrow(
        "Input validation failed",
      );
    });

    it("hides non-active organizations", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId, { slug: "pending-org" });
      await services.services.db
        .update(schema.organization)
        .set({ status: "pending" })
        .where(eq(schema.organization.id, org.id));

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.getPublicOrganization({
        input: { organizationId: org.id },
      });

      expect(result).toBeNull();
    });
  });

  describe("getFullOrganization", () => {
    it("returns org with members, invitations, teams for member", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId, { name: "Get Org" });

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.getFullOrganization({
        input: { organizationId: org.id },
        context: { reqHeaders: user.reqHeaders },
      });

      expect(result!.id).toBe(org.id);
      expect(result!.name).toBe("Get Org");
      expect(result!.members).toBeDefined();
      expect(result!.invitations).toBeDefined();
    });

    it("returns null for non-existent org", async () => {
      const user = await createTestUser(services.services);
      const handlers = createTestHandlers(services.services);

      const result = await handlers.organizations.getFullOrganization({
        input: { organizationId: "nonexistent" },
        context: { reqHeaders: user.reqHeaders },
      });

      expect(result).toBeNull();
    });

    it("propagates infrastructure failures instead of returning null", async () => {
      const user = await createTestUser(services.services);
      const handlers = createTestHandlers(services.services);
      const spy = vi
        .spyOn(services.services.auth.api, "getFullOrganization")
        .mockRejectedValueOnce(
          Object.assign(new Error("Database unavailable"), { statusCode: 500 }),
        );

      try {
        await expect(
          handlers.organizations.getFullOrganization({
            input: { organizationId: "nonexistent" },
            context: { reqHeaders: user.reqHeaders },
          }),
        ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe("getOrganizationForAdmin", () => {
    it("returns an organization the platform admin does not belong to", async () => {
      const owner = await createTestUser(services.services);
      const admin = await createTestUser(services.services, {
        email: `platform-admin-${crypto.randomUUID()}@example.com`,
      });
      const organization = await createTestOrg(services.services, owner.userId, {
        slug: `tenant-org-${crypto.randomUUID().slice(0, 8)}`,
      });
      await services.services.db
        .update(schema.user)
        .set({ role: "admin" })
        .where(eq(schema.user.id, admin.userId));
      const handlers = createTestHandlers(services.services);

      const result = await handlers.organizations.getOrganizationForAdmin({
        input: { organizationId: organization.id },
        context: { reqHeaders: admin.reqHeaders },
      });

      expect(result).toMatchObject({
        id: organization.id,
        slug: organization.slug,
      });
    });

    it("rejects a non-admin lookup", async () => {
      const owner = await createTestUser(services.services);
      const otherUser = await createTestUser(services.services);
      const organization = await createTestOrg(services.services, owner.userId);
      const handlers = createTestHandlers(services.services);

      await expect(
        handlers.organizations.getOrganizationForAdmin({
          input: { organizationId: organization.id },
          context: { reqHeaders: otherUser.reqHeaders },
        }),
      ).rejects.toThrow("Requires role: admin");
    });
  });

  describe("createOrganization", () => {
    it("creates a new organization", async () => {
      const user = await createTestUser(services.services);
      const handlers = createTestHandlers(services.services);

      const result = await handlers.organizations.createOrganization({
        input: { name: "New Org", slug: `new-${crypto.randomUUID().slice(0, 8)}` },
        context: { reqHeaders: user.reqHeaders },
      });

      expect(result.id).toBeDefined();
      expect(result.name).toBe("New Org");
    });
  });

  describe("setActiveOrganization", () => {
    it("sets active organization", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId, { name: "Active Org" });

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.setActiveOrganization({
        input: { organizationId: org.id },
        context: { reqHeaders: user.reqHeaders },
      });

      expect(result.success).toBe(true);
    });
  });

  describe("updateOrganization", () => {
    it("updates org as owner", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId, { name: "Update Org" });

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.updateOrganization({
        input: { data: { name: "Updated Name" }, organizationId: org.id },
        context: { reqHeaders: user.reqHeaders },
      });

      expect(result.name).toBe("Updated Name");
    });

    it("updates org as admin", async () => {
      const owner = await createTestUser(services.services);
      const admin = await createTestUser(services.services, {
        email: `admin-${crypto.randomUUID()}@example.com`,
      });
      const org = await createTestOrg(services.services, owner.userId);
      await addTestMember(services.services, org.id, admin.userId, "admin");

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.updateOrganization({
        input: { data: { name: "Admin Updated" }, organizationId: org.id },
        context: { reqHeaders: admin.reqHeaders },
      });

      expect(result.name).toBe("Admin Updated");
    });
  });

  describe("leaveOrganization", () => {
    it("throws when leaving personal org", async () => {
      const user = await createTestUser(services.services);
      const handlers = createTestHandlers(services.services);

      await expect(
        handlers.organizations.leaveOrganization({
          input: { organizationId: user.personalOrgId },
          context: { reqHeaders: user.reqHeaders },
        }),
      ).rejects.toThrow();
    });

    it("allows owner to leave when other owners exist", async () => {
      const owner1 = await createTestUser(services.services);
      const owner2 = await createTestUser(services.services, {
        email: `o2-${crypto.randomUUID()}@example.com`,
      });
      const org = await createTestOrg(services.services, owner1.userId);
      await addTestMember(services.services, org.id, owner2.userId, "owner");

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.leaveOrganization({
        input: { organizationId: org.id },
        context: { reqHeaders: owner1.reqHeaders },
      });

      expect(result.success).toBe(true);
    });

    it("allows member to leave", async () => {
      const owner = await createTestUser(services.services);
      const member = await createTestUser(services.services, {
        email: `mem-${crypto.randomUUID()}@example.com`,
      });
      const org = await createTestOrg(services.services, owner.userId);
      await addTestMember(services.services, org.id, member.userId, "member");

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.leaveOrganization({
        input: { organizationId: org.id },
        context: { reqHeaders: member.reqHeaders },
      });

      expect(result.success).toBe(true);
    });
  });

  describe("deleteOrganization", () => {
    it("throws when non-owner tries to delete", async () => {
      const owner = await createTestUser(services.services);
      const member = await createTestUser(services.services, {
        email: `del-${crypto.randomUUID()}@example.com`,
      });
      const org = await createTestOrg(services.services, owner.userId);
      await addTestMember(services.services, org.id, member.userId, "member");

      const handlers = createTestHandlers(services.services);
      await expect(
        handlers.organizations.deleteOrganization({
          input: { organizationId: org.id },
          context: { reqHeaders: member.reqHeaders },
        }),
      ).rejects.toThrow();
    });

    it("deletes org as owner", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId, { name: "Delete Me" });

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.deleteOrganization({
        input: { organizationId: org.id },
        context: { reqHeaders: user.reqHeaders },
      });

      expect(result.success).toBe(true);
    });
  });

  describe("checkSlug", () => {
    it("returns true for available slug", async () => {
      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.checkSlug({
        input: { slug: `available-${crypto.randomUUID().slice(0, 8)}` },
      });
      expect(result.status).toBe(true);
    });

    it("returns false for taken slug", async () => {
      const user = await createTestUser(services.services);
      await createTestOrg(services.services, user.userId, { slug: "taken-slug" });

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.checkSlug({
        input: { slug: "taken-slug" },
      });
      expect(result.status).toBe(false);
    });
  });

  describe("hasPermission", () => {
    it("returns success for owner", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId);

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.hasPermission({
        input: { organizationId: org.id, permissions: { organization: ["update"] } },
        context: { reqHeaders: user.reqHeaders },
      });

      expect(result.success).toBe(true);
    });
  });

  describe("dao linking", () => {
    it("links and gets dao account", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId);

      const handlers = createTestHandlers(services.services);

      const linkResult = await handlers.organizations.linkDao({
        input: { organizationId: org.id, daoAccountId: "dao.near", daoNetwork: "mainnet" },
        context: { reqHeaders: user.reqHeaders },
      });
      expect(linkResult.success).toBe(true);

      const daoResult = await handlers.organizations.getDao({
        input: { organizationId: org.id },
        context: { reqHeaders: user.reqHeaders },
      });
      expect(daoResult.daoAccountId).toBe("dao.near");
      expect(daoResult.daoNetwork).toBe("mainnet");
    });

    it("unlinks dao account", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId);

      const handlers = createTestHandlers(services.services);

      const linkResult = await handlers.organizations.linkDao({
        input: { organizationId: org.id, daoAccountId: "other.near", daoNetwork: "testnet" },
        context: { reqHeaders: user.reqHeaders },
      });
      expect(linkResult.success).toBe(true);

      const unlinkResult = await handlers.organizations.unlinkDao({
        input: { organizationId: org.id },
        context: { reqHeaders: user.reqHeaders },
      });
      expect(unlinkResult.success).toBe(true);

      const afterResult = await handlers.organizations.getDao({
        input: { organizationId: org.id },
        context: { reqHeaders: user.reqHeaders },
      });
      expect(afterResult.daoAccountId).toBeNull();
    });

    it("returns null dao for org without dao", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId);

      const handlers = createTestHandlers(services.services);
      const result = await handlers.organizations.getDao({
        input: { organizationId: org.id },
        context: { reqHeaders: user.reqHeaders },
      });
      expect(result.daoAccountId).toBeNull();
    });
  });

  describe("getOrganization", () => {
    it("returns lightweight org info by slug and null for unknown", async () => {
      const user = await createTestUser(services.services);
      const org = await createTestOrg(services.services, user.userId, {
        name: "Slug Org",
        slug: `slug-org-${crypto.randomUUID().slice(0, 8)}`,
      });
      const handlers = createTestHandlers(services.services);

      const found = await handlers.organizations.getOrganization({
        input: { organizationSlug: org.slug },
        context: { reqHeaders: user.reqHeaders },
      });
      expect(found?.id).toBe(org.id);
      expect(found?.slug).toBe(org.slug);

      const missing = await handlers.organizations.getOrganization({
        input: { organizationSlug: `nope-${crypto.randomUUID().slice(0, 8)}` },
        context: { reqHeaders: user.reqHeaders },
      });
      expect(missing).toBeNull();
    });
  });

  describe("createOrganization activate semantics", () => {
    it("defaults to switching the active organization; activate:false keeps it", async () => {
      const user = await createTestUser(services.services);
      const first = await createTestOrg(services.services, user.userId, {
        slug: `act-a-${crypto.randomUUID().slice(0, 8)}`,
      });
      const handlers = createTestHandlers(services.services);

      await handlers.organizations.setActiveOrganization({
        input: { organizationId: first.id },
        context: { reqHeaders: user.reqHeaders },
      });

      await handlers.organizations.createOrganization({
        input: {
          name: "Side Org",
          slug: `act-b-${crypto.randomUUID().slice(0, 8)}`,
          activate: false,
        },
        context: { reqHeaders: user.reqHeaders },
      });

      const sessionAfterKeep = await services.services.db.query.session.findFirst({
        where: eq(schema.session.userId, user.userId),
        orderBy: (s) => desc(s.createdAt),
      });
      expect(sessionAfterKeep?.activeOrganizationId).toBe(first.id);

      const switched = await handlers.organizations.createOrganization({
        input: {
          name: "Main Org",
          slug: `act-c-${crypto.randomUUID().slice(0, 8)}`,
        },
        context: { reqHeaders: user.reqHeaders },
      });

      const sessionAfterSwitch = await services.services.db.query.session.findFirst({
        where: eq(schema.session.userId, user.userId),
        orderBy: (s) => desc(s.createdAt),
      });
      expect(sessionAfterSwitch?.activeOrganizationId).toBe(switched.id);
    });
  });
});
