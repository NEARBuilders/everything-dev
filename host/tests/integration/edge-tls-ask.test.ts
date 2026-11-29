import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountTlsAskRoute, TLS_ASK_PATH, tlsAskVerdict } from "../../src/routes/edge";
import {
  clearBindingResolverCache,
  createBindingResolver,
  type TenantBinding,
} from "../../src/services/binding-resolver";
import type { RuntimeConfig } from "../../src/services/config";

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

function binding(hostname: string, status: TenantBinding["status"] = "active"): TenantBinding {
  return {
    hostname,
    tenantId: hostname,
    accountId: "chicago.near",
    allowUiOverrides: true,
    allowBackendOverrides: false,
    allowSsr: false,
    status,
  };
}

function appWithResolvedBindings(bindings: TenantBinding[]): Hono {
  const app = new Hono();
  mountTlsAskRoute(app, config, createBindingResolver(config));
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((input: string | URL) => {
      const url = String(input);
      if (url.includes("/api/tenants/bindings")) {
        return Promise.resolve(new Response(JSON.stringify(bindings)));
      }
      return Promise.reject(new Error(`unexpected fetch ${url}`));
    }),
  );
  return app;
}

describe("tlsAskVerdict", () => {
  it("maps the verdict contract onto status codes only", async () => {
    const never = async () => {
      throw new Error("must not resolve when the domain is missing");
    };
    expect((await tlsAskVerdict(never, undefined)).status).toBe(400);
    expect((await tlsAskVerdict(never, "   ")).status).toBe(400);

    const active = async () => binding("nyc.gov");
    expect((await tlsAskVerdict(active, "nyc.gov")).status).toBe(200);

    const unverified = async () => binding("pending.gov", "pending");
    expect((await tlsAskVerdict(unverified, "pending.gov")).status).toBe(404);

    const unknown = async () => null;
    expect((await tlsAskVerdict(unknown, "stranger.test")).status).toBe(404);

    const unavailable = async () => {
      throw new Error("bindings plane down");
    };
    expect((await tlsAskVerdict(unavailable, "nyc.gov")).status).toBe(503);
  });
});

describe("GET /edge/tls-ask status-code contract", () => {
  beforeEach(() => clearBindingResolverCache());
  afterEach(() => {
    clearBindingResolverCache();
    vi.unstubAllGlobals();
  });

  it("answers 2xx for an active binding, case-insensitively, with an empty body", async () => {
    const app = appWithResolvedBindings([binding("nyc.gov"), binding("chicago")]);
    for (const domain of [
      "nyc.gov",
      "NYC.GOV",
      "chicago.everything.dev",
      "CHICAGO.EVERYTHING.DEV",
    ]) {
      const response = await app.request(`http://everything.dev${TLS_ASK_PATH}?domain=${domain}`);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("");
    }
  });

  it("answers 404 for an unknown hostname", async () => {
    const app = appWithResolvedBindings([binding("nyc.gov")]);
    const response = await app.request(`http://everything.dev${TLS_ASK_PATH}?domain=stranger.test`);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
  });

  it("answers 404 for a binding that is not active", async () => {
    const app = appWithResolvedBindings([binding("pending.gov", "pending")]);
    const response = await app.request(`http://everything.dev${TLS_ASK_PATH}?domain=pending.gov`);
    expect(response.status).toBe(404);
  });

  it("answers 400 when the domain query param is missing", async () => {
    const app = appWithResolvedBindings([binding("nyc.gov")]);
    const response = await app.request(`http://everything.dev${TLS_ASK_PATH}`);
    expect(response.status).toBe(400);
    expect(await response.text()).toBe("");
  });
});
