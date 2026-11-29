import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyDeployResults } from "../../src/services/deploy/integrity";
import { mergeAuthoredOverPublished } from "../../src/services/resolution/merge";
import type { BosConfig } from "../../src/types";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

const {
  buildWorkspaceTargetsMock,
  generateCodeArtifactsMock,
  fetchBosConfigFromFastKvMock,
  resolveSigningStrategyMock,
  openResolutionMock,
  collectDistFilesMock,
  uploadWorkspaceDistMock,
  uploadBundleMock,
  readBuildReportMock,
  platformUrlDeployEntriesMock,
  pluginUiUrlDeployEntriesMock,
  submitRegistryWriteMock,
  probeStorageOriginMock,
  checkPublishKeyHealthMock,
  fetchRegistryKeyMock,
} = vi.hoisted(() => ({
  buildWorkspaceTargetsMock: vi.fn(),
  generateCodeArtifactsMock: vi.fn(),
  fetchBosConfigFromFastKvMock: vi.fn(),
  resolveSigningStrategyMock: vi.fn(),
  openResolutionMock: vi.fn(),
  collectDistFilesMock: vi.fn(),
  uploadWorkspaceDistMock: vi.fn(),
  uploadBundleMock: vi.fn(),
  readBuildReportMock: vi.fn(),
  platformUrlDeployEntriesMock: vi.fn(() => []),
  pluginUiUrlDeployEntriesMock: vi.fn(() => []),
  submitRegistryWriteMock: vi.fn(),
  probeStorageOriginMock: vi.fn(),
  checkPublishKeyHealthMock: vi.fn(),
  // the pointer read is strict since #969 — a failure throws instead of
  // reading as "nothing published"; these trains publish onto an empty registry
  fetchRegistryKeyMock: vi.fn(async () => null),
}));

vi.mock("../../src/services/workspace/build-train", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/workspace/build-train")>();
  return { ...actual, buildWorkspaceTargets: buildWorkspaceTargetsMock };
});

vi.mock("../../src/services/codegen/artifacts", () => ({
  generateCodeArtifacts: generateCodeArtifactsMock,
}));

vi.mock("../../src/services/registry/fastkv", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/registry/fastkv")>();
  // the registry serves canonical payloads — local: dev targets stripped
  // (#584); the fixtures here are published-shape
  const canonical = async (...args: Parameters<typeof fetchBosConfigFromFastKvMock>) =>
    stripLocalDevelopmentTargets(await fetchBosConfigFromFastKvMock(...args));
  return {
    ...actual,
    fetchBosConfigFromFastKv: canonical,
    fetchPublishedConfigFromFastKv: canonical,
    fetchRegistryKey: fetchRegistryKeyMock,
  };
});

vi.mock("../../src/services/auth/near-signer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/auth/near-signer")>();
  return {
    ...actual,
    resolveSigningStrategy: resolveSigningStrategyMock,
    submitRegistryWrite: submitRegistryWriteMock,
  };
});

vi.mock("../../src/services/resolution/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/resolution/session")>();
  return { ...actual, openResolution: openResolutionMock };
});

vi.mock("../../src/services/deploy/storage", () => ({
  collectDistFiles: collectDistFilesMock,
  uploadWorkspaceDist: uploadWorkspaceDistMock,
  uploadBundle: uploadBundleMock,
}));

vi.mock("../../src/services/deploy/platform", () => ({
  platformUrlDeployEntries: platformUrlDeployEntriesMock,
  pluginUiUrlDeployEntries: pluginUiUrlDeployEntriesMock,
}));

vi.mock("../../src/services/deploy/version-manifest", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../src/services/deploy/version-manifest")>();
  return { ...actual, readBuildReport: readBuildReportMock };
});

vi.mock("../../src/services/deploy/cdn", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/deploy/cdn")>();
  return { ...actual, probeStorageOrigin: probeStorageOriginMock };
});

import { writeSessionHandle } from "../../src/services/auth/session";
import { publishToFastKv, realTrainDeps, type TrainDeps } from "../../src/services/deploy/train";
import { RegistryError } from "../../src/services/registry/client";
import { stripLocalDevelopmentTargets } from "../../src/services/resolution/merge";

