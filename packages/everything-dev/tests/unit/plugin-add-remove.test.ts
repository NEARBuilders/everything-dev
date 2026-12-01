import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

vi.mock("../../src/services/codegen/artifacts", () => ({
  generateCodeArtifacts: vi.fn(async () => null),
}));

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

    expect(result.status).toBe("added");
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

    expect(result.status).toBe("added");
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

  it("still composes from an explicit source that wins over the chain", async () => {
    const dir = newChildDir();
    const session = await sessionOf(dir);

    const result = await runAdd(session, {
      key: "docs",
      source: "https://third-party.test/plugin/",
    });

    expect(result.status).toBe("added");
    expect(result.key).toBe("docs");
    expect(result.scope).toBe("plugins");
    expect(result.production).toBe("https://third-party.test/plugin/");
    expect(result.delta).toMatchObject({
      event: "added",
      key: "docs",
      scope: "plugins",
      ref: "https://third-party.test/plugin/",
    });
    expect(authoredSource(dir)).toContain('name: "docs"');
    expect(authoredSource(dir)).not.toContain("#plugins.docs");
  });

  it("treats a source-shaped positional as the source (back-compat)", async () => {
    const dir = newChildDir();
    const session = await sessionOf(dir);

    const result = await runAdd(session, { key: "local:plugins/newplugin" });

    expect(result.status).toBe("added");
    expect(result.key).toBe("newplugin");
    expect(result.development).toBe("local:plugins/newplugin");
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
