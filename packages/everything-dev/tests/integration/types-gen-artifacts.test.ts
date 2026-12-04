import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_UI_STUBS } from "every-plugin/build/ui";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getResolvedConfigPath } from "../../src/config";
import { generateCodeArtifacts } from "../../src/services/codegen/artifacts";
import type { BosConfig, RuntimeConfig } from "../../src/types";

vi.mock("../../src/services/codegen/api-contract", () => ({
  syncApiContractBridge: async () => ({ bridgePath: ".bos/api-types.gen.ts", status: [] }),
}));

const fixtureSrc = join(import.meta.dirname, "../fixtures/ui/basic/src");

const CONFIG = {
  account: "test.near",
  domain: "test.dev",
  app: {
    host: {
      name: "host",
      url: "http://localhost:3000",
      entry: "./src/program.ts",
      source: "local",
    },
    ui: { name: "ui", url: "http://localhost:3003", entry: "./src/entry.tsx", source: "local" },
    api: { name: "api", url: "http://localhost:3001", entry: "./src/index.ts", source: "local" },
  },
} as unknown as BosConfig;

function buildRuntimeConfig(uiLocalPath: string): RuntimeConfig {
  return {
    env: "development",
    account: "test.near",
    networkId: "testnet",
    host: {
      name: "host",
      url: "http://localhost:3000",
      entry: "./src/program.ts",
      source: "local",
    },
    ui: {
      name: "ui",
      url: "http://localhost:3003",
      entry: "./src/entry.tsx",
      source: "local",
      localPath: uiLocalPath,
    },
    api: { name: "api", url: "http://localhost:3001", entry: "./src/index.ts", source: "local" },
  } as unknown as RuntimeConfig;
}

describe("generateCodeArtifacts (types-gen hermetic resolution — #536)", () => {
  let projectDir: string;
  let uiDir: string;

  function routeTree(): string {
    return readFileSync(join(uiDir, "src/routeTree.gen.ts"), "utf-8");
  }

  beforeAll(() => {
    projectDir = mkdtempSync(join(tmpdir(), "bos-types-gen-"));
    uiDir = join(projectDir, "ui");
    writeFileSync(join(projectDir, "bos.config.json"), JSON.stringify(CONFIG));
    cpSync(fixtureSrc, join(uiDir, "src"), { recursive: true });
  });

  afterAll(() => {
    rmSync(projectDir, { recursive: true, force: true });
  });

  it("writes the resolved config with env metadata when env is passed", async () => {
    const result = await generateCodeArtifacts(projectDir, CONFIG, {
      env: "development",
      extendsChain: ["bos://parent.near/app"],
      runtimeConfig: buildRuntimeConfig(uiDir),
    });

    expect(result?.resolvedConfigPath).toBe(getResolvedConfigPath(projectDir));
    const raw = JSON.parse(readFileSync(getResolvedConfigPath(projectDir), "utf-8")) as {
      _resolved: { env: string; extendsChain: string[] };
    };
    expect(raw._resolved.env).toBe("development");
    expect(raw._resolved.extendsChain).toEqual(["bos://parent.near/app"]);
  });

  it("emits the missing core route tree even without forced regeneration", async () => {
    rmSync(join(uiDir, "src/routeTree.gen.ts"), { force: true });
    await generateCodeArtifacts(projectDir, CONFIG, {
      runtimeConfig: buildRuntimeConfig(uiDir),
    });
    expect(existsSync(join(uiDir, "src/routeTree.gen.ts"))).toBe(true);
    expect(routeTree()).toContain("_public/login");
  });

  it("forceRouteTree regenerates a stale route tree after routes change", async () => {
    const before = routeTree();
    expect(before).not.toContain("_public/extra");
    writeFileSync(
      join(uiDir, "src/routes/_public/extra.tsx"),
      "export const Route = null as never;\n",
    );

    await generateCodeArtifacts(projectDir, CONFIG, {
      runtimeConfig: buildRuntimeConfig(uiDir),
    });
    expect(routeTree()).toBe(before);

    await generateCodeArtifacts(projectDir, CONFIG, {
      runtimeConfig: buildRuntimeConfig(uiDir),
      forceRouteTree: true,
    });
    expect(routeTree()).toContain("_public/extra");
  });

  it("a cold tree and a warm tree generate byte-identical artifacts (hermetic resolution)", async () => {
    const resolvedConfigPath = getResolvedConfigPath(projectDir);
    rmSync(resolvedConfigPath, { force: true });
    rmSync(join(uiDir, "src/routeTree.gen.ts"), { force: true });

    await generateCodeArtifacts(projectDir, CONFIG, {
      env: "development",
      extendsChain: ["bos://parent.near/app"],
      runtimeConfig: buildRuntimeConfig(uiDir),
    });
    const coldResolved = JSON.parse(readFileSync(resolvedConfigPath, "utf-8")) as {
      _resolved: Record<string, unknown>;
    };
    const coldRouteTree = routeTree();

    await generateCodeArtifacts(projectDir, CONFIG, {
      env: "development",
      extendsChain: ["bos://parent.near/app"],
      runtimeConfig: buildRuntimeConfig(uiDir),
    });
    const warmResolved = JSON.parse(readFileSync(resolvedConfigPath, "utf-8")) as {
      _resolved: Record<string, unknown>;
    };
    // resolvedAt is run-scoped metadata; everything else is byte-stable
    expect({ ...warmResolved._resolved, resolvedAt: undefined }).toEqual({
      ...coldResolved._resolved,
      resolvedAt: undefined,
    });
    expect(warmResolved).toEqual({ ...coldResolved, _resolved: warmResolved._resolved });
    expect(routeTree()).toBe(coldRouteTree);
  });
});

