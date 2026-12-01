import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveCatalogChainSource } from "../../src/cli/init";
import { resetConfigPathCache } from "../../src/config";
import { mergeBosConfigWithExtends } from "../../src/services/resolution/merge";
import { openResolution } from "../../src/services/resolution/session";

const BASE_CONFIG = {
  account: "parent.near",
  domain: "parent.dev",
  app: {
    host: { development: "http://localhost:3000", production: "https://host.parent.dev" },
    ui: { name: "ui", development: "http://localhost:3003", production: "https://ui.parent.dev" },
    api: {
      name: "api",
      development: "http://localhost:3001",
      production: "https://api.parent.dev",
    },
  },
};

const CHILD_CONFIG = {
  account: "child.near",
  domain: "child.dev",
  extends: "../parent/bos.app.ts",
  app: {
    host: { development: "http://localhost:3000", production: "https://host.child.dev" },
    ui: { name: "ui", development: "http://localhost:3003", production: "https://ui.child.dev" },
    api: { name: "api", development: "http://localhost:3001", production: "https://api.child.dev" },
  },
};

const toDescriptor = (config: Record<string, unknown>): string =>
  `export default ${JSON.stringify({ name: "chain-app", ...config }, null, 2)};\n`;

const toDescriptorEntry = (config: Record<string, unknown>): Record<string, unknown> => {
  const { app, ...rest } = config as { app?: Record<string, Record<string, unknown>> };
  const slots: Record<string, unknown> = {};
  for (const [slot, entry] of Object.entries(app ?? {})) {
    const { production: _p, name: _n, ...slotEntry } = entry;
    slots[slot] = slotEntry;
  }
  return { ...rest, ...(Object.keys(slots).length > 0 ? slots : {}) };
};

