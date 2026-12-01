import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkFederationCompat,
  checkUiCapabilities,
  checkUiCompositionCompat,
} from "../../src/services/federation/service";
import type { BosConfig } from "../../src/types";

const HOST_URL = "https://host.example";
const API_URL = "https://api.example";
const AUTH_URL = "https://auth.example";
const APPS_URL = "https://apps.example";

const HOST_MANIFEST = {
  metaData: { pluginVersion: "2.8.2" },
  shared: [
    { name: "zod", version: "4.4.3", requiredVersion: "^4.4.3", singleton: true },
    { name: "effect", version: "3.21.2", requiredVersion: "^3.21.2", singleton: true },
    { name: "@orpc/server", version: "1.14.3", requiredVersion: "^1.14.3", singleton: true },
  ],
};

function manifest(version: string, extraShared: Array<{ name: string; version: string }> = []) {
  return {
    metaData: { pluginVersion: version },
    shared: [...HOST_MANIFEST.shared, ...extraShared],
  };
}

function replyWith(json: unknown): Response {
  return new Response(JSON.stringify(json), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

let originalFetch: typeof globalThis.fetch;

beforeEach(() => {
  originalFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function mockManifests(byUrlPattern: Array<[RegExp, unknown]>) {
  globalThis.fetch = vi.fn(async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    for (const [pattern, body] of byUrlPattern) {
      if (pattern.test(url)) return replyWith(body);
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof globalThis.fetch;
}

function bosConfig(overrides?: Partial<BosConfig>): BosConfig {
  return {
    account: "x",
    app: {
      host: { development: "local:host", production: HOST_URL },
      ui: { development: "local:ui" },
      api: { development: "local:api", production: API_URL },
      auth: { development: "local:plugins/auth", production: AUTH_URL },
    },
    plugins: {
      apps: { development: "local:plugins/apps", production: APPS_URL },
    },
    ...overrides,
  } as BosConfig;
}

describe("checkFederationCompat", () => {
  it("returns ok:true when all remotes match host pluginVersion and shared versions satisfy", async () => {
    mockManifests([
      [/host\.example/, HOST_MANIFEST],
      [/api\.example/, manifest("2.8.2")],
      [/auth\.example/, manifest("2.8.2")],
      [/apps\.example/, manifest("2.8.2")],
    ]);

    const report = await checkFederationCompat(bosConfig(), { timeoutMs: 5_000 });

    expect(report.hostVersion).toBe("2.8.2");
    expect(report.ok).toBe(true);
    expect(report.remotes.every((r) => r.ok && r.reachable)).toBe(true);
  });

  it("flags pluginVersion mismatch on a single remote", async () => {
    mockManifests([
      [/host\.example/, HOST_MANIFEST],
      [/api\.example/, manifest("2.8.2")],
      [/auth\.example/, manifest("2.5.1")],
      [/apps\.example/, manifest("2.8.2")],
    ]);

    const report = await checkFederationCompat(bosConfig(), { timeoutMs: 5_000 });

    expect(report.ok).toBe(false);
    const auth = report.remotes.find((r) => r.role === "auth");
    expect(auth?.ok).toBe(false);
    expect(auth?.pluginVersion).toBe("2.5.1");
    expect(auth?.reason).toMatch(/expected pluginVersion=2\.8\.2/i);
  });

  it("flags missing shared dep required by host", async () => {
    const apiMissingShared = {
      metaData: { pluginVersion: "2.8.2" },
      shared: [{ name: "zod", version: "4.4.3", requiredVersion: null, singleton: true }],
    };
    mockManifests([
      [/host\.example/, HOST_MANIFEST],
      [/api\.example/, apiMissingShared],
      [/auth\.example/, manifest("2.8.2")],
      [/apps\.example/, manifest("2.8.2")],
    ]);

    const report = await checkFederationCompat(bosConfig(), { timeoutMs: 5_000 });

    expect(report.ok).toBe(false);
    const api = report.remotes.find((r) => r.role === "api");
    expect(api?.ok).toBe(false);
    expect(api?.reason).toMatch(/missing shared/i);
  });

  it("flags shared dep with version below host requiredVersion range", async () => {
    const apiTooOld = {
      metaData: { pluginVersion: "2.8.2" },
      shared: [
        { name: "zod", version: "4.4.3", requiredVersion: null, singleton: true },
        { name: "effect", version: "3.10.0", requiredVersion: null, singleton: true },
        { name: "@orpc/server", version: "1.14.3", requiredVersion: null, singleton: true },
      ],
    };
    mockManifests([
      [/host\.example/, HOST_MANIFEST],
      [/api\.example/, apiTooOld],
      [/auth\.example/, manifest("2.8.2")],
      [/apps\.example/, manifest("2.8.2")],
    ]);

    const report = await checkFederationCompat(bosConfig(), { timeoutMs: 5_000 });

    expect(report.ok).toBe(false);
    const api = report.remotes.find((r) => r.role === "api");
    expect(api?.ok).toBe(false);
    expect(api?.reason).toMatch(/effect.*remote=3\.10\.0/);
  });

  it("flags exact-version skew on a critical dep even when the semver range is satisfied", async () => {
    const hostRcManifest = {
      metaData: { pluginVersion: "2.8.2" },
      shared: [
        { name: "zod", version: "4.4.3", requiredVersion: "^4.4.3", singleton: true },
        {
          name: "effect",
          version: "4.0.0-rc.112",
          requiredVersion: "^4.0.0-rc.112",
          singleton: true,
        },
        {
          name: "@orpc/server",
          version: "1.14.3",
          requiredVersion: "^1.14.3",
          singleton: true,
        },
      ],
    };
    const rcSkew = {
      metaData: { pluginVersion: "2.8.2" },
      shared: [
        { name: "zod", version: "4.4.3", requiredVersion: "^4.4.3", singleton: true },
        {
          name: "effect",
          version: "4.0.0-rc.120",
          requiredVersion: "^4.0.0-rc.112",
          singleton: true,
        },
        {
          name: "@orpc/server",
          version: "1.14.3",
          requiredVersion: "^1.14.3",
          singleton: true,
        },
      ],
    };
    mockManifests([
      [/host\.example/, hostRcManifest],
      [/api\.example/, manifest("2.8.2")],
      [/auth\.example/, rcSkew],
      [
        /apps\.example/,
        {
          metaData: { pluginVersion: "2.8.2" },
          shared: hostRcManifest.shared,
        },
      ],
    ]);

    const report = await checkFederationCompat(bosConfig(), { timeoutMs: 5_000 });

    expect(report.ok).toBe(false);
    const auth = report.remotes.find((r) => r.role === "auth");
    expect(auth?.ok).toBe(false);
    expect(auth?.reason).toMatch(/effect[\s\S]*exact-version skew/i);
  });

  it("passes when critical shared versions match exactly", async () => {
    const shared = [
      {
        name: "effect",
        version: "4.0.0-rc.112",
        requiredVersion: "4.0.0-rc.112",
        singleton: true,
      },
      {
        name: "@orpc/server",
        version: "1.14.3",
        requiredVersion: "1.14.3",
        singleton: true,
      },
    ];
    mockManifests([
      [/host\.example/, { metaData: { pluginVersion: "2.8.2" }, shared }],
      [/api\.example/, { metaData: { pluginVersion: "2.8.2" }, shared }],
      [/auth\.example/, { metaData: { pluginVersion: "2.8.2" }, shared }],
      [/apps\.example/, { metaData: { pluginVersion: "2.8.2" }, shared }],
    ]);

    const report = await checkFederationCompat(bosConfig(), { timeoutMs: 5_000 });

    expect(report.ok).toBe(true);
    expect(report.remotes.every((r) => r.ok)).toBe(true);
  });

  it("passes when a caret constraint matches the exact prerelease", async () => {
    const shared = [
      {
        name: "effect",
        version: "4.0.0-rc.112",
        requiredVersion: "^4.0.0-rc.112",
        singleton: true,
      },
      {
        name: "@orpc/server",
        version: "1.14.3",
        requiredVersion: "^1.14.3",
        singleton: true,
      },
    ];
    mockManifests([
      [/host\.example/, { metaData: { pluginVersion: "2.8.2" }, shared }],
      [/api\.example/, { metaData: { pluginVersion: "2.8.2" }, shared }],
      [/auth\.example/, { metaData: { pluginVersion: "2.8.2" }, shared }],
      [/apps\.example/, { metaData: { pluginVersion: "2.8.2" }, shared }],
    ]);

    const report = await checkFederationCompat(bosConfig(), { timeoutMs: 5_000 });

    expect(report.ok).toBe(true);
  });

  it("fails when a critical dep's remote version is below the caret prerelease", async () => {
    const hostShared = [
      {
        name: "effect",
        version: "4.0.0-rc.112",
        requiredVersion: "^4.0.0-rc.112",
        singleton: true,
      },
    ];
    const staleShared = [
      {
        name: "effect",
        version: "4.0.0-rc.110",
        requiredVersion: "^4.0.0-rc.110",
        singleton: true,
      },
    ];
    mockManifests([
      [/host\.example/, { metaData: { pluginVersion: "2.8.2" }, shared: hostShared }],
      [/api\.example/, { metaData: { pluginVersion: "2.8.2" }, shared: hostShared }],
      [/auth\.example/, { metaData: { pluginVersion: "2.8.2" }, shared: staleShared }],
      [/apps\.example/, { metaData: { pluginVersion: "2.8.2" }, shared: hostShared }],
    ]);

    const report = await checkFederationCompat(bosConfig(), { timeoutMs: 5_000 });

    expect(report.ok).toBe(false);
    const auth = report.remotes.find((r) => r.role === "auth");
    expect(auth?.ok).toBe(false);
    expect(auth?.reason).toMatch(/effect/);
  });

  it("treats unreachable remote as failure and reports reason", async () => {
    mockManifests([
      [/host\.example/, HOST_MANIFEST],
      [/api\.example/, manifest("2.8.2")],
      [/auth\.example/, manifest("2.8.2")],
    ]);

    const report = await checkFederationCompat(bosConfig(), { timeoutMs: 5_000 });

    expect(report.ok).toBe(false);
    const apps = report.remotes.find((r) => r.role === "apps");
    expect(apps?.reachable).toBe(false);
    expect(apps?.reason).toBeDefined();
  });

  it("returns ok:true with empty remotes when no host production URL is configured", async () => {
    const cfg = bosConfig();
    (cfg.app as any).host = { development: "local:host" };
    const report = await checkFederationCompat(cfg);
    expect(report.ok).toBe(true);
    expect(report.remotes).toEqual([]);
  });
});

describe("checkUiCompositionCompat", () => {
  const UI_MANIFEST = {
    metaData: { pluginVersion: "2.8.2" },
    shared: [
      { name: "react", version: "19.2.4", requiredVersion: "19.2.4", singleton: true },
      { name: "@orpc/client", version: "1.14.3", requiredVersion: "1.14.3", singleton: true },
    ],
  };

  it("accepts sibling UI remotes that agree on every named singleton", async () => {
    mockManifests([
      [/ui\.example/, UI_MANIFEST],
      [/votes\.example/, UI_MANIFEST],
    ]);
    const cfg = bosConfig();
    (cfg.app as any).ui = { production: "https://ui.example" };
    (cfg.plugins as any).votes = {
      production: "https://api.votes.example",
      ui: { production: "https://votes.example" },
    };

    const report = await checkUiCompositionCompat(cfg, { timeoutMs: 5_000 });

    expect(report.ok).toBe(true);
    expect(report.remotes.map((s) => s.remote).toSorted()).toEqual(["app.ui", "plugins.votes.ui"]);
  });

  it("names the remotes and versions of a react singleton skew — the #546 shape", async () => {
    mockManifests([
      [/ui\.example/, UI_MANIFEST],
      [
        /votes\.example/,
        {
          metaData: { pluginVersion: "2.8.2" },
          shared: [
            { name: "react", version: "19.2.9", requiredVersion: "19.2.9", singleton: true },
          ],
        },
      ],
    ]);
    const cfg = bosConfig();
    (cfg.app as any).ui = { production: "https://ui.example" };
    (cfg.plugins as any).votes = {
      production: "https://api.votes.example",
      ui: { production: "https://votes.example" },
    };

    const report = await checkUiCompositionCompat(cfg, { timeoutMs: 5_000 });

    expect(report.ok).toBe(false);
    for (const remote of report.remotes) {
      expect(remote.ok).toBe(false);
      expect(remote.reason).toContain("react is app.ui=19.2.4, plugins.votes.ui=19.2.9");
    }
  });

  it("fetches the resolved remote's hashed browser manifest when present", async () => {
    const fetched: string[] = [];
    mockManifests([
      [/mf-manifest\.aaaabbbb\.json/, UI_MANIFEST],
      [/ui\.example/, UI_MANIFEST],
    ]);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      fetched.push(url);
      return originalFetch(input);
    }) as unknown as typeof globalThis.fetch;
    try {
      const cfg = bosConfig();
      (cfg.app as any).ui = {
        production: "https://ui.example",
        browserManifestUrl: "https://ui.example/mf-manifest.aaaabbbb.json",
      };

      await checkUiCompositionCompat(cfg, { timeoutMs: 5_000 });

      expect(fetched).toContain("https://ui.example/mf-manifest.aaaabbbb.json");
      expect(fetched).not.toContain("https://ui.example/mf-manifest.json");
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("returns ok with no remotes when the config carries no UI remotes", async () => {
    const report = await checkUiCompositionCompat(bosConfig());
    expect(report.ok).toBe(true);
    expect(report.remotes).toEqual([]);
  });
});

describe("checkUiCapabilities", () => {
  const WEB_MF_MANIFEST = { exposes: [{ name: "Hydrate" }, { name: "components" }] };
  const NODE_MF_MANIFEST = {
    exposes: [{ name: "routeConfig" }, { name: "compose" }, { name: "Router" }],
  };

  function uiTarget(overrides?: { production?: string; ssr?: string }) {
    const cfg = bosConfig();
    const ssr =
      overrides && "ssr" in overrides
        ? overrides.ssr
        : "https://ui-ssr.example/remoteEntry.server.js";
    (cfg.app as any).ui = {
      production: overrides?.production ?? "https://ui.example/remoteEntry.js",
      ssr,
    };
    return cfg;
  }

  it("passes when the active provider exposes the required capabilities", async () => {
    mockManifests([
      [/ui\.example\/mf-manifest\.json/, WEB_MF_MANIFEST],
      [/ui-ssr\.example\/mf-manifest\.json/, NODE_MF_MANIFEST],
    ]);
    const report = await checkUiCapabilities(uiTarget(), { timeoutMs: 5_000 });
    expect(report?.ok).toBe(true);
    expect(report?.web.every((expose) => expose.present)).toBe(true);
    expect(report?.node.every((expose) => expose.present)).toBe(true);
  });

  it("names the missing capability when a core ui override forgets one (ADR 0059 §4)", async () => {
    mockManifests([
      [/ui\.example\/mf-manifest\.json/, { exposes: [{ name: "Hydrate" }] }],
      [
        /ui-ssr\.example\/mf-manifest\.json/,
        { exposes: [{ name: "routeConfig" }, { name: "Router" }] },
      ],
    ]);
    const report = await checkUiCapabilities(uiTarget(), { timeoutMs: 5_000 });
    expect(report?.ok).toBe(false);
    expect(report?.web.find((expose) => expose.name === "Hydrate")?.present).toBe(true);
    expect(report?.node.find((expose) => expose.name === "compose")?.present).toBe(false);
  });

  it("matches expose ids with the ./ prefix", async () => {
    mockManifests([
      [
        /ui\.example\/mf-manifest\.json/,
        { exposes: [{ id: "./Hydrate" }, { id: "./components" }] },
      ],
      [
        /ui-ssr\.example\/mf-manifest\.json/,
        { exposes: [{ id: "./routeConfig" }, { id: "./compose" }, { id: "./Router" }] },
      ],
    ]);
    const report = await checkUiCapabilities(uiTarget(), { timeoutMs: 5_000 });
    expect(report?.ok).toBe(true);
  });

  it("fails with the unreachable reason when the provider manifest is down", async () => {
    mockManifests([]);
    const report = await checkUiCapabilities(uiTarget(), { timeoutMs: 5_000 });
    expect(report?.ok).toBe(false);
    expect(report?.reachable).toBe(false);
    expect(report?.reason).toContain("web mf-manifest unreachable");
  });

  it("checks web only when the slot carries no ssr target", async () => {
    mockManifests([[/ui\.example\/mf-manifest\.json/, WEB_MF_MANIFEST]]);
    const report = await checkUiCapabilities(uiTarget({ ssr: undefined }), { timeoutMs: 5_000 });
    expect(report?.ok).toBe(true);
    expect(report?.node).toEqual([]);
  });

  it("is null when the authored config has no production ui target", async () => {
    const cfg = bosConfig();
    (cfg.app as any).ui = { development: "local:ui" };
    expect(await checkUiCapabilities(cfg, { timeoutMs: 5_000 })).toBeNull();
  });
});
