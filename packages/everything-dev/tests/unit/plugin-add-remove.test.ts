import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateCodeArtifacts } from "../../src/services/codegen/artifacts";
import { DeployTrainService } from "../../src/services/deploy/train";
import {
  formatCompositionDelta,
  resolvePluginEntryFromChain,
} from "../../src/services/plugin-composition";
import { PluginAdminService } from "../../src/services/plugins-admin";
import * as initSource from "../../src/services/resolution/init-source";
import { openResolution, type ResolutionSession } from "../../src/services/resolution/session";
import { saveBosConfig } from "../../src/utils/save-config";

vi.mock("../../src/services/codegen/artifacts", () => ({
  generateCodeArtifacts: vi.fn(async () => null),
}));

vi.mock("../../src/utils/save-config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/utils/save-config")>();
  return { ...actual, saveBosConfig: vi.fn(actual.saveBosConfig) };
});

const { execaMock } = vi.hoisted(() => ({
  execaMock: vi.fn(() => Promise.resolve({})),
}));

vi.mock("execa", () => ({
  execa: execaMock,
}));

vi.mock("../../src/descriptor/serialize", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/descriptor/serialize")>();
  return {
    ...actual,
    serializeAppDescriptorSource: (config: import("../../src/types").BosConfigInput) =>
      actual
        .serializeAppDescriptorSource(config)
        .replace('import { App } from "everything-dev/descriptor";\n\n', "")
        .replace("export default App({", "export default {")
        .replace(/\}\);\n$/, "};\n"),
  };
});

const PARENT_REF = "bos://base.near/base.dev";

const PARENT_CONFIG = {
  account: "base.near",
  domain: "base.dev",
  app: {
    host: { production: "https://cdn.example.test/host/" },
    ui: { production: "https://cdn.example.test/ui/" },
    api: { production: "https://cdn.example.test/api/" },
    auth: {
      production: "https://cdn.example.test/auth/",
      integrity: "sha256-auth",
      secrets: ["AUTH_DATABASE_URL", "GITHUB_CLIENT_SECRET"],
      routes: ["/api/auth"],
      variables: { social: { github: true } },
    },
  },
  plugins: {
    docs: {
      production: "https://cdn.example.test/docs/",
      integrity: "sha256-docs",
      digest: { integrity: "sha256-docs-manifest" },
      secrets: ["DOCS_TOKEN"],
      routes: ["/docs"],
      variables: { collections: "getting-started" },
    },
    votes: { production: "https://cdn.example.test/votes/" },
  },
};

const parentIo = {
  fetchBosConfig: async (bosUrl: string) => {
    if (bosUrl !== PARENT_REF) throw new Error(`unexpected bos ref ${bosUrl}`);
    return structuredClone(PARENT_CONFIG);
  },
};

const tempDirs: string[] = [];

const newChildDir = (overrides: Record<string, unknown> = {}): string => {
  const dir = mkdtempSync(join(tmpdir(), "plugin-add-remove-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "bos.app.ts"),
    `export default ${JSON.stringify(
      {
        name: "child",
        extends: PARENT_REF,
        account: "child.near",
        domain: "child.dev",
        ...overrides,
      },
      null,
      2,
    )};\n`,
  );
  return dir;
};

const sessionOf = async (dir: string): Promise<ResolutionSession> => {
  const session = await openResolution({ cwd: dir }, parentIo);
  if (!session?.config || !session.rawConfig) throw new Error("no resolution session");
  return session;
};

const makePluginDir = (dir: string, rel: string): void => {
  const pluginDir = join(dir, ...rel.split("/"));
  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(
    join(pluginDir, "package.json"),
    JSON.stringify({ name: rel.split("/").pop(), version: "0.0.0" }),
  );
};

const fakeTrain = DeployTrainService.of({
  publish: () => Effect.succeed({ status: "published" as const, registryUrl: "" }),
});
const adminLive = PluginAdminService.Live.pipe(
  Layer.provide(Layer.succeed(DeployTrainService, fakeTrain)),
);

const runAdd = (session: ResolutionSession, input: Record<string, unknown>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const svc = yield* PluginAdminService;
      return yield* svc.add(session, input as never);
    }).pipe(Effect.provide(adminLive)),
  );