describe("auth.ui artifact targets (#549)", () => {
  let projectDir: string;
  let uiDir: string;
  let authUiDir: string;

  function buildAuthRuntimeConfig(authUiLocalPath: string): RuntimeConfig {
    return {
      ...buildRuntimeConfig(uiDir),
      auth: {
        name: "auth",
        url: "http://localhost:4100",
        entry: "/mf-manifest.json",
        source: "local",
        localPath: authUiLocalPath,
        ui: {
          name: "auth-ui",
          source: "local",
          localPath: authUiLocalPath,
        },
      },
    } as unknown as RuntimeConfig;
  }

  beforeAll(() => {
    projectDir = mkdtempSync(join(tmpdir(), "bos-types-gen-auth-"));
    uiDir = join(projectDir, "ui");
    authUiDir = join(projectDir, "auth-ui");
    writeFileSync(join(projectDir, "bos.config.json"), JSON.stringify(CONFIG));
    cpSync(fixtureSrc, join(uiDir, "src"), { recursive: true });
    cpSync(fixtureSrc, join(authUiDir, "src"), { recursive: true });
  });

  afterAll(() => {
    rmSync(projectDir, { recursive: true, force: true });
  });

  it("emits manifest.gen.json + routeTree.gen.ts for a local auth.ui remote", async () => {
    await generateCodeArtifacts(projectDir, CONFIG, {
      runtimeConfig: buildAuthRuntimeConfig(authUiDir),
    });

    const manifest = JSON.parse(
      readFileSync(join(authUiDir, "src/manifest.gen.json"), "utf-8"),
    ) as { name: string; routes: Array<{ id: string; file?: string }> };
    expect(manifest.name).toBe("auth");
    expect(manifest.routes.length).toBeGreaterThan(0);
    expect(manifest.routes.some((route) => route.file?.endsWith("login.tsx"))).toBe(true);
    expect(existsSync(join(authUiDir, "src/routeTree.gen.ts"))).toBe(true);
    expect(readFileSync(join(authUiDir, "src/routeTree.gen.ts"), "utf-8")).toContain(
      "_public/login",
    );
  });

  it("is byte-stable across runs (no unconditional rewrite)", async () => {
    await generateCodeArtifacts(projectDir, CONFIG, {
      runtimeConfig: buildAuthRuntimeConfig(authUiDir),
    });
    const before = readFileSync(join(authUiDir, "src/manifest.gen.json"), "utf-8");
    await generateCodeArtifacts(projectDir, CONFIG, {
      runtimeConfig: buildAuthRuntimeConfig(authUiDir),
    });
    expect(readFileSync(join(authUiDir, "src/manifest.gen.json"), "utf-8")).toBe(before);
  });

  it("regenerates when forceRouteTree is set", async () => {
    writeFileSync(
      join(authUiDir, "src/routes/_public/extra.tsx"),
      "export const Route = null as never;\n",
    );
    await generateCodeArtifacts(projectDir, CONFIG, {
      runtimeConfig: buildAuthRuntimeConfig(authUiDir),
    });
    expect(readFileSync(join(authUiDir, "src/routeTree.gen.ts"), "utf-8")).not.toContain(
      "_public/extra",
    );
    await generateCodeArtifacts(projectDir, CONFIG, {
      runtimeConfig: buildAuthRuntimeConfig(authUiDir),
      forceRouteTree: true,
    });
    expect(readFileSync(join(authUiDir, "src/routeTree.gen.ts"), "utf-8")).toContain(
      "_public/extra",
    );
  });
});

