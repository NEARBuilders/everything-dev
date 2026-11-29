import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BosConfig } from "../../src/types";

const { fetchBosConfigFromFastKvMock, resolveSigningStrategyMock, submitRegistryWriteMock } =
  vi.hoisted(() => ({
    fetchBosConfigFromFastKvMock: vi.fn(),
    resolveSigningStrategyMock: vi.fn(),
    submitRegistryWriteMock: vi.fn(),
  }));

vi.mock("../../src/services/registry/fastkv", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/registry/fastkv")>();
  return { ...actual, fetchBosConfigFromFastKv: fetchBosConfigFromFastKvMock };
});

vi.mock("../../src/services/auth/near-signer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/auth/near-signer")>();
  return {
    ...actual,
    resolveSigningStrategy: resolveSigningStrategyMock,
    submitRegistryWrite: submitRegistryWriteMock,
  };
});

vi.mock("../../src/services/codegen/artifacts", () => ({ generateCodeArtifacts: vi.fn() }));
vi.mock("../../src/services/workspace/build-train", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/workspace/build-train")>();
  return {
    ...actual,
    buildWorkspaceTargets: vi.fn().mockResolvedValue({
      built: ["ui"],
      skipped: [],
      deployResults: [{ key: "ui", kind: "app", success: true }],
    }),
  };
});
vi.mock("../../src/services/resolution/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/resolution/session")>();
  return { ...actual, openResolution: vi.fn() };
});

import { publishToFastKv, realTrainDeps, type TrainDeps } from "../../src/services/deploy/train";
import { openResolution } from "../../src/services/resolution/session";
import { buildWorkspaceTargets } from "../../src/services/workspace/build-train";

const hermeticTrainDeps: TrainDeps = {
  ...realTrainDeps,
  preflight: { checkPublishKeyHealth: async () => ({ ok: true }) },
};

const sriOf = (content: Buffer | string) =>
  `sha384-${createHash("sha384").update(content).digest("base64")}`;

/** Mock storage origin: the /api/storage/bundles route contract (server-computed SRI) + GET serving + mcp probe + failure injection. */
class MockStorage {
  readonly objects = new Map<string, { bytes: Buffer; sri: string }>();
  /** every successfully stored batch (workspace + object paths) — upload-count assertions */
  readonly batches: Array<{ workspace: string; paths: string[] }> = [];
  private failBatches = 0;
  private killSockets = false;
  private readonly server: Server;
  readonly ready: Promise<void>;
  origin = "";

  constructor() {
    this.server = createServer((req, res) => this.handle(req, res));
    this.ready = new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", () => {
        this.origin = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
        resolve();
      });
    });
  }

  /** Fail the next N upload batch requests with a 500 (the train-killing injection). */
  injectFailures(count: number) {
    this.failBatches = count;
  }

  /** Kill the socket mid-request (the 2026-09-30 transport-failure mode). */
  injectSocketKills() {
    this.killSockets = true;
  }

  key(account: string, gateway: string, workspace: string, path: string) {
    return `${account}/${gateway}/${workspace}/${path}`;
  }

  get(account: string, gateway: string, workspace: string, path: string) {
    return this.objects.get(this.key(account, gateway, workspace, path)) ?? null;
  }

  async fetch(account: string, gateway: string, workspace: string, path: string) {
    const response = await fetch(
      `${this.origin}/bundles/${account}/${gateway}/${workspace}/${path}`,
    );
    return response.ok ? await response.text() : null;
  }

  private handle(
    req: import("node:http").IncomingMessage,
    res: import("node:http").ServerResponse,
  ) {
    const url = req.url ?? "";
    if (this.killSockets && req.method === "POST") {
      req.socket.destroy();
      return;
    }
    if (req.method === "GET" && url === "/.well-known/mcp.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ mcp: { endpoint: "/api/mcp" } }));
      return;
    }
    if (req.method === "GET" && url.startsWith("/bundles/")) {
      const object = [...this.objects.entries()].find(([key]) => url.includes(key));
      if (object) {
        res.writeHead(200, { "content-type": "application/octet-stream" });
        res.end(object[1].bytes);
        return;
      }
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.method === "POST" && url === "/api/storage/bundles") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        if (this.failBatches > 0) {
          this.failBatches -= 1;
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "injected storage failure" }));
          return;
        }
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          account: string;
          gateway: string;
          workspace: string;
          files: Array<{ path: string; contentBase64: string }>;
        };
        const integrity: Record<string, string> = {};
        let totalBytes = 0;
        for (const file of body.files) {
          const bytes = Buffer.from(file.contentBase64, "base64");
          const sri = sriOf(bytes);
          this.objects.set(this.key(body.account, body.gateway, body.workspace, file.path), {
            bytes,
            sri,
          });
          integrity[file.path] = sri;
          totalBytes += bytes.byteLength;
        }
        this.batches.push({
          workspace: body.workspace,
          paths: body.files.map((f) => f.path),
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({ stored: body.files.length, totalBytes, integrity, storage: "s3" }),
        );
      });
      return;
    }
    res.writeHead(404);
    res.end();
  }

  close() {
    this.server.close();
  }
}

