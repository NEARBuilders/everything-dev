import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configInputToDescriptor } from "../../src/descriptor/resolve";
import * as initSource from "../../src/services/resolution/init-source";
import {
  loadInProcessDescriptor,
  resolveComposableReference,
} from "../../src/services/resolution/load";
import { resolveMergedConfigInput } from "../../src/services/resolution/session";
import { readAuthoredOrLegacyJsonConfig } from "../../src/services/scaffold/json-config-migration";
import {
  declareInheritedPlugins,
  planPluginComposition,
} from "../../src/services/scaffold/plugin-composition-migration";

const tempDirs: string[] = [];

const CHAIN_CONFIGS: Record<string, Record<string, unknown>> = {
  "bos://mid.near/mid.dev": {
    account: "mid.near",
    domain: "mid.dev",
    app: { auth: { extends: "bos://auth.near/auth.dev" } },
    plugins: {
      ai: {
        production: "https://cdn.example.test/ai/",
        integrity: "sha256-ai",
        digest: { integrity: "sha256-ai-manifest" },
        variables: { namespace: "mid.near" },
      },
      votes: { production: "https://cdn.example.test/votes/" },
    },
  },
  "bos://p.near/p.dev": {
    extends: "bos://mid.near/mid.dev",
    account: "p.near",
    domain: "p.dev",
  },
};

vi.mock("../../src/services/registry/fastkv", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/registry/fastkv")>();
  return {
    ...actual,
    fetchBosConfigFromFastKv: async (bosUrl: string) => {
      const config = CHAIN_CONFIGS[bosUrl];
      if (!config) throw new Error(`unexpected bos ref ${bosUrl}`);
      return config;
    },
  };
});

const chainConfig = (account: string, gateway: string): Record<string, unknown> => {
  const config = CHAIN_CONFIGS[`bos://${account}/${gateway}`];
  if (!config) throw new Error(`unexpected bos ref bos://${account}/${gateway}`);
  return config;
};

beforeEach(() => {
  vi.spyOn(initSource, "fetchParentConfig").mockImplementation((account, gateway) =>
    Promise.resolve(chainConfig(account, gateway) as never),
  );
});

const LOCAL_PARENT_DESCRIPTOR = {
  name: "parent",
  account: "p.near",
  domain: "p.dev",
  plugins: {
    votes: { path: "plugins/votes" },
    ai: { extends: "bos://ai.near/ai.dev#plugins.ai" },
  },
};

const toDescriptorFile = (dir: string, descriptor: Record<string, unknown>): void => {
  writeFileSync(
    join(dir, "bos.app.ts"),
    `export default ${JSON.stringify(descriptor, null, 2)};\n`,
  );
};

const newTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "plugin-composition-"));
  tempDirs.push(dir);
  return dir;
};

const localChain = (childOverrides: Record<string, unknown> = {}): string => {
  const parentDir = newTempDir();
  toDescriptorFile(parentDir, LOCAL_PARENT_DESCRIPTOR);
  const childDir = newTempDir();
  toDescriptorFile(childDir, {
    name: "child",
    extends: `${parentDir}/bos.app.ts`,
    account: "c.near",
    domain: "c.dev",
    ...childOverrides,
  });
  return childDir;
};

const bosChain = (extendsRef: string, childOverrides: Record<string, unknown> = {}): string => {
  const childDir = newTempDir();
  toDescriptorFile(childDir, {
    name: "child",
    extends: extendsRef,
    account: "c.near",
    domain: "c.dev",
    ...childOverrides,
  });
  return childDir;
};

const authoredSource = (dir: string): string => readFileSync(join(dir, "bos.app.ts"), "utf-8");

const authoredPluginsOf = async (dir: string): Promise<Record<string, unknown> | undefined> => {
  const input = await loadInProcessDescriptor(authoredSource(dir), "bos.app.ts");
  return input.plugins as Record<string, unknown> | undefined;
};

const cloneWithMigratedSource = async (source: string): Promise<string> => {
  const input = await loadInProcessDescriptor(source, "bos.app.ts");
  const descriptor = configInputToDescriptor(input);
  const childDir = newTempDir();
  writeFileSync(
    join(childDir, "bos.app.ts"),
    `export default ${JSON.stringify(descriptor, null, 2)};\n`,
  );
  return childDir;
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
  delete CHAIN_CONFIGS["bos://odd.near/odd.dev"];
});

