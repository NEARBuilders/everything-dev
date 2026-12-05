import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { UI_SHARED_DEPS } from "every-plugin/shared-deps-spec";
import type { RuntimeConfig } from "../../src/types";
import { devUiCoherenceFailures } from "../../src/services/dev/coherence";

const tmpRoots: string[] = [];
afterAll(async () => {
  await Promise.all(tmpRoots.map((root) => rm(root, { recursive: true, force: true })));
});

const SUBPATH_EXPORTS: Record<string, string> = {
  "./ui/auth": "./ui-auth.mjs",
  "./ui/i18n": "./ui-i18n.mjs",
};

/**
 * A workspace whose node_modules resolve every UI_SHARED_DEPS name — react
 * pinned to `reactVersion`, everything else to a fixed stub. Written into a
 * tmpdir so nothing resolves by walking out of the fixture.
 */
const makeUiWorkspace = async (reactVersion: string, packageName?: string): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), "coherence-ui-"));
  tmpRoots.push(root);
  if (packageName) {
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: packageName, private: true }),
    );
  }
  for (const spec of UI_SHARED_DEPS) {
    if (spec.resolution === "subpath") {
      const pkgDir = path.join(root, "node_modules", "everything-dev");
      await mkdir(pkgDir, { recursive: true });
      await writeFile(
        path.join(pkgDir, "package.json"),
        JSON.stringify({
          name: "everything-dev",
          version: "3.0.0",
          exports: SUBPATH_EXPORTS,
        }),
      );
      for (const target of Object.values(SUBPATH_EXPORTS)) {
        await writeFile(path.join(pkgDir, target), "export {}");
      }
      continue;
    }
    const version = spec.name === "react" ? reactVersion : "1.0.0";
    const segments = spec.name.split("/");
    const pkgDir = path.join(root, "node_modules", ...segments);
    await mkdir(pkgDir, { recursive: true });
    await writeFile(
      path.join(pkgDir, "package.json"),
      JSON.stringify({ name: spec.name, version, main: "index.js" }),
    );
    await writeFile(path.join(pkgDir, "index.js"), "module.exports = {};");
  }
  return root;
};

const devConfig = (ui: RuntimeConfig["ui"], plugins?: RuntimeConfig["plugins"]): RuntimeConfig =>
  ({
    env: "development",
    account: "test.near",
    networkId: "mainnet",
    host: { name: "host", url: "http://localhost:3000", entry: "", source: "local" },
    ui,
    api: { name: "api", url: "http://localhost:3001", entry: "", source: "local" },
    plugins,
  }) as unknown as RuntimeConfig;

const pinnedCoreUi = (sharedVersions: Record<string, string>): RuntimeConfig["ui"] =>
  ({
    name: "ui",
    url: "https://cdn.example.test/ui/",
    entry: "",
    source: "remote",
    sharedVersions,
  }) as unknown as RuntimeConfig["ui"];

const localPluginUi = (localPath: string): RuntimeConfig["plugins"] => ({
  counter: {
    name: "counter",
    url: "http://localhost:3010",
    entry: "",
    source: "local",
    localPath: "plugins/counter",
    ui: {
      name: "counter-ui",
      url: "http://localhost:3011",
      entry: "",
      source: "local",
      localPath,
    },
  },
});

describe("devUiCoherenceFailures (#1346 — dev-plane singleton coherence)", () => {
  it("a local plugin ui skewing from the pinned core ui fails, naming the package, both versions, and the fix", async () => {
    const workspace = await makeUiWorkspace("16.0.0");
    const failures = devUiCoherenceFailures(
      devConfig(pinnedCoreUi({ react: "19.2.9" }), localPluginUi(workspace)),
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('plugin ui "counter"');
    expect(failures[0]).toContain("react 16.0.0");
    expect(failures[0]).toContain("react 19.2.9");
    expect(failures[0]).toContain("pnpm --filter counter add react@19.2.9");
  });

  it("a matched workspace passes", async () => {
    const workspace = await makeUiWorkspace("19.2.9");
    expect(
      devUiCoherenceFailures(
        devConfig(pinnedCoreUi({ react: "19.2.9" }), localPluginUi(workspace)),
      ),
    ).toEqual([]);
  });

  it("a standalone ui workspace's package name is the pnpm filter target", async () => {
    const workspace = await makeUiWorkspace("16.0.0", "@acme/counter-ui");
    const failures = devUiCoherenceFailures(
      devConfig(pinnedCoreUi({ react: "19.2.9" }), localPluginUi(workspace)),
    );
    expect(failures[0]).toContain("pnpm --filter @acme/counter-ui add react@19.2.9");
  });

  it("an unpinned remote core ui exposes no serving set — nothing is compared", () => {
    const config = devConfig({
      name: "ui",
      url: "https://cdn.example.test/ui/",
      entry: "",
      source: "remote",
    });
    expect(devUiCoherenceFailures(config)).toEqual([]);
  });

  it("a local core ui compares against its own resolution, per workspace", () => {
    const failures = devUiCoherenceFailures(
      devConfig(
        { name: "ui", url: "http://localhost:3003", entry: "", source: "local", localPath: "core-ui" },
        localPluginUi("plugin-ui"),
      ),
      {
        resolveVersions: (root) => ({
          react: root === "plugin-ui" ? "16.0.0" : "19.2.9",
          "react-dom": "19.2.9",
        }),
      },
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("react 16.0.0");
    expect(failures[0]).toContain("react 19.2.9");
  });

  it("a plugin ui workspace that cannot resolve its singletons fails loud with the resolution reason", () => {
    const failures = devUiCoherenceFailures(
      devConfig(pinnedCoreUi({ react: "19.2.9" }), localPluginUi("plugin-ui")),
      {
        resolveVersions: () => {
          throw new Error("Could not resolve shared dependency react");
        },
      },
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('plugin ui "counter"');
    expect(failures[0]).toContain("cannot resolve its shared singletons");
  });

  it("a core ui workspace that cannot resolve fails loud naming the core side", () => {
    const failures = devUiCoherenceFailures(
      devConfig(
        { name: "ui", url: "http://localhost:3003", entry: "", source: "local", localPath: "core-ui" },
      ),
      {
        resolveVersions: () => {
          throw new Error("Could not resolve shared dependency react");
        },
      },
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("core ui cannot resolve");
  });

  it("plugins without a local ui surface are skipped", () => {
    const config = devConfig(pinnedCoreUi({ react: "19.2.9" }), {
      votes: {
        name: "votes",
        url: "http://localhost:3010",
        entry: "",
        source: "local",
        localPath: "plugins/votes",
      },
    } as unknown as RuntimeConfig["plugins"]);
    expect(devUiCoherenceFailures(config)).toEqual([]);
  });
});
