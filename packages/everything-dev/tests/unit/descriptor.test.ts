import { describe, expect, it } from "vitest";
import { API, App, applyDevOverlay, Plugin, UI } from "../../src/descriptor/constructors";
import {
  configInputToDescriptor,
  resolveApp,
  resolveApps,
  toConfigInput,
} from "../../src/descriptor/resolve";
import type { AppRegistry } from "../../src/descriptor/schema";
import type { BosConfigInput } from "../../src/types";

const baseApp = App({
  name: "everything",
  account: "dev.everything.near",
  domain: "everything.dev",
  host: { path: "host", secrets: ["CORS_ORIGIN"] },
  api: API({ path: "api" }),
  auth: Plugin("auth").path("plugins/auth", {
    secrets: ["AUTH_DATABASE_URL", "BETTER_AUTH_SECRET"],
    ui: { name: "auth-ui", path: "plugins/auth/ui" },
  }),
});

const tenantApp = App({
  name: "citynode",
  extends: "everything",
  account: "dev.everything.near",
  domain: "everything.dev",
  title: "City Nodes",
  ui: UI({ path: "ui" }),
  api: API({
    path: "api",
    variables: { platformAccount: "dev.everything.near" },
    secrets: ["API_DATABASE_URL"],
  }),
  plugins: {
    apps: Plugin("apps").path("plugins/apps"),
  },
});

const REGISTRY: AppRegistry = { everything: baseApp, citynode: tenantApp };

describe("descriptor constructors", () => {
  it("return plain serializable data", () => {
    expect(baseApp).toEqual({
      name: "everything",
      account: "dev.everything.near",
      domain: "everything.dev",
      host: { path: "host", secrets: ["CORS_ORIGIN"] },
      api: { path: "api" },
      auth: {
        name: "auth",
        path: "plugins/auth",
        secrets: ["AUTH_DATABASE_URL", "BETTER_AUTH_SECRET"],
        ui: { name: "auth-ui", path: "plugins/auth/ui" },
      },
    });
  });

  it("reject unknown keys (typo guard)", () => {
    expect(() => App({ name: "x", domian: "nope" } as never)).toThrow();
    expect(() => App({ name: "x", ui: { pat: "ui" } as never })).toThrow();
    expect(() => App({ name: "x", ci: { image: "ghcr.io/acme/app:sha-abc" } as never })).toThrow();
  });

  it("Plugin.extends produces a bos:// ref attachment", () => {
    expect(Plugin("votes").extends("bos://dev.everything.near/votes")).toEqual({
      name: "votes",
      extends: "bos://dev.everything.near/votes",
    });
  });

  it("keeps a plugin's ui: false opt-out through the authored↔config round-trip (#636)", () => {
    const app = App({
      name: "consumer",
      plugins: {
        nostr: {
          extends: "bos://provider.near/provider.dev#plugins.nostr",
          ui: false,
        },
      },
    });
    const input = toConfigInput(app);
    expect(input.plugins?.nostr).toEqual({
      extends: "bos://provider.near/provider.dev#plugins.nostr",
      ui: false,
    });
    expect(configInputToDescriptor(input).plugins?.nostr?.ui).toBe(false);
  });

  it("keeps proxy + contract through the authored↔config round-trip (#848)", () => {
    const app = App({
      name: "consumer",
      plugins: {
        feedback: {
          proxy: "https://feedback.nearbuilders.org",
          contract: "bos://nearbuilding.near/feedback.nearbuilders.org#app.api",
          secrets: ["FEEDBACK_API_KEY"],
        },
      },
    });
    const input = toConfigInput(app);
    expect(input.plugins?.feedback).toEqual({
      proxy: "https://feedback.nearbuilders.org",
      contract: "bos://nearbuilding.near/feedback.nearbuilders.org#app.api",
      secrets: ["FEEDBACK_API_KEY"],
    });
    const back = configInputToDescriptor(input).plugins?.feedback;
    expect(back?.contract).toBe("bos://nearbuilding.near/feedback.nearbuilders.org#app.api");
    expect(back?.proxy).toBe("https://feedback.nearbuilders.org");
  });

  it("contract is a plugins-only field — foreign slots strip it", () => {
    const stripped = App({
      name: "consumer",
      auth: {
        contract: "bos://nearbuilding.near/feedback.nearbuilders.org#app.api",
        development: "http://localhost:4302",
      } as never,
    });
    expect("contract" in (stripped.auth ?? {})).toBe(false);
  });

  it("keeps content: repository through the authored↔config round-trip", () => {
    const app = App({
      name: "consumer",
      plugins: {
        docs: {
          extends: "bos://dev.everything.near/everything.dev#plugins.docs",
          content: "repository",
        },
      },
    });
    const input = toConfigInput(app);
    expect(input.plugins?.docs).toEqual({
      extends: "bos://dev.everything.near/everything.dev#plugins.docs",
      content: "repository",
    });
    expect(configInputToDescriptor(input).plugins?.docs?.content).toBe("repository");
  });

  it("content is a plugins-only field — foreign slots strip it", () => {
    const stripped = App({
      name: "consumer",
      auth: { content: "repository" } as never,
    });
    expect("content" in (stripped.auth ?? {})).toBe(false);
  });
});

