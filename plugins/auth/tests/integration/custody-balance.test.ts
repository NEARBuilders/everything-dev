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

const BELOW_MINIMUM_YOCTO = "1000000000000000000000";
const ABOVE_MINIMUM_YOCTO = "100000000000000000000000";

async function custodyCall(
  services: PluginServices,
  user: TestUser,
  path: "register" | "balance",
  body: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const response = await services.auth.handler(
    new Request(`http://localhost:3000/api/auth/custody/${path}`, {
      method: "POST",
      headers: new Headers({ "Content-Type": "application/json", ...user.reqHeaders }),
      body: JSON.stringify(body),
    }),
  );
  return (await response.json()) as Record<string, unknown>;
}

describe("custody balance route (#1251)", () => {
  it("reports an unregistered wallet before registration", async () => {
    const { services } = await createTestServices();
    const user = await createTestUser(services);

    const result = await custodyCall(services, user, "balance");
    expect(result).toMatchObject({ registered: false });
  });

  it("refuses an anonymous caller", async () => {
    const { services } = await createTestServices();

    const response = await services.auth.handler(
      new Request("http://localhost:3000/api/auth/custody/balance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(response.status).toBe(401);
  });

  it("surfaces the funded/below-minimum state and the fund URL after registration", async () => {
    const { services } = await createTestServices();
    const user = await createTestUser(services);

    registerMock.mockResolvedValueOnce({
      wallet_id: "wal_1251",
      near_account_id: "custody-1251.testnet",
      handoff_url: "https://app.outlayer.ai/wallet/wal_1251",
      api_key: "olk_test_key",
    });

    const registered = await custodyCall(services, user, "register");
    expect(registered).toMatchObject({
      registered: true,
      walletId: "wal_1251",
      nearAccountId: "custody-1251.testnet",
    });

    getBalanceMock.mockResolvedValueOnce({ balance: BELOW_MINIMUM_YOCTO });
    const belowMinimum = await custodyCall(services, user, "balance");
    expect(belowMinimum.registered).toBe(true);
    expect(belowMinimum.ok).toBe(false);
    expect(belowMinimum.unreachable).toBe(false);
    expect(String(belowMinimum.message)).toMatch(/below the gas minimum/);
    expect(String(belowMinimum.fundUrl)).toContain("custody-1251.testnet");
    expect(String(belowMinimum.fundUrl)).toMatch(/app\.outlayer\.ai\/wallet\/fund/);

    getBalanceMock.mockResolvedValueOnce({ balance: ABOVE_MINIMUM_YOCTO });
    const funded = await custodyCall(services, user, "balance");
    expect(funded.registered).toBe(true);
    expect(funded.ok).toBe(true);
    expect(funded.unreachable).toBe(false);
  });

  it("reports a check that could not run as unreachable — informative, not gating", async () => {
    const { services } = await createTestServices();
    const user = await createTestUser(services);

    registerMock.mockResolvedValueOnce({
      wallet_id: "wal_unreachable",
      near_account_id: "custody-unreachable.testnet",
      handoff_url: null,
      api_key: "olk_test_key",
    });
    await custodyCall(services, user, "register");

    getBalanceMock.mockRejectedValueOnce(new Error("OutLayer unreachable"));
    const unreachable = await custodyCall(services, user, "balance");
    expect(unreachable.registered).toBe(true);
    expect(unreachable.ok).toBe(true);
    expect(unreachable.unreachable).toBe(true);
  });

  it("registers idempotently per user and network", async () => {
    const { services } = await createTestServices();
    const user = await createTestUser(services);

    registerMock.mockClear();
    registerMock.mockResolvedValue({
      wallet_id: "wal_idem",
      near_account_id: "custody-idem.testnet",
      handoff_url: null,
      api_key: "olk_test_key",
    });

    const first = await custodyCall(services, user, "register");
    expect(first.registered).toBe(true);

    const second = await custodyCall(services, user, "register");
    expect(second).toMatchObject({ registered: false, nearAccountId: "custody-idem.testnet" });
    expect(registerMock).toHaveBeenCalledTimes(1);
  });
});
