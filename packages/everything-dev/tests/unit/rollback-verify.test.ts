import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildRollbackPayload, verifyRollbackSnapshot } from "../../src/services/deploy/rollback";
import { type BosConfigInput, BosConfigSchema } from "../../src/types";
import { clearHttpCache } from "../../src/utils/http-client";

beforeEach(() => {
  clearHttpCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const manifestBody = JSON.stringify({
  version: "aaaabbbbccccdddd",
  entry: "ui/entry.abc123.js",
  entryIntegrity: "sha384-AAAAAA==",
});

function sriFor(body: string): string {
  return `sha384-${createHash("sha384").update(body).digest("base64")}`;
}

function configWithRemotes(remotes: Record<string, Record<string, unknown>>) {
  return BosConfigSchema.parse({
    account: "dev.everything.near",
    domain: "everything.dev",
    app: {
      host: remotes.host ?? { development: "local:host", production: "https://cdn/host/" },
      ui: remotes.ui ?? { development: "local:ui", production: "https://cdn/ui/" },
      api: remotes.api ?? { development: "local:api", production: "https://cdn/api/" },
    },
    ...(remotes.plugins ? { plugins: remotes.plugins } : {}),
  });
}

describe("verifyRollbackSnapshot", () => {
  it("accepts when every pinned remote's manifest still serves and matches its SRI", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain("versions/aaa.json");
      return new Response(manifestBody, { status: 200 });
    });
    const config = configWithRemotes({
      ui: {
        development: "local:ui",
        production: "https://cdn/ui/",
        digest: { manifest: "versions/aaa.json", integrity: sriFor(manifestBody) },
      },
    });

    const report = await verifyRollbackSnapshot(config, { fetchImpl: fetchMock as typeof fetch });

    expect(report.ok).toBe(true);
    expect(report.verifiable).toBe(true);
    expect(report.remotes[0]?.ok).toBe(true);
  });

  it("refuses with a per-remote report when a manifest 404s", async () => {
    const fetchMock = vi.fn(async () => new Response("gone", { status: 404 }));
    const config = configWithRemotes({
      ui: {
        development: "local:ui",
        production: "https://cdn/ui/",
        digest: { manifest: "versions/gone.json", integrity: sriFor(manifestBody) },
      },
    });

    const report = await verifyRollbackSnapshot(config, { fetchImpl: fetchMock as typeof fetch });

    expect(report.ok).toBe(false);
    expect(report.remotes[0]?.ok).toBe(false);
    expect(report.remotes[0]?.reason).toContain("404");
  });

  it("refuses when a manifest's bytes no longer match the pinned SRI", async () => {
    const fetchMock = vi.fn(async () => new Response(manifestBody, { status: 200 }));
    const config = configWithRemotes({
      ui: {
        development: "local:ui",
        production: "https://cdn/ui/",
        digest: { manifest: "versions/aaa.json", integrity: "sha384-doesnotmatch" },
      },
    });

    const report = await verifyRollbackSnapshot(config, { fetchImpl: fetchMock as typeof fetch });

    expect(report.ok).toBe(false);
    expect(report.remotes[0]?.reason).toContain("SRI mismatch");
  });

  it("rejects a partial pin (manifest without integrity) at the schema boundary — the pin is atomic", () => {
    expect(() =>
      BosConfigSchema.parse({
        account: "dev.everything.near",
        domain: "everything.dev",
        app: {
          ui: {
            development: "local:ui",
            production: "https://cdn/ui/",
            digest: { manifest: "versions/aaa.json" },
          },
        },
      }),
    ).toThrow(/integrity/i);
  });

  it("treats a raw partial pin as unpinned — the snapshot is unverifiable so --force is required", async () => {
    const config = {
      account: "dev.everything.near",
      domain: "everything.dev",
      app: {
        ui: {
          development: "local:ui",
          production: "https://cdn/ui/",
          digest: { manifest: "versions/aaa.json" },
        },
      },
    } as BosConfigInput;

    const report = await verifyRollbackSnapshot(config, { fetchImpl: vi.fn() as typeof fetch });

    expect(report.ok).toBe(false);
    expect(report.verifiable).toBe(false);
    expect(report.remotes).toHaveLength(0);
  });

  it("flags a pre-pin snapshot (no pins) as unverifiable so --force is required", async () => {
    const config = configWithRemotes({});

    const report = await verifyRollbackSnapshot(config, { fetchImpl: vi.fn() as typeof fetch });

    expect(report.ok).toBe(false);
    expect(report.verifiable).toBe(false);
    expect(report.remotes).toHaveLength(0);
  });

  it("reports every remote, not just the first failure", async () => {
    const fetchMock = vi.fn(async () => new Response("gone", { status: 404 }));
    const config = configWithRemotes({
      ui: {
        development: "local:ui",
        production: "https://cdn/ui/",
        digest: { manifest: "versions/gone.json", integrity: sriFor(manifestBody) },
      },
      plugins: {
        auth: {
          name: "auth",
          development: "local:plugins/auth",
          production: "https://cdn/auth/",
          digest: { manifest: "versions/gone2.json", integrity: sriFor(manifestBody) },
        },
      },
    });

    const report = await verifyRollbackSnapshot(config, { fetchImpl: fetchMock as typeof fetch });

    expect(report.ok).toBe(false);
    expect(report.remotes).toHaveLength(2);
    expect(report.remotes.map((s) => s.remote).sort()).toEqual(["app.ui", "plugins.auth"]);
  });
});

