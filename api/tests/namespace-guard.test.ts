import { describe, expect, it, vi } from "vitest";
import { getPluginClient } from "./setup";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

/**
 * The secrets trust model (ADR 0061 / #1120): the namespace is the unit of
 * ownership. A signed-in caller manages the running runtime's own namespace;
 * an API key manages exactly the namespace its mint-time metadata scoped it
 * to. Anything else — another user's session, a deny-all or foreign-scoped
 * key — is refused.
 */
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
