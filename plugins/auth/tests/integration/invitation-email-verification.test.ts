import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../../src/db/schema";
import { createTestOrg, createTestServices, createTestUser } from "../helpers";

let services: Awaited<ReturnType<typeof createTestServices>>;
let relaxed: Awaited<ReturnType<typeof createTestServices>>;

beforeAll(async () => {
  services = await createTestServices();
  relaxed = await createTestServices({ requireEmailVerificationOnInvitation: false });
}, 60000);

afterAll(async () => {
  await services.driver.close();
  await relaxed.driver.close();
}, 60000);

const unverify = (db: typeof services.services.db, userId: string) =>
  db.update(schema.user).set({ emailVerified: false }).where(eq(schema.user.id, userId));

describe("requireEmailVerificationOnInvitation", () => {
  it("blocks accept for an unverified recipient by default", async () => {
    const owner = await createTestUser(services.services);
    const recipient = await createTestUser(services.services);
    await unverify(services.services.db, recipient.userId);
    const org = await createTestOrg(services.services, owner.userId);

    const invitation = await services.services.auth.api.createInvitation({
      headers: owner.headers,
      body: { organizationId: org.id, email: recipient.email, role: "member" },
    });

    let caught: { body?: { code?: string } } | undefined;
    try {
      await services.services.auth.api.acceptInvitation({
        headers: recipient.headers,
        body: { invitationId: invitation.id },
      });
    } catch (error) {
      caught = error as { body?: { code?: string } };
    }
    expect(caught?.body?.code).toBe(
      "EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION",
    );
  });

  it("configuring the variable off lets an unverified recipient accept", async () => {
    const owner = await createTestUser(relaxed.services);
    const recipient = await createTestUser(relaxed.services);
    await unverify(relaxed.services.db, recipient.userId);
    const org = await createTestOrg(relaxed.services, owner.userId);

    const invitation = await relaxed.services.auth.api.createInvitation({
      headers: owner.headers,
      body: { organizationId: org.id, email: recipient.email, role: "member" },
    });

    await relaxed.services.auth.api.acceptInvitation({
      headers: recipient.headers,
      body: { invitationId: invitation.id },
    });

    const member = await relaxed.services.db.query.member.findFirst({
      where: and(
        eq(schema.member.organizationId, org.id),
        eq(schema.member.userId, recipient.userId),
      ),
    });
    expect(member?.role).toBe("member");
  });
});