describe("declareInheritedPlugins (ADR 0057 migration)", () => {
  it("writes the chain's declared map into a child that declares none", async () => {
    const childDir = localChain();

    const result = await declareInheritedPlugins(childDir);

    expect(result).toEqual({ status: "declared", keys: ["votes", "ai"] });
    const plugins = await authoredPluginsOf(childDir);
    expect(plugins?.votes).toEqual({ development: "local:plugins/votes" });
    expect(plugins?.ai).toEqual({ extends: "bos://ai.near/ai.dev#plugins.ai" });
  });

  it("is idempotent — a fresh run over the migrated config is explicit and rewrites nothing", async () => {
    const childDir = localChain();
    await declareInheritedPlugins(childDir);
    const migratedSource = authoredSource(childDir);
    const migratedPlugins = await authoredPluginsOf(childDir);
    const rerunDir = await cloneWithMigratedSource(migratedSource);

    const second = await declareInheritedPlugins(rerunDir);

    expect(second).toEqual({ status: "explicit" });
    expect(await authoredPluginsOf(rerunDir)).toEqual(migratedPlugins);
  });

  it("stays explicit without writing when the child already declares a map", async () => {
    const childDir = localChain({ plugins: { docs: { path: "plugins/docs" } } });
    const before = authoredSource(childDir);

    const result = await declareInheritedPlugins(childDir);

    expect(result).toEqual({ status: "explicit" });
    expect(authoredSource(childDir)).toBe(before);
  });

  it("leaves a child untouched when the chain declares nothing to inherit", async () => {
    const parentDir = newTempDir();
    toDescriptorFile(parentDir, { name: "parent", account: "p.near", domain: "p.dev" });
    const childDir = newTempDir();
    toDescriptorFile(childDir, {
      name: "child",
      extends: `${parentDir}/bos.app.ts`,
      account: "c.near",
      domain: "c.dev",
    });
    const before = authoredSource(childDir);

    const result = await declareInheritedPlugins(childDir);

    expect(result).toEqual({ status: "unchanged" });
    expect(authoredSource(childDir)).toBe(before);
  });

  it("expresses deployed entries as targeted refs to the declaring runtime, keeping authored fields", async () => {
    const childDir = bosChain("bos://mid.near/mid.dev");

    const result = await declareInheritedPlugins(childDir);

    expect(result).toEqual({ status: "declared", keys: ["ai", "votes"] });
    const plugins = await authoredPluginsOf(childDir);
    expect(plugins?.ai).toEqual({
      extends: "bos://mid.near/mid.dev#plugins.ai",
      variables: { namespace: "mid.near" },
    });
    expect(plugins?.votes).toEqual({ extends: "bos://mid.near/mid.dev#plugins.votes" });
  });

  it("targets the declaring runtime through a non-declaring middle node", async () => {
    const childDir = bosChain("bos://p.near/p.dev");

    await declareInheritedPlugins(childDir);

    const plugins = await authoredPluginsOf(childDir);
    expect(plugins?.ai).toEqual({
      extends: "bos://mid.near/mid.dev#plugins.ai",
      variables: { namespace: "mid.near" },
    });
  });

  it("aborts loudly without writing when an entry cannot be expressed", async () => {
    CHAIN_CONFIGS["bos://odd.near/odd.dev"] = {
      account: "odd.near",
      domain: "odd.dev",
      plugins: { ai: { production: "https://cdn.example.test/ai/", gateway: "unexpected" } },
    };
    const childDir = bosChain("bos://odd.near/odd.dev");
    const before = authoredSource(childDir);

    await expect(declareInheritedPlugins(childDir)).rejects.toThrow(/gateway/);
    expect(authoredSource(childDir)).toBe(before);
  });

  it("the migration notice names the policy and the delete-to-slim escape hatch", async () => {
    const childDir = localChain();
    const lines: string[] = [];

    await declareInheritedPlugins(childDir, (message) => lines.push(message));

    expect(lines.join("\n")).toContain("ADR 0057");
    expect(lines.join("\n")).toContain("delete lines");
  });
});

describe("planPluginComposition (the --check probe)", () => {
  it("reports the pending keys before the migration and none after it", async () => {
    const childDir = localChain();
    const before = await planPluginComposition(childDir);
    expect(before).toEqual({ pending: true, keys: ["votes", "ai"] });

    await declareInheritedPlugins(childDir);
    const migratedSource = authoredSource(childDir);
    const probedDir = await cloneWithMigratedSource(migratedSource);

    const after = await planPluginComposition(probedDir);
    expect(after).toEqual({ pending: false, keys: [] });
  });

  it("reports nothing pending for an explicit map or a bare chain", async () => {
    const explicitDir = localChain({ plugins: {} });
    expect(await planPluginComposition(explicitDir)).toEqual({ pending: false, keys: [] });

    const bareDir = newTempDir();
    toDescriptorFile(bareDir, { name: "leaf", account: "l.near", domain: "l.dev" });
    expect(await planPluginComposition(bareDir)).toEqual({ pending: false, keys: [] });
  });
});

describe("composition preservation across the cutover (the #1020/#1022 pair)", () => {
  it("post-policy resolution composes exactly the pre-policy chain map, entry bytes included", async () => {
    const childDir = bosChain("bos://p.near/p.dev");
    const parentConfig = CHAIN_CONFIGS["bos://mid.near/mid.dev"];
    const legacy = parentConfig.plugins as Record<string, Record<string, unknown>>;

    await declareInheritedPlugins(childDir);
    const migratedDir = await cloneWithMigratedSource(authoredSource(childDir));

    const authored = (await readAuthoredOrLegacyJsonConfig(migratedDir)) as Record<string, unknown>;
    const merged = await resolveMergedConfigInput(join(migratedDir, "bos.app.ts"), {
      baseDir: migratedDir,
      env: "development",
    });
    expect(Object.keys((merged.plugins ?? {}) as Record<string, unknown>)).toEqual(
      Object.keys(legacy),
    );
    expect((merged.app as Record<string, unknown> | undefined)?.auth).toBeDefined();

    for (const [key, expected] of Object.entries(legacy)) {
      const resolved = await resolveComposableReference(
        (authored.plugins as Record<string, Record<string, unknown>>)[key] as never,
        migratedDir,
        "development",
        `plugins.${key}`,
      );
      expect(resolved.entry.production).toBe(expected.production);
      expect(resolved.entry.integrity).toBe(expected.integrity);
      expect(resolved.entry.digest).toEqual(expected.digest);
      expect(resolved.entry.variables).toEqual(expected.variables);
    }
  });
});
