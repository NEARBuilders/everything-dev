// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthClient } from "../../src/ui/auth";

const runtimeConfig = {
  hostUrl: "https://host.test",
  networkId: "mainnet",
  auth: {
    variables: {
      siwn: {
        recipient: "app.near",
      },
    },
  },
};

const mintedOptions: Array<Record<string, unknown>> = [];

vi.mock("better-auth/react", () => ({
  createAuthClient: vi.fn((options: Record<string, unknown>) => {
    mintedOptions.push(options);
    return { getSession: () => {}, mintIndex: mintedOptions.length };
  }),
}));

vi.mock("better-near-auth/client", () => ({
  DEFAULT_DEVICE_LINK_CLIENT_ID: "test-device-link-client",
  siwnClient: vi.fn((config: Record<string, unknown>) => ({ id: "siwn", config })),
}));

const siwnConfigOf = (options: Record<string, unknown> | undefined) =>
  ((options?.plugins as Array<{ id: string; config?: Record<string, unknown> }>) ?? []).find(
    (plugin) => plugin.id === "siwn",
  )?.config;

async function freshAuthModule() {
  vi.resetModules();
  mintedOptions.length = 0;
  return await import("../../src/ui/auth");
}

describe("authClient (browser)", () => {
  beforeEach(() => {
    mintedOptions.length = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("mints one client and reuses it — every caller shares the instance", async () => {
    vi.stubGlobal("__RUNTIME_CONFIG__", runtimeConfig);
    const { authClient } = await freshAuthModule();
    const first = authClient();
    const second = authClient();
    expect(second).toBe(first);
    expect(typeof first.getSession).toBe("function");
    expect(mintedOptions).toHaveLength(1);
  });

  it("derives the same singleton from an empty context — window config fills the mint", async () => {
    vi.stubGlobal("__RUNTIME_CONFIG__", runtimeConfig);
    const { authClient, authClientFromContext } = await freshAuthModule();
    const derived = authClientFromContext({});
    expect(derived).toBe(authClient());
    expect(mintedOptions[0]?.runtimeConfig).toBeUndefined();
    expect(mintedOptions[0]?.cspNonce).toBeUndefined();
  });

  it("an explicitly provided client still wins on the context", async () => {
    const { authClientFromContext } = await freshAuthModule();
    const composed = { getSession: () => {} } as unknown as AuthClient;
    expect(authClientFromContext({ authClient: composed })).toBe(composed);
  });

  it("the browser mint honors the first caller's runtime config and nonce (#1144)", async () => {
    const { authClientFromContext, authClient } = await freshAuthModule();
    const overrideConfig = {
      ...runtimeConfig,
      hostUrl: "https://embed.test",
    };

    const client = authClientFromContext({
      runtimeConfig: overrideConfig as never,
      cspNonce: "nonce-abc",
    });

    expect(mintedOptions).toHaveLength(1);
    expect(mintedOptions[0]?.baseURL).toBe("https://embed.test");
    expect(siwnConfigOf(mintedOptions[0])?.cspNonce).toBe("nonce-abc");
    expect(authClient()).toBe(client);
  });

  it("first caller wins — a later context cannot re-mint or reshape the singleton", async () => {
    const { authClientFromContext } = await freshAuthModule();
    const first = authClientFromContext({
      runtimeConfig: { ...runtimeConfig, hostUrl: "https://first.test" } as never,
      cspNonce: "nonce-1",
    });
    const second = authClientFromContext({
      runtimeConfig: { ...runtimeConfig, hostUrl: "https://second.test" } as never,
      cspNonce: "nonce-2",
    });
    expect(second).toBe(first);
    expect(mintedOptions).toHaveLength(1);
    expect(mintedOptions[0]?.baseURL).toBe("https://first.test");
    expect(siwnConfigOf(mintedOptions[0])?.cspNonce).toBe("nonce-1");
  });

  it("a context without a nonce falls back to the page nonce (#1144)", async () => {
    vi.stubGlobal("__RUNTIME_CONFIG__", runtimeConfig);
    vi.stubGlobal("__CSP_NONCE__", "page-nonce");
    const { authClientFromContext } = await freshAuthModule();
    authClientFromContext({ runtimeConfig: runtimeConfig as never });
    expect(mintedOptions[0]?.baseURL).toBe("https://host.test");
    expect(siwnConfigOf(mintedOptions[0])?.cspNonce).toBe("page-nonce");
  });
});
