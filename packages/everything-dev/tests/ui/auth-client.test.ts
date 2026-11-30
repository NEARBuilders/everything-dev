// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { type AuthClient, authClient, authClientFromContext } from "../../src/ui/auth";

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

describe("authClient (browser)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("mints one client and reuses it — every caller shares the instance", () => {
    vi.stubGlobal("__RUNTIME_CONFIG__", runtimeConfig);
    const first = authClient();
    const second = authClient();
    expect(second).toBe(first);
    expect(typeof first.getSession).toBe("function");
  });

  it("derives the same singleton from an empty context", () => {
    vi.stubGlobal("__RUNTIME_CONFIG__", runtimeConfig);
    const derived = authClientFromContext({});
    expect(derived).toBe(authClient());
  });

  it("an explicitly provided client still wins on the context", () => {
    const composed = { getSession: () => {} } as unknown as AuthClient;
    expect(authClientFromContext({ authClient: composed })).toBe(composed);
  });
});
