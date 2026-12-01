import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildWorkspaceTargets,
  type WorkspaceStalenessRow,
} from "../../src/services/workspace/build-train";
import {
  BUILD_CACHE_REMOTE_ENV,
  createRemoteBuildCache,
  isRemoteBuildCacheEnabled,
  type RemoteBuildCache,
  type RemoteBuildCacheDistRecord,
  type RemoteBuildCacheFile,
  type RemoteBuildCacheHit,
  type RemoteBuildCacheKey,
  remoteBuildCacheFromEnv,
} from "../../src/services/workspace/remote-build-cache";
import {
  contentHashStalenessOracle,
  type StalenessVerdict,
  type WorkspaceMember,
} from "../../src/services/workspace/workspace";
import type { BosConfig } from "../../src/types";

const tmpDirs: string[] = [];

const tmp = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
  delete process.env[BUILD_CACHE_REMOTE_ENV];
  delete process.env.BOS_STORAGE_ORIGIN;
  delete process.env.BOS_STORAGE_API_KEY;
  delete process.env.BOS_BUNDLE_CDN_ORIGIN;
});

const DIST_BYTES = "export const built = 1;\n";

function makePackageDir(name = "a"): string {
  const dir = tmp("remote-cache-pkg-");
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify({ name, module: "dist/index.mjs" })}\n`,
  );
  writeFileSync(join(dir, "src", "index.ts"), "export const a = 1;\n");
  writeFileSync(join(dir, "dist", "index.mjs"), DIST_BYTES);
  return dir;
}

const memberIn = (dir: string, name = "a"): WorkspaceMember => ({ name, dir, localDeps: [] });

async function judged(
  oracle: { judge?: (member: WorkspaceMember) => Promise<StalenessVerdict> },
  member: WorkspaceMember,
): Promise<StalenessVerdict> {
  const verdict = await oracle.judge?.(member);
  if (!verdict) throw new Error("oracle under test must implement judge");
  return verdict;
}

interface FakeRemoteState {
  entries: Map<string, { dist: RemoteBuildCacheDistRecord; files: RemoteBuildCacheFile[] }>;
  restores: number;
  publishes: number;
}

const keyOf = (key: RemoteBuildCacheKey): string => `${key.member}|${key.envKey}|${key.inputHash}`;

interface FakeRemote extends RemoteBuildCache {
  readonly state: FakeRemoteState;
  corruptBytes: boolean;
  failPublish: boolean;
}

function makeFakeRemote(seed?: FakeRemoteState["entries"]): FakeRemote {
  const state: FakeRemoteState = {
    entries: seed ? new Map(seed) : new Map(),
    restores: 0,
    publishes: 0,
  };
  const seam: FakeRemote = {
    state,
    corruptBytes: false,
    failPublish: false,
    async restore(key: RemoteBuildCacheKey): Promise<RemoteBuildCacheHit | null> {
      state.restores += 1;
      const hit = state.entries.get(keyOf(key));
      if (!hit) return null;
      return {
        dist: hit.dist,
        files: hit.files.map((file) => ({
          path: file.path,
          bytes: seam.corruptBytes ? new TextEncoder().encode("corrupted") : file.bytes,
        })),
      };
    },
    async publish(input: {
      key: RemoteBuildCacheKey;
      dist: RemoteBuildCacheDistRecord;
      files: readonly RemoteBuildCacheFile[];
    }): Promise<void> {
      state.publishes += 1;
      if (seam.failPublish) throw new Error("publish storage down");
      state.entries.set(keyOf(input.key), { dist: input.dist, files: [...input.files] });
    },
  };
  return seam;
}

describe("isRemoteBuildCacheEnabled", () => {
  it("is off unless BOS_BUILD_CACHE_REMOTE opts in", () => {
    expect(isRemoteBuildCacheEnabled({})).toBe(false);
    expect(isRemoteBuildCacheEnabled({ [BUILD_CACHE_REMOTE_ENV]: "0" })).toBe(false);
    expect(isRemoteBuildCacheEnabled({ [BUILD_CACHE_REMOTE_ENV]: "1" })).toBe(true);
    expect(isRemoteBuildCacheEnabled({ [BUILD_CACHE_REMOTE_ENV]: "true" })).toBe(true);
  });

  it("needs the env flag AND a project identity before a seam exists", () => {
    expect(
      remoteBuildCacheFromEnv({
        env: { [BUILD_CACHE_REMOTE_ENV]: "1" },
        account: null,
        gateway: null,
      }),
    ).toBeNull();
    expect(
      remoteBuildCacheFromEnv({ env: {}, account: "acme.near", gateway: "app.dev" }),
    ).toBeNull();
    expect(
      remoteBuildCacheFromEnv({
        env: { [BUILD_CACHE_REMOTE_ENV]: "1" },
        account: "acme.near",
        gateway: "app.dev",
      }),
    ).not.toBeNull();
  });
});

interface StorageFetchState {
  objects: Map<string, Uint8Array>;
  uploadBodies: {
    account: string;
    gateway: string;
    workspace: string;
    paths: string[];
    apiKey?: string;
  }[];
}

function makeStorageFetch(): { fetch: typeof fetch; state: StorageFetchState } {
  const state: StorageFetchState = { objects: new Map(), uploadBodies: [] };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const parsed = new URL(url);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (parsed.pathname === "/api/storage/bundles" && init?.method === "POST") {
      const raw = init.body;
      if (typeof raw !== "string") throw new Error("unexpected bundle upload body");
      const body = JSON.parse(raw) as {
        account: string;
        gateway: string;
        workspace: string;
        files: { path: string; contentBase64: string }[];
      };
      const integrity: Record<string, string> = {};
      let stored = 0;
      let totalBytes = 0;
      const paths: string[] = [];
      for (const file of body.files) {
        const bytes = new Uint8Array(Buffer.from(file.contentBase64, "base64"));
        state.objects.set(
          `bundles/${body.account}/${body.gateway}/${body.workspace}/${file.path}`,
          bytes,
        );
        stored += 1;
        totalBytes += bytes.byteLength;
        paths.push(file.path);
        integrity[file.path] = `sha256-${createHash("sha256").update(bytes).digest("base64")}`;
      }
      state.uploadBodies.push({
        account: body.account,
        gateway: body.gateway,
        workspace: body.workspace,
        paths,
        ...(headers["x-api-key"] ? { apiKey: headers["x-api-key"] } : {}),
      });
      return new Response(JSON.stringify({ stored, totalBytes, integrity, storage: "s3" }), {
        status: 200,
      });
    }
    const key = parsed.pathname.replace(/^\//, "");
    const bytes = state.objects.get(key);
    if (!bytes) return new Response(null, { status: 404 });
    return new Response(bytes.slice().buffer as ArrayBuffer, { status: 200 });
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, state };
}

const ACCOUNT = "acme.near";
const GATEWAY = "app.example.dev";

describe("createRemoteBuildCache publish", () => {
  it("lands the entry document and dist files under the project's bundle namespace", async () => {
    const { fetch, state } = makeStorageFetch();
    const seam = createRemoteBuildCache({
      account: ACCOUNT,
      gateway: GATEWAY,
      storageOrigin: "https://upload.example.dev",
      readBase: "https://cdn.example.dev",
      apiKey: "api_key",
      fetchImpl: fetch,
    });
    const key: RemoteBuildCacheKey = { member: "@scope/pkg", inputHash: "abc123", envKey: "test|" };
    const dist: RemoteBuildCacheDistRecord = {
      entry: "dist/index.mjs",
      hash: "deadbeef",
      anchorHash: "cafebabe",
      files: { "dist/index.mjs": [1, DIST_BYTES.length] },
    };
    await seam.publish({
      key,
      dist,
      files: [{ path: "dist/index.mjs", bytes: new TextEncoder().encode(DIST_BYTES) }],
    });

    expect(state.uploadBodies).toHaveLength(1);
    expect(state.uploadBodies[0]?.account).toBe(ACCOUNT);
    expect(state.uploadBodies[0]?.gateway).toBe(GATEWAY);
    expect(state.uploadBodies[0]?.workspace).toBe("build-cache");
    expect(state.uploadBodies[0]?.apiKey).toBe("api_key");
    const paths = state.uploadBodies[0]?.paths ?? [];
    expect(paths).toContain("%40scope%2Fpkg/test%7C/abc123/files/dist/index.mjs");
    expect(paths).toContain("%40scope%2Fpkg/test%7C/abc123/entry.json");
    const entryBytes = state.objects.get(
      `bundles/${ACCOUNT}/${GATEWAY}/build-cache/%40scope%2Fpkg/test%7C/abc123/entry.json`,
    );
    expect(entryBytes).toBeDefined();
    const document = JSON.parse(new TextDecoder().decode(entryBytes)) as {
      version: number;
      member: string;
      inputHash: string;
      envKey: string;
      dist: RemoteBuildCacheDistRecord;
    };
    expect(document.version).toBe(1);
    expect(document.member).toBe("@scope/pkg");
    expect(document.inputHash).toBe("abc123");
    expect(document.dist).toEqual(dist);
  });
});

describe("createRemoteBuildCache restore", () => {
  it("returns null on a store miss and the recorded dist with bytes on a hit", async () => {
    const { fetch, state } = makeStorageFetch();
    const seam = createRemoteBuildCache({
      account: ACCOUNT,
      gateway: GATEWAY,
      storageOrigin: "https://upload.example.dev",
      readBase: "https://cdn.example.dev",
      fetchImpl: fetch,
    });
    const key: RemoteBuildCacheKey = { member: "a", inputHash: "abc123", envKey: "test|" };

    expect(await seam.restore(key)).toBeNull();

    const dist: RemoteBuildCacheDistRecord = {
      entry: "dist/index.mjs",
      hash: "deadbeef",
      anchorHash: "cafebabe",
      files: { "dist/index.mjs": [1, DIST_BYTES.length] },
    };
    const entryPath = `bundles/${ACCOUNT}/${GATEWAY}/build-cache/a/test%7C/abc123/entry.json`;
    const filePath = `bundles/${ACCOUNT}/${GATEWAY}/build-cache/a/test%7C/abc123/files/dist/index.mjs`;
    state.objects.set(
      entryPath,
      new TextEncoder().encode(
        `${JSON.stringify({
          version: 1,
          envKey: key.envKey,
          member: key.member,
          inputHash: key.inputHash,
          dist,
        })}\n`,
      ),
    );
    state.objects.set(filePath, new TextEncoder().encode(DIST_BYTES));

    const hit = await seam.restore(key);
    expect(hit).not.toBeNull();
    expect(hit?.dist).toEqual(dist);
    expect(hit?.files).toEqual([
      { path: "dist/index.mjs", bytes: new TextEncoder().encode(DIST_BYTES) },
    ]);
  });

  it("refuses an entry whose stored identity does not match the requested key", async () => {
    const { fetch, state } = makeStorageFetch();
    const seam = createRemoteBuildCache({
      account: ACCOUNT,
      gateway: GATEWAY,
      readBase: "https://cdn.example.dev",
      fetchImpl: fetch,
    });
    const key: RemoteBuildCacheKey = { member: "a", inputHash: "abc123", envKey: "test|" };
    state.objects.set(
      `bundles/${ACCOUNT}/${GATEWAY}/build-cache/a/test%7C/abc123/entry.json`,
      new TextEncoder().encode(
        `${JSON.stringify({
          version: 1,
          envKey: key.envKey,
          member: "a",
          inputHash: "different-hash",
          dist: {
            entry: "dist/index.mjs",
            hash: "h",
            anchorHash: "a",
            files: { "dist/index.mjs": [1, 1] },
          },
        })}\n`,
      ),
    );

    await expect(seam.restore(key)).rejects.toThrow(/does not match the requested key/);
  });

  it("fails loud when a listed dist file is missing from the store", async () => {
    const { fetch, state } = makeStorageFetch();
    const seam = createRemoteBuildCache({
      account: ACCOUNT,
      gateway: GATEWAY,
      readBase: "https://cdn.example.dev",
      fetchImpl: fetch,
    });
    const key: RemoteBuildCacheKey = { member: "a", inputHash: "abc123", envKey: "test|" };
    state.objects.set(
      `bundles/${ACCOUNT}/${GATEWAY}/build-cache/a/test%7C/abc123/entry.json`,
      new TextEncoder().encode(
        `${JSON.stringify({
          version: 1,
          envKey: key.envKey,
          member: key.member,
          inputHash: key.inputHash,
          dist: {
            entry: "dist/index.mjs",
            hash: "h",
            anchorHash: "a",
            files: { "dist/index.mjs": [1, 1], "dist/missing.mjs": [1, 1] },
          },
        })}\n`,
      ),
    );
    state.objects.set(
      `bundles/${ACCOUNT}/${GATEWAY}/build-cache/a/test%7C/abc123/files/dist/index.mjs`,
      new TextEncoder().encode("present"),
    );

    await expect(seam.restore(key)).rejects.toThrow(/dist\/missing\.mjs 404/);
  });
});

describe("concurrent publish — two writers, same key", () => {
  it("lets last-write-wins resolve the key while every stored object stays one writer's bytes", async () => {
    const { fetch, state } = makeStorageFetch();
    const seam = createRemoteBuildCache({
      account: ACCOUNT,
      gateway: GATEWAY,
      storageOrigin: "https://upload.example.dev",
      readBase: "https://cdn.example.dev",
      fetchImpl: fetch,
    });
    const key: RemoteBuildCacheKey = { member: "a", inputHash: "abc123", envKey: "test|" };
    const distFor = (hash: string): RemoteBuildCacheDistRecord => ({
      entry: "dist/index.mjs",
      hash,
      anchorHash: `anchor-${hash}`,
      files: { "dist/index.mjs": [1, DIST_BYTES.length] },
    });
    const filesFor = (content: string): RemoteBuildCacheFile[] => [
      { path: "dist/index.mjs", bytes: new TextEncoder().encode(content) },
    ];

    await Promise.all([
      seam.publish({ key, dist: distFor("hash-a"), files: filesFor("built by a") }),
      seam.publish({ key, dist: distFor("hash-b"), files: filesFor("built by b") }),
    ]);

    const entryBytes = state.objects.get(
      `bundles/${ACCOUNT}/${GATEWAY}/build-cache/a/test%7C/abc123/entry.json`,
    );
    expect(entryBytes).toBeDefined();
    const document = JSON.parse(new TextDecoder().decode(entryBytes)) as {
      dist: RemoteBuildCacheDistRecord;
    };
    expect(["hash-a", "hash-b"]).toContain(document.dist.hash);
    const fileBytes = new TextDecoder().decode(
      state.objects.get(
        `bundles/${ACCOUNT}/${GATEWAY}/build-cache/a/test%7C/abc123/files/dist/index.mjs`,
      ),
    );
    expect(["built by a", "built by b"]).toContain(fileBytes);
  });
});

describe("contentHashStalenessOracle with a remote seam", () => {
  it("publishes the built dist after recordBuilt", async () => {
    const root = tmp("remote-cache-root-");
    const dir = makePackageDir();
    const member = memberIn(dir, "a");
    const remote = makeFakeRemote();
    const oracle = contentHashStalenessOracle(root, [member], { remote });

    await oracle.recordBuilt?.(member);

    expect(remote.state.publishes).toBe(1);
    expect([...remote.state.entries.values()][0]?.dist.entry).toBe("dist/index.mjs");
  });

  it("restores and verifies a remote hit on a cold local cache, then writes the entry through", async () => {
    const root = tmp("remote-cache-root-");
    const dir = makePackageDir();
    const member = memberIn(dir, "a");

    const publisher = makeFakeRemote();
    const publishingOracle = contentHashStalenessOracle(root, [member], {
      remote: publisher,
    });
    await publishingOracle.recordBuilt?.(member);
    expect(publisher.state.publishes).toBe(1);

    rmSync(join(dir, "dist"), { recursive: true, force: true });
    rmSync(join(root, ".bos"), { recursive: true, force: true });

    const remote = makeFakeRemote(publisher.state.entries);
    const warn = vi.fn();
    const oracle = contentHashStalenessOracle(root, [member], { remote, onWarn: warn });

    expect(await judged(oracle, member)).toEqual({
      stale: false,
      reason: null,
      oracle: "content-hash",
    });
    expect(remote.state.restores).toBe(1);
    expect(readFileSync(join(dir, "dist", "index.mjs"), "utf8")).toBe(DIST_BYTES);
    expect(existsSync(join(root, ".bos", "build-cache.json"))).toBe(true);
    const cache = JSON.parse(readFileSync(join(root, ".bos", "build-cache.json"), "utf8")) as {
      members: Record<string, { hash?: string; dist?: { hash: string } }>;
    };
    expect(cache.members.a?.hash).toBeTruthy();
    expect(cache.members.a?.dist?.hash).toBeTruthy();
    expect(warn).not.toHaveBeenCalled();
  });

  it("rebuilds when the restored bytes fail hash verification, discarding the restore", async () => {
    const root = tmp("remote-cache-root-");
    const dir = makePackageDir();
    const member = memberIn(dir, "a");

    const publisher = makeFakeRemote();
    await contentHashStalenessOracle(root, [member], { remote: publisher }).recordBuilt?.(member);

    rmSync(join(dir, "dist"), { recursive: true, force: true });
    rmSync(join(root, ".bos"), { recursive: true, force: true });

    const remote = makeFakeRemote(publisher.state.entries);
    remote.corruptBytes = true;
    const warn = vi.fn();
    const oracle = contentHashStalenessOracle(root, [member], { remote, onWarn: warn });

    const verdict = await judged(oracle, member);
    expect(verdict.stale).toBe(true);
    expect(existsSync(join(dir, "dist", "index.mjs"))).toBe(false);
    expect(existsSync(join(root, ".bos", "build-cache.json"))).toBe(false);
    expect(warn).toHaveBeenCalled();
  });

  it("keeps the local verdict when the remote store has no entry for the key", async () => {
    const root = tmp("remote-cache-root-");
    const dir = makePackageDir();
    const member = memberIn(dir, "a");
    const remote = makeFakeRemote();
    const oracle = contentHashStalenessOracle(root, [member], { remote });

    expect(await judged(oracle, member)).toEqual({
      stale: true,
      reason: "no-cache-entry",
      oracle: "content-hash",
    });
    expect(remote.state.restores).toBe(1);
  });

  it("does not consult the remote store while the local entry is fresh", async () => {
    const root = tmp("remote-cache-root-");
    const dir = makePackageDir();
    const member = memberIn(dir, "a");
    const remote = makeFakeRemote();
    const oracle = contentHashStalenessOracle(root, [member], { remote });
    await oracle.recordBuilt?.(member);

    expect(await oracle.isStale?.(member)).toBe(false);
    expect(remote.state.restores).toBe(0);
  });

  it("misses the remote store when the inputs drifted after the published build", async () => {
    const root = tmp("remote-cache-root-");
    const dir = makePackageDir();
    const member = memberIn(dir, "a");

    const publisher = makeFakeRemote();
    await contentHashStalenessOracle(root, [member], { remote: publisher }).recordBuilt?.(member);

    rmSync(join(dir, "dist"), { recursive: true, force: true });
    rmSync(join(root, ".bos"), { recursive: true, force: true });
    writeFileSync(join(dir, "src", "index.ts"), "export const a = 2;\n");

    const remote = makeFakeRemote(publisher.state.entries);
    const oracle = contentHashStalenessOracle(root, [member], { remote });

    const verdict = await judged(oracle, member);
    expect(verdict.stale).toBe(true);
    expect(remote.state.restores).toBe(1);
    expect(existsSync(join(dir, "dist", "index.mjs"))).toBe(false);
  });

  it("separates keys by envKey so a deploy build never hits a dev build's entry", async () => {
    const root = tmp("remote-cache-root-");
    const dir = makePackageDir();
    const member = memberIn(dir, "a");

    const publisher = makeFakeRemote();
    await contentHashStalenessOracle(root, [member], { remote: publisher }).recordBuilt?.(member);

    rmSync(join(dir, "dist"), { recursive: true, force: true });
    rmSync(join(root, ".bos"), { recursive: true, force: true });

    const previousDeploy = process.env.DEPLOY;
    process.env.DEPLOY = "true";
    try {
      const remote = makeFakeRemote(publisher.state.entries);
      const oracle = contentHashStalenessOracle(root, [member], { remote });
      const verdict = await judged(oracle, member);
      expect(verdict.stale).toBe(true);
    } finally {
      if (previousDeploy === undefined) delete process.env.DEPLOY;
      else process.env.DEPLOY = previousDeploy;
    }
  });

  it("ignores a remote entry recorded against a different dist entry", async () => {
    const root = tmp("remote-cache-root-");
    const dir = makePackageDir();
    const member = memberIn(dir, "a");

    const seeded = new Map<
      string,
      { dist: RemoteBuildCacheDistRecord; files: RemoteBuildCacheFile[] }
    >();
    const key: RemoteBuildCacheKey = { member: "a", inputHash: "whatever", envKey: "test|" };
    seeded.set(keyOf(key), {
      dist: {
        entry: "dist/other.mjs",
        hash: "h",
        anchorHash: "a",
        files: { "dist/other.mjs": [1, 1] },
      },
      files: [{ path: "dist/other.mjs", bytes: new TextEncoder().encode("x") }],
    });
    const remote = makeFakeRemote(seeded);
    const oracle = contentHashStalenessOracle(root, [member], { remote });

    expect(await judged(oracle, member)).toEqual({
      stale: true,
      reason: "no-cache-entry",
      oracle: "content-hash",
    });
    expect(existsSync(join(dir, "dist", "other.mjs"))).toBe(false);
  });

  it("keeps recordBuilt non-fatal when the remote publish transport fails", async () => {
    const root = tmp("remote-cache-root-");
    const dir = makePackageDir();
    const member = memberIn(dir, "a");
    const remote = makeFakeRemote();
    remote.failPublish = true;
    const warn = vi.fn();
    const oracle = contentHashStalenessOracle(root, [member], { remote, onWarn: warn });

    await expect(oracle.recordBuilt?.(member)).resolves.toBeUndefined();

    expect(remote.state.publishes).toBe(1);
    expect(warn).toHaveBeenCalled();
    expect(existsSync(join(root, ".bos", "build-cache.json"))).toBe(true);
    const cache = JSON.parse(readFileSync(join(root, ".bos", "build-cache.json"), "utf8")) as {
      members: Record<string, { hash?: string }>;
    };
    expect(cache.members.a?.hash).toBeTruthy();
    expect(await oracle.isStale?.(member)).toBe(false);
  });

  it("warns through the injected onWarn when the restore transport fails", async () => {
    const root = tmp("remote-cache-root-");
    const dir = makePackageDir();
    const member = memberIn(dir, "a");
    const remote: RemoteBuildCache = {
      restore: async () => {
        throw new Error("restore transport down");
      },
      publish: async () => {},
    };
    const warn = vi.fn();
    const oracle = contentHashStalenessOracle(root, [member], { remote, onWarn: warn });

    const verdict = await judged(oracle, member);
    expect(verdict.stale).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("restore transport down");
  });
});

function trainConfig(): BosConfig {
  return {
    account: "acme.near",
    domain: "app.example.dev",
    app: { ui: { development: "local:app" } },
    plugins: {},
  } as unknown as BosConfig;
}

function makeDryRunFixture(): string {
  const root = tmp("remote-cache-train-dry-");
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - app\n");
  const dir = join(root, "app");
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "dist"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify({ name: "app", module: "dist/index.mjs" })}\n`,
  );
  writeFileSync(join(dir, "src", "index.ts"), "export {};\n");
  writeFileSync(join(dir, "dist", "index.mjs"), "export {};\n");
  return root;
}

