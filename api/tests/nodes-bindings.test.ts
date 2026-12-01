import { beforeEach, describe, expect, it } from "vitest";
import { authedContext, getPluginClient } from "./setup";

const nodeInput = {
  hostname: "app.acme.zone.example",
  zone: "acme.zone.example",
  tenantAccountId: "acme.near",
  gateway: "acme.zone.example",
  hostMode: "silo" as const,
  siloApp: "bos-silo-acme-abc123",
  siloUrl: "https://bos-silo-acme-abc123.fly.dev",
};

async function clearNode(hostname: string) {
  const client = await getPluginClient(authedContext("operator-1"));
  await client.nodes.remove({ hostname }).catch(() => undefined);
}

describe("node bindings", () => {
  beforeEach(async () => {
    await clearNode(nodeInput.hostname);
  });

  it("refuses unauthenticated binding creation", async () => {
    const client = await getPluginClient();
    await expect(client.nodes.create(nodeInput)).rejects.toThrow(/Authentication required/);
  });

  it("creates a binding and serves it on the tenants route as a bare array", async () => {
    const client = await getPluginClient(authedContext("operator-1"));
    const created = await client.nodes.create(nodeInput);
    expect(created).toMatchObject({
      hostname: nodeInput.hostname,
      accountId: nodeInput.tenantAccountId,
      hostMode: "silo",
      siloApp: nodeInput.siloApp,
      status: "active",
    });

    const bindings = await client.tenants.bindings();
    const row = bindings.find((binding) => binding.hostname === nodeInput.hostname);
    expect(row).toMatchObject({
      hostMode: "silo",
      accountId: nodeInput.tenantAccountId,
      siloUrl: nodeInput.siloUrl,
    });
  });

  it("refuses a duplicate hostname binding", async () => {
    const client = await getPluginClient(authedContext("operator-1"));
    await client.nodes.create(nodeInput);
    await expect(client.nodes.create(nodeInput)).rejects.toThrow(/already exists/);
  });

  it("removes a binding", async () => {
    const client = await getPluginClient(authedContext("operator-1"));
    await client.nodes.create(nodeInput);
    const removed = await client.nodes.remove({ hostname: nodeInput.hostname });
    expect(removed.removed).toBe(true);

    const bindings = await client.tenants.bindings();
    expect(bindings.find((binding) => binding.hostname === nodeInput.hostname)).toBeUndefined();
  });
});