describe("authoring-surface stubs (#1336)", () => {
  let projectDir: string;
  let uiDir: string;

  const remoteUiConfig = {
    account: "test.near",
    domain: "test.dev",
    app: {
      host: {
        name: "host",
        url: "http://localhost:3000",
        entry: "./src/program.ts",
        source: "local",
      },
      ui: {},
      api: { name: "api", url: "http://localhost:3001", entry: "./src/index.ts", source: "local" },
    },
  } as unknown as BosConfig;

  const remoteUiRuntime = (): RuntimeConfig =>
    ({
      env: "development",
      account: "test.near",
      networkId: "testnet",
      host: {
        name: "host",
        url: "http://localhost:3000",
        entry: "./src/program.ts",
        source: "local",
      },
      ui: {
        name: "ui",
        url: "http://localhost:39993",
        entry: "/mf-manifest.json",
        source: "remote",
      },
      api: { name: "api", url: "http://localhost:3001", entry: "./src/index.ts", source: "local" },
    }) as unknown as RuntimeConfig;

  beforeAll(() => {
    projectDir = mkdtempSync(join(tmpdir(), "bos-types-gen-stubs-"));
    uiDir = join(projectDir, "ui");
    mkdirSync(join(uiDir, "src"), { recursive: true });
    cpSync(fixtureSrc, join(uiDir, "src"), { recursive: true });
    writeFileSync(
      join(uiDir, "package.json"),
      JSON.stringify({ name: "ui", type: "module", scripts: {} }),
    );
    writeFileSync(join(uiDir, "tsconfig.json"), "{}\n");
  });

  afterAll(() => {
    rmSync(projectDir, { recursive: true, force: true });
  });

  it("emits all five stubs when the ui workspace exists but the resolved runtime classifies ui remote", async () => {
    const result = await generateCodeArtifacts(projectDir, remoteUiConfig, {
      runtimeConfig: remoteUiRuntime(),
      forceRouteTree: true,
    });
    expect(result?.uiStubs.sort()).toEqual(
      Object.keys(CORE_UI_STUBS)
        .map((rel) => `ui/${rel}`)
        .sort(),
    );
    for (const [rel, content] of Object.entries(CORE_UI_STUBS)) {
      expect(readFileSync(join(uiDir, rel), "utf-8")).toBe(content);
    }
  });

  it("emits the stubs for an explicitly authored local ui slot that resolves remote", async () => {
    const authoredLocalConfig = {
      ...remoteUiConfig,
      app: { ...remoteUiConfig.app, ui: { development: "local:ui" } },
    } as unknown as BosConfig;
    rmSync(join(uiDir, "src/entry.gen.ts"), { force: true });
    const result = await generateCodeArtifacts(projectDir, authoredLocalConfig, {
      runtimeConfig: remoteUiRuntime(),
      forceRouteTree: true,
    });
    expect(result?.uiStubs).toContain("ui/src/entry.gen.ts");
    expect(readFileSync(join(uiDir, "src/entry.gen.ts"), "utf-8")).toBe(
      CORE_UI_STUBS["src/entry.gen.ts"],
    );
  });

  it("creates no ui workspace when the workspace does not exist on disk", async () => {
    const bareDir = mkdtempSync(join(tmpdir(), "bos-types-gen-noui-"));
    try {
      const result = await generateCodeArtifacts(bareDir, remoteUiConfig, {
        runtimeConfig: remoteUiRuntime(),
        forceRouteTree: true,
      });
      expect(result?.uiStubs).toEqual([]);
      expect(existsSync(join(bareDir, "ui"))).toBe(false);
    } finally {
      rmSync(bareDir, { recursive: true, force: true });
    }
  });

  it("emits a plugin ui manifest from authored presence when composition classifies it remote", async () => {
    const wikiUi = join(projectDir, "plugins/wiki/ui");
    cpSync(fixtureSrc, join(wikiUi, "src"), { recursive: true });
    mkdirSync(join(wikiUi, "node_modules/.cache/manifest-compose"), { recursive: true });
    const wikiConfig = {
      account: "test.near",
      domain: "test.dev",
      app: remoteUiConfig.app,
      plugins: {
        wiki: { development: "local:plugins/wiki", ui: { development: "local:plugins/wiki/ui" } },
      },
    } as unknown as BosConfig;
    await generateCodeArtifacts(projectDir, wikiConfig, {
      runtimeConfig: remoteUiRuntime(),
      forceRouteTree: true,
    });
    const manifest = JSON.parse(readFileSync(join(wikiUi, "src/manifest.gen.json"), "utf-8")) as {
      name: string;
    };
    expect(manifest.name).toBe("wiki");
  });

  it("is idempotent on a healthy local tree — second run writes nothing, bytes identical", async () => {
    const localDir = mkdtempSync(join(tmpdir(), "bos-types-gen-idem-"));
    const localUiDir = join(localDir, "ui");
    mkdirSync(join(localUiDir, "src"), { recursive: true });
    cpSync(fixtureSrc, join(localUiDir, "src"), { recursive: true });
    writeFileSync(join(localUiDir, "package.json"), JSON.stringify({ name: "ui" }));
    writeFileSync(join(localUiDir, "tsconfig.json"), "{}\n");
    try {
      await generateCodeArtifacts(localDir, remoteUiConfig, {
        runtimeConfig: buildRuntimeConfig(localUiDir),
        forceRouteTree: true,
      });
      const before = Object.fromEntries(
        [...Object.keys(CORE_UI_STUBS), "src/manifest.gen.json", "src/routeTree.gen.ts"].map(
          (rel) => [rel, readFileSync(join(localUiDir, rel), "utf-8")],
        ),
      );
      const second = await generateCodeArtifacts(localDir, remoteUiConfig, {
        runtimeConfig: buildRuntimeConfig(localUiDir),
        forceRouteTree: true,
      });
      expect(second?.uiStubs).toEqual([]);
      for (const [rel, content] of Object.entries(before)) {
        expect(readFileSync(join(localUiDir, rel), "utf-8")).toBe(content);
      }
    } finally {
      rmSync(localDir, { recursive: true, force: true });
    }
  });
});