describe("resolveApp", () => {
  it("resolves a standalone app to local-ref config input", () => {
    const resolved = resolveApp("everything", REGISTRY);
    expect(resolved).toEqual<BosConfigInput>({
      account: "dev.everything.near",
      domain: "everything.dev",
      app: {
        host: { development: "local:host", secrets: ["CORS_ORIGIN"] },
        api: { development: "local:api" },
        auth: {
          name: "auth",
          development: "local:plugins/auth",
          secrets: ["AUTH_DATABASE_URL", "BETTER_AUTH_SECRET"],
          ui: { name: "auth-ui", development: "local:plugins/auth/ui" },
        },
      },
    });
    expect(resolved.extends).toBeUndefined();
  });

  it("flattens extends child-wins and drops the consumed extends key", () => {
    const resolved = resolveApp("citynode", REGISTRY);
    expect(resolved.extends).toBeUndefined();
    expect(resolved.account).toBe("dev.everything.near");
    expect(resolved.title).toBe("City Nodes");
    expect(resolved.app?.ui).toEqual({ development: "local:ui" });
    // inherited from base
    expect(resolved.app?.auth).toMatchObject({ development: "local:plugins/auth" });
    // api entry merged child-wins, secrets unioned
    expect(resolved.app?.api).toEqual({
      development: "local:api",
      variables: { platformAccount: "dev.everything.near" },
      secrets: ["API_DATABASE_URL"],
    });
    expect(resolved.plugins?.apps).toMatchObject({ development: "local:plugins/apps" });
  });

  it("rejects missing extends targets and chains deeper than one level", () => {
    expect(() => resolveApp("ghost", REGISTRY)).toThrow(/not found/);
    const chained: AppRegistry = {
      base: App({ name: "base" }),
      mid: App({ name: "mid", extends: "base" }),
      leaf: App({ name: "leaf", extends: "mid" }),
    };
    expect(() => resolveApp("leaf", chained)).toThrow(/deeper than one level/);
  });

  it("rejects circular extends (via the depth guard, no infinite loop)", () => {
    const circular = { a: { name: "a", extends: "b" }, b: { name: "b", extends: "a" } };
    expect(() => resolveApps(circular)).toThrow(/Circular|deeper than one level/);
    expect(() => resolveApp("a", { a: { name: "a", extends: "a" } })).toThrow(
      /Circular|deeper than one level/,
    );
  });

  it("injects deploy-map pipeline state over the merged composition", () => {
    const resolved = resolveApp("citynode", REGISTRY, {
      citynode: {
        app: {
          host: { production: "https://host.example", integrity: "sha384-host" },
          ui: {
            production: "https://ui.example",
            integrity: "sha384-ui",
            ssr: "https://ssr.example",
            ssrIntegrity: "sha384-ssr",
          },
        },
        plugins: { apps: { production: "https://apps.example", integrity: "sha384-apps" } },
      },
    });

    expect(resolved.app?.host).toMatchObject({ production: "https://host.example" });
    expect(resolved.app?.ui).toEqual({
      development: "local:ui",
      production: "https://ui.example",
      integrity: "sha384-ui",
      ssr: "https://ssr.example",
      ssrIntegrity: "sha384-ssr",
    });
    // inherited slot, deploy map still applies
    expect(resolved.app?.auth).toMatchObject({ development: "local:plugins/auth" });
    expect(resolved.plugins?.apps).toMatchObject({ production: "https://apps.example" });
  });
});

describe("resolveApps", () => {
  it("resolves every app in the registry", () => {
    const resolved = resolveApps(REGISTRY);
    expect(Object.keys(resolved).sort()).toEqual(["citynode", "everything"]);
    expect(resolved.everything.name).toBeUndefined();
    expect(resolved.citynode.domain).toBe("everything.dev");
  });
});

