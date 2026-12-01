import { describe, expect, it } from "vitest";
import { mergeBosConfigWithExtends } from "../../src/services/resolution/merge";

type Config = Record<string, unknown>;

const chainMerge = (...configs: Config[]): Config =>
  configs.reduce(
    (parent, child) => mergeBosConfigWithExtends(parent as never, child as never) as Config,
  );

const pluginsOf = (config: Config): Record<string, unknown> | undefined =>
  config.plugins as Record<string, unknown> | undefined;

const authOf = (config: Config): unknown =>
  (config.app as Record<string, unknown> | undefined)?.auth;

describe("plugin composition across extends chains (ADR 0057)", () => {
  const grandparent: Config = {
    account: "gp.near",
    app: { auth: { extends: "bos://gp.near/gp.dev#plugins.auth" } },
    plugins: {
      apps: { development: "local:plugins/apps" },
      docs: { development: "local:plugins/docs" },
      votes: { development: "local:plugins/votes" },
    },
  };

  it("a child that declares nothing composes zero plugins-map entries while app-level auth still flows", () => {
    const merged = chainMerge(grandparent, { account: "c.near" });
    expect(pluginsOf(merged)).toBeUndefined();
    expect(authOf(merged)).toBeDefined();
  });

  it("a child that declares docs composes docs plus app-level auth and nothing else", () => {
    const merged = chainMerge(grandparent, {
      account: "c.near",
      plugins: { docs: { development: "local:plugins/docs" } },
    });
    expect(Object.keys(pluginsOf(merged) ?? {})).toEqual(["docs"]);
    expect(authOf(merged)).toBeDefined();
  });

  it("declared entries stay verbatim, including plugin-specific fields", () => {
    const merged = chainMerge(
      { account: "p.near" },
      {
        account: "c.near",
        plugins: {
          docs: { development: "local:plugins/docs", content: "repository" },
          agent: {
            extends: "bos://x.near/x.dev#plugins.agent",
            contract: "bos://x.near/x.dev#plugins.agent",
          },
        },
      },
    );
    expect(pluginsOf(merged)?.docs).toEqual({
      development: "local:plugins/docs",
      content: "repository",
    });
    expect(pluginsOf(merged)?.agent).toEqual({
      extends: "bos://x.near/x.dev#plugins.agent",
      contract: "bos://x.near/x.dev#plugins.agent",
    });
  });

  it("a grandchild's declared map composes verbatim — ancestor sets never fill it", () => {
    const parent: Config = { account: "p.near" };
    const merged = chainMerge(grandparent, parent, {
      account: "c.near",
      plugins: { docs: { development: "local:plugins/docs-child" } },
    });
    expect(Object.keys(pluginsOf(merged) ?? {})).toEqual(["docs"]);
    expect((pluginsOf(merged)?.docs as Record<string, unknown>).development).toBe(
      "local:plugins/docs-child",
    );
  });

  it("a non-declaring middle node composes nothing — declared maps never flow through", () => {
    const parent: Config = { account: "p.near" };
    const merged = chainMerge(grandparent, parent, { account: "c.near" });
    expect(pluginsOf(merged)).toBeUndefined();
  });

  it("a null sentinel in a declared map omits past the chain without resurrecting a grandparent entry", () => {
    const parent: Config = {
      account: "p.near",
      plugins: { docs: null },
    };
    const merged = chainMerge(grandparent, parent, { account: "c.near" });
    expect(pluginsOf(merged)).toBeUndefined();
  });

  it("omission in the leaf never resurrects a parent re-declaration", () => {
    const parent: Config = {
      account: "p.near",
      plugins: {
        apps: { development: "local:plugins/apps-redeclared" },
        docs: { development: "local:plugins/docs" },
      },
    };
    const merged = chainMerge(grandparent, parent, {
      account: "c.near",
      plugins: { apps: null },
    });
    expect(pluginsOf(merged)).toEqual({});
  });

  it("an omit in a grandparent's declared map never resurrects at any depth", () => {
    const omittingGrandparent: Config = {
      account: "gp.near",
      plugins: { apps: null, docs: { development: "local:plugins/docs" } },
    };
    const redeclaringParent: Config = {
      account: "p.near",
      plugins: { docs: { development: "local:plugins/docs-parent" } },
    };
    const withDeclaringLeaf = chainMerge(omittingGrandparent, redeclaringParent, {
      account: "c.near",
      plugins: { docs: { development: "local:plugins/docs-child" } },
    });
    expect(Object.keys(pluginsOf(withDeclaringLeaf) ?? {})).toEqual(["docs"]);
    expect((pluginsOf(withDeclaringLeaf)?.docs as Record<string, unknown>).development).toBe(
      "local:plugins/docs-child",
    );
    const withSilentLeaf = chainMerge(omittingGrandparent, redeclaringParent, {
      account: "c.near",
    });
    expect(pluginsOf(withSilentLeaf)).toBeUndefined();
  });

  it("an omitted app-level plugin is never resurrected by chain order", () => {
    const omittingParent: Config = {
      account: "p.near",
      app: { auth: null },
    };
    const omitted = chainMerge(grandparent, omittingParent, { account: "c.near" });
    expect(authOf(omitted)).toBeUndefined();

    const redeclaringParent: Config = {
      account: "p.near",
      app: { auth: { extends: "bos://p.near/p.dev#plugins.auth" } },
    };
    const omittedPastRedeclaration = chainMerge(grandparent, redeclaringParent, {
      account: "c.near",
      app: { auth: null },
    });
    expect(authOf(omittedPastRedeclaration)).toBeUndefined();
  });

  it("an app-level omission at a middle node holds at a silent leaf", () => {
    const omittingParent: Config = { account: "p.near", app: { auth: null } };
    const merged = chainMerge(grandparent, omittingParent, { account: "c.near", app: {} });
    expect(authOf(merged)).toBeUndefined();
  });

  it("the dev overlay keeps patch-mode inheritance; extends resolution does not", () => {
    const resolved: Config = {
      account: "r.near",
      plugins: { votes: { development: "local:plugins/votes" } },
    };
    const patched = mergeBosConfigWithExtends(
      resolved as never,
      { account: "overlay.near" } as never,
      { pluginsInherit: "patch" },
    );
    expect(pluginsOf(patched as Config)?.votes).toBeDefined();
    const unpatched = mergeBosConfigWithExtends(resolved as never, { account: "c.near" } as never);
    expect(pluginsOf(unpatched as Config)).toBeUndefined();
  });
});