describe("buildRollbackPayload", () => {
  it("stamps rolledBackFrom so the dedup comparison treats the republish as distinct state", () => {
    const target = {
      account: "a.near",
      app: {
        host: { development: "local:host", production: "https://cdn/host/" },
        ui: { development: "local:ui", production: "https://cdn/ui/" },
        api: { development: "local:api", production: "https://cdn/api/" },
      },
    } as Record<string, unknown>;
    const payload = buildRollbackPayload(target, "2026-01-01T00:00:00.000Z");

    expect(payload.rolledBackFrom).toBe("2026-01-01T00:00:00.000Z");
    expect(BosConfigSchema.parse(payload).rolledBackFrom).toBe("2026-01-01T00:00:00.000Z");
  });

  it("leaves the target config's other fields untouched", () => {
    const target = {
      account: "a.near",
      title: "t",
      app: {
        host: { development: "local:host", production: "https://cdn/host/" },
        ui: { development: "local:ui", production: "https://cdn/ui/" },
        api: { development: "local:api", production: "https://cdn/api/" },
      },
    } as Record<string, unknown>;
    const payload = buildRollbackPayload(target, "2026-01-01T00:00:00.000Z");

    expect(payload.title).toBe("t");
    expect(target).not.toHaveProperty("rolledBackFrom");
  });
});

describe("rollback dedup guard", () => {
  it("treats a rolledBackFrom-stamped payload as distinct from the live pointer", async () => {
    clearHttpCache();
    const liveConfig = {
      account: "dev.everything.near",
      domain: "everything.dev",
      app: {
        host: {
          development: "local:host",
          production: "https://cdn/host/",
          digest: { manifest: "versions/old.json", integrity: "sha384-old-pin" },
        },
        ui: { development: "local:ui", production: "https://cdn/ui/" },
        api: { development: "local:api", production: "https://cdn/api/" },
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ entries: [{ value: JSON.stringify(liveConfig) }] }), {
            status: 200,
          }),
      ),
    );
    const { isConfigAlreadyPublished } = await import("../../src/services/deploy/train");

    const unstamped = await isConfigAlreadyPublished({
      account: "dev.everything.near",
      gateway: "everything.dev",
      publishConfig: BosConfigSchema.parse(liveConfig),
    });
    const stamped = await isConfigAlreadyPublished({
      account: "dev.everything.near",
      gateway: "everything.dev",
      publishConfig: BosConfigSchema.parse(
        buildRollbackPayload(liveConfig as Record<string, unknown>, "2026-01-01T00:00:00.000Z"),
      ),
    });

    expect(unstamped).toBe(true);
    expect(stamped).toBe(false);
  });
});
