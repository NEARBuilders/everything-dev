import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { STARTER_PLUGIN_SET } from "../../src/cli/init";
import { loadAppDescriptorConfig, resetConfigPathCache } from "../../src/config";
import * as platformManifest from "../../src/services/platform/manifest";
import * as fastkvModule from "../../src/services/registry/fastkv";
import { clearRecommendableReleaseMemo } from "../../src/services/release/recommendable";
import * as initSourceModule from "../../src/services/resolution/init-source";
import { loadInProcessDescriptor } from "../../src/services/resolution/load";
import { InitFlowService, type InitOptions } from "../../src/services/scaffold/init-flow";
import * as httpClient from "../../src/utils/http-client";

const REPO_ROOT = join(import.meta.dirname, "../../../..");

const pendingCleanup: string[] = [];
afterAll(() => {
  resetConfigPathCache();
  while (pendingCleanup.length > 0) {
    rmSync(pendingCleanup.pop()!, { recursive: true, force: true });
  }
});

const fixtureParentConfig = {
  title: "Composition Fixture Parent",
  description: "Declared-composition fixture",
  account: "dev.everything.near",
  domain: "everything.dev",
  app: {
    ui: { development: "local:ui" },
    api: { development: "local:api", secrets: ["API_DATABASE_URL"] },
    auth: {
      development: "local:plugins/auth",
      secrets: ["AUTH_DATABASE_URL", "BETTER_AUTH_SECRET"],
    },
  },
  plugins: {
    registry: {
      development: "local:plugins/registry",
      variables: { registryNamespace: "dev.everything.near" },
    },
    template: { development: "local:plugins/_template", secrets: ["TEMPLATE_DATABASE_URL"] },
    ai: {
      development: "local:plugins/ai",
      secrets: ["AI_API_KEY"],
      ui: { name: "ai-ui", development: "local:plugins/ai/ui" },
    },
    docs: {
      development: "local:plugins/docs",
      ui: { name: "docs-ui", development: "local:plugins/docs/ui" },
    },
  },
} as InitOptions["parentConfig"];

async function scaffoldChild(input: Partial<InitOptions> & { level?: "simple" | "advanced" }) {
  const dir = mkdtempSync(join(tmpdir(), `bos-init-composition-${input.level ?? "simple"}-`));
  pendingCleanup.push(dir);
  const flow = await Effect.runPromise(Effect.provide(InitFlowService, InitFlowService.Live));
  const result = await Effect.runPromise(
    flow.run({
      directory: dir,
      account: "test.near",
      domain: "test.dev",
      extends: "bos://dev.everything.near/everything.dev",
      source: REPO_ROOT,
      parentConfig: fixtureParentConfig,
      noInstall: true,
      allowUnreleasedSource: true,
      ...input,
    } as InitOptions),
  );
  return { dir, result };
}

async function readChildConfig(dir: string): Promise<Record<string, unknown>> {
  const source = await loadInProcessDescriptor(
    await import("node:fs").then((fs) => fs.readFileSync(join(dir, "bos.app.ts"), "utf-8")),
    "child",
  );
  return source as unknown as Record<string, unknown>;
}

