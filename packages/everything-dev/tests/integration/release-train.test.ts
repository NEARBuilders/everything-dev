import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MANIFEST_TAG_REL_KEY } from "../../src/services/registry/pointer";
import type { BosConfig } from "../../src/types";

const { resolveSigningStrategyMock, submitRegistryWriteMock } = vi.hoisted(() => ({
  resolveSigningStrategyMock: vi.fn(),
  submitRegistryWriteMock: vi.fn(),
}));

vi.mock("../../src/services/auth/near-signer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/auth/near-signer")>();
  return {
    ...actual,
    resolveSigningStrategy: resolveSigningStrategyMock,
    checkPublishKeyHealth: () => Promise.resolve({ ok: true }),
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

import { rollbackToPreviousSnapshot } from "../../src/services/deploy/rollback-flow";
import { publishToFastKv } from "../../src/services/deploy/train";
import { openResolution } from "../../src/services/resolution/session";
import { clearHttpCache } from "../../src/utils/http-client";

const sriOf = (content: Buffer | string) =>
  `sha384-${createHash("sha384").update(content).digest("base64")}`;
const sha256Hex = (content: string) => createHash("sha256").update(content).digest("hex");

const ACCOUNT = "dev.everything.near";
const GATEWAY = "everything.dev";
const CONFIG_KEY = `apps/${ACCOUNT}/${GATEWAY}/bos.config.json`;
const POINTER_KEY = `apps/${ACCOUNT}/${GATEWAY}/${MANIFEST_TAG_REL_KEY}`;
const versionKey = (version: string) => `apps/${ACCOUNT}/${GATEWAY}/versions/${version}.json`;
const isManifestKey = (key: string) =>
  key === POINTER_KEY || key === versionKey("") || /\/versions\//.test(key);

class FakeRegistry {
  readonly latest = new Map<string, string | null>();
  readonly history = new Map<string, Array<{ block_height: number; value: string | null }>>();
  throwOn: string | null = null;
  private blockHeight = 100;

  write(args: Record<string, string | null>): void {
    this.blockHeight += 1;
    for (const [key, value] of Object.entries(args)) {
      this.latest.set(key, value);
      const entries = this.history.get(key) ?? [];
      entries.push({ block_height: this.blockHeight, value });
      this.history.set(key, entries);
    }
  }

  seed(key: string, value: string): void {
    this.write({ [key]: value });
  }

  private handleLatest(pathname: string): { status: number; body: string } {
    const segments = pathname.split("/").filter(Boolean);
    const key = decodeURIComponent(segments.slice(4).join("/"));
    const value = this.latest.get(key);
    if (value === undefined) return { status: 404, body: "{}" };
    return { status: 200, body: JSON.stringify({ entries: [{ value }] }) };
  }

  private handleHistory(url: URL): { status: number; body: string } {
    const segments = url.pathname.split("/").filter(Boolean);
    const account = decodeURIComponent(segments[3]!);
    const rawKey = decodeURIComponent(segments.slice(4).join("/"));
    const key = rawKey.startsWith("apps/") ? rawKey : `apps/${account}/${GATEWAY}/${rawKey}`;
    const limit = Number(url.searchParams.get("limit") ?? 20);
    const entries = (this.history.get(key) ?? [])
      .slice()
      .sort((a, b) => b.block_height - a.block_height)
      .slice(0, Number.isFinite(limit) && limit > 0 ? limit : 20);
    return { status: 200, body: JSON.stringify({ entries }) };
  }

  handle(url: URL): { status: number; body: string } {
    if (this.throwOn !== null && url.pathname.includes(this.throwOn)) {
      throw new Error("injected registry outage");
    }
    if (url.pathname.startsWith("/v0/latest/")) return this.handleLatest(url.pathname);
    if (url.pathname.startsWith("/v0/history/")) return this.handleHistory(url);
    return { status: 404, body: "{}" };
  }
}

class MockStorage {
  readonly objects = new Map<string, { bytes: Buffer; sri: string }>();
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

  key(account: string, gateway: string, workspace: string, path: string) {
    return `${account}/${gateway}/${workspace}/${path}`;
  }

  get(account: string, gateway: string, workspace: string, path: string) {
    return this.objects.get(this.key(account, gateway, workspace, path)) ?? null;
  }

  private handle(
    req: import("node:http").IncomingMessage,
    res: import("node:http").ServerResponse,
  ) {
    const url = req.url ?? "";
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
  account: ACCOUNT,
  domain: GATEWAY,
  cdn: { origin: "https://cdn.example.test" },
  app: {
    host: { development: "local:host", production: "https://cdn.example.test/host/" },
    ui: { development: "local:ui", production: "https://cdn.example.test/ui/" },
    api: { development: "local:api", production: "https://cdn.example.test/api/" },
  },
} as unknown as BosConfig;

function writeDist(distRoot: string, tag: string, shared?: Record<string, string>) {
  const entryContent = `console.log("${tag} entry");`;
  const entryHash = createHash("sha256").update(entryContent).digest("hex").slice(0, 16);
  const entryName = `remoteEntry.${entryHash}.js`;
  const manifestDoc = JSON.stringify({ metaData: { publicPath: "auto" }, version: tag });
  const manifestHash = createHash("sha256").update(manifestDoc).digest("hex").slice(0, 16);
  const manifestName = `mf-manifest.${manifestHash}.json`;

  writeFileSync(join(distRoot, entryName), entryContent);
  writeFileSync(join(distRoot, "remoteEntry.js"), entryContent);
  writeFileSync(join(distRoot, manifestName), manifestDoc);
  writeFileSync(join(distRoot, "mf-manifest.json"), manifestDoc);
  writeFileSync(
    join(distRoot, "build-report.json"),
    `${JSON.stringify(
      {
        entry: entryName,
        browserManifest: manifestName,
        ...(shared ? { shared } : {}),
      },
      null,
      2,
    )}\n`,
  );
  return { entryName, manifestName, entryContent, manifestDoc };
}

function seedPointer(registry: FakeRegistry, version: string, record?: Record<string, unknown>) {
  registry.seed(
    POINTER_KEY,
    JSON.stringify({ schemaVersion: 1, version, digest: sha256Hex("seed") }),
  );
  if (record) registry.seed(versionKey(version), JSON.stringify(record));
}

describe("release-train registry legs (#578) — the real train over a fake FastKV served through the fetch seam; reads ride the real fastkv/pointer modules, writes land via the mocked signer", () => {
  let storage: MockStorage;
  let registry: FakeRegistry;
  let configDir: string;
  let savedEnv: Record<string, string | undefined>;
  let writtenArgs: Array<Record<string, string | null>>;

  const LOCAL_VERSION = "2.0.0-rc.2";
  const PREVIOUS_VERSION = "2.0.0-rc.1";

  beforeEach(async () => {
    clearHttpCache();
    storage = new MockStorage();
    await storage.ready;
    registry = new FakeRegistry();
    const originalFetch = globalThis.fetch.bind(globalThis);
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const inputUrl =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(inputUrl);
      if (url.hostname === "kv.main.fastnear.com") {
        const response = registry.handle(url);
        return Promise.resolve(new Response(response.body, { status: response.status }));
      }
      if (url.hostname.endsWith("fastnear.com")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              error: {
                code: -32000,
                message:
                  "instant stubbed rpc error — near-kit's own retry loop burns ~15s of backoff on a failing fetch before the preflight's soft-skip fires, so the stub answers immediately instead",
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      }
      if (url.hostname.endsWith("npmjs.org")) {
        return Promise.resolve(new Response("{}", { status: 200 }));
      }
      if (url.origin === "https://cdn.example.test") {
        return originalFetch(new URL(`${url.pathname}${url.search}`, storage.origin), init);
      }
      return originalFetch(input, init);
    });
    configDir = mkdtempSync(join(tmpdir(), "bos-release-train-"));
    savedEnv = {
      BOS_BUNDLE_CDN_ORIGIN: process.env.BOS_BUNDLE_CDN_ORIGIN,
      BOS_STORAGE_ORIGIN: process.env.BOS_STORAGE_ORIGIN,
      BOS_STORAGE_API_KEY: process.env.BOS_STORAGE_API_KEY,
      BOS_PUBLISH_CONFIRMATION_TIMEOUT_MS: process.env.BOS_PUBLISH_CONFIRMATION_TIMEOUT_MS,
    };
    process.env.BOS_BUNDLE_CDN_ORIGIN = "https://cdn.example.test";
    process.env.BOS_STORAGE_ORIGIN = storage.origin;
    process.env.BOS_STORAGE_API_KEY = "edk_test";
    process.env.BOS_PUBLISH_CONFIRMATION_TIMEOUT_MS = "2000";

    mkdirSync(join(configDir, "ui", "dist"), { recursive: true });
    mkdirSync(join(configDir, "packages", "everything-dev"), { recursive: true });
    mkdirSync(join(configDir, "packages", "every-plugin"), { recursive: true });
    writeFileSync(join(configDir, "bos.config.json"), JSON.stringify(bosConfig, null, 2));
    writeFileSync(
      join(configDir, "packages", "everything-dev", "package.json"),
      `${JSON.stringify({ name: "everything-dev", version: LOCAL_VERSION })}\n`,
    );
    writeFileSync(
      join(configDir, "packages", "every-plugin", "package.json"),
      `${JSON.stringify({ name: "every-plugin", version: "3.0.0-rc.9" })}\n`,
    );
    writeFileSync(
      join(configDir, "pnpm-workspace.yaml"),
      ["packages:", "  - packages/*", "", "catalog:", '  react: "19.2.4"', ""].join("\n"),
    );

    resolveSigningStrategyMock.mockResolvedValue({
      strategy: "near-kit",
      privateKey: "ed25519:test",
      source: "provided",
    });
    vi.mocked(openResolution).mockResolvedValue({
      config: bosConfig,
      rawConfig: bosConfig,
    } as never);
    writtenArgs = [];
    submitRegistryWriteMock.mockImplementation(
      async (tx: { args: Record<string, string | null> }) => {
        writtenArgs.push({ ...tx.args });
        registry.write(tx.args);
        return { success: true, txHash: `tx_${writtenArgs.length}` };
      },
    );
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
    publishToFastKv({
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
    });

  it("a non-release deploy (pointer at the local version) writes no manifest keys", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1", { react: "19.2.4" });
    seedPointer(registry, LOCAL_VERSION, {
      sharedDeps: { react: { version: "19.2.4" } },
    });

    const result = await runDeploy();

    expect(result.status).toBe("published");
    expect(result.releaseLeg).toBe(false);
    expect(writtenArgs).toHaveLength(1);
    const keys = Object.keys(writtenArgs[0]!);
    expect(keys.filter((key) => isManifestKey(key))).toEqual([]);
    expect(keys).toContain(CONFIG_KEY);
    expect(keys.filter((key) => key.includes("/deploys/"))).toHaveLength(1);
  });

  it("a release deploy writes the version record + thin-tag flip in the same atomic write", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1", { react: "19.2.4" });
    seedPointer(registry, PREVIOUS_VERSION, {
      sharedDeps: { react: { version: "19.2.4" } },
    });

    const result = await runDeploy();

    expect(result.status).toBe("published");
    expect(result.releaseLeg).toBe(true);
    expect(result.frameworkVersion).toBe(LOCAL_VERSION);
    expect(writtenArgs).toHaveLength(1);
    const keys = Object.keys(writtenArgs[0]!);
    expect(keys).toContain(POINTER_KEY);
    expect(keys).toContain(versionKey(LOCAL_VERSION));
    const tag = JSON.parse(writtenArgs[0]![POINTER_KEY]!) as {
      schemaVersion: number;
      version: string;
      digest: string;
    };
    expect(tag.version).toBe(LOCAL_VERSION);
    expect(tag.digest).toBe(sha256Hex(writtenArgs[0]![versionKey(LOCAL_VERSION)]!));
  });

  it("a divergent versioned-slot rewrite fails hard — a different release already burned this version's slot, and the burned version is never reused", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1", { react: "19.2.4" });
    seedPointer(registry, PREVIOUS_VERSION, {
      sharedDeps: { react: { version: "19.2.4" } },
    });
    registry.seed(
      versionKey(LOCAL_VERSION),
      JSON.stringify({ frameworkVersion: LOCAL_VERSION, catalog: {} }),
    );

    const result = await runDeploy();

    expect(result.status).toBe("error");
    expect(result.error).toContain("is burned");
    expect(writtenArgs).toHaveLength(0);
  });

  it("a registry read failure fails the release leg loud — nothing is published (the throw is a plain Error, not a TypeError, which http-client's retry policy deliberately refuses to retry, so the test pays no exponential backoff)", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1", { react: "19.2.4" });
    registry.throwOn = MANIFEST_TAG_REL_KEY;

    const result = await runDeploy();

    expect(result.status).toBe("error");
    expect(result.error).toContain("could not read the published platform release");
    expect(writtenArgs).toHaveLength(0);
  });

  it("the compat gate catches a drifted shared chain on a non-release deploy (the catalog range satisfies the truth gate while the pinned window's exact pin is what trips — the mid-version chain move)", async () => {
    const dist = join(configDir, "ui", "dist");
    writeFileSync(
      join(configDir, "pnpm-workspace.yaml"),
      ["packages:", "  - packages/*", "", "catalog:", '  react: "^19.2.0"', ""].join("\n"),
    );
    writeDist(dist, "v1", { react: "19.2.5" });
    seedPointer(registry, LOCAL_VERSION, {
      sharedDeps: { react: { version: "19.2.4" } },
    });

    const result = await runDeploy();

    expect(result.status).toBe("error");
    expect(result.error).toContain("compat window");
    expect(result.error).toContain("react");
    expect(writtenArgs).toHaveLength(0);
  });

  it("a smoke-failed release's rollback restores the pointer in the same atomic write", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1", { react: "19.2.4" });
    writeFileSync(
      join(configDir, "packages", "everything-dev", "package.json"),
      `${JSON.stringify({ name: "everything-dev", version: PREVIOUS_VERSION })}\n`,
    );
    const first = await runDeploy();
    expect(first.status).toBe("published");
    expect(first.releaseLeg).toBe(true);
    const v1Ui = (first.publishConfig as { app: { ui: Record<string, string> } }).app.ui;

    writeDist(dist, "v2", { react: "19.2.4" });
    writeFileSync(
      join(configDir, "packages", "everything-dev", "package.json"),
      `${JSON.stringify({ name: "everything-dev", version: LOCAL_VERSION })}\n`,
    );
    const second = await runDeploy();
    expect(second.status).toBe("published");
    expect(second.releaseLeg).toBe(true);

    const rollback = await rollbackToPreviousSnapshot({
      account: ACCOUNT,
      domain: GATEWAY,
      env: "production",
      runtimeConfig: null,
      configDir,
      network: "mainnet",
      privateKey: "ed25519:test",
    });

    expect(rollback.ok).toBe(true);
    expect(writtenArgs).toHaveLength(3);
    const restore = writtenArgs[2]!;
    const restoredTag = JSON.parse(restore[POINTER_KEY]!) as { version: string };
    expect(restoredTag.version).toBe(PREVIOUS_VERSION);
    const restoredConfig = JSON.parse(restore[CONFIG_KEY]!) as {
      rolledBackFrom?: string;
      app: { ui: Record<string, string> };
    };
    expect(restoredConfig.rolledBackFrom).toBeTruthy();
    expect(restoredConfig.app.ui.digest.manifest).toBe(v1Ui.digest.manifest);
    expect(
      Object.keys(restore).filter((key) => /\/versions\//.test(key)),
      "the rollback writes no new version records — slots are append-only",
    ).toEqual([]);
  });

  it("a first release's smoke rollback deletes the pointer instead of restoring one — no residue points at a release whose deploy failed (#1031)", async () => {
    const dist = join(configDir, "ui", "dist");
    writeDist(dist, "v1", { react: "19.2.4" });
    writeFileSync(
      join(configDir, "packages", "everything-dev", "package.json"),
      `${JSON.stringify({ name: "everything-dev", version: LOCAL_VERSION })}\n`,
    );

    const first = await runDeploy();
    expect(first.status).toBe("published");
    expect(first.releaseLeg).toBe(true);
    expect(registry.latest.get(POINTER_KEY)).toBeTruthy();

    const rollback = await rollbackToPreviousSnapshot({
      account: ACCOUNT,
      domain: GATEWAY,
      env: "production",
      runtimeConfig: null,
      configDir,
      network: "mainnet",
      privateKey: "ed25519:test",
    });

    expect(rollback.ok).toBe(true);
    expect(writtenArgs).toHaveLength(2);
    const unpublish = writtenArgs[1]!;
    expect(unpublish[POINTER_KEY], "the FastKV null tombstone is the wire's delete").toBe(null);
    const stampedConfig = JSON.parse(unpublish[CONFIG_KEY]!) as {
      rolledBackFrom?: string;
    };
    expect(stampedConfig.rolledBackFrom).toBeTruthy();
    const auditEntry = Object.entries(unpublish).find(([key]) => key.includes("/deploys/"));
    expect(auditEntry).toBeDefined();
    expect(
      (JSON.parse(auditEntry![1]!) as { firstReleaseRollback?: boolean }).firstReleaseRollback,
    ).toBe(true);
    expect(
      registry.latest.get(POINTER_KEY),
      "the failed version is no longer the live release",
    ).toBe(null);
  });
});