const bosConfig = {
  account: "dev.everything.near",
  domain: "everything.dev",
  cdn: { origin: "https://cdn.example.test" },
  app: {
    host: { development: "local:host", production: "https://cdn.example.test/host/" },
    ui: { development: "local:ui", production: "https://cdn.example.test/ui/" },
    api: { development: "local:api", production: "https://cdn.example.test/api/" },
  },
} as unknown as BosConfig;

/** A fixture ui dist: hashed entry + legacy alias + hashed browser manifest + build report. */
function writeDist(distRoot: string, version: "v1" | "v2") {
  const entryContent = `console.log("${version} entry");`;
  const entryHash = createHash("sha256").update(entryContent).digest("hex").slice(0, 16);
  const entryName = `remoteEntry.${entryHash}.js`;
  const manifestDoc = JSON.stringify({ metaData: { publicPath: "auto" }, version });
  const manifestHash = createHash("sha256").update(manifestDoc).digest("hex").slice(0, 16);
  const manifestName = `mf-manifest.${manifestHash}.json`;

  writeFileSync(join(distRoot, entryName), entryContent);
  writeFileSync(join(distRoot, "remoteEntry.js"), entryContent);
  writeFileSync(join(distRoot, manifestName), manifestDoc);
  writeFileSync(join(distRoot, "mf-manifest.json"), manifestDoc);
  writeFileSync(
    join(distRoot, "build-report.json"),
    `${JSON.stringify({ entry: entryName, browserManifest: manifestName }, null, 2)}\n`,
  );
  return { entryName, manifestName, entryContent, manifestDoc };
}