describe("init writes declared maps (ADR 0057 rule 3)", () => {
  it("the starter set is a subset of the framework parent's declared plugins", async () => {
    const authored = await loadAppDescriptorConfig(join(REPO_ROOT, "bos.app.ts"));
    const declared = new Set(Object.keys(authored.plugins ?? {}));
    const stale = STARTER_PLUGIN_SET.filter((key) => !declared.has(key));
    expect(
      stale,
      "stale starter plugins — the parent no longer declares them; update STARTER_PLUGIN_SET",
    ).toEqual([]);
  });

  it("simple declares an empty map — a pure static shell", async () => {
    const { dir, result } = await scaffoldChild({ level: "simple", overrides: ["ui"] });
    expect(result.status).toBe("initialized");
    const config = await readChildConfig(dir);
    expect(config.plugins).toEqual({});
    expect(config.release).toBeUndefined();
    expect(result.composition?.declared).toEqual([]);
    expect(result.composition?.inherited).toEqual(["core", "host", "api", "auth"]);
  });

  it("advanced declares the starter set, resolving from the parent runtime", async () => {
    const { dir, result } = await scaffoldChild({ level: "advanced", overrides: ["ui"] });
    expect(result.status).toBe("initialized");
    const config = await readChildConfig(dir);
    const plugins = config.plugins as Record<string, Record<string, unknown>>;
    expect(Object.keys(plugins).sort()).toEqual(["ai", "docs"]);
    expect(plugins.ai).toMatchObject({
      extends: "bos://dev.everything.near/everything.dev#plugins.ai",
      secrets: ["AI_API_KEY"],
    });
    expect(plugins.ai.development).toBeUndefined();
    expect(plugins.docs).toMatchObject({
      extends: "bos://dev.everything.near/everything.dev#plugins.docs",
    });
    expect(result.composition?.declared).toEqual([
      { key: "ai", source: "extends", mounts: [], secrets: ["AI_API_KEY"] },
      { key: "docs", source: "extends", mounts: [], secrets: [] },
    ]);
  });

  it("--compose is the declared set (interactive removals expressible)", async () => {
    const { dir, result } = await scaffoldChild({
      level: "advanced",
      overrides: ["ui"],
      compose: ["docs"],
    });
    expect(result.status).toBe("initialized");
    const config = await readChildConfig(dir);
    expect(Object.keys(config.plugins as Record<string, unknown>)).toEqual(["docs"]);
    expect(result.composition?.declared.map((entry) => entry.key)).toEqual(["docs"]);
  });

  it("an owned plugin workspace keeps its local development form", async () => {
    const { dir, result } = await scaffoldChild({
      level: "simple",
      overrides: ["ui", "api", "plugins"],
      plugins: ["template"],
    });
    expect(result.status).toBe("initialized");
    const config = await readChildConfig(dir);
    const plugins = config.plugins as Record<string, Record<string, unknown>>;
    expect(plugins.template).toMatchObject({ development: "local:plugins/_template" });
    expect(result.composition?.declared).toEqual([
      {
        key: "template",
        source: "local",
        mounts: [],
        secrets: ["TEMPLATE_DATABASE_URL"],
      },
    ]);
  });

  it("compose keys the parent does not declare fail loud", async () => {
    const { result } = await scaffoldChild({
      level: "simple",
      overrides: ["ui"],
      compose: ["bogus"],
    });
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.error).toContain("bogus");
    }
  });

  it("the summary agrees with the authored declaration", async () => {
    const { dir, result } = await scaffoldChild({ level: "advanced", overrides: ["ui"] });
    expect(result.status).toBe("initialized");
    const config = await readChildConfig(dir);
    const authoredKeys = Object.keys((config.plugins ?? {}) as Record<string, unknown>).sort();
    expect(result.composition?.declared.map((entry) => entry.key).sort()).toEqual(authoredKeys);
  });
});

describe("init --source release coherence (#1349, #1332)", () => {
  const repoFrameworkVersion = (): string => {
    const pkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "packages", "everything-dev", "package.json"), "utf-8"),
    ) as { version: string };
    return pkg.version;
  };

  function mockPublishedRecord(version: string) {
    const manifest = platformManifest.composePlatformManifest({
      frameworkVersion: version,
      everyPluginVersion: version,
      imageRef: "ghcr.io/everything-project/everything-dev",
      catalog: { "everything-dev": `^${version}`, "every-plugin": `^${version}` },
      templateInventory: [],
      compatMinChild: version,
    });
    const read = async (_account: string, _gateway: string, keyPath: string) =>
      keyPath === `versions/${version}.json` ? manifest : null;
    vi.spyOn(fastkvModule, "fetchRegistryKey").mockImplementation(read);
    vi.spyOn(fastkvModule, "fetchRegistryKeyOrNull").mockImplementation(read);
    vi.spyOn(fastkvModule, "fetchBosConfigFromFastKv").mockResolvedValue({} as never);
    vi.spyOn(initSourceModule, "fetchParentConfig").mockResolvedValue({} as never);
    vi.spyOn(httpClient, "fetchJsonOrNull").mockResolvedValue(null);
  }

  afterEach(() => {
    vi.restoreAllMocks();
    clearRecommendableReleaseMemo();
  });

  it("a published source stamps release: with the version it was cut from", async () => {
    const version = repoFrameworkVersion();
    mockPublishedRecord(version);
    const { dir, result } = await scaffoldChild({
      level: "simple",
      overrides: ["ui"],
      allowUnreleasedSource: false,
    });
    expect(result.status).toBe("initialized");
    const config = await readChildConfig(dir);
    expect(config.release).toBe(version);
  });

  it("an unreleased source refuses by default, naming the two escapes", async () => {
    const read = async () => null;
    vi.spyOn(fastkvModule, "fetchRegistryKey").mockImplementation(read);
    vi.spyOn(fastkvModule, "fetchRegistryKeyOrNull").mockImplementation(read);
    vi.spyOn(fastkvModule, "fetchBosConfigFromFastKv").mockResolvedValue({} as never);
    vi.spyOn(initSourceModule, "fetchParentConfig").mockResolvedValue({} as never);
    vi.spyOn(httpClient, "fetchJsonOrNull").mockResolvedValue(null);
    const dir = mkdtempSync(join(tmpdir(), "bos-init-composition-refusal-"));
    pendingCleanup.push(dir);
    const flow = await Effect.runPromise(Effect.provide(InitFlowService, InitFlowService.Live));
    const result = await Effect.runPromise(
      flow.run({
        directory: dir,
        account: "test.near",
        domain: "test.dev",
        extends: "bos://dev.everything.near/everything.dev",
        source: REPO_ROOT,
        parentConfig: fixtureParentConfig,
        noInstall: true,
      } as InitOptions),
    );
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.error).toContain("no published release record");
      expect(result.error).toContain("without --source");
      expect(result.error).toContain("--allow-unreleased-source");
    }
  });
});