describe("extends chain", () => {
  let testDir: string;
  let parentDir: string;
  let childDir: string;
  let childInheritDir: string;

  beforeAll(() => {
    testDir = mkdtempSync(join(tmpdir(), "bos-extends-chain-"));
    parentDir = join(testDir, "parent");
    childDir = join(testDir, "child");
    childInheritDir = join(testDir, "child-inherit");
    mkdirSync(parentDir, { recursive: true });
    mkdirSync(childDir, { recursive: true });
    mkdirSync(childInheritDir, { recursive: true });

    writeFileSync(
      join(parentDir, "bos.app.ts"),
      toDescriptor(
        toDescriptorEntry({
          ...BASE_CONFIG,
          repository: "https://github.com/parent",
          plugins: {
            apps: { development: "local:plugins/apps" },
            example: { development: "local:plugins/example" },
          },
        }),
      ),
    );

    writeFileSync(
      join(childDir, "bos.app.ts"),
      toDescriptor(
        toDescriptorEntry({
          ...CHILD_CONFIG,
          plugins: {
            apps: { variables: { namespace: "child.near" } },
          },
        }),
      ),
    );

    writeFileSync(
      join(childInheritDir, "bos.app.ts"),
      toDescriptor(
        toDescriptorEntry({
          account: "inherit.near",
          domain: "inherit.dev",
          extends: "../parent/bos.app.ts",
          app: {
            host: { development: "http://localhost:3000", production: "https://host.inherit.dev" },
            ui: {
              name: "ui",
              development: "http://localhost:3003",
              production: "https://ui.inherit.dev",
            },
            api: {
              name: "api",
              development: "http://localhost:3001",
              production: "https://api.inherit.dev",
            },
          },
        }),
      ),
    );
  });

  afterAll(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("false-sentinel does not inherit parent plugins", () => {
    const parent = {
      plugins: {
        apps: { development: "local:plugins/apps" },
        example: { development: "local:plugins/example" },
      },
    };
    const child = {
      plugins: {
        example: false,
      },
    };
    const merged = mergeBosConfigWithExtends(parent as any, child as any);
    const plugins = merged.plugins as Record<string, unknown>;
    expect(plugins.apps).toBeUndefined();
    expect(plugins.example).toBe(false);
  });

  it("plugin config comes only from the child across extends", () => {
    const parent = {
      plugins: {
        myplugin: {
          variables: { namespace: "parent.near", region: "us-east" },
        },
      },
    };
    const child = {
      plugins: {
        myplugin: {
          variables: { namespace: "child.near" },
        },
      },
    };
    const merged = mergeBosConfigWithExtends(parent as any, child as any);
    const myplugin = (merged.plugins as Record<string, Record<string, unknown>>).myplugin as Record<
      string,
      unknown
    >;
    expect(myplugin.variables).toEqual({ namespace: "child.near" });
  });

  it("resolved config does not inherit parent plugins through extends", async () => {
    resetConfigPathCache();
    const session = await openResolution({ cwd: childDir });
    expect(session?.config.plugins).toEqual({
      apps: { variables: { namespace: "child.near" } },
    });
  });

  it("resolved config composes nothing when the child does not declare plugins", async () => {
    resetConfigPathCache();
    const session = await openResolution({ cwd: childInheritDir });
    expect(session?.config.plugins).toBeUndefined();
  });

  it("canonical ordering is preserved after merge", () => {
    const parent = {
      shared: {},
      plugins: {},
      app: {},
      repository: "https://github.com/parent",
      account: "parent.near",
      domain: "parent.dev",
    };
    const child = { account: "child.near", plugins: {} };
    const merged = mergeBosConfigWithExtends(parent as any, child as any);
    const keys = Object.keys(merged);
    expect(keys.indexOf("account")).toBeLessThan(keys.indexOf("repository"));
    expect(keys.indexOf("repository")).toBeLessThan(keys.indexOf("app"));
    expect(keys.includes("plugins")).toBe(true);
    expect(keys.indexOf("app")).toBeLessThan(keys.indexOf("shared"));
  });

  it("merges parent catalogs across the extends chain from root to leaf", async () => {
    const grandDir = join(testDir, "grand");
    const chainParentDir = join(testDir, "chain-parent");
    mkdirSync(grandDir, { recursive: true });
    mkdirSync(chainParentDir, { recursive: true });
    writeFileSync(
      join(chainParentDir, "package.json"),
      `${JSON.stringify(
        {
          workspaces: {
            catalog: {
              effect: "3.21.0",
              "better-auth": "1.6.9",
            },
          },
        },
        null,
        2,
      )}\n`,
    );
    writeFileSync(
      join(chainParentDir, "bos.app.ts"),
      toDescriptor(
        toDescriptorEntry({
          ...BASE_CONFIG,
          repository: "https://github.com/parent",
          extends: "../grand/bos.app.ts",
        }),
      ),
    );
    writeFileSync(
      join(grandDir, "package.json"),
      `${JSON.stringify(
        {
          workspaces: {
            catalog: {
              effect: "3.20.0",
              zod: "4.3.6",
            },
          },
        },
        null,
        2,
      )}\n`,
    );

    writeFileSync(
      join(grandDir, "bos.app.ts"),
      toDescriptor(
        toDescriptorEntry({
          ...BASE_CONFIG,
          repository: "https://github.com/root",
        }),
      ),
    );

    const source = await resolveCatalogChainSource({
      extendsAccount: "parent.near",
      extendsGateway: "parent.dev",
      sourceDir: chainParentDir,
    });

    expect(source.catalog).toEqual({
      effect: "3.21.0",
      zod: "4.3.6",
      "better-auth": "1.6.9",
    });
    expect(source.repository).toBe("https://github.com/root");
    expect(source.extendsChain).toEqual([
      "bos://parent.near/parent.dev",
      join(grandDir, "bos.app.ts"),
    ]);
  });
});

describe("circular extends detection", () => {
  it("loadConfig throws on circular extends", async () => {
    const testDir = mkdtempSync(join(tmpdir(), "bos-circular-"));
    try {
      writeFileSync(
        join(testDir, "bos.app.ts"),
        `export default ${JSON.stringify({
          name: "circular",
          account: "test.near",
          extends: "./bos.app.ts",
          host: { development: "http://localhost:3000" },
          ui: { development: "http://localhost:3003" },
          api: { development: "http://localhost:3001" },
        })};\n`,
      );

      resetConfigPathCache();
      await expect(openResolution({ cwd: testDir })).rejects.toThrow(/Circular extends/);
    } finally {
      rmSync(testDir, { recursive: true, force: true });
    }
  });
});

describe("multi-level extends chain", () => {
  it("grandchild inherits shared config and parent plugins through parent", () => {
    const grandparent = {
      account: "gp.near",
      domain: "gp.dev",
      repository: "https://github.com/gp",
      shared: {
        ui: {
          effect: { version: "3.19.0", singleton: true, strictVersion: false },
        },
      },
      plugins: {
        apps: { development: "local:plugins/apps" },
        example: { development: "local:plugins/example" },
        analytics: { development: "local:plugins/analytics" },
      },
    };
    const parent = {
      account: "p.near",
      shared: {
        ui: {
          effect: { version: "3.20.0" },
        },
      },
      plugins: {
        analytics: null,
      },
    };
    const child = {
      account: "c.near",
      domain: "c.dev",
    };

    const firstMerge = mergeBosConfigWithExtends(grandparent as any, parent as any);
    const secondMerge = mergeBosConfigWithExtends(firstMerge as any, child as any);

    expect(secondMerge.account).toBe("c.near");
    expect(secondMerge.domain).toBe("c.dev");
    expect(secondMerge.repository).toBe("https://github.com/gp");

    const ui = (secondMerge.shared as Record<string, unknown>).ui as Record<
      string,
      Record<string, unknown>
    >;
    expect(ui.effect.version).toBe("3.20.0");
    expect(ui.effect.singleton).toBe(true);
    expect(ui.effect.strictVersion).toBe(false);

    expect(secondMerge.plugins).toBeUndefined();
  });
});

describe("composition enforcement across the live chain (ADR 0057)", () => {
  let enforcementDir: string;
  let enforcingParentDir: string;
  let docsChildDir: string;
  let silentChildDir: string;
  let authlessChildDir: string;

  const writeChainDescriptor = (dir: string, descriptor: Record<string, unknown>): void => {
    writeFileSync(
      join(dir, "bos.app.ts"),
      `export default ${JSON.stringify(descriptor, null, 2)};\n`,
    );
  };

  beforeAll(() => {
    enforcementDir = mkdtempSync(join(tmpdir(), "bos-composition-enforcement-"));
    enforcingParentDir = join(enforcementDir, "parent");
    docsChildDir = join(enforcementDir, "child-docs");
    silentChildDir = join(enforcementDir, "child-silent");
    authlessChildDir = join(enforcementDir, "child-authless");
    for (const dir of [enforcingParentDir, docsChildDir, silentChildDir, authlessChildDir]) {
      mkdirSync(dir, { recursive: true });
    }

    writeChainDescriptor(enforcingParentDir, {
      name: "enforcing-parent",
      account: "parent.near",
      domain: "parent.dev",
      host: { development: "http://localhost:3000" },
      ui: { development: "http://localhost:3003" },
      api: { development: "http://localhost:3001" },
      auth: { development: "local:plugins/auth" },
      plugins: {
        apps: { development: "local:plugins/apps" },
        docs: { development: "local:plugins/docs" },
        votes: { development: "local:plugins/votes" },
      },
    });
    writeChainDescriptor(docsChildDir, {
      name: "docs-child",
      extends: "../parent/bos.app.ts",
      account: "docs.near",
      domain: "docs.dev",
      plugins: { docs: { development: "local:plugins/docs" } },
    });
    writeChainDescriptor(silentChildDir, {
      name: "silent-child",
      extends: "../parent/bos.app.ts",
      account: "silent.near",
      domain: "silent.dev",
    });
    writeChainDescriptor(authlessChildDir, {
      name: "authless-child",
      extends: "../parent/bos.app.ts",
      account: "authless.near",
      domain: "authless.dev",
      auth: null,
    });
  });

  afterAll(() => {
    rmSync(enforcementDir, { recursive: true, force: true });
  });

  it("a declaring child composes its map plus app-level auth and nothing else", async () => {
    resetConfigPathCache();
    const session = await openResolution({ cwd: docsChildDir });
    const plugins = (session?.config?.plugins ?? {}) as Record<string, unknown>;
    expect(Object.keys(plugins)).toEqual(["docs"]);
    expect((session?.config?.app as Record<string, unknown> | undefined)?.auth).toBeDefined();
  });

  it("a silent child composes zero plugins-map entries with auth flowing", async () => {
    resetConfigPathCache();
    const session = await openResolution({ cwd: silentChildDir });
    expect(session?.config?.plugins).toBeUndefined();
    expect((session?.config?.app as Record<string, unknown> | undefined)?.auth).toBeDefined();
  });

  it("auth:null omits the app-level plugin through the live chain", async () => {
    resetConfigPathCache();
    const session = await openResolution({ cwd: authlessChildDir });
    expect((session?.config?.app as Record<string, unknown> | undefined)?.auth).toBeUndefined();
  });
});
