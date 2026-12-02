import { describe, expect, it, vi } from "vitest";
import { authedContext, daoContext, getPluginClient } from "./setup";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const OWN = { account: "vault-test.near", gateway: "vault-test.dev" };
const BYO = "ejlbraem.com";

const txtRecords: Record<string, string[][]> = {};

vi.mock("node:dns/promises", () => ({
  resolveTxt: async (name: string) => {
    if (txtRecords[name]) return txtRecords[name];
    const error = new Error("ENODATA") as Error & { code: string };
    error.code = "ENODATA";
    throw error;
  },
}));

describe("byo domain verification", () => {
  it("auto-activates a hostname under the runtime's own zone", async () => {
    const client = await getPluginClient(authedContext("operator-1"));
    const created = await client.nodes.create({
      zone: "vault-test.dev",
      gateway: "vault-test.dev",
      tenantAccountId: "auto.near",
    });
    expect(created.hostname).toBe("auto.vault-test.dev");
    expect(created.status).toBe("active");
    expect(created.verificationToken).toBeNull();
  });

  it("a hostname outside the zone starts pending with a verification token", async () => {
    const client = await getPluginClient(authedContext("operator-1"));
    const created = await client.nodes.create({
      zone: "vault-test.dev",
      gateway: "vault-test.dev",
      tenantAccountId: "efiz.near",
      hostname: BYO,
    });
    expect(created.status).toBe("pending");
    expect(created.verificationToken).toMatch(/^[a-z0-9_-]+$/i);
  });

  it("a wrong or missing TXT record stays pending; the right one flips active", async () => {
    const client = await getPluginClient(authedContext("operator-1"));
    const hostname = `verify.${BYO}`;
    const txtName = `_bos-verify.${hostname}`;
    const created = await client.nodes.create({
      zone: "vault-test.dev",
      gateway: "vault-test.dev",
      tenantAccountId: "efiz.near",
      hostname,
    });
    const token = created.verificationToken as string;

    delete txtRecords[txtName];
    const noData = await client.nodes.verify({ hostname });
    expect(noData.status).toBe("pending");

    txtRecords[txtName] = [["totally-wrong-token"]];
    const wrong = await client.nodes.verify({ hostname });
    expect(wrong.status).toBe("pending");
    expect(wrong.message).toMatch(/does not carry the token/i);

    txtRecords[txtName] = [[token]];
    const verified = await client.nodes.verify({ hostname });
    expect(verified.status).toBe("verified");
  });

  it("the stages deploy refuses an unverified external domain and accepts a verified one", async () => {
    const client = await getPluginClient(authedContext("operator-1"));
    await expect(
      client.hosting.stages.deploy({
        stage: `byo-refused-${process.pid}`,
        account: OWN.account,
        gateway: OWN.gateway,
        image: "bos-regression-ssr:d5aa8b44",
        domain: "never-verified.example",
      }),
    ).rejects.toThrow(/not verified/i);

    const hostname = `deploy.${BYO}`;
    const created = await client.nodes.create({
      zone: "vault-test.dev",
      gateway: "vault-test.dev",
      tenantAccountId: "efiz.near",
      hostname,
    });
    txtRecords[`_bos-verify.${hostname}`] = [[created.verificationToken as string]];
    await client.nodes.verify({ hostname });

    await expect(
      client.hosting.stages.deploy({
        stage: `byo-accepted-${process.pid}`,
        account: OWN.account,
        gateway: OWN.gateway,
        domain: hostname,
      }),
    ).rejects.toThrow(/No image pin/i);
  });

  it("a linked tenant maps, proves, and unmaps their own domain self-served", async () => {
    const client = await getPluginClient(daoContext("tenant-user", "org-1", "efiz.near"));

    const created = await client.nodes.create({
      zone: OWN.gateway,
      gateway: OWN.gateway,
      tenantAccountId: "efiz.near",
      hostname: `self.${BYO}`,
    });
    expect(created.status).toBe("pending");
    const token = created.verificationToken as string;

    const mine = await client.nodes.list({ tenantAccountId: "efiz.near" });
    expect(mine.nodes.some((row) => row.hostname === `self.${BYO}`)).toBe(true);

    const verified = await client.nodes.verify({ hostname: `self.${BYO}` });
    expect(verified.status).toBe("pending");
    txtRecords[`_bos-verify.self.${BYO}`] = [[token]];
    const proven = await client.nodes.verify({ hostname: `self.${BYO}` });
    expect(proven.status).toBe("verified");

    const removed = await client.nodes.remove({ hostname: `self.${BYO}` });
    expect(removed.removed).toBe(true);
  });
});
