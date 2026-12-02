import { describe, expect, it, vi } from "vitest";
import { getPluginClient } from "./setup";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const OWN = { account: "vault-test.near", gateway: "vault-test.dev" };
const FOREIGN = { account: "someone-else.near", gateway: "someone-else.dev" };

const scopedKeyContext = (
  namespace: { account: string; gateway: string },
  permissions?: Record<string, string[]>,
) => ({
  userId: "key-caller",
  user: { id: "key-caller", email: "key@example.com", name: "Key Caller" },
  apiKey: {
    id: "key-1",
    name: "test key",
    permissions: permissions ?? {},
    metadata: JSON.stringify(namespace),
  },
});

describe("secrets namespace ownership (#1120)", () => {
  it("a second user's session cannot set, list, or remove another namespace's secrets", async () => {
    const client = await getPluginClient({
      userId: "intruder-1",
      user: { id: "intruder-1", email: "intruder@example.com", name: "Intruder" },
    });
    await expect(
      client.secrets.set({ ...FOREIGN, name: "AI_API_KEY", value: "v" }),
    ).rejects.toThrow(/own namespace/i);
    await expect(client.secrets.list({ ...FOREIGN })).rejects.toThrow(/own namespace/i);
    await expect(client.secrets.remove({ ...FOREIGN, name: "AI_API_KEY" })).rejects.toThrow(
      /own namespace/i,
    );
  });

  it("a deny-all API key cannot touch a namespace it is not scoped to", async () => {
    const client = await getPluginClient(scopedKeyContext(OWN));
    await expect(
      client.secrets.set({ ...FOREIGN, name: "AI_API_KEY", value: "v" }),
    ).rejects.toThrow(/not scoped to this namespace/i);
    await expect(client.secrets.list({ ...FOREIGN })).rejects.toThrow(/not scoped/);
    await expect(client.secrets.remove({ ...FOREIGN, name: "AI_API_KEY" })).rejects.toThrow(
      /not scoped/,
    );
  });

  it("an API key without scope metadata is refused everywhere", async () => {
    const client = await getPluginClient({
      userId: "scopeless-key",
      user: null,
      apiKey: { id: "k", name: "k", permissions: {}, metadata: null },
    });
    await expect(client.secrets.set({ ...OWN, name: "AI_API_KEY", value: "v" })).rejects.toThrow(
      /missing namespace scope metadata/i,
    );
  });

  it("an API key scoped to the namespace manages it", async () => {
    const client = await getPluginClient(scopedKeyContext(OWN));
    const stored = await client.secrets.set({ ...OWN, name: "KEYED_SECRET", value: "v" });
    expect(stored.name).toBe("KEYED_SECRET");
    const list = await client.secrets.list({ ...OWN });
    expect(list.secrets?.find((entry) => entry.name === "KEYED_SECRET")).toEqual({
      name: "KEYED_SECRET",
      state: "set",
    });
  });
});

describe("linked-account self-service (ADR 0062)", () => {
  const linkedSession = {
    userId: "efiz-user",
    user: { id: "efiz-user", email: "efiz@example.com", name: "Efiz" },
    near: {
      primaryAccountId: "efiz.near",
      linkedAccounts: [
        { accountId: "efiz.near", network: "mainnet", publicKey: "k", isPrimary: true },
      ],
    },
  };

  it("a session may manage the namespace of a linked NEAR account", async () => {
    const client = await getPluginClient(linkedSession);
    const stored = await client.secrets.set({
      account: "efiz.near",
      gateway: "efiz.everything.dev",
      name: "AI_API_KEY",
      value: "tenant-secret",
    });
    expect(stored.name).toBe("AI_API_KEY");

    const created = await client.nodes.create({
      zone: "vault-test.dev",
      gateway: "efiz.vault-test.dev",
      tenantAccountId: "efiz.near",
      tenancy: "dedicated",
    });
    expect(created.hostname).toBe("efiz.vault-test.dev");
    expect(created.status).toBe("active");
  });

  it("a linked session still cannot manage someone else's namespace", async () => {
    const client = await getPluginClient(linkedSession);
    await expect(
      client.secrets.set({
        account: "someone-else.near",
        gateway: "someone-else.dev",
        name: "AI_API_KEY",
        value: "v",
      }),
    ).rejects.toThrow(/not yours/i);
  });
});

describe("stages namespace ownership (#1120)", () => {
  it("a second user's session cannot deploy or destroy another namespace's stages", async () => {
    const client = await getPluginClient({
      userId: "intruder-1",
      user: { id: "intruder-1", email: "intruder@example.com", name: "Intruder" },
    });
    await expect(client.hosting.stages.deploy({ stage: "hijack", ...FOREIGN })).rejects.toThrow(
      /own namespace/i,
    );
    await expect(client.hosting.rollback({ ...FOREIGN, blockHeight: 1 })).rejects.toThrow(
      /own namespace/i,
    );
  });

  it("a foreign-scoped API key cannot deploy another namespace's stages", async () => {
    const client = await getPluginClient(scopedKeyContext(OWN));
    await expect(client.hosting.stages.deploy({ stage: "hijack", ...FOREIGN })).rejects.toThrow(
      /not scoped to this namespace/i,
    );
  });
});

describe("custody-account self-service (#1251)", () => {
  const CUSTODY = { account: "custody-wallet.testnet", gateway: "custody-wallet.dev" };
  const custodySession = {
    userId: "custody-user",
    user: { id: "custody-user", email: "custody@example.com", name: "Custody" },
    near: {
      primaryAccountId: null,
      linkedAccounts: [],
      custodyAccounts: [CUSTODY.account],
    },
  };

  it("a session passes the namespace guard for its custody wallet's namespace", async () => {
    const client = await getPluginClient(custodySession);
    await expect(
      client.hosting.stages.deploy({
        stage: `custody-guard-${process.pid}`,
        ...CUSTODY,
      }),
    ).rejects.toThrow(/No image pin/i);
  });

  it("a custody session still cannot deploy someone else's namespace", async () => {
    const client = await getPluginClient(custodySession);
    await expect(client.hosting.stages.deploy({ stage: "hijack", ...FOREIGN })).rejects.toThrow(
      /own namespace/i,
    );
    await expect(
      client.secrets.set({ ...FOREIGN, name: "AI_API_KEY", value: "v" }),
    ).rejects.toThrow(/own namespace/i);
  });

  it("a custody session maps a domain under the custody identity and removes it", async () => {
    const client = await getPluginClient(custodySession);
    const created = await client.nodes.create({
      zone: OWN.gateway,
      gateway: OWN.gateway,
      tenantAccountId: CUSTODY.account,
      tenancy: "dedicated",
    });
    expect(created.hostname).toBe("custody-wallet.vault-test.dev");
    expect(created.status).toBe("active");

    const removed = await client.nodes.remove({ hostname: created.hostname });
    expect(removed.removed).toBe(true);
  });

  it("a custody session cannot map a domain for a foreign account", async () => {
    const client = await getPluginClient(custodySession);
    await expect(
      client.nodes.create({
        zone: "someone-else.dev",
        gateway: "someone-else.dev",
        tenantAccountId: "someone-else.near",
        tenancy: "dedicated",
      }),
    ).rejects.toThrow(/requires it to be this runtime's own zone/i);
  });
});