const runRemove = (session: ResolutionSession, input: Record<string, unknown>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const svc = yield* PluginAdminService;
      return yield* svc.remove(session, input as never);
    }).pipe(Effect.provide(adminLive)),
  );

const authoredSource = (dir: string): string => readFileSync(join(dir, "bos.app.ts"), "utf-8");

beforeEach(() => {
  vi.spyOn(initSource, "fetchParentConfig").mockImplementation((account, gateway) => {
    if (account === "base.near" && gateway === "base.dev") {
      return Promise.resolve(structuredClone(PARENT_CONFIG) as never);
    }
    return Promise.reject(new Error(`unexpected parent ${account}/${gateway}`));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(generateCodeArtifacts).mockReset();
  vi.mocked(generateCodeArtifacts).mockImplementation(async () => null);
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("formatCompositionDelta", () => {
  it("renders the stable plugin.added line", () => {
    expect(
      formatCompositionDelta({
        event: "added",
        key: "docs",
        scope: "plugins",
        mounts: ["/docs"],
        secrets: ["DOCS_TOKEN"],
        ref: "bos://base.near/base.dev#plugins.docs",
        skill: "everything-dev#ui-integration",
      }),
    ).toBe(
      "plugin.added key=docs scope=plugins mounts=/docs secrets=DOCS_TOKEN ref=bos://base.near/base.dev#plugins.docs skill=everything-dev#ui-integration",
    );
  });

  it("renders none for empty claims and the unchanged reason", () => {
    expect(
      formatCompositionDelta({
        event: "unchanged",
        key: "auth",
        scope: "app",
        reason: "already-composed",
        skill: "everything-dev#api-and-auth",
      }),
    ).toBe(
      "plugin.unchanged key=auth scope=app reason=already-composed skill=everything-dev#api-and-auth",
    );
    expect(formatCompositionDelta({ event: "removed", key: "votes", scope: "plugins" })).toBe(
      "plugin.removed key=votes scope=plugins mounts=none secrets=none ref=none",
    );
  });
});

describe("resolvePluginEntryFromChain", () => {
  it("resolves a declared key from the nearest declaring runtime", async () => {
    const dir = newChildDir();
    const lookup = await resolvePluginEntryFromChain(dir, "docs");
    expect(lookup.status).toBe("found");
    expect(lookup.match?.targetPath).toBe("plugins.docs");
    expect(lookup.match?.declaringRef).toBe(PARENT_REF);
    expect(lookup.match?.entry).toMatchObject({ secrets: ["DOCS_TOKEN"] });
  });

  it("resolves the app-level auth entry with its own target path", async () => {
    const dir = newChildDir();
    const lookup = await resolvePluginEntryFromChain(dir, "auth");
    expect(lookup.status).toBe("found");
    expect(lookup.match?.targetPath).toBe("app.auth");
    expect(lookup.match?.declaringRef).toBe(PARENT_REF);
  });

  it("prefers the nearest declaring runtime over an ancestor's declaration", async () => {
    const dir = newChildDir({
      plugins: { docs: { extends: "bos://other.near/other.dev#plugins.docs" } },
    });
    const lookup = await resolvePluginEntryFromChain(dir, "docs");
    expect(lookup.status).toBe("found");
    expect(lookup.match?.entry).toMatchObject({
      extends: "bos://other.near/other.dev#plugins.docs",
    });
  });

  it("lists everywhere it looked when nothing declares the key", async () => {
    const dir = newChildDir();
    const lookup = await resolvePluginEntryFromChain(dir, "ai");
    expect(lookup.status).toBe("not-found");
    expect(lookup.lookedIn).toContain(PARENT_REF);
    expect(lookup.lookedIn.length).toBe(2);
  });
});

describe("bos plugin add (extends chain)", () => {
  it("composes the parent's docs entry as a targeted ref with the declaring fields", async () => {
    const dir = newChildDir();
    const session = await sessionOf(dir);

    const result = await runAdd(session, { key: "docs" });

    expect(result.status, result.error).toBe("added");
    expect(result.scope).toBe("plugins");
    expect(result.delta).toEqual({
      event: "added",
      key: "docs",
      scope: "plugins",
      mounts: ["/docs"],
      secrets: ["DOCS_TOKEN"],
      ref: "bos://base.near/base.dev#plugins.docs",
      skill: "everything-dev#ui-integration",
    });
    const source = authoredSource(dir);
    expect(source).toContain("bos://base.near/base.dev#plugins.docs");
    expect(source).toContain("DOCS_TOKEN");
    expect(source).toContain("/docs");
    expect(source).not.toContain("cdn.example.test/docs");
    expect(existsSync(join(dir, "bos.config.json"))).toBe(false);
    expect(vi.mocked(generateCodeArtifacts)).toHaveBeenCalled();
  });

  it("reports already-composed for a declared key without rewriting the file", async () => {
    const dir = newChildDir({
      plugins: { docs: { development: "local:plugins/docs" } },
    });
    makePluginDir(dir, "plugins/docs");
    const before = authoredSource(dir);
    const session = await sessionOf(dir);

    const result = await runAdd(session, { key: "docs" });

    expect(result.status).toBe("already-composed");
    expect(result.delta).toMatchObject({
      event: "unchanged",
      key: "docs",
      scope: "plugins",
      reason: "already-composed",
    });
    expect(authoredSource(dir)).toBe(before);
  });

  it("reports already-composed for the inherited app-level auth", async () => {
    const dir = newChildDir();
    const before = authoredSource(dir);
    const session = await sessionOf(dir);

    const result = await runAdd(session, { key: "auth" });

    expect(result.status).toBe("already-composed");
    expect(result.scope).toBe("app");
    expect(result.delta).toMatchObject({
      event: "unchanged",
      key: "auth",
      scope: "app",
      reason: "already-composed",
      skill: "everything-dev#api-and-auth",
    });
    expect(authoredSource(dir)).toBe(before);
  });

  it("composes auth over an explicit null omit as a targeted app.auth ref", async () => {
    const dir = newChildDir({ auth: null });
    const session = await sessionOf(dir);

    const result = await runAdd(session, { key: "auth" });

    expect(result.status, result.error).toBe("added");
    expect(result.scope).toBe("app");
    expect(result.delta).toMatchObject({
      event: "added",
      key: "auth",
      scope: "app",
      secrets: ["AUTH_DATABASE_URL", "GITHUB_CLIENT_SECRET"],
      mounts: ["/api/auth"],
      ref: "bos://base.near/base.dev#app.auth",
      skill: "everything-dev#api-and-auth",
    });
    const source = authoredSource(dir);
    expect(source).toContain("bos://base.near/base.dev#app.auth");
    expect(source).toContain("AUTH_DATABASE_URL");
  });

  it("fails with the searched chain and a --source hint when nothing declares the key", async () => {
    const dir = newChildDir();
    const before = authoredSource(dir);
    const session = await sessionOf(dir);

    const result = await runAdd(session, { key: "ai" });

    expect(result.status).toBe("error");
    expect(result.error).toContain("ai");
    expect(result.error).toContain(PARENT_REF);
    expect(result.error).toContain("--source");
    expect(authoredSource(dir)).toBe(before);
  });

  it("fails loud when an explicit URL source cannot survive the authored surface", async () => {
    const dir = newChildDir();
    const before = authoredSource(dir);
    const session = await sessionOf(dir);

    const result = await runAdd(session, {
      key: "docs",
      source: "https://third-party.test/plugin/",
    });

    expect(result.status).toBe("error");
    expect(result.error).toContain("no resolvable ref for plugins.docs");
    expect(result.error).toContain("rolled the authored config back");
    expect(authoredSource(dir)).toBe(before);
  });

  it("still composes a bos:// explicit source that wins over the chain", async () => {
    const dir = newChildDir();
    const session = await sessionOf(dir);

    const result = await runAdd(session, {
      key: "docs",
      source: "bos://other.near/other.dev#plugins.docs",
    });

    expect(result.status, result.error).toBe("added");
    expect(result.key).toBe("docs");
    expect(result.scope).toBe("plugins");
    expect(result.delta).toMatchObject({
      event: "added",
      key: "docs",
      scope: "plugins",
      ref: "bos://other.near/other.dev#plugins.docs",
    });
    expect(authoredSource(dir)).toContain("bos://other.near/other.dev#plugins.docs");
    expect(authoredSource(dir)).not.toContain("bos://base.near/base.dev#plugins.docs");
  });

  it("treats a source-shaped positional as the source (back-compat)", async () => {
    const dir = newChildDir();
    mkdirSync(join(dir, "plugins", "newplugin"), { recursive: true });
    writeFileSync(
      join(dir, "plugins", "newplugin", "package.json"),
      JSON.stringify({ name: "newplugin", version: "0.0.0" }),
    );
    const session = await sessionOf(dir);

    const result = await runAdd(session, { key: "local:plugins/newplugin" });

    expect(result.status, result.error).toBe("added");
    expect(result.key).toBe("newplugin");
    expect(result.development).toBe("local:plugins/newplugin");
  });

  it("fails loud before writing when a local source does not exist", async () => {
    const dir = newChildDir();
    const before = authoredSource(dir);
    const session = await sessionOf(dir);

    const result = await runAdd(session, { source: "local:plugins/missing" });

    expect(result.status).toBe("error");
    expect(result.error).toContain("local:plugins/missing");
    expect(result.error).toContain("does not exist");
    expect(authoredSource(dir)).toBe(before);
  });

  it("rolls the authored config back when the written entry resolves to nothing", async () => {
    const dir = newChildDir();
    const before = authoredSource(dir);
    const session = await sessionOf(dir);
    const pluginDir = join(dir, "plugins", "vanishing");
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, "package.json"),
      JSON.stringify({ name: "vanishing", version: "0.0.0" }),
    );
    const yamlWithCoverage = join(dir, "pnpm-workspace.yaml");
    writeFileSync(yamlWithCoverage, "packages:\n  - plugins/*\n");
    vi.mocked(saveBosConfig).mockImplementationOnce(async () => {});

    const result = await runAdd(session, { source: "local:plugins/vanishing" });

    expect(result.status).toBe("error");
    expect(result.error).toContain("did not survive the authored-config write");
    expect(result.error).toContain("rolled the authored config back");
    expect(authoredSource(dir)).toBe(before);
    expect(readFileSync(yamlWithCoverage, "utf-8")).not.toContain("vanishing");
  });

  it("surfaces the resolved ref when the write validates itself", async () => {
    const dir = newChildDir();
    mkdirSync(join(dir, "plugins", "realplugin"), { recursive: true });
    writeFileSync(
      join(dir, "plugins", "realplugin", "package.json"),
      JSON.stringify({ name: "realplugin", version: "0.0.0" }),
    );
    const session = await sessionOf(dir);

    const result = await runAdd(session, { source: "local:plugins/realplugin" });

    expect(result.status, result.error).toBe("added");
    expect(result.resolved).toBe(join(dir, "plugins", "realplugin"));
    expect(result.delta?.ref).toBe("local:plugins/realplugin");
  });

  it("registers the plugin dir in the workspace and installs", async () => {
    const dir = newChildDir();
    makePluginDir(dir, "plugins/registered");
    writeFileSync(join(dir, "pnpm-workspace.yaml"), "packages:\n  - ui\n");
    const session = await sessionOf(dir);
    execaMock.mockClear();

    const result = await runAdd(session, { source: "local:plugins/registered" });

    expect(result.status, result.error).toBe("added");
    const yaml = readFileSync(join(dir, "pnpm-workspace.yaml"), "utf-8");
    expect(yaml).toContain("plugins/registered");
    expect(yaml).toContain("ui");
    expect(result.notices, JSON.stringify(result)).toContain(
      "registered plugins/registered in pnpm-workspace.yaml",
    );
    expect(execaMock).toHaveBeenCalledWith(
      "pnpm",
      ["install", "--ignore-scripts"],
      expect.objectContaining({ cwd: dir }),
    );
  });

  it("treats an existing plugins/* glob as covering the dir but still installs", async () => {
    const dir = newChildDir();
    makePluginDir(dir, "plugins/covered");
    const yamlBefore = "packages:\n  - ui\n  - plugins/*\n";
    writeFileSync(join(dir, "pnpm-workspace.yaml"), yamlBefore);
    const session = await sessionOf(dir);
    execaMock.mockClear();

    const result = await runAdd(session, { source: "local:plugins/covered" });

    expect(result.status, result.error).toBe("added");
    expect(readFileSync(join(dir, "pnpm-workspace.yaml"), "utf-8")).toBe(yamlBefore);
    expect(execaMock).toHaveBeenCalled();
    expect(result.notices?.some((notice) => notice.includes("registered"))).toBeFalsy();
  });

  it("skips workspace registration loudly when no workspace file exists", async () => {
    const dir = newChildDir();
    makePluginDir(dir, "plugins/freestanding");
    const session = await sessionOf(dir);
    execaMock.mockClear();

    const result = await runAdd(session, { source: "local:plugins/freestanding" });

    expect(result.status, result.error).toBe("added");
    expect(execaMock).not.toHaveBeenCalled();
    expect(result.notices?.join(" ")).toContain("no pnpm-workspace.yaml");
  });

  it("merges built-manifest secret names into the entry, delta, and .env placeholders", async () => {
    const dir = newChildDir();
    makePluginDir(dir, "plugins/secretive");
    mkdirSync(join(dir, "plugins", "secretive", "dist"), { recursive: true });
    writeFileSync(
      join(dir, "plugins", "secretive", "dist", "plugin.manifest.json"),
      JSON.stringify({ secrets: ["STORE_TOKEN", "STORE_KEY"] }),
    );
    const session = await sessionOf(dir);

    const result = await runAdd(session, { source: "local:plugins/secretive" });

    expect(result.status, result.error).toBe("added");
    expect(result.delta?.secrets).toEqual(["STORE_TOKEN", "STORE_KEY"]);
    expect(authoredSource(dir)).toContain("STORE_TOKEN");
    const env = readFileSync(join(dir, ".env"), "utf-8");
    expect(env).toContain("# STORE_TOKEN=");
    expect(env).toContain("# STORE_KEY=");
    expect(result.notices?.join(" ")).toContain("wrote commented .env placeholder(s)");
  });

  it("notices the missing manifest instead of guessing secrets", async () => {
    const dir = newChildDir();
    makePluginDir(dir, "plugins/unbuilt");
    const session = await sessionOf(dir);

    const result = await runAdd(session, { source: "local:plugins/unbuilt" });

    expect(result.status, result.error).toBe("added");
    expect(result.delta?.secrets).toEqual([]);
    expect(result.notices?.join(" ")).toContain("build to surface declared secrets");
    expect(existsSync(join(dir, ".env"))).toBe(false);
  });

  it("renames a vendored plugin.dev.ts overlay with a backup and a notice", async () => {
    const dir = newChildDir();
    makePluginDir(dir, "plugins/legacy");
    writeFileSync(join(dir, "plugins", "legacy", "plugin.dev.ts"), "export default {};\n");
    const session = await sessionOf(dir);

    const result = await runAdd(session, { source: "local:plugins/legacy" });

    expect(result.status, result.error).toBe("added");
    expect(existsSync(join(dir, "plugins", "legacy", "bos.dev.ts"))).toBe(true);
    expect(existsSync(join(dir, "plugins", "legacy", "plugin.dev.ts"))).toBe(false);
    expect(existsSync(join(dir, ".bos", "sync-backup", "plugins", "legacy", "plugin.dev.ts"))).toBe(
      true,
    );
    expect(result.notices?.join(" ")).toContain("renamed plugins/legacy/plugin.dev.ts");
    expect(result.notices?.join(" ")).toContain("bos.dev.ts");
  });

  it("backs up and removes the legacy overlay when bos.dev.ts already exists", async () => {
    const dir = newChildDir();
    makePluginDir(dir, "plugins/dual");
    writeFileSync(join(dir, "plugins", "dual", "plugin.dev.ts"), "export default {};\n");
    writeFileSync(
      join(dir, "plugins", "dual", "bos.dev.ts"),
      "export default { canonical: true };\n",
    );
    const session = await sessionOf(dir);

    const result = await runAdd(session, { source: "local:plugins/dual" });

    expect(result.status, result.error).toBe("added");
    expect(existsSync(join(dir, "plugins", "dual", "plugin.dev.ts"))).toBe(false);
    expect(readFileSync(join(dir, "plugins", "dual", "bos.dev.ts"), "utf-8")).toContain(
      "canonical",
    );
    expect(existsSync(join(dir, ".bos", "sync-backup", "plugins", "dual", "plugin.dev.ts"))).toBe(
      true,
    );
  });

  it("fails loud on types-generation failure after the composition is saved", async () => {
    const dir = newChildDir();
    const session = await sessionOf(dir);
    vi.mocked(generateCodeArtifacts).mockRejectedValueOnce(new Error("boom"));

    const result = await runAdd(session, { key: "docs" });

    expect(result.status).toBe("error");
    expect(result.error).toContain("types regeneration failed");
    expect(result.error).toContain("boom");
    expect(authoredSource(dir)).toContain("#plugins.docs");
  });
});

describe("bos plugin remove", () => {
  it("removes the inherited app-level auth with an explicit null omit", async () => {
    const dir = newChildDir();
    const session = await sessionOf(dir);

    const result = await runRemove(session, { key: "auth" });

    expect(result.status).toBe("removed");
    expect(result.scope).toBe("app");
    expect(result.delta).toEqual({
      event: "removed",
      key: "auth",
      scope: "app",
      mounts: ["/api/auth"],
      secrets: ["AUTH_DATABASE_URL", "GITHUB_CLIENT_SECRET"],
      skill: "everything-dev#api-and-auth",
    });
    const source = authoredSource(dir);
    expect(source).toContain("auth: null");
    expect(existsSync(join(dir, "bos.config.json"))).toBe(false);
    expect(vi.mocked(generateCodeArtifacts)).toHaveBeenCalled();
  });

  it("reports not-composed when auth is already explicitly omitted", async () => {
    const dir = newChildDir({ auth: null });
    const before = authoredSource(dir);
    const session = await sessionOf(dir);

    const result = await runRemove(session, { key: "auth" });

    expect(result.status).toBe("not-composed");
    expect(result.delta).toMatchObject({
      event: "unchanged",
      key: "auth",
      scope: "app",
      reason: "not-composed",
    });
    expect(authoredSource(dir)).toBe(before);
  });

  it("deletes a declared entry and keeps the explicit empty map as the last entry", async () => {
    const dir = newChildDir({
      plugins: { docs: { development: "local:plugins/docs" } },
    });
    makePluginDir(dir, "plugins/docs");
    const session = await sessionOf(dir);

    const result = await runRemove(session, { key: "docs" });

    expect(result.status).toBe("removed");
    expect(result.scope).toBe("plugins");
    const source = authoredSource(dir);
    expect(source).not.toContain("plugins/docs");
    expect(source).toContain("plugins: {}");
  });

  it("deletes a declared entry from a map with other entries", async () => {
    const dir = newChildDir({
      plugins: {
        docs: { development: "local:plugins/docs" },
        votes: { development: "local:plugins/votes" },
      },
    });
    makePluginDir(dir, "plugins/docs");
    makePluginDir(dir, "plugins/votes");
    const session = await sessionOf(dir);

    const result = await runRemove(session, { key: "docs" });

    expect(result.status).toBe("removed");
    const source = authoredSource(dir);
    expect(source).not.toContain("plugins/docs");
    expect(source).toContain("plugins/votes");
    expect(source).not.toContain("plugins: {}");
  });

  it("reports not-composed for a key nothing composes", async () => {
    const dir = newChildDir();
    const before = authoredSource(dir);
    const session = await sessionOf(dir);

    const result = await runRemove(session, { key: "ai" });

    expect(result.status).toBe("not-composed");
    expect(result.delta).toMatchObject({
      event: "unchanged",
      key: "ai",
      scope: "plugins",
      reason: "not-composed",
    });
    expect(authoredSource(dir)).toBe(before);
  });
});
