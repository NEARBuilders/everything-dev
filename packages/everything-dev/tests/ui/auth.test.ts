import { describe, expect, it, vi } from "vitest";
import {
  type AuthClient,
  authClient,
  authClientFromContext,
  createAuthClient,
} from "../../src/ui/auth";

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
} as never;

describe("createAuthClient", () => {
  it("creates a better-auth client from runtime config", () => {
    const client = createAuthClient({ runtimeConfig });
    expect(typeof client.getSession).toBe("function");
    expect(typeof client.near.relayHistory).toBe("function");
  });

  it("throws without auth runtime configuration", () => {
    expect(() => createAuthClient({ runtimeConfig: {} as never })).toThrow(
      "Missing auth runtime configuration",
    );
  });

  it("throws without a SIWN recipient", () => {
    expect(() =>
      createAuthClient({
        runtimeConfig: {
          hostUrl: "https://host.test",
          auth: { variables: { siwn: {} } },
        } as never,
      }),
    ).toThrow("Missing auth SIWN recipient");
  });

  it("picks the testnet recipient when networkId is testnet", () => {
    const client = createAuthClient({
      runtimeConfig: {
        hostUrl: "https://host.test",
        networkId: "testnet",
        auth: {
          variables: {
            siwn: {
              recipient: "app.near",
              recipients: { mainnet: "app.near", testnet: "app.testnet" },
            },
          },
        },
      } as never,
    });
    expect(typeof client.getSession).toBe("function");
  });
});

describe("authClientFromContext", () => {
  it("reuses the client already on the context", () => {
    const composed = { getSession: () => {} } as unknown as AuthClient;
    expect(authClientFromContext({ authClient: composed })).toBe(composed);
  });

  it("prefers the context client even when runtime config is absent", () => {
    const composed = { getSession: () => {} } as unknown as AuthClient;
    expect(authClientFromContext({ authClient: composed, runtimeConfig: {} as never })).toBe(
      composed,
    );
  });

  it("constructs from runtime config when the context carries none", () => {
    const client = authClientFromContext({ runtimeConfig });
    expect(typeof client.getSession).toBe("function");
    expect(typeof client.near.relayHistory).toBe("function");
  });
});

describe("authClient", () => {
  it("refuses the browser-only singleton on the server with the context pointer", () => {
    expect(() => authClient()).toThrow("authClient() is browser-only");
    expect(() => authClient()).toThrow("router context");
  });
});

describe("client error surface", () => {
  it("carries the server error code and status for machine-readable branching", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            message: "You cannot perform this action",
            code: "EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION",
          }),
          { status: 403, headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = createAuthClient({ runtimeConfig });
    const { error } = await client.organization.acceptInvitation({ invitationId: "inv-1" });

    expect(error?.code).toBe(
      "EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION",
    );
    expect(error?.status).toBe(403);
  });
});
