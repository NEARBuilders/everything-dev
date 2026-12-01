import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearBindingResolverCache,
  createBindingResolver,
  FAILURE_TTL_MS,
  type TenantBinding,
} from "../../src/services/binding-resolver";
import type { RuntimeConfig } from "../../src/services/config";
import { logger } from "../../src/utils/logger";

const config: RuntimeConfig = {
  env: "production",
  account: "dev.everything.near",
  domain: "everything.dev",
  networkId: "mainnet",
  host: {
    name: "host",
    url: "https://everything.dev",
    entry: "https://everything.dev/mf-manifest.json",
    source: "remote",
  },
  ui: {
    name: "ui",
    url: "https://ui.example.com",
    entry: "https://ui.example.com/mf-manifest.json",
    source: "remote",
  },
  api: {
    name: "api",
    url: "https://api.example.com",
    entry: "https://api.example.com/mf-manifest.json",
    source: "remote",
  },
  plugins: {},
};

function binding(hostname: string): TenantBinding {
  return {
    hostname,
    tenantId: hostname,
    accountId: "chicago.near",
    allowUiOverrides: true,
    allowBackendOverrides: false,
    allowSsr: false,
    status: "active",
  };
}

describe("tenant binding hostnames", () => {
  beforeEach(() => clearBindingResolverCache());
  afterEach(() => vi.unstubAllGlobals());

  it("resolves aliases under the gateway and custom domains by their full hostname", async () => {
    const bindings = [binding("chicago"), binding("nyc.gov"), binding("full.everything.dev")];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(bindings))));
    const resolver = createBindingResolver(config);
    expect(await resolver.resolve("chicago.everything.dev")).toMatchObject({ hostname: "chicago" });
    expect(await resolver.resolve("NYC.GOV")).toMatchObject({ hostname: "nyc.gov" });
    expect(await resolver.resolve("full.everything.dev")).toMatchObject({
      hostname: "full.everything.dev",
    });
    expect(await resolver.resolve("nyc.gov.everything.dev")).toBeNull();
    expect(await resolver.resolve("everything.dev")).toBeNull();
  });
});

describe("tenant resolution over localhost", () => {
  beforeEach(() => clearBindingResolverCache());
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env.NODE_ENV = "production";
  });

  it("maps <label>.localhost onto the gateway alias in development", async () => {
    process.env.NODE_ENV = "development";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify([binding("chicago")]))),
    );
    const resolver = createBindingResolver(config);

    expect(await resolver.resolve("chicago.localhost")).toMatchObject({ hostname: "chicago" });
    expect(await resolver.resolve("localhost")).toBeNull();
    expect(await resolver.resolve("unknown.localhost")).toBeNull();
    expect(await resolver.resolve("a.b.localhost")).toBeNull();
  });

  it("ignores the localhost alias in production", async () => {
    process.env.NODE_ENV = "production";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify([binding("chicago")]))),
    );
    const resolver = createBindingResolver(config);

    expect(await resolver.resolve("chicago.localhost")).toBeNull();
  });
});

describe("binding resolver failure handling", () => {
  beforeEach(() => {
    clearBindingResolverCache();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("treats a 404 as no tenants configured and serves the base runtime (issue #665)", async () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const notFoundFetch = vi.fn().mockResolvedValue(new Response("Not Found", { status: 404 }));
    vi.stubGlobal("fetch", notFoundFetch);
    const resolver = createBindingResolver(config);

    await expect(resolver.resolve("chicago.everything.dev")).resolves.toBeNull();
    await expect(resolver.resolve("www.everything.dev")).resolves.toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("no tenants route"));
    warnSpy.mockRestore();
  });

  it("reports API-unavailable responses clearly and caches the failure briefly", async () => {
    const failingFetch = vi
      .fn()
      .mockResolvedValue(new Response("Service Unavailable", { status: 503 }));
    vi.stubGlobal("fetch", failingFetch);
    const resolver = createBindingResolver(config);

    await expect(resolver.resolve("chicago.everything.dev")).rejects.toThrow(
      /API plugin is not available on this host/,
    );
    expect(failingFetch).toHaveBeenCalledTimes(1);

    await expect(resolver.resolve("chicago.everything.dev")).rejects.toThrow(/cached failure/);
    expect(failingFetch).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + FAILURE_TTL_MS + 1_000);
    const recoveringFetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify([binding("chicago")])));
    vi.stubGlobal("fetch", recoveringFetch);

    expect(await resolver.resolve("chicago.everything.dev")).toMatchObject({
      hostname: "chicago",
    });
  });

  it("serves stale bindings and keeps refetching when a previous snapshot exists", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([binding("chicago")])))
      .mockResolvedValue(new Response("Service Unavailable", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const resolver = createBindingResolver(config);

    expect(await resolver.resolve("chicago.everything.dev")).toMatchObject({
      hostname: "chicago",
    });

    vi.setSystemTime(Date.now() + 31_000);
    await expect(resolver.resolve("chicago.everything.dev")).resolves.toMatchObject({
      hostname: "chicago",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("longest-suffix node lookup", () => {
  beforeEach(() => clearBindingResolverCache());
  afterEach(() => vi.unstubAllGlobals());

  it("resolves a node hostname to the nearest bound ancestor suffix", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify([binding("chicago")]))),
    );
    const resolver = createBindingResolver(config);

    expect(await resolver.resolve("app.chicago.everything.dev")).toMatchObject({
      hostname: "chicago",
    });
    expect(await resolver.resolve("deep.app.chicago.everything.dev")).toMatchObject({
      hostname: "chicago",
    });
  });

  it("prefers the most specific (longest) suffix", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify([binding("zone.example.com"), binding("app.zone.example.com")]),
          ),
        ),
    );
    const resolver = createBindingResolver(config);

    expect(await resolver.resolve("x.app.zone.example.com")).toMatchObject({
      hostname: "app.zone.example.com",
    });
    expect(await resolver.resolve("other.zone.example.com")).toMatchObject({
      hostname: "zone.example.com",
    });
  });

  it("still refuses a hostname that shares no bound suffix", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify([binding("chicago")]))),
    );
    const resolver = createBindingResolver(config);

    expect(await resolver.resolve("unbound.everything.dev")).toBeNull();
  });

  it("carries stage fields through to the resolved binding", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify([
            {
              ...binding("acme"),
              tenancy: "dedicated",
              hostingApp: "bos-acme-abc123",
              hostingUrl: "https://bos-acme-abc123.fly.dev",
            },
          ]),
        ),
      ),
    );
    const resolver = createBindingResolver(config);

    expect(await resolver.resolve("acme.everything.dev")).toMatchObject({
      tenancy: "dedicated",
      hostingApp: "bos-acme-abc123",
    });
  });
});
