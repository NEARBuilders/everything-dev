import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuthClient } from "../../src/ui/auth";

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

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("orgEndpointRemapPlugin", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("routes organization.listMembers to the permission-filtered members route", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ members: [{ id: "member-1", role: "owner" }], total: 1 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const client = createAuthClient({ runtimeConfig });

    const { data, error } = await client.organization.listMembers({
      query: { organizationId: "org-1" },
    });

    expect(error).toBeNull();
    expect(data?.members).toHaveLength(1);
    expect(data?.total).toBe(1);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string | URL, RequestInit];
    expect(String(url)).toBe("https://host.test/api/v1/auth/members?organizationId=org-1");
    expect(init.method).toBe("GET");
  });

  it("folds a direct-argument call (POST body) into the GET query", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ members: [], total: 0 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createAuthClient({ runtimeConfig });

    await client.organization.listMembers({ organizationId: "org-1" });

    const [url, init] = fetchMock.mock.calls[0] as [string | URL, RequestInit];
    expect(String(url)).toBe("https://host.test/api/v1/auth/members?organizationId=org-1");
    expect(init.method).toBe("GET");
    expect(init.body ?? null).toBeNull();
  });

  it("routes organization.listOrganizations to the plugin's organizations route", async () => {
    const fetchMock = vi.fn(async () => jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    const client = createAuthClient({ runtimeConfig });

    await client.organization.listOrganizations();

    const [url] = fetchMock.mock.calls[0] as [string | URL, RequestInit];
    expect(String(url)).toBe("https://host.test/api/v1/auth/organizations");
  });

  it("leaves every other better-auth path untouched", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ members: [], total: 0 }));
    vi.stubGlobal("fetch", fetchMock);
    const client = createAuthClient({ runtimeConfig });

    await client.organization.getFullOrganization({ query: { organizationId: "org-1" } });

    const [url, init] = fetchMock.mock.calls[0] as [string | URL, RequestInit];
    expect(String(url)).toContain("/api/auth/organization/get-full-organization");
    expect(init.method).toBe("GET");
  });

  it("skips a relative URL instead of throwing when the baseURL resolves empty", async () => {
    const { orgEndpointRemapPlugin } = await import("../../src/ui/org-endpoint-remap");
    const plugin = orgEndpointRemapPlugin();
    const context = {
      url: "/api/auth/organization/list-members",
      method: "GET",
      body: null,
    };
    await plugin.hooks.onRequest(context as never);
    expect(context.url).toBe("/api/auth/organization/list-members");
  });

  it("fails loud when a remapped POST carries no foldable object body", async () => {
    const { orgEndpointRemapPlugin } = await import("../../src/ui/org-endpoint-remap");
    const plugin = orgEndpointRemapPlugin();
    for (const body of ["organizationId=org-1", "42", null]) {
      const context = {
        url: "https://host.test/api/auth/organization/list-members",
        method: "POST",
        body,
      };
      expect(() => plugin.hooks.onRequest(context as never)).toThrow(/must be an args object/);
    }
  });

  it("refuses to stringify non-primitive arguments into the query", async () => {
    const { orgEndpointRemapPlugin } = await import("../../src/ui/org-endpoint-remap");
    const plugin = orgEndpointRemapPlugin();
    const context = {
      url: "https://host.test/api/auth/organization/list-members",
      method: "POST",
      body: { organizationId: { id: "org-1" } },
    };
    expect(() => plugin.hooks.onRequest(context as never)).toThrow(
      /must be a string, number, or boolean/,
    );
  });
});
