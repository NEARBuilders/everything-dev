import { afterEach, describe, expect, it } from "vitest";
import { createPluginBaseConfig } from "../../src/build/rspack/compose";

class StubPlugin {
  name: string;
  constructor(name: string) {
    this.name = name;
  }
}

const pluginNames = (config: { plugins: unknown[] }) =>
  config.plugins.map((plugin) => (plugin as { name?: string }).name);

describe("createPluginBaseConfig", () => {
  it("composes the defaults when no options are passed", () => {
    const config = createPluginBaseConfig();
    const names = pluginNames(config);
    expect(names).toContain("EveryPluginComposedBuild");
  });

  it("appends extraPlugins after the composed defaults, order preserved", () => {
    const first = new StubPlugin("first-extra");
    const second = new StubPlugin("second-extra");
    const config = createPluginBaseConfig({ extraPlugins: [first, second] });

    const names = pluginNames(config);
    expect(names.indexOf("EveryPluginComposedBuild")).toBeLessThan(names.indexOf("first-extra"));
    expect(names).toEqual(
      expect.arrayContaining(["EveryPluginComposedBuild", "first-extra", "second-extra"]),
    );
    expect(names.indexOf("first-extra")).toBeLessThan(names.indexOf("second-extra"));
    expect(config.plugins.at(-1)).toBe(second);
    expect(config.plugins.at(-2)).toBe(first);
  });

  it("keeps the composed plugin set identical when no extras are declared", () => {
    const bare = createPluginBaseConfig();
    const withOtherOptions = createPluginBaseConfig({ externals: ["pg"] });
    expect(pluginNames(withOtherOptions)).toEqual(pluginNames(bare));
    expect(withOtherOptions.externals).toEqual(["pg"]);
  });

  describe("dev generation marker", () => {
    const setDevServer = (value: string | undefined) => {
      if (value === undefined) delete process.env.BOS_DEV_SERVER;
      else process.env.BOS_DEV_SERVER = value;
    };

    afterEach(() => setDevServer(undefined));

    it("joins the composition only for dev-server builds", () => {
      setDevServer("1");
      expect(pluginNames(createPluginBaseConfig())).toContain("DevGenerationPlugin");

      setDevServer("0");
      expect(pluginNames(createPluginBaseConfig())).not.toContain("DevGenerationPlugin");
    });

    it("keeps production deploy builds free of the marker plugin", () => {
      process.env.DEPLOY = "true";
      try {
        expect(pluginNames(createPluginBaseConfig())).not.toContain("DevGenerationPlugin");
      } finally {
        delete process.env.DEPLOY;
      }
    });
  });

  describe("persistent cache identity", () => {
    const setEnv = (key: string, value: string | undefined) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    };

    afterEach(() => {
      setEnv("DEPLOY", undefined);
    });

    it("anchors the persistent cache on the lockfile, catalog, package manifest, and bos config", () => {
      const config = createPluginBaseConfig();
      expect(config.cache).toMatchObject({ type: "persistent" });
      const { buildDependencies } = config.cache as { buildDependencies: string[] };
      const has = (pattern: RegExp) => buildDependencies.some((file) => pattern.test(file));
      expect(has(/pnpm-lock\.yaml$/)).toBe(true);
      expect(has(/pnpm-workspace\.yaml$/)).toBe(true);
      expect(has(/package\.json$/)).toBe(true);
      expect(has(/bos\.(app\.ts|config\.json)$/)).toBe(true);
    });

    it("keeps deploy builds cacheless — their correctness lives in the train, not a local cache", () => {
      setEnv("DEPLOY", "true");
      expect(createPluginBaseConfig().cache).toBe(false);
    });

    it("lets an explicit cache override win", () => {
      const override = { type: "memory" } as const;
      expect(createPluginBaseConfig({ rspack: { cache: override } }).cache).toBe(override);
    });
  });
});
