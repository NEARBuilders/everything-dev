import { describe, expect, it } from "vitest";
import { applyDeployResults } from "../../src/services/deploy/integrity";
import {
  platformUrlDeployEntries,
  pluginUiUrlDeployEntries,
} from "../../src/services/deploy/platform";

describe("platformUrlDeployEntries (image-native)", () => {
  const ORIGIN = "https://everything.dev";
  const BASE = `${ORIGIN}/bundles/dev.everything.near/everything.dev`;

  it("writes production + integrity fields with no integrity value", () => {
    const entries = platformUrlDeployEntries({
      origin: ORIGIN,
      account: "dev.everything.near",
      gateway: "everything.dev",
      key: "ui",
      kind: "app",
    });
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      url: `${BASE}/ui/`,
      urlField: "app.ui.production",
      integrityField: "app.ui.integrity",
      removeFields: ["app.ui.manifest", "app.ui.pin.manifest", "app.ui.pin.integrity"],
    });
    // integrity omitted — applyDeployResults deletes stale pipeline hashes
    expect(entries[0].integrity).toBeUndefined();
  });

  it("derives the SSR container URL for the ui remote", () => {
    const entries = platformUrlDeployEntries({
      origin: ORIGIN,
      account: "dev.everything.near",
      gateway: "everything.dev",
      key: "ui",
      kind: "app",
    });
    expect(entries[1]).toEqual({
      url: `${BASE}/ui/ssr/`,
      urlField: "app.ui.ssr",
      integrityField: "app.ui.ssrIntegrity",
    });
  });

  it("maps plugins to the plugins remote without ssr", () => {
    const entries = platformUrlDeployEntries({
      origin: ORIGIN,
      account: "dev.everything.near",
      gateway: "everything.dev",
      key: "votes",
      kind: "plugin",
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toEqual({
      url: `${BASE}/votes/`,
      urlField: "plugins.votes.production",
      integrityField: "plugins.votes.integrity",
      removeFields: [
        "plugins.votes.manifest",
        "plugins.votes.pin.manifest",
        "plugins.votes.pin.integrity",
      ],
    });
  });

  it("stamps the digest: the manifest pointer lands, the direct entry SRI is scrubbed", () => {
    const config = {
      account: "dev.everything.near",
      domain: "everything.dev",
      app: {
        ui: { development: "local:ui", integrity: "sha384-stale-entry-sri" },
      },
    };

    const merged = applyDeployResults(
      config,
      platformUrlDeployEntries({
        origin: ORIGIN,
        account: "dev.everything.near",
        gateway: "everything.dev",
        key: "ui",
        kind: "app",
        digest: { file: "versions/8f3ac1d2feedbeef.json", integrity: "sha384-manifest-sri" },
        integrity: "sha384-entry-sri",
        ssrIntegrity: "sha384-ssr-entry-sri",
      }),
    );

    const ui = (merged.app as Record<string, Record<string, unknown>>).ui;
    expect(ui.digest).toEqual({
      manifest: "versions/8f3ac1d2feedbeef.json",
      integrity: "sha384-manifest-sri",
    });
    // the remote's identity is the digest — the direct entry SRI must not linger
    expect(ui.integrity).toBeUndefined();
    // a legacy flat manifest pointer is scrubbed
    expect(ui.manifest).toBeUndefined();
    // the pre-cutover `pin` stamp is scrubbed by the republish
    expect(ui.pin).toBeUndefined();
  });
});