describe("an aborted deploy train is a no-op (ticket 05)", () => {
  let storage: MockStorage;
  let configDir: string;
  let savedEnv: Record<string, string | undefined>;
  let publishedPayloads: Array<Record<string, unknown>>;

  beforeEach(async () => {
    storage = new MockStorage();
    await storage.ready;
    const originalFetch = globalThis.fetch.bind(globalThis);
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const inputUrl =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(inputUrl);
      if (url.hostname.endsWith("fastnear.com")) {
        // Missing config reads as "first publish"; an absent (404) pointer classifies the release leg from live state; a read *failure* hard-fails (#573); empty history means no rollback base.
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      if (url.origin === "https://cdn.example.test") {
        return originalFetch(new URL(`${url.pathname}${url.search}`, storage.origin), init);
      }
      return originalFetch(input, init);
    });
    configDir = mkdtempSync(join(tmpdir(), "bos-aborted-train-"));
    savedEnv = {
      BOS_BUNDLE_CDN_ORIGIN: process.env.BOS_BUNDLE_CDN_ORIGIN,
      BOS_STORAGE_ORIGIN: process.env.BOS_STORAGE_ORIGIN,
      BOS_STORAGE_API_KEY: process.env.BOS_STORAGE_API_KEY,
    };
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_ORIGIN = storage.origin;
    process.env.BOS_STORAGE_API_KEY = "edk_test";

    mkdirSync(join(configDir, "host"), { recursive: true });
    mkdirSync(join(configDir, "api"), { recursive: true });
    mkdirSync(join(configDir, "ui", "dist"), { recursive: true });
    writeFileSync(join(configDir, "bos.config.json"), JSON.stringify(bosConfig, null, 2));

    resolveSigningStrategyMock.mockResolvedValue({
      strategy: "near-kit",
      privateKey: "ed25519:test",
      source: "provided",
    });
    vi.mocked(openResolution).mockResolvedValue({
      config: bosConfig,
      rawConfig: bosConfig,
    } as never);
    submitRegistryWriteMock.mockImplementation(async (tx: { args: Record<string, string> }) => {
      publishedPayloads.push(JSON.parse(Object.values(tx.args)[0]!));
      return { success: true, txHash: "tx_test" };
    });
    fetchBosConfigFromFastKvMock.mockImplementation(async () => {
      const last = publishedPayloads[publishedPayloads.length - 1];
      return last ? JSON.parse(JSON.stringify(last)) : Promise.reject(new Error("No config found"));
    });

    publishedPayloads = [];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    storage.close();
    rmSync(configDir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const runDeploy = () =>
    publishToFastKv(
      {
        bosConfig,
        runtimeConfig: null,
        configDir,
        env: "production",
        build: true,
        dryRun: false,
        verbose: false,
        packages: "all",
        network: "mainnet",
        privateKey: "ed25519:test",
      },
      hermeticTrainDeps,
    );

  it("v1 deploys, pins its version manifest, and stores its bytes", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1");

    const result = await runDeploy();

    expect(result.status).toBe("published");
    expect(publishedPayloads).toHaveLength(1);
    const ui = (publishedPayloads[0] as { app: { ui: Record<string, string> } }).app.ui;
    expect(ui.digest.manifest).toMatch(/^versions\/[0-9a-f]{16}\.json$/);

    const stored = storage.get("dev.everything.near", "everything.dev", "ui", ui.digest.manifest);
    expect(stored).not.toBeNull();
    expect(stored!.sri).toBe(ui.digest.integrity);
  });

  it("an aborted v2 train leaves v1's pointer, bytes, and SRI fully live", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1");
    await runDeploy();
    const v1Ui = (publishedPayloads[0] as { app: { ui: Record<string, string> } }).app.ui;
    const v1EntryPath = JSON.parse(
      storage
        .get("dev.everything.near", "everything.dev", "ui", v1Ui.digest.manifest)!
        .bytes.toString("utf8"),
    ) as { entry: string };

    // v2: different bytes → different hashes → a different version id
    writeDist(dist, "v2");
    storage.injectFailures(10); // every batch 500s — the train dies mid-flight
    const result = await runDeploy();

    expect(result.status).toBe("error");
    // the published pointer is untouched
    expect(publishedPayloads).toHaveLength(1);
    // v1's pinned bytes are byte-identical and SRI-verified on the storage
    const v1Entry = storage.get("dev.everything.near", "everything.dev", "ui", v1EntryPath.entry);
    expect(v1Entry!.bytes.toString("utf8")).toBe('console.log("v1 entry");');
    expect(v1Entry!.sri).toBe(sriOf(v1Entry!.bytes));
    const v1Manifest = storage.get(
      "dev.everything.near",
      "everything.dev",
      "ui",
      v1Ui.digest.manifest,
    );
    expect(v1Manifest!.sri).toBe(v1Ui.digest.integrity);
  });

  it("a socket-kill v2 train (the 2026-09-30 transport failure) also leaves v1 fully live", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1");
    await runDeploy();
    const v1Ui = (publishedPayloads[0] as { app: { ui: Record<string, string> } }).app.ui;
    const v1EntryName = JSON.parse(
      storage
        .get("dev.everything.near", "everything.dev", "ui", v1Ui.digest.manifest)!
        .bytes.toString("utf8"),
    ).entry as string;

    writeDist(dist, "v2");
    storage.injectSocketKills();
    const result = await runDeploy();

    expect(result.status).toBe("error");
    expect(result.error).toContain("fetch failed");
    expect(publishedPayloads).toHaveLength(1);
    // GET serving: v1's pinned entry + manifest still serve their exact bytes
    const servedEntry = await storage.fetch(
      "dev.everything.near",
      "everything.dev",
      "ui",
      v1EntryName,
    );
    expect(servedEntry).toBe('console.log("v1 entry");');
    const servedManifest = await storage.fetch(
      "dev.everything.near",
      "everything.dev",
      "ui",
      v1Ui.digest.manifest,
    );
    expect(servedManifest).not.toBeNull();
    expect(
      storage.get("dev.everything.near", "everything.dev", "ui", v1Ui.digest.manifest)!.sri,
    ).toBe(v1Ui.digest.integrity);
  });

  it("a completed v2 train switches the pointer atomically; v1 bytes stay servable", async () => {
    const dist = join(configDir, "ui", "dist");
    const v1 = writeDist(dist, "v1");
    await runDeploy();
    const v1Ui = (publishedPayloads[0] as { app: { ui: Record<string, string> } }).app.ui;
    const v1EntryName = JSON.parse(
      storage
        .get("dev.everything.near", "everything.dev", "ui", v1Ui.digest.manifest)!
        .bytes.toString("utf8"),
    ).entry as string;

    writeDist(dist, "v2");
    const result = await runDeploy();

    expect(result.status).toBe("published");
    expect(publishedPayloads).toHaveLength(2);
    const v2Ui = (publishedPayloads[1] as { app: { ui: Record<string, string> } }).app.ui;
    expect(v2Ui.digest.manifest).not.toBe(v1Ui.digest.manifest);

    // retention: v1's hashed entry + version manifest are still exactly v1's bytes
    const v1Entry = storage.get("dev.everything.near", "everything.dev", "ui", v1EntryName);
    expect(v1Entry!.bytes.toString("utf8")).toBe(v1.entryContent);
    const v1Manifest = storage.get(
      "dev.everything.near",
      "everything.dev",
      "ui",
      v1Ui.digest.manifest,
    );
    expect(v1Manifest!.bytes.toString("utf8")).toContain("mf-manifest");
    expect(v1Manifest!.sri).toBe(v1Ui.digest.integrity);
  });

  it("an unchanged redeploy diff-skips every dist file and republishes nothing", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1");
    const first = await runDeploy();
    expect(first.status).toBe("published");
    const v1Ui = (publishedPayloads[0] as { app: { ui: Record<string, string> } }).app.ui;
    const batchesAfterFirst = storage.batches.length;

    const second = await runDeploy();

    expect(second.status).toBe("published");
    // identical published config → no new transaction
    expect(publishedPayloads).toHaveLength(1);
    // only the (idempotent) manifest upload ran; every dist file diff-skipped
    const secondBatches = storage.batches.slice(batchesAfterFirst);
    expect(secondBatches.map((batch) => batch.workspace)).toEqual(["ui"]);
    expect(secondBatches[0]!.paths).toEqual([v1Ui.digest.manifest]);
    // the pointer file recorded the live pin for the next diff
    const state = JSON.parse(
      readFileSync(join(configDir, ".bos", "deploy-state.json"), "utf8"),
    ) as { apps: Record<string, Record<string, { manifest: string; integrity: string }>> };
    expect(state.apps["dev.everything.near/everything.dev"].ui).toEqual({
      manifest: v1Ui.digest.manifest,
      integrity: v1Ui.digest.integrity,
    });
  });

  it("a redeploy with one added file uploads only that file and carries the unchanged SRIs", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1");
    await runDeploy();
    const v1Ui = (publishedPayloads[0] as { app: { ui: Record<string, string> } }).app.ui;
    const v1Manifest = JSON.parse(
      storage
        .get("dev.everything.near", "everything.dev", "ui", v1Ui.digest.manifest)!
        .bytes.toString("utf8"),
    ) as { files: Record<string, string> };
    const batchesAfterFirst = storage.batches.length;

    const addedPath = "static/js/async/added.1a2b3c4d.js";
    mkdirSync(join(dist, "static/js/async"), { recursive: true });
    writeFileSync(join(dist, addedPath), "console.log('added');");
    const result = await runDeploy();

    expect(result.status).toBe("published");
    expect(publishedPayloads).toHaveLength(2);
    const v2Ui = (publishedPayloads[1] as { app: { ui: Record<string, string> } }).app.ui;
    // the files map changed → a new version id, even though the entry is unchanged
    expect(v2Ui.digest.manifest).not.toBe(v1Ui.digest.manifest);

    // exactly the added file + the manifest crossed the wire on the slot-root
    // (latest) leg — unchanged files skipped; the version-dir copy (#826)
    // carries the whole dist under the new content-addressed directory
    const isDirCopy = (path: string) => /^versions\/[0-9a-f]{16}\//.test(path);
    const secondBatches = storage.batches.slice(batchesAfterFirst);
    const flatPaths = secondBatches
      .filter((batch) => !batch.paths.some(isDirCopy))
      .flatMap((batch) => batch.paths);
    expect([...flatPaths].sort()).toEqual(
      [addedPath, v2Ui.digest.manifest].sort((a, b) => a.localeCompare(b)),
    );
    const dirBatch = secondBatches.find((batch) => batch.paths.some(isDirCopy));
    expect(dirBatch).toBeDefined();
    expect(dirBatch!.paths).toHaveLength(6);
    for (const path of dirBatch!.paths) {
      expect(path).toMatch(/^versions\/[0-9a-f]{16}\//);
    }

    // the new manifest's files map covers the whole dist: the added file gets a
    // server-computed SRI, unchanged files carry the previous manifest's SRI
    const v2Manifest = JSON.parse(
      storage
        .get("dev.everything.near", "everything.dev", "ui", v2Ui.digest.manifest)!
        .bytes.toString("utf8"),
    ) as { files: Record<string, string> };
    expect(v2Manifest.files[addedPath]).toBe(sriOf("console.log('added');"));
    expect(v2Manifest.files["remoteEntry.js"]).toBe(v1Manifest.files["remoteEntry.js"]);
  });

  it("BOS_FULL_UPLOAD=1 bypasses the diff and re-uploads every dist file", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1");
    await runDeploy();
    const batchesAfterFirst = storage.batches.length;

    process.env.BOS_FULL_UPLOAD = "1";
    try {
      const result = await runDeploy();
      expect(result.status).toBe("published");
      const uploaded = storage.batches.slice(batchesAfterFirst).flatMap((batch) => batch.paths);
      expect(uploaded).toContain("remoteEntry.js");
      expect(uploaded).toContain("mf-manifest.json");
    } finally {
      delete process.env.BOS_FULL_UPLOAD;
    }
  });

  it("a broken pointer degrades to a full upload instead of a broken deploy", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1");
    await runDeploy();
    const batchesAfterFirst = storage.batches.length;

    mkdirSync(join(configDir, ".bos"), { recursive: true });
    writeFileSync(
      join(configDir, ".bos", "deploy-state.json"),
      JSON.stringify({
        version: 1,
        apps: {
          "dev.everything.near/everything.dev": {
            ui: {
              manifest: "versions/0000000000000000.json",
              integrity: sriOf("no-such-object"),
            },
          },
        },
      }),
    );

    const result = await runDeploy();

    expect(result.status).toBe("published");
    const uploaded = storage.batches.slice(batchesAfterFirst).flatMap((batch) => batch.paths);
    expect(uploaded).toContain("remoteEntry.js");
    expect(uploaded).toContain("mf-manifest.json");
  });
});

