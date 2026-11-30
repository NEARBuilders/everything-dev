import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureBootstrapAdmin } from "../../src/bootstrap-admin";
import * as schema from "../../src/db/schema";
import { createTestServices } from "../helpers";

let services: Awaited<ReturnType<typeof createTestServices>>;

beforeAll(async () => {
  services = await createTestServices();
}, 30000);

afterAll(async () => {
  await services.driver.close();
}, 30000);

describe("ensureBootstrapAdmin", () => {
  it("inserts the admin user and a key that declares the platform-admin grant", async () => {
    const secret = "bootstrap-test-secret-for-the-declared-grant-row";
    const run = () => Effect.runPromise(ensureBootstrapAdmin({ db: services.services.db, secret }));
    await expect(run()).resolves.toBeUndefined();

    const keyRow = await services.services.db.query.apikey.findFirst({
      where: eq(schema.apikey.name, "bootstrap admin"),
    });
    expect(keyRow?.configId).toBe("user-keys");
    expect(JSON.parse(keyRow?.permissions ?? "{}")).toEqual({ platform: ["admin"] });

    const userRow = await services.services.db.query.user.findFirst({
      where: eq(schema.user.email, "bootstrap-admin@regression.internal"),
    });
    expect(userRow?.role).toBe("admin");

    await expect(run()).resolves.toBeUndefined();
    const rows = await services.services.db.query.apikey.findMany({
      where: eq(schema.apikey.name, "bootstrap admin"),
    });
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.permissions ?? "{}")).toEqual({ platform: ["admin"] });
  });
});
