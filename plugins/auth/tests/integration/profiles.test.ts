import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../../src/db/schema";
import { createTestHandlers, createTestServices, createTestUser } from "../helpers";

let services: Awaited<ReturnType<typeof createTestServices>>;

beforeAll(async () => {
  services = await createTestServices();
}, 30000);

afterAll(async () => {
  await services.driver.close();
}, 30000);

async function linkNearAccount(accountId: string, userId: string) {
  await services.services.db
    .insert(schema.nearAccount)
    .values({
      id: crypto.randomUUID(),
      userId,
      accountId,
      network: "mainnet",
      publicKey: `pk-${crypto.randomUUID()}`,
      isPrimary: true,
      createdAt: new Date(),
    })
    .onConflictDoNothing();
}

describe("getPublicProfile handler", () => {
  it("returns the public identity fields for a linked account without a session", async () => {
    const user = await createTestUser(services.services);
    await linkNearAccount("public-profile.near", user.userId);
    const spy = vi.spyOn(services.services.auth.api, "getSiwnProfile").mockResolvedValue({
      name: "Public Profile",
      description: "A builder",
      image: { url: "https://images.test/avatar.png" },
      backgroundImage: undefined,
      linktree: undefined,
    } as never);

    try {
      const handlers = createTestHandlers(services.services);
      const result = await handlers.profiles.getPublicProfile({
        input: { accountId: "public-profile.near" },
      });

      expect(result).toEqual({
        accountId: "public-profile.near",
        name: "Public Profile",
        image: "https://images.test/avatar.png",
        description: "A builder",
      });
      expect(Object.keys(result!).sort()).toEqual(["accountId", "description", "image", "name"]);
    } finally {
      spy.mockRestore();
    }
  });

  it("returns null for an account that never linked", async () => {
    const handlers = createTestHandlers(services.services);
    const result = await handlers.profiles.getPublicProfile({
      input: { accountId: "never-linked.near" },
    });

    expect(result).toBeNull();
  });

  it("degrades the social fetch to a bare account instead of failing", async () => {
    const user = await createTestUser(services.services);
    await linkNearAccount("degraded-profile.near", user.userId);
    const spy = vi
      .spyOn(services.services.auth.api, "getSiwnProfile")
      .mockRejectedValue(Object.assign(new Error("Social index unavailable"), { statusCode: 503 }));

    try {
      const handlers = createTestHandlers(services.services);
      const result = await handlers.profiles.getPublicProfile({
        input: { accountId: "degraded-profile.near" },
      });

      expect(result).toEqual({
        accountId: "degraded-profile.near",
        name: null,
        image: null,
        description: null,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("does not leak member lists or email fields", async () => {
    const user = await createTestUser(services.services);
    await linkNearAccount("leak-check.near", user.userId);
    const spy = vi.spyOn(services.services.auth.api, "getSiwnProfile").mockResolvedValue({
      name: "Leak Check",
      description: null,
      image: null,
      backgroundImage: null,
      linktree: { twitter: "leakcheck" },
    } as never);

    try {
      const handlers = createTestHandlers(services.services);
      const result = await handlers.profiles.getPublicProfile({
        input: { accountId: "leak-check.near" },
      });

      expect(Object.keys(result!).sort()).toEqual(["accountId", "description", "image", "name"]);
      expect(JSON.stringify(result)).not.toContain("leakcheck");
      expect(JSON.stringify(result)).not.toContain(user.email);
    } finally {
      spy.mockRestore();
    }
  });
});