describe("pluginUiUrlDeployEntries (folder-form plugin ui)", () => {
  const ORIGIN = "https://everything.dev";
  const BASE = `${ORIGIN}/bundles/dev.everything.near/everything.dev`;

  it("writes app.<key>.ui.* fields for an app-remote plugin", () => {
    const entries = pluginUiUrlDeployEntries({
      origin: ORIGIN,
      account: "dev.everything.near",
      gateway: "everything.dev",
      key: "auth",
      kind: "app",
      integrity: "sha384-web",
      ssrIntegrity: "sha384-ssr",
    });
    expect(entries).toEqual([
      {
        url: `${BASE}/auth-ui/`,
        integrity: "sha384-web",
        urlField: "app.auth.ui.production",
        integrityField: "app.auth.ui.integrity",
        removeFields: [
          "app.auth.ui.manifest",
          "app.auth.ui.pin.manifest",
          "app.auth.ui.pin.integrity",
        ],
      },
      {
        url: `${BASE}/auth-ui/ssr/`,
        integrity: "sha384-ssr",
        urlField: "app.auth.ui.ssr",
        integrityField: "app.auth.ui.ssrIntegrity",
      },
    ]);
  });

  it("pins plugins.<id>.ui.* fields for a plugins-remote entry", () => {
    const entries = pluginUiUrlDeployEntries({
      origin: ORIGIN,
      account: "dev.everything.near",
      gateway: "everything.dev",
      key: "votes",
      kind: "plugin",
    });
    expect(entries[0]).toMatchObject({
      url: `${BASE}/votes-ui/`,
      urlField: "plugins.votes.ui.production",
      integrityField: "plugins.votes.ui.integrity",
    });
  });

  it("merges into an existing ui entry without clobbering name/development", () => {
    const config = {
      account: "dev.everything.near",
      domain: "everything.dev",
      app: {
        auth: {
          development: "local:plugins/auth",
          ui: { name: "auth-ui", development: "local:plugins/auth/ui" },
        },
      },
    };

    const merged = applyDeployResults(
      config,
      pluginUiUrlDeployEntries({
        origin: ORIGIN,
        account: "dev.everything.near",
        gateway: "everything.dev",
        key: "auth",
        kind: "app",
        integrity: "sha384-web",
        ssrIntegrity: "sha384-ssr",
      }),
    );

    const authUi = (merged.app as Record<string, Record<string, unknown>>).auth.ui as Record<
      string,
      unknown
    >;
    expect(authUi.name).toBe("auth-ui");
    expect(authUi.development).toBe("local:plugins/auth/ui");
    expect(authUi.production).toBe(`${BASE}/auth-ui/`);
    expect(authUi.integrity).toBe("sha384-web");
    expect(authUi.ssr).toBe(`${BASE}/auth-ui/ssr/`);
    expect(authUi.ssrIntegrity).toBe("sha384-ssr");
  });

  it("stamps the built container name over the authored fallback", () => {
    const config = {
      account: "dev.everything.near",
      domain: "everything.dev",
      app: {
        auth: {
          development: "local:plugins/auth",
          ui: { name: "auth-ui", development: "local:plugins/auth/ui" },
        },
      },
    };

    const merged = applyDeployResults(
      config,
      pluginUiUrlDeployEntries({
        origin: ORIGIN,
        account: "dev.everything.near",
        gateway: "everything.dev",
        key: "auth",
        kind: "app",
        name: "_everything_dev_auth_plugin",
      }),
    );

    const authUi = (merged.app as Record<string, Record<string, unknown>>).auth.ui as Record<
      string,
      unknown
    >;
    expect(authUi.name).toBe("_everything_dev_auth_plugin");
    expect(authUi.development).toBe("local:plugins/auth/ui");
  });

  it("carries the version-manifest digest on the ui remote", () => {
    const merged = applyDeployResults(
      { account: "dev.everything.near", app: { auth: { ui: { name: "auth-ui" } } } },
      pluginUiUrlDeployEntries({
        origin: ORIGIN,
        account: "dev.everything.near",
        gateway: "everything.dev",
        key: "auth",
        kind: "app",
        digest: { file: "versions/eee.json", integrity: "sha384-ui-manifest-sri" },
      }),
    );
    const authUi = (merged.app as Record<string, Record<string, unknown>>).auth.ui as Record<
      string,
      unknown
    >;
    expect(authUi.digest).toEqual({
      manifest: "versions/eee.json",
      integrity: "sha384-ui-manifest-sri",
    });
  });
});