const bosConfig = {
  account: "dev.everything.near",
  domain: "everything.dev",
  cdn: { origin: "https://cdn.example.test" },
  app: {
    host: { development: "local:host", production: "https://host.example" },
    ui: { development: "local:ui", production: "https://ui.example" },
    api: { development: "local:api", production: "https://api.example" },
  },
  plugins: {
    votes: {
      development: "local:plugins/votes",
      production: "https://votes.example",
    },
  },
} as BosConfig;

const baseInput = {
  bosConfig,
  runtimeConfig: null,
  env: "production" as const,
  build: true,
  dryRun: false,
  verbose: false,
  packages: "",
  privateKey: "ed25519:0000000000000000000000000000000000000000000000000000000000000000",
};

/** #783: the preflight key-health probe is an injected seam — the fake keeps
 * the suite hermetic without a module-level near-signer mock. */
const hermeticTrainDeps: TrainDeps = {
  ...realTrainDeps,
  preflight: { checkPublishKeyHealth: checkPublishKeyHealthMock },
};

/** A minimal real dist file — the merged SRI map is built from actual dist files. */
const HOST_DIST_FILE = {
  path: "remoteEntry.8f3ac1d2.js",
  bytes: new TextEncoder().encode("entry"),
};

let configDir: string;
let savedEnv: Record<string, string | undefined>;

const hostDeployEntry = {
  url: "https://host-v2.example",
  integrity: "sha384-host2",
  urlField: "app.host.production",
  integrityField: "app.host.integrity",
} as const;

function setupDeployTrain(): void {
  process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
  process.env.BOS_STORAGE_API_KEY = "api_ci_key";
  process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
  buildWorkspaceTargetsMock.mockResolvedValue({
    built: ["host"],
    skipped: [],
    deployResults: [{ key: "host", kind: "app", success: true }],
  });
  collectDistFilesMock.mockResolvedValue([HOST_DIST_FILE]);
  uploadWorkspaceDistMock.mockResolvedValue({
    stored: 1,
    totalBytes: 3,
    integrity: { "remoteEntry.8f3ac1d2.js": "sha384-entry" },
    storage: "s3",
  });
  readBuildReportMock.mockReturnValue({ entry: "remoteEntry.8f3ac1d2.js" });
  uploadBundleMock.mockImplementation(async (input: { files: Array<{ path: string }> }) => ({
    stored: 1,
    totalBytes: 3,
    integrity: { [input.files[0]!.path]: "sha384-manifest" },
    storage: "s3",
  }));
  platformUrlDeployEntriesMock.mockReturnValue([hostDeployEntry]);
}