describe("a pipelined folder-form plugin ui upload started mid-build", () => {
  let storage: MockStorage;
  let configDir: string;
  let savedEnv: Record<string, string | undefined>;
  let publishedPayloads: Array<Record<string, unknown>>;

  const pluginConfig = {
    account: "dev.everything.near",
    domain: "everything.dev",
    cdn: { origin: "https://cdn.example.test" },
    app: { host: {}, ui: {}, api: {} },
    plugins: {
      auth: {
        development: "local:plugins/auth",
        production: "https://cdn.example.test/auth/",
      },
    },
  } as unknown as BosConfig;

  beforeEach(async () => {
    storage = new MockStorage();
    await storage.ready;
    const originalFetch = globalThis.fetch.bind(globalThis);
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const inputUrl =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(inputUrl);
      if (url.hostname.endsWith("fastnear.com")) {
        // Missing config reads as "first publish"; an absent (404) pointer classifies the release leg from live state; a read *failure* hard-fails (#573); empty history means no rollback base.
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      if (url.origin === "https://cdn.example.test") {
        return originalFetch(new URL(`${url.pathname}${url.search}`, storage.origin), init);
      }
      return originalFetch(input, init);
    });
    configDir = mkdtempSync(join(tmpdir(), "bos-pipelined-plugin-ui-"));
    savedEnv = {
      BOS_BUNDLE_CDN_ORIGIN: process.env.BOS_BUNDLE_CDN_ORIGIN,
      BOS_STORAGE_ORIGIN: process.env.BOS_STORAGE_ORIGIN,
      BOS_STORAGE_API_KEY: process.env.BOS_STORAGE_API_KEY,
      BOS_PUBLISH_CONFIRMATION_INTERVAL_MS: process.env.BOS_PUBLISH_CONFIRMATION_INTERVAL_MS,
      BOS_PUBLISH_CONFIRMATION_TIMEOUT_MS: process.env.BOS_PUBLISH_CONFIRMATION_TIMEOUT_MS,
    };
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_ORIGIN = storage.origin;
    process.env.BOS_STORAGE_API_KEY = "edk_test";
    process.env.BOS_PUBLISH_CONFIRMATION_INTERVAL_MS = "10";
    process.env.BOS_PUBLISH_CONFIRMATION_TIMEOUT_MS = "2000";

    mkdirSync(join(configDir, "plugins", "auth", "ui", "src", "routes"), { recursive: true });
    writeFileSync(join(configDir, "bos.config.json"), JSON.stringify(pluginConfig, null, 2));

    resolveSigningStrategyMock.mockResolvedValue({
      strategy: "near-kit",
      privateKey: "ed25519:test",
      source: "provided",
    });
    vi.mocked(openResolution).mockResolvedValue({
      config: pluginConfig,
      rawConfig: pluginConfig,
    } as never);
    submitRegistryWriteMock.mockImplementation(async (tx: { args: Record<string, string> }) => {
      publishedPayloads.push(JSON.parse(Object.values(tx.args)[0]!));
      return { success: true, txHash: "tx_test" };
    });
    fetchBosConfigFromFastKvMock.mockImplementation(async () => {
      const last = publishedPayloads[publishedPayloads.length - 1];
      return last ? JSON.parse(JSON.stringify(last)) : Promise.reject(new Error("No config found"));
    });

    publishedPayloads = [];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    storage.close();
    rmSync(configDir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    vi.mocked(buildWorkspaceTargets).mockReset();
    vi.mocked(buildWorkspaceTargets).mockResolvedValue({
      built: ["ui"],
      skipped: [],
      deployResults: [{ key: "ui", kind: "app", success: true }],
    });
  });

  it("uploads the plugin ui leg without reading an uninitialized config binding", async () => {
    mkdirSync(join(configDir, "plugins", "auth", "dist"), { recursive: true });
    mkdirSync(join(configDir, "plugins", "auth", "ui", "dist"), { recursive: true });
    writeDist(join(configDir, "plugins", "auth", "dist"), "v1");
    writeDist(join(configDir, "plugins", "auth", "ui", "dist"), "v1");
    // The pipelined-upload window (#430): the upload starts the moment the
    // workspace build completes — before the train has finished the build
    // phase. Regression: the plugin-ui leg read a config binding first
    // initialized after the train (ReferenceError: Cannot access 'rawConfig'
    // before initialization) and the deploy died after all builds succeeded.
    vi.mocked(buildWorkspaceTargets).mockImplementation(async (_input, deps) => {
      deps?.onWorkspaceBuilt?.("auth");
      return {
        built: ["auth"],
        skipped: [],
        deployResults: [{ key: "auth", kind: "plugin", success: true }],
      };
    });

    const result = await publishToFastKv(
      {
        bosConfig: pluginConfig,
        runtimeConfig: null,
        configDir,
        env: "production",
        build: true,
        dryRun: false,
        verbose: false,
        packages: "all",
        network: "mainnet",
        privateKey: "ed25519:test",
      },
      hermeticTrainDeps,
    );

    expect(result.status).toBe("published");
    expect(publishedPayloads).toHaveLength(1);
    const auth = (
      publishedPayloads[0] as {
        plugins: Record<
          string,
          { ui: Record<string, { digest: { manifest: string; integrity: string } }> }
        >;
      }
    ).plugins.auth;
    expect(auth.ui.digest.manifest).toMatch(/^versions\/[0-9a-f]{16}\.json$/);
    const storedManifest = storage.get(
      "dev.everything.near",
      "everything.dev",
      "auth-ui",
      auth.ui.digest.manifest,
    );
    expect(storedManifest).not.toBeNull();
    expect(storedManifest!.sri).toBe(auth.ui.digest.integrity);
  });
});