function makeTrainFixture(): string {
  const root = tmp("remote-cache-train-");
  writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - lib\n  - app\n");
  for (const [name, deps] of [
    ["lib", {}],
    ["app", { lib: "*" }],
  ] as const) {
    const dir = join(root, name);
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      `${JSON.stringify({
        name,
        module: "dist/index.mjs",
        scripts: { build: "mkdir -p dist && printf 'built' > dist/index.mjs" },
        ...(Object.keys(deps).length > 0 ? { dependencies: deps } : {}),
      })}\n`,
    );
    writeFileSync(join(dir, "src", "index.ts"), "export {};\n");
  }
  return root;
}

const dryRunInput = (root: string) => ({
  configDir: root,
  bosConfig: trainConfig(),
  runtimeConfig: null,
  targets: ["ui"],
  deploy: false,
  verbose: false,
  dryRun: true,
});

describe("build train with a remote build cache", () => {
  it("dry run reports local verdicts without consulting an injected remote seam", async () => {
    const root = makeDryRunFixture();
    process.env[BUILD_CACHE_REMOTE_ENV] = "1";
    const remote = makeFakeRemote();
    const rows: WorkspaceStalenessRow[] = [];

    const { built } = await buildWorkspaceTargets(dryRunInput(root), {
      remoteBuildCache: remote,
      freshDeps: async () => ({ rebuilt: [], fresh: [] }),
      render: { verdicts: (rendered) => rows.push(...rendered) },
    });

    expect(built).toEqual([]);
    expect(rows).toEqual([
      { member: "app", verdict: "stale", reason: "no-cache-entry", oracle: "content-hash" },
    ]);
    expect(remote.state.restores).toBe(0);
    expect(remote.state.publishes).toBe(0);
  });

  it("dry run derives no remote seam from the env — any fetch would trip the hermetic guard", async () => {
    const root = makeDryRunFixture();
    process.env[BUILD_CACHE_REMOTE_ENV] = "1";
    const rows: WorkspaceStalenessRow[] = [];

    const { built } = await buildWorkspaceTargets(dryRunInput(root), {
      freshDeps: async () => ({ rebuilt: [], fresh: [] }),
      render: { verdicts: (rendered) => rows.push(...rendered) },
    });

    expect(built).toEqual([]);
    expect(rows).toEqual([
      { member: "app", verdict: "stale", reason: "no-cache-entry", oracle: "content-hash" },
    ]);
  });

  it("publishes each built prerequisite after a real run and skips remote reads while locally fresh", async () => {
    const root = makeTrainFixture();
    const remote = makeFakeRemote();

    const first = await buildWorkspaceTargets(
      {
        configDir: root,
        bosConfig: trainConfig(),
        runtimeConfig: null,
        targets: ["ui"],
        deploy: false,
        verbose: false,
      },
      { remoteBuildCache: remote },
    );

    expect(first.built).toEqual(["ui"]);
    expect(remote.state.restores).toBe(1);
    expect(remote.state.publishes).toBe(1);
    const members = [...remote.state.entries.keys()].map((key) => key.split("|")[0]);
    expect(new Set(members)).toEqual(new Set(["lib"]));
    for (const entry of remote.state.entries.values()) {
      expect(entry.files.map((file) => file.path)).toContain("dist/index.mjs");
      expect(entry.dist.entry).toBe("dist/index.mjs");
    }

    const second = await buildWorkspaceTargets(
      {
        configDir: root,
        bosConfig: trainConfig(),
        runtimeConfig: null,
        targets: ["ui"],
        deploy: false,
        verbose: false,
      },
      { remoteBuildCache: remote },
    );

    expect(second.built).toEqual(["ui"]);
    expect(remote.state.restores).toBe(1);
    expect(remote.state.publishes).toBe(1);
  });
});
