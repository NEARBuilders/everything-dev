import { describe, expect, it, vi } from "vitest";
import type { PluginServices } from "../../src/service-types";
import { createTestServices, createTestUser, type TestUser } from "../helpers";

const { registerMock, getBalanceMock } = vi.hoisted(() => ({
  registerMock: vi.fn(),
  getBalanceMock: vi.fn(),
}));

vi.mock("@outlayer/sdk", () => {
  class MockOutlayerError extends Error {
    code = "mock_error";
  }
  return {
    OutlayerClient: class {
      getBalance = getBalanceMock;
      static register = registerMock;
    },
    OutlayerError: MockOutlayerError,
    PolicyDeniedError: MockOutlayerError,
    WalletFrozenError: MockOutlayerError,
  };
});

const CUSTODY_CREDENTIAL = "wk_gate_credential";

async function custodyCall(
  services: PluginServices,
  path: "register" | "credential",
  reqHeaders: Record<string, string>,
  body: Record<string, unknown> = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await services.auth.handler(
    new Request(`http://localhost:3000/api/auth/custody/${path}`, {
      method: "POST",
      headers: new Headers({ "Content-Type": "application/json", ...reqHeaders }),
      body: JSON.stringify(body),
    }),
  );
  const text = await response.text();
  return {
    status: response.status,
    body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

async function registerWallet(services: PluginServices, user: TestUser): Promise<void> {
  registerMock.mockResolvedValueOnce({
    wallet_id: "wal_gate",
    near_account_id: "custody-gate.testnet",
    handoff_url: "https://app.outlayer.ai/wallet/wal_gate",
    api_key: CUSTODY_CREDENTIAL,
  });
  const registered = await custodyCall(services, "register", user.reqHeaders);
  expect(registered.status).toBe(200);
  expect(registered.body).toMatchObject({ registered: true, walletId: "wal_gate" });
}

async function mintKey(
  services: PluginServices,
  userId: string,
  permissions: Record<string, string[]>,
): Promise<string> {
  const result = (await services.auth.api.createApiKey({
    body: { userId, configId: "user-keys", name: "gate test key", permissions },
  })) as { key: string };
  return result.key;
}

describe("custody credential API-key gate (#1285)", () => {
  it("refuses the credential endpoint to a deploy-scoped API key", async () => {
    const { services } = await createTestServices();
    const user = await createTestUser(services);
    await registerWallet(services, user);
    const deployKey = await mintKey(services, user.userId, { bundles: ["write"] });

    const result = await custodyCall(services, "credential", { "x-api-key": deployKey });

    expect(result.status).toBe(403);
    expect(String(result.body.message)).toMatch(/custody:read/);
    const row = await services.db.query.custodyWallet.findFirst();
    expect(row?.lastUsedAt).toBeNull();
    expect(getBalanceMock).not.toHaveBeenCalled();
  });

  it("refuses the register endpoint to a deploy-scoped API key before any OutLayer work", async () => {
    const { services } = await createTestServices();
    const user = await createTestUser(services);
    const deployKey = await mintKey(services, user.userId, { bundles: ["write"] });
    registerMock.mockClear();

    const result = await custodyCall(services, "register", { "x-api-key": deployKey });

    expect(result.status).toBe(403);
    expect(registerMock).not.toHaveBeenCalled();
    const row = await services.db.query.custodyWallet.findFirst();
    expect(row).toBeUndefined();
  });

  it("admits an API key that carries the custody:read permission", async () => {
    const { services } = await createTestServices();
    const user = await createTestUser(services);
    await registerWallet(services, user);
    const custodyKey = await mintKey(services, user.userId, { custody: ["read"] });

    const result = await custodyCall(services, "credential", { "x-api-key": custodyKey });

    expect(result.status).toBe(200);
    expect(result.body.apiKey).toBe(CUSTODY_CREDENTIAL);
  });

  it("keeps the cookie-session path working unchanged", async () => {
    const { services } = await createTestServices();
    const user = await createTestUser(services);
    await registerWallet(services, user);

    const result = await custodyCall(services, "credential", user.reqHeaders);

    expect(result.status).toBe(200);
    expect(result.body.apiKey).toBe(CUSTODY_CREDENTIAL);
  });

  it("still refuses an invalid API key outright", async () => {
    const { services } = await createTestServices();
    const user = await createTestUser(services);
    await registerWallet(services, user);

    const result = await custodyCall(services, "credential", {
      "x-api-key": "api_not_a_real_key_000000",
    });

    expect(result.status).toBe(403);
  });
});