describe("publishToFastKv preflight ordering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    probeStorageOriginMock.mockResolvedValue(undefined);
    readBuildReportMock.mockReturnValue(null);
    configDir = mkdtempSync(join(tmpdir(), "bos-preflight-"));
    savedEnv = {
      BOS_BUNDLE_CDN_ORIGIN: process.env.BOS_BUNDLE_CDN_ORIGIN,
      BOS_STORAGE_API_KEY: process.env.BOS_STORAGE_API_KEY,
      BOS_STORAGE_ORIGIN: process.env.BOS_STORAGE_ORIGIN,
      NEAR_PRIVATE_KEY: process.env.NEAR_PRIVATE_KEY,
      BOS_NEAR_PRIVATE_KEY: process.env.BOS_NEAR_PRIVATE_KEY,
    };
    delete process.env.BOS_BUNDLE_CDN_ORIGIN;
    delete process.env.BOS_STORAGE_API_KEY;
    delete process.env.BOS_STORAGE_ORIGIN;
    delete process.env.NEAR_PRIVATE_KEY;
    delete process.env.BOS_NEAR_PRIVATE_KEY;
    process.env.BOS_PUBLISH_CONFIRMATION_INTERVAL_MS = "1";

    resolveSigningStrategyMock.mockResolvedValue({
      strategy: "near-kit",
      privateKey: "ed25519:test",
      source: "provided",
    });
    checkPublishKeyHealthMock.mockResolvedValue({ ok: true });
    fetchRegistryKeyMock.mockReset();
    fetchRegistryKeyMock.mockResolvedValue(null);
    openResolutionMock.mockResolvedValue({ config: bosConfig, rawConfig: bosConfig } as never);
    writeFileSync(join(configDir, "bos.config.json"), JSON.stringify(bosConfig, null, 2));
  }, 120_000);

  afterEach(() => {
    rmSync(configDir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.restoreAllMocks();
  }, 120_000);

  /** Everything a train needs to get past preflight, the build and the
   * upload — so a test can aim at the release / compat legs that follow. */
  const stubBuildAndUpload = () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_API_KEY = "api_ci_key";
    process.env.BOS_STORAGE_ORIGIN = "upload.example.test";
    buildWorkspaceTargetsMock.mockResolvedValue({
      built: ["host"],
      skipped: [],
      deployResults: [{ key: "host", kind: "app", success: true }],
    });
    collectDistFilesMock.mockResolvedValue([HOST_DIST_FILE]);
    uploadWorkspaceDistMock.mockResolvedValue({
      stored: 1,
      totalBytes: 3,
      integrity: { "remoteEntry.8f3ac1d2.js": "sha384-entry" },
      storage: "s3",
    });
    readBuildReportMock.mockReturnValue({ entry: "remoteEntry.8f3ac1d2.js" });
    uploadBundleMock.mockImplementation(async (input: { files: Array<{ path: string }> }) => ({
      stored: 1,
      totalBytes: 3,
      integrity: { [input.files[0]!.path]: "sha384-manifest" },
      storage: "s3",
    }));
    fetchBosConfigFromFastKvMock.mockResolvedValue(bosConfig);
  };

  it("aborts before the build train when CDN storage credentials are missing", async () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
    fetchBosConfigFromFastKvMock.mockRejectedValue(new Error("No config found"));

    const result = await publishToFastKv({ ...baseInput, configDir }, hermeticTrainDeps);

    expect(result.status).toBe("error");
    expect(result.error).toContain("CDN deploy requires bundle-upload credentials");
    expect(result.error).toContain("BOS_STORAGE_API_KEY");
    expect(generateCodeArtifactsMock).not.toHaveBeenCalled();
    expect(buildWorkspaceTargetsMock).not.toHaveBeenCalled();
    expect(uploadWorkspaceDistMock).not.toHaveBeenCalled();
    expect(result.registryUrl).toContain("dev.everything.near");
  }, 120_000);

  it("aborts before the build train when the publish key is unhealthy on-chain", async () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
    checkPublishKeyHealthMock.mockResolvedValue({
      ok: false,
      error:
        "the signing key ed25519:deadbeef is not an access key on dev.everything.near — " +
        "re-mint with `bos login --key` and update NEAR_PRIVATE_KEY",
    });

    const result = await publishToFastKv({ ...baseInput, configDir }, hermeticTrainDeps);

    expect(result.status).toBe("error");
    expect(result.error).toContain("the signing key ed25519:deadbeef is not an access key");
    expect(result.error).toContain("bos login --key");
    expect(checkPublishKeyHealthMock).toHaveBeenCalled();
    expect(generateCodeArtifactsMock).not.toHaveBeenCalled();
    expect(buildWorkspaceTargetsMock).not.toHaveBeenCalled();
    expect(uploadWorkspaceDistMock).not.toHaveBeenCalled();
  }, 120_000);

  it("aborts before the build train on a session account mismatch", async () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_API_KEY = "api_ci_key";
    process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
    writeSessionHandle(configDir, {
      version: 1,
      credential: {
        kind: "session",
        apiKey: "api_session",
        apiKeyId: "key-1",
        accountId: "someone.else.near",
        label: "test",
        siteUrl: "https://site.example",
        createdAt: new Date().toISOString(),
        expiresAt: null,
      },
      publishKey: null,
      delegateKey: null,
    });

    // No explicit key and publish.auth pinned to the session: the session
    // guard fires (an implicit mismatched session would fall through to key).
    const result = await publishToFastKv(
      {
        ...baseInput,
        bosConfig: { ...bosConfig, publish: { auth: "session" } } as BosConfig,
        privateKey: undefined,
        configDir,
      },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("error");
    expect(result.error).toContain("someone.else.near");
    expect(buildWorkspaceTargetsMock).not.toHaveBeenCalled();
  }, 120_000);

  it("reads the registry before building and publishes when already up to date", async () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_API_KEY = "api_ci_key";
    process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
    buildWorkspaceTargetsMock.mockResolvedValue({ built: [], skipped: [], deployResults: [] });
    fetchBosConfigFromFastKvMock.mockResolvedValue(JSON.parse(JSON.stringify(bosConfig)));

    const result = await publishToFastKv({ ...baseInput, configDir }, hermeticTrainDeps);

    expect(result.status).toBe("published");
    expect(buildWorkspaceTargetsMock).toHaveBeenCalledTimes(1);
    expect(uploadWorkspaceDistMock).not.toHaveBeenCalled();
    expect(fetchBosConfigFromFastKvMock.mock.invocationCallOrder[0]).toBeLessThan(
      buildWorkspaceTargetsMock.mock.invocationCallOrder[0]!,
    );
  }, 120_000);

  it("an unreachable registry at the release classifier fails the train — never a guessed non-release", async () => {
    stubBuildAndUpload();
    fetchRegistryKeyMock.mockRejectedValue(
      new RegistryError({
        key: "apps/dev.everything.near/everything.dev/manifest.json",
        kind: "unreachable",
        cause: new Error("ECONNRESET"),
      }),
    );

    const result = await publishToFastKv(
      { ...baseInput, configDir, packages: "all" },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("error");
    expect(result.error).toContain("could not read the published platform release");
    expect(submitRegistryWriteMock).not.toHaveBeenCalled();
  }, 120_000);

  it("an unreachable version record fails the compat gate instead of skipping it", async () => {
    stubBuildAndUpload();
    // the manifest legs only compose against a real framework checkout
    symlinkSync(join(REPO_ROOT, "packages"), join(configDir, "packages"), "dir");
    copyFileSync(join(REPO_ROOT, "pnpm-workspace.yaml"), join(configDir, "pnpm-workspace.yaml"));
    const pointerVersion = (
      JSON.parse(readFileSync(join(REPO_ROOT, "packages/everything-dev/package.json"), "utf8")) as {
        version: string;
      }
    ).version;
    fetchRegistryKeyMock.mockImplementation(async (_accountId, _gatewayId, keyPath: string) => {
      if (keyPath === "manifest.json") {
        return { schemaVersion: 1, version: pointerVersion, digest: "a".repeat(64) };
      }
      throw new RegistryError({
        key: `apps/dev.everything.near/everything.dev/${keyPath}`,
        kind: "unreachable",
        cause: new Error("ECONNRESET"),
      });
    });

    const result = await publishToFastKv(
      { ...baseInput, configDir, packages: "all" },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("error");
    expect(result.error).toContain("the compat gate could not read the published version record");
    expect(result.error).toContain(`versions/${pointerVersion}.json`);
    expect(submitRegistryWriteMock).not.toHaveBeenCalled();
  }, 120_000);

  it("uploads workspace dists with the resolved storage credentials", async () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_API_KEY = "api_ci_key";
    process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
    buildWorkspaceTargetsMock.mockResolvedValue({
      built: ["host"],
      skipped: [],
      deployResults: [{ key: "host", kind: "app", success: true }],
    });
    collectDistFilesMock.mockResolvedValue([HOST_DIST_FILE]);
    uploadWorkspaceDistMock.mockResolvedValue({
      stored: 1,
      totalBytes: 3,
      integrity: { "remoteEntry.8f3ac1d2.js": "sha384-entry" },
      storage: "s3",
    });
    readBuildReportMock.mockReturnValue({ entry: "remoteEntry.8f3ac1d2.js" });
    uploadBundleMock.mockImplementation(async (input: { files: Array<{ path: string }> }) => ({
      stored: 1,
      totalBytes: 3,
      integrity: { [input.files[0]!.path]: "sha384-manifest" },
      storage: "s3",
    }));
    let fetchCalls = 0;
    fetchBosConfigFromFastKvMock.mockImplementation(async () => {
      fetchCalls += 1;
      return fetchCalls === 1 ? bosConfig : JSON.parse(JSON.stringify(bosConfig));
    });

    const result = await publishToFastKv(
      { ...baseInput, configDir, packages: "all" },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("published");
    expect(uploadWorkspaceDistMock).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: "https://upload.example.test",
        apiKey: "api_ci_key",
        account: "dev.everything.near",
        gateway: "everything.dev",
        workspace: "host",
      }),
    );
  }, 120_000);

  it("a packages-scoped publish (single-plugin redeploy) uploads and pins only the selected workspace", async () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_API_KEY = "api_ci_key";
    process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
    buildWorkspaceTargetsMock.mockResolvedValue({
      built: ["votes"],
      skipped: ["host", "ui", "api"],
      deployResults: [{ key: "votes", kind: "plugin", success: true }],
    });
    collectDistFilesMock.mockResolvedValue([HOST_DIST_FILE]);
    uploadWorkspaceDistMock.mockResolvedValue({
      stored: 1,
      totalBytes: 3,
      integrity: { "remoteEntry.8f3ac1d2.js": "sha384-entry" },
      storage: "s3",
    });
    readBuildReportMock.mockReturnValue({ entry: "remoteEntry.8f3ac1d2.js" });
    uploadBundleMock.mockImplementation(async (input: { files: Array<{ path: string }> }) => ({
      stored: 1,
      totalBytes: 3,
      integrity: { [input.files[0]!.path]: "sha384-manifest" },
      storage: "s3",
    }));
    fetchBosConfigFromFastKvMock.mockResolvedValue(JSON.parse(JSON.stringify(bosConfig)));

    const result = await publishToFastKv(
      { ...baseInput, configDir, packages: "votes" },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("published");
    // Flat slot-root upload + the immutable version-dir copy (#826) — both scoped to the selected workspace.
    expect(uploadWorkspaceDistMock).toHaveBeenCalledTimes(2);
    expect(uploadWorkspaceDistMock).toHaveBeenCalledWith(
      expect.objectContaining({ workspace: "votes" }),
    );
    const distCalls = uploadWorkspaceDistMock.mock.calls as Array<
      [{ workspace: string; files: Array<{ path: string }> }]
    >;
    for (const [call] of distCalls) {
      expect(call.workspace).toBe("votes");
    }
  }, 120_000);

  it("aborts before publish when the receiving storage backend is in-memory", async () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_API_KEY = "api_ci_key";
    process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
    buildWorkspaceTargetsMock.mockResolvedValue({
      built: ["host"],
      skipped: [],
      deployResults: [{ key: "host", kind: "app", success: true }],
    });
    collectDistFilesMock.mockResolvedValue([HOST_DIST_FILE]);
    uploadWorkspaceDistMock.mockResolvedValue({
      stored: 1,
      totalBytes: 3,
      integrity: { "remoteEntry.8f3ac1d2.js": "sha384-entry" },
      storage: "memory",
    });
    readBuildReportMock.mockReturnValue({ entry: "remoteEntry.8f3ac1d2.js" });
    uploadBundleMock.mockImplementation(async (input: { files: Array<{ path: string }> }) => ({
      stored: 1,
      totalBytes: 3,
      integrity: { [input.files[0]!.path]: "sha384-manifest" },
      storage: "memory",
    }));
    fetchBosConfigFromFastKvMock.mockResolvedValue(JSON.parse(JSON.stringify(bosConfig)));

    const result = await publishToFastKv(
      { ...baseInput, configDir, packages: "all" },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("error");
    expect(result.error).toContain("BOS_STORAGE_*");
  }, 120_000);

  it("aborts the train when an uploaded dist cannot pin a version manifest (no build report)", async () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_API_KEY = "api_ci_key";
    process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
    buildWorkspaceTargetsMock.mockResolvedValue({
      built: ["host"],
      skipped: [],
      deployResults: [{ key: "host", kind: "app", success: true }],
    });
    collectDistFilesMock.mockResolvedValue([HOST_DIST_FILE]);
    uploadWorkspaceDistMock.mockResolvedValue({
      stored: 1,
      totalBytes: 3,
      integrity: { "remoteEntry.js": "sha384-entry" },
      storage: "s3",
    });
    fetchBosConfigFromFastKvMock.mockResolvedValue(JSON.parse(JSON.stringify(bosConfig)));

    const result = await publishToFastKv(
      { ...baseInput, configDir, packages: "all" },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("error");
    expect(result.error).toContain("version manifest missing");
    expect(result.error).toContain("host");
    expect(uploadBundleMock).not.toHaveBeenCalled();
  }, 120_000);

  it("pins the version manifest: composes from the server SRI map, uploads it, passes the pointer", async () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_API_KEY = "api_ci_key";
    process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
    buildWorkspaceTargetsMock.mockResolvedValue({
      built: ["host"],
      skipped: [],
      deployResults: [{ key: "host", kind: "app", success: true }],
    });
    collectDistFilesMock.mockResolvedValue([HOST_DIST_FILE]);
    uploadWorkspaceDistMock.mockResolvedValue({
      stored: 1,
      totalBytes: 3,
      integrity: { "remoteEntry.8f3ac1d2.js": "sha384-entry" },
      storage: "s3",
    });
    readBuildReportMock.mockReturnValue({ entry: "remoteEntry.8f3ac1d2.js" });
    uploadBundleMock.mockImplementation(async (input: { files: Array<{ path: string }> }) => ({
      stored: 1,
      totalBytes: 3,
      integrity: { [input.files[0]!.path]: "sha384-manifest" },
      storage: "s3",
    }));
    fetchBosConfigFromFastKvMock.mockResolvedValue(JSON.parse(JSON.stringify(bosConfig)));

    const result = await publishToFastKv(
      { ...baseInput, configDir, packages: "all" },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("published");
    expect(uploadBundleMock).toHaveBeenCalledTimes(1);
    expect(platformUrlDeployEntriesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        digest: {
          file: expect.stringMatching(/^versions\/[0-9a-f]{16}\.json$/),
          integrity: "sha384-manifest",
          storage: "s3",
        },
      }),
    );
  }, 120_000);

  it("a config-only publish (build: false) never invokes the build train", async () => {
    buildWorkspaceTargetsMock.mockResolvedValue({ built: [], skipped: [], deployResults: [] });
    fetchBosConfigFromFastKvMock.mockResolvedValue(JSON.parse(JSON.stringify(bosConfig)));

    const result = await publishToFastKv(
      { ...baseInput, configDir, build: false },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("published");
    expect(generateCodeArtifactsMock).not.toHaveBeenCalled();
    expect(buildWorkspaceTargetsMock).not.toHaveBeenCalled();
    expect(uploadWorkspaceDistMock).not.toHaveBeenCalled();
  }, 120_000);

  it("config-only publish on a TS-form project merges authored edits over the published config", async () => {
    rmSync(join(configDir, "bos.config.json"));
    writeFileSync(join(configDir, "bos.app.ts"), "export default {};");
    const authored = {
      account: "dev.everything.near",
      domain: "everything.dev",
      title: "Edited Title",
      app: {
        host: { development: "local:host" },
        ui: { development: "local:ui" },
        api: { development: "local:api" },
      },
      plugins: { votes: { development: "local:plugins/votes" } },
    };
    const published = {
      account: "dev.everything.near",
      domain: "everything.dev",
      title: "Old Title",
      app: {
        host: { development: "local:host", production: "https://host.example" },
        ui: {
          development: "local:ui",
          production: "https://ui.example",
          integrity: "sha384-ui",
        },
        api: { development: "local:api", production: "https://api.example" },
      },
      plugins: {
        votes: { development: "local:plugins/votes", production: "https://votes.example" },
      },
    };
    const merged = mergeAuthoredOverPublished(published as never, authored as never);
    // Behavior-keyed: reads serve the pre-publish bytes until the submit has
    // happened, then the read-back serves the merged config — another
    // pre-submit train read must not re-choreograph this mock.
    fetchBosConfigFromFastKvMock.mockImplementation(async () => {
      if (submitRegistryWriteMock.mock.calls.length === 0) return structuredClone(published);
      return structuredClone(merged);
    });
    openResolutionMock.mockResolvedValue({ config: bosConfig, rawConfig: authored } as never);
    submitRegistryWriteMock.mockResolvedValue({ success: true, txHash: "tx-1" });

    const result = await publishToFastKv(
      { ...baseInput, configDir, build: false },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("published");
    expect(result.publishConfig?.title).toBe("Edited Title");
    expect((result.publishConfig as any).app.ui.production).toBe("https://ui.example");
    expect((result.publishConfig as any).plugins.votes.production).toBe("https://votes.example");
    expect(submitRegistryWriteMock).toHaveBeenCalledTimes(1);
    const call = submitRegistryWriteMock.mock.calls[0]?.[0] as {
      args: Record<string, string>;
    };
    const payload = JSON.parse(
      call.args["apps/dev.everything.near/everything.dev/bos.config.json"],
    );
    expect(payload.title).toBe("Edited Title");
    expect(payload.app.ui.production).toBe("https://ui.example");
    expect(existsSync(join(configDir, "bos.config.json"))).toBe(false);
  }, 120_000);

  it("config-only publish on a TS-form project with no published config does not crash", async () => {
    rmSync(join(configDir, "bos.config.json"));
    writeFileSync(join(configDir, "bos.app.ts"), "export default {};");
    const raw = JSON.parse(JSON.stringify(bosConfig));
    const payload = mergeAuthoredOverPublished({} as never, raw as never);
    let fetchCalls = 0;
    fetchBosConfigFromFastKvMock.mockImplementation(async () => {
      fetchCalls += 1;
      if (fetchCalls <= 2) throw new Error("No config found");
      return JSON.parse(JSON.stringify(payload));
    });
    openResolutionMock.mockResolvedValue({ config: bosConfig, rawConfig: raw } as never);
    submitRegistryWriteMock.mockResolvedValue({ success: true, txHash: "tx-1" });

    const result = await publishToFastKv(
      { ...baseInput, configDir, build: false },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("published");
  }, 120_000);

  it("config-only publish on a TS-form project aborts when the registry is unreachable", async () => {
    rmSync(join(configDir, "bos.config.json"));
    writeFileSync(join(configDir, "bos.app.ts"), "export default {};");
    fetchBosConfigFromFastKvMock.mockRejectedValue(new Error("fetch failed: ECONNRESET"));
    openResolutionMock.mockResolvedValue({
      config: bosConfig,
      rawConfig: JSON.parse(JSON.stringify(bosConfig)),
    } as never);

    const result = await publishToFastKv(
      { ...baseInput, configDir, build: false },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("error");
    expect(result.error).toContain("Cannot read the currently published config");
    expect(submitRegistryWriteMock).not.toHaveBeenCalled();
  }, 120_000);

  it("deploy write-back stays off the authoring surface for TS-form", async () => {
    rmSync(join(configDir, "bos.config.json"));
    writeFileSync(join(configDir, "bos.app.ts"), "export default {};");
    setupDeployTrain();
    // order-independence: the submit mock is cleared (implementations leak
    // across clearAllMocks) — set it explicitly instead of relying on a
    // previous test having done so
    submitRegistryWriteMock.mockResolvedValue({ success: true, txHash: "tx-1" });
    const merged = applyDeployResults(bosConfig as unknown as Record<string, unknown>, [
      hostDeployEntry,
    ]);
    let fetchCalls = 0;
    fetchBosConfigFromFastKvMock.mockImplementation(async () => {
      fetchCalls += 1;
      return fetchCalls <= 2
        ? JSON.parse(JSON.stringify(bosConfig))
        : JSON.parse(JSON.stringify(merged));
    });

    const result = await publishToFastKv(
      { ...baseInput, configDir, packages: "all" },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("published");
    expect((result.publishConfig as any).app.host.production).toBe("https://host-v2.example");
    expect(existsSync(join(configDir, "bos.config.json"))).toBe(false);
  }, 120_000);

  it("deploy write-back still records pipeline state in bos.config.json for JSON-form", async () => {
    setupDeployTrain();
    const merged = applyDeployResults(bosConfig as unknown as Record<string, unknown>, [
      hostDeployEntry,
    ]);
    let fetchCalls = 0;
    fetchBosConfigFromFastKvMock.mockImplementation(async () => {
      fetchCalls += 1;
      return fetchCalls <= 2
        ? JSON.parse(JSON.stringify(bosConfig))
        : JSON.parse(JSON.stringify(merged));
    });

    const result = await publishToFastKv(
      { ...baseInput, configDir, packages: "all" },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("published");
    const written = JSON.parse(readFileSync(join(configDir, "bos.config.json"), "utf-8")) as {
      app: { host: { production?: string } };
    };
    expect(written.app.host.production).toBe("https://host-v2.example");
  }, 120_000);

  it("aborts at preflight when the canonicalized payload would not boot — before any registry write", async () => {
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_API_KEY = "api_ci_key";
    process.env.BOS_STORAGE_ORIGIN = "https://upload.example.test";
    setupDeployTrain();
    const drifted = JSON.parse(JSON.stringify(bosConfig)) as Record<string, unknown>;
    delete (drifted.app as Record<string, unknown>).api;
    openResolutionMock.mockResolvedValue({ config: bosConfig, rawConfig: drifted } as never);
    fetchBosConfigFromFastKvMock.mockResolvedValue(JSON.parse(JSON.stringify(bosConfig)));

    const result = await publishToFastKv(
      { ...baseInput, configDir, packages: "all" },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("error");
    expect(result.error).toContain("fails a consumer boot");
    expect(result.error).toContain("app.api");
    expect(submitRegistryWriteMock).not.toHaveBeenCalled();
  }, 120_000);
});
