import type { RuntimeConfig } from "everything-dev/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyMock = vi.hoisted(() => ({
  fetchVerified: vi.fn().mockResolvedValue(undefined),
}));

const versionManifestMock = vi.hoisted(() => ({
  resolveRemoteVersion: vi.fn().mockResolvedValue({ entryIntegrity: "sha384-parent-fresh" }),
}));

const registryMock = vi.hoisted(() => ({
  read: vi.fn(),
}));

vi.mock("everything-dev/verify", async (importOriginal) => {
  const actual = await importOriginal<typeof import("everything-dev/verify")>();
  return {
    ...actual,
    fetchVerified: (...args: unknown[]) => verifyMock.fetchVerified(...args),
  };
});
vi.mock("everything-dev/deploy/version-manifest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("everything-dev/deploy/version-manifest")>();
  return {
    ...actual,
    resolveRemoteVersion: (...args: unknown[]) => versionManifestMock.resolveRemoteVersion(...args),
  };
});
vi.mock("everything-dev/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("everything-dev/registry")>();
  return {
    ...actual,
    registryClientShape: {
      ...actual.registryClientShape,
      read: (...args: unknown[]) => registryMock.read(...args),
    },
  };
});

const { verifyCurrentEntries } = await import("../../src/services/snapshot-watch");

const consumerConfig = {
  env: "production",
  account: "consumer.near",
  domain: "consumer.dev",
  ui: {
    name: "ui",
    url: "https://cdn.example.test/ui/",
    entry: "https://cdn.example.test/ui/mf-manifest.json",
    source: "remote",
    integrity: "sha384-core",
  },
  plugins: {
    appb: {
      name: "appb",
      url: "https://cdn.example.test/appb-api",
      entry: "https://cdn.example.test/appb-api/mf-manifest.json",
      source: "remote",
      extendsRef: "bos://appb.near/appb.dev",
      ui: {
        name: "appb-ui",
        url: "https://cdn.example.test/appb-ui",
        entry: "https://cdn.example.test/appb-ui/mf-manifest.json",
        source: "remote",
        integrity: "sha384-pulled-stale",
      },
    },
  },
} as unknown as RuntimeConfig;

const parentConfig = {
  account: "appb.near",
  domain: "appb.dev",
  app: {
    ui: {
      development: "local:ui",
      production: "https://cdn.example.test/appb-core/",
      pin: {
        manifest: "versions/aaaaaaaaaaaaaaaa.json",
        integrity: "sha384-parent-pin",
      },
    },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  registryMock.read.mockResolvedValue(parentConfig);
  versionManifestMock.resolveRemoteVersion.mockResolvedValue({
    entryIntegrity: "sha384-parent-fresh",
  });
});

describe("verifyCurrentEntries — app-pulled ui extends (#1036)", () => {
  it("verifies a pulled app ui against the parent's app.ui pin when the parent has no plugins.<key>.ui", async () => {
    await verifyCurrentEntries(consumerConfig);

    expect(registryMock.read).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "runtimeConfig", ref: "bos://appb.near/appb.dev" }),
    );
    expect(versionManifestMock.resolveRemoteVersion).toHaveBeenCalledWith({
      base: "https://cdn.example.test/appb-core/",
      digest: { manifest: "versions/aaaaaaaaaaaaaaaa.json", integrity: "sha384-parent-pin" },
    });
    expect(verifyMock.fetchVerified).toHaveBeenCalledWith({
      url: "https://cdn.example.test/appb-ui",
      expected: "sha384-parent-fresh",
    });
    expect(verifyMock.fetchVerified).not.toHaveBeenCalledWith(
      expect.objectContaining({ expected: "sha384-pulled-stale" }),
    );
  });

  it("still prefers a plugins.<key>.ui pin on the parent when one exists", async () => {
    registryMock.read.mockResolvedValue({
      ...parentConfig,
      plugins: {
        appb: {
          production: "https://cdn.example.test/appb-plugin-api/",
          ui: {
            production: "https://cdn.example.test/appb-plugin-ui/",
            pin: {
              manifest: "versions/bbbbbbbbbbbbbbbb.json",
              integrity: "sha384-plugin-ui-pin",
            },
          },
        },
      },
    });

    await verifyCurrentEntries(consumerConfig);

    expect(versionManifestMock.resolveRemoteVersion).toHaveBeenCalledWith({
      base: "https://cdn.example.test/appb-plugin-ui/",
      digest: { manifest: "versions/bbbbbbbbbbbbbbbb.json", integrity: "sha384-plugin-ui-pin" },
    });
    expect(verifyMock.fetchVerified).toHaveBeenCalledWith({
      url: "https://cdn.example.test/appb-ui",
      expected: "sha384-parent-fresh",
    });
  });

  it("keeps direct SRI verification for extends-free remotes", async () => {
    await verifyCurrentEntries(consumerConfig);
    expect(verifyMock.fetchVerified).toHaveBeenCalledWith({
      url: "https://cdn.example.test/ui/",
      expected: "sha384-core",
    });
  });
});