describe("imported-App extends", () => {
  it("accepts an imported App descriptor value as an inlined parent", () => {
    const child = App({
      name: "tenant",
      extends: baseApp,
      account: "tenant.near",
      domain: "tenant.everything.dev",
    });
    const resolved = resolveApp("tenant", { tenant: child });
    expect(resolved.account).toBe("tenant.near");
    expect(resolved.domain).toBe("tenant.everything.dev");
    // inherited from the inlined parent — identical to a fetched parent
    expect(resolved.app?.host).toEqual({ development: "local:host", secrets: ["CORS_ORIGIN"] });
    expect(resolved.app?.auth).toMatchObject({
      name: "auth",
      development: "local:plugins/auth",
      ui: { name: "auth-ui", development: "local:plugins/auth/ui" },
    });
    expect(resolved.extends).toBeUndefined();
  });

  it("rejects an inlined parent that itself extends (depth guard)", () => {
    const mid = App({ name: "mid", extends: "everything" });
    const leaf = App({ name: "leaf", extends: mid });
    expect(() => resolveApp("leaf", { everything: baseApp, leaf })).toThrow(
      /deeper than one level/,
    );
  });
});

describe("authored release (ADR 0034)", () => {
  it("accepts an authored release and carries it into the resolved config", () => {
    const child = App({ name: "pinned", release: "2.0.0-rc.15" });
    expect(() => App({ name: "strict-typo-guard", release: 2 } as never)).toThrow();
    expect(resolveApp("pinned", { pinned: child }).release).toBe("2.0.0-rc.15");
  });

  it("survives the authored↔resolved round-trip so sync never strips the release", () => {
    const input = toConfigInput(App({ name: "pinned", release: "2.0.0-rc.15" }));
    expect(input.release).toBe("2.0.0-rc.15");
    const descriptor = configInputToDescriptor(input);
    expect(descriptor.release).toBe("2.0.0-rc.15");
  });

  it("a legacy platform key still parses and carries into the input — the codemod surface", () => {
    const input = toConfigInput(App({ name: "legacy", platform: "2.0.0-rc.14" }));
    expect(input.platform).toBe("2.0.0-rc.14");
    expect(input.release).toBeUndefined();
  });

  it("keeps the authoring-only starter level through the save-path round-trip (#565)", () => {
    const input = toConfigInput(App({ name: "child", starter: "advanced" }));
    expect(input.starter).toBe("advanced");
    const descriptor = configInputToDescriptor(input);
    expect(descriptor.starter).toBe("advanced");
    // but the resolved config never carries it
    const resolved = resolveApp("child", { child: App({ name: "child", starter: "advanced" }) });
    expect(resolved.starter).toBeUndefined();
  });

  it("keeps a remote-only api slot (variables, no workspace) through the round-trip (#566)", () => {
    const input = {
      account: "child.near",
      app: {
        api: { variables: { platformAccount: "child.near" }, secrets: ["API_KEY"] },
      },
    } as unknown as BosConfigInput;
    const descriptor = configInputToDescriptor(input);
    expect(descriptor.api).toEqual({
      variables: { platformAccount: "child.near" },
      secrets: ["API_KEY"],
    });
    const roundTripped = toConfigInput(descriptor);
    expect(roundTripped.app?.api).toEqual({
      variables: { platformAccount: "child.near" },
      secrets: ["API_KEY"],
    });
  });

  it("keeps a local api slot's path and a remote-only api's variables distinct", () => {
    const descriptor = configInputToDescriptor({
      account: "child.near",
      app: {
        api: { development: "local:api", variables: { a: 1 } },
      },
    } as unknown as BosConfigInput);
    expect(descriptor.api).toEqual({ path: "api", variables: { a: 1 } });
  });

  it("inherits the parent release child-wins", () => {
    const registry: AppRegistry = {
      base: App({ name: "base", release: "2.0.0-rc.14" }),
      leaf: App({ name: "leaf", extends: "base" }),
      over: App({ name: "over", extends: "base", release: "2.0.0-rc.15" }),
    };
    expect(resolveApp("leaf", registry).release).toBe("2.0.0-rc.14");
    expect(resolveApp("over", registry).release).toBe("2.0.0-rc.15");
  });
});

describe("applyDevOverlay", () => {
  it("merges the overlay child-wins and never mutates the resolved input", () => {
    const resolved = resolveApp("citynode", REGISTRY);
    const overlaid = applyDevOverlay(resolved, {
      api: { path: "api", variables: { platformAccount: "dev-proxy.near" } },
    });
    expect(overlaid.app?.api).toMatchObject({
      development: "local:api",
      variables: { platformAccount: "dev-proxy.near" },
    });
    // the original resolved config is untouched
    expect(resolved.app?.api).toMatchObject({
      variables: { platformAccount: "dev.everything.near" },
    });
  });

  it("keeps authored secrets intact through the overlay", () => {
    const resolved = resolveApp("citynode", REGISTRY);
    const overlaid = applyDevOverlay(resolved, { ui: { path: "ui" } });
    expect(overlaid.app?.ui).toEqual({ development: "local:ui" });
  });
});
