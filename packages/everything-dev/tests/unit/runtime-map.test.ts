import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginManifest } from "every-plugin/ui/manifest";
import { constructTree } from "every-plugin/ui/manifest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  composeRuntimeMap,
  generateRuntimeMapEffect,
  type MapSource,
} from "../../src/services/codegen/runtime-map";
import { lockfileOf } from "../../src/services/lockfile/schema";
import { BosConfigSchema, type RuntimeConfig } from "../../src/types";

function source(
  key: string,
  routes: Array<Record<string, unknown>>,
  overrides?: Partial<MapSource>,
): MapSource & { manifest: PluginManifest } {
  return {
    key,
    kind: key === "ui" ? "core" : "plugin-ui",
    source: "local",
    location: key,
    manifest: { manifestVersion: 2, routes } as PluginManifest,
    ...overrides,
  };
}

describe("composeRuntimeMap — the static model of constructTree (#594)", () => {
  it("composes mount-level and nested plugin routes with full paths", () => {
    const map = composeRuntimeMap([
      source("ui", [
        { id: "_public", type: "layout", mount: "public" },
        { id: "_public/index", type: "route", path: "/", parent: "_public" },
      ]),
      source("votes", [
        { id: "_authenticated", type: "layout", mount: "authenticated" },
        {
          id: "_authenticated/vote-feed",
          type: "route",
          path: "/votes",
          parentId: "_authenticated",
        },
      ]),
    ]);
    expect(map.mounts).toEqual([
      { id: "public", declaredBy: "ui", recordId: "_public" },
      { id: "authenticated", declaredBy: "votes", recordId: "_authenticated" },
    ]);
    const votes = map.routes.find((route) => route.owner === "votes");
    expect(votes?.fullPath).toBe("/votes");
  });

  it("core ui declines a plugin's mount and route claims — reported, not composed", () => {
    const map = composeRuntimeMap([
      source("ui", [
        { id: "_public", type: "layout", mount: "public" },
        { id: "_public/login", type: "route", path: "/login" },
      ]),
      source("auth", [
        { id: "_public", type: "layout", mount: "public" },
        { id: "_public/login", type: "route", path: "/login" },
      ]),
    ]);
    expect(map.declined).toHaveLength(2);
    expect(map.declined.map((entry) => entry.cause)).toEqual(["core-wins", "core-wins"]);
    expect(map.declined.map((entry) => entry.owner)).toEqual(["auth", "auth"]);
    // only the core's routes compose
    expect(map.routes.every((route) => route.core)).toBe(true);
  });

  it("a peer path collision throws", () => {
    expect(() =>
      composeRuntimeMap([
        source("ui", [{ id: "_public", type: "layout", mount: "public" }]),
        source("votes", [{ id: "_public/x", type: "route", path: "/x" }]),
        source("proposals", [{ id: "_public/x", type: "route", path: "/x" }]),
      ]),
    ).toThrow(/path collision/);
  });

  it("a route outside any mount throws", () => {
    expect(() =>
      composeRuntimeMap([source("votes", [{ id: "orphan", type: "route", path: "/x" }])]),
    ).toThrow(/must live under a mount/);
  });

  it("an inherited plugin mounting into an undeclared mount is omitted with a declined entry (#935)", () => {
    const map = composeRuntimeMap([
      source("ui", [
        { id: "_public", type: "layout", mount: "public" },
        { id: "_public/index", type: "route", path: "/" },
      ]),
      // the real shape: the plugin references the mount via its route-id
      // prefix without declaring the layout (issue #935)
      source("ai", [{ id: "_authenticated/chat", type: "route", path: "/chat" }]),
    ]);
    // the plugin's routes cannot render in this runtime — omitted, not fatal
    expect(map.routes.every((route) => route.owner !== "ai")).toBe(true);
    expect(
      map.declined.some((entry) => entry.owner === "ai" && entry.cause === "mount-not-declared"),
    ).toBe(true);
    // the core's routes still compose
    expect(map.routes.some((route) => route.owner === "ui")).toBe(true);
  });

  it("a core source mounting into an undeclared mount still throws", () => {
    expect(() =>
      composeRuntimeMap([
        source("ui", [
          { id: "_public", type: "layout", mount: "public" },
          { id: "_authenticated/x", type: "route", path: "/x" },
        ]),
      ]),
    ).toThrow(/not declared by any source/);
  });

  it("an app's pulled core ui composes under its per-app key, not the core key (#1036)", () => {
    const map = composeRuntimeMap([
      source("ui", [
        { id: "_public", type: "layout", mount: "public" },
        { id: "_public/index", type: "route", path: "/" },
      ]),
      source("appb", [{ id: "_marketing", type: "layout", mount: "marketing" }]),
      source("appc", [{ id: "_docs", type: "layout", mount: "docs" }]),
    ]);
    expect(map.mounts).toEqual([
      { id: "public", declaredBy: "ui", recordId: "_public" },
      { id: "marketing", declaredBy: "appb", recordId: "_marketing" },
      { id: "docs", declaredBy: "appc", recordId: "_docs" },
    ]);
    expect(map.routes.filter((route) => route.owner === "appb").every((route) => !route.core)).toBe(
      true,
    );
    expect(map.routes.some((route) => route.owner === "ui" && route.core)).toBe(true);
  });
});

describe("engine parity — composeRuntimeMap matches the real constructTree", () => {
  // The static model must agree with the composition engine it models. If
  // the engine's precedence evolves, this test forces the model to follow —
  // instead of silently generating wrong maps (the child's
  // verify-runtime-map, institutionalized).
  const joinPath = (a: string, b: string): string => {
    const left = a && a !== "/" ? a.replace(/\/+$/, "") : "";
    const right = b && b !== "/" ? b.replace(/^\/+/, "") : "";
    if (!left) return right ? `/${right}` : "/";
    if (!right) return left;
    return `${left}/${right}`;
  };

  const fixtures: Record<string, PluginManifest> = {
    ui: {
      manifestVersion: 2,
      routes: [
        { id: "_public", type: "layout", mount: "public" },
        { id: "_public/index", type: "route", path: "/" },
        { id: "_public/login", type: "route", path: "/login" },
        { id: "_authenticated", type: "layout", mount: "authenticated" },
        { id: "_authenticated/dashboard", type: "route", path: "/dashboard" },
        {
          id: "_authenticated/settings",
          type: "route",
          path: "/settings",
          parentId: "_authenticated",
        },
        {
          id: "_authenticated/settings/keys",
          type: "route",
          path: "/api-keys",
          parentId: "_authenticated/settings",
        },
      ],
    } as PluginManifest,
    votes: {
      manifestVersion: 2,
      routes: [
        { id: "_authenticated", type: "layout", mount: "authenticated" },
        {
          id: "_authenticated/votes",
          type: "route",
          path: "/votes",
          parentId: "_authenticated",
        },
      ],
    } as PluginManifest,
    proposals: {
      manifestVersion: 2,
      routes: [
        // core wins this claim — declined
        { id: "_authenticated", type: "layout", mount: "authenticated" },
        {
          id: "_authenticated/proposals",
          type: "route",
          path: "/proposals",
          parentId: "_authenticated",
        },
      ],
    } as PluginManifest,
  };

  const loaders = (manifest: PluginManifest) =>
    Object.fromEntries(manifest.routes.map((route) => [route.id, async () => ({})]));

  it("the composed full-path set is exactly the engine's", async () => {
    const sources = ["ui", "votes", "proposals"].map((key) => ({
      key,
      kind: key === "ui" ? ("core" as const) : ("plugin-ui" as const),
      source: "local" as const,
      location: key,
      manifest: fixtures[key]!,
    }));
    const map = composeRuntimeMap(sources);
    const mapped = new Set(map.routes.map((route) => route.fullPath));

    const tree = await constructTree({
      name: "parity",
      plugins: sources.map((s) => ({ key: s.key, mfName: s.key })),
      guards: { authenticated: async () => undefined, admin: async () => undefined },
      resolve: async (ref) => {
        const manifest = fixtures[ref.key]!;
        return { key: ref.key, manifest, routeConfig: { routeConfigLoaders: loaders(manifest) } };
      },
    });

    const paths = new Set<string>();
    const walk = (route: never, parentPath: string): void => {
      const segment = (route as { options?: { path?: string } }).options?.path;
      const fullPath = segment === undefined ? parentPath : joinPath(parentPath, segment);
      if (segment !== undefined) paths.add(fullPath);
      for (const child of (route as { children?: never[] }).children ?? []) {
        walk(child, fullPath);
      }
    };
    walk(tree.routeTree, "");

    const missing = [...paths].filter((path) => !mapped.has(path));
    const extra = [...mapped].filter((path) => !paths.has(path));
    expect(missing).toEqual([]);
    expect(extra).toEqual([]);
    // decline accounting agrees: both plugin mount declarations declined
    expect(map.declined.map((entry) => [entry.owner, entry.cause])).toEqual([
      ["proposals", "core-wins"],
      ["votes", "core-wins"],
    ]);
  });

  it("the engine and the model decline the same claims with the same causes", async () => {
    const sources = [
      {
        key: "ui",
        kind: "core" as const,
        source: "local" as const,
        location: "ui",
        manifest: {
          manifestVersion: 2,
          routes: [
            { id: "_public", type: "layout", mount: "public" },
            { id: "_public/login", type: "route", path: "/login" },
          ],
        } as PluginManifest,
      },
      {
        key: "auth",
        kind: "plugin-ui" as const,
        source: "local" as const,
        location: "auth",
        manifest: {
          manifestVersion: 2,
          routes: [
            { id: "_public", type: "layout", mount: "public" },
            { id: "_public/login", type: "route", path: "/login" },
            {
              id: "_public/login/device",
              type: "route",
              path: "/device",
              parentId: "_public/login",
            },
          ],
        } as PluginManifest,
      },
    ];

    const map = composeRuntimeMap(sources);
    const tree = await constructTree({
      name: "parity",
      plugins: sources.map((s) => ({ key: s.key, mfName: s.key })),
      resolve: async (ref) => {
        const manifest = sources.find((s) => s.key === ref.key)!.manifest;
        return { key: ref.key, manifest, routeConfig: { routeConfigLoaders: loaders(manifest) } };
      },
    });

    const normalize = (entries: Array<{ owner: string; id: string; cause: string }>) =>
      entries.map((entry) => `${entry.owner}:${entry.id}:${entry.cause}`).sort();
    expect(normalize(tree.declined)).toEqual(normalize(map.declined));
    expect(tree.declined.some((entry) => entry.cause === "core-wins")).toBe(true);
    expect(tree.declined.some((entry) => entry.cause === "parent-declined")).toBe(true);
  });

  it("engine and model both omit an inherited plugin's routes into an undeclared mount (#935)", async () => {
    const sources = [
      {
        key: "ui",
        kind: "core" as const,
        source: "local" as const,
        location: "ui",
        manifest: {
          manifestVersion: 2,
          routes: [
            { id: "_public", type: "layout", mount: "public" },
            { id: "_public/index", type: "route", path: "/" },
          ],
        } as PluginManifest,
      },
      {
        key: "ai",
        kind: "plugin-ui" as const,
        source: "local" as const,
        location: "ai",
        manifest: {
          manifestVersion: 2,
          routes: [{ id: "_authenticated/chat", type: "route", path: "/chat" }],
        } as PluginManifest,
      },
    ];

    const map = composeRuntimeMap(sources);
    expect(map.routes.every((route) => route.owner !== "ai")).toBe(true);
    expect(
      map.declined.some((entry) => entry.owner === "ai" && entry.cause === "mount-not-declared"),
    ).toBe(true);

    const tree = await constructTree({
      name: "parity-omit",
      plugins: sources.map((s) => ({ key: s.key, mfName: s.key })),
      guards: {
        public: async () => undefined,
        authenticated: async () => undefined,
        admin: async () => undefined,
      },
      resolve: async (ref) => {
        const manifest = sources.find((s) => s.key === ref.key)!.manifest;
        return { key: ref.key, manifest, routeConfig: { routeConfigLoaders: loaders(manifest) } };
      },
    });
    const paths = new Set<string>();
    const walk = (route: never, parentPath: string): void => {
      const segment = (route as { options?: { path?: string } }).options?.path;
      const fullPath = segment === undefined ? parentPath : joinPath(parentPath, segment);
      if (segment !== undefined) paths.add(fullPath);
      for (const child of (route as { children?: never[] }).children ?? []) {
        walk(child, fullPath);
      }
    };
    walk(tree.routeTree, "");
    expect(paths.has("/chat")).toBe(false);
    expect(paths.has("/")).toBe(true);
  });
});

describe("generateRuntimeMapEffect — backend inventory (#594 review)", () => {
  let tempDir: string;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const routeManifest: PluginManifest = {
    manifestVersion: 2,
    routes: [{ id: "_public", type: "layout", mount: "public" }],
  } as PluginManifest;

  const pluginManifestAsset = (version: string, sha: string) => ({
    schemaVersion: 1,
    kind: "every-plugin/manifest",
    plugin: { name: "x", version },
    runtime: { remoteEntry: "./remoteEntry.js" },
    contract: { kind: "orpc", types: { sha256: sha } },
  });

  function fixtureRuntime(): RuntimeConfig {
    tempDir = mkdtempSync(join(tmpdir(), "runtime-map-backends-"));
    mkdirSync(join(tempDir, "ui", "src", "lib"), { recursive: true });
    mkdirSync(join(tempDir, "plugins", "votes", "src"), { recursive: true });
    writeFileSync(
      join(tempDir, "plugins", "votes", "src", "manifest.gen.json"),
      JSON.stringify(routeManifest),
    );
    return {
      env: "development",
      account: "child.near",
      networkId: "mainnet",
      host: {
        name: "host",
        url: "http://localhost:3000",
        entry: "/mf-manifest.json",
        source: "local",
        localPath: join(tempDir, "host"),
      },
      ui: {
        name: "ui",
        url: "http://localhost:3003",
        entry: "/mf-manifest.json",
        source: "local",
        localPath: join(tempDir, "ui"),
      },
      api: {
        name: "api",
        url: "https://cdn.example.test/api/",
        entry: "/mf-manifest.json",
        source: "remote",
      },
      auth: {
        name: "@everything-dev/auth-plugin",
        url: "https://cdn.example.test/auth/",
        entry: "/mf-manifest.json",
        source: "remote",
      },
      plugins: {
        votes: {
          name: "votes",
          url: "http://localhost:3110",
          entry: "/mf-manifest.json",
          source: "local",
          localPath: join(tempDir, "plugins", "votes"),
        },
      },
    } as RuntimeConfig;
  }

  it("inventories host + api + auth + plugins; remote backends carry version + contract sha", async () => {
    const runtime = fixtureRuntime();
    vi.stubGlobal("fetch", (async (url: string | URL) => {
      const href = url.toString();
      if (href === "https://cdn.example.test/api/plugin.manifest.json") {
        return { ok: true, json: async () => pluginManifestAsset("2.0.0-rc.9", "sha256-api") };
      }
      if (href === "https://cdn.example.test/auth/plugin.manifest.json") {
        return { ok: true, json: async () => pluginManifestAsset("2.0.0-rc.8", "sha256-auth") };
      }
      throw new Error(`unexpected fetch ${href}`);
    }) as typeof fetch);

    const result = await vi.importActual<typeof import("effect")>("effect").then(({ Effect }) =>
      Effect.runPromise(
        generateRuntimeMapEffect(tempDir, runtime, {
          env: "development",
          release: "2.0.0-rc.21",
          extendsChain: ["/app/bos.app.ts", "bos://dev.everything.near/everything.dev"],
        }),
      ),
    );

    expect(result).not.toBeNull();
    expect(result!.backendCount).toBe(4);
    const map = JSON.parse(readFileSync(join(tempDir, ".bos/generated/runtime-map.json"), "utf8"));
    expect(map.release).toBe("2.0.0-rc.21");
    expect(map.extends).toBe("bos://dev.everything.near/everything.dev");
    const byKey = Object.fromEntries(map.backends.map((b: { key: string }) => [b.key, b]));
    expect(byKey.host).toMatchObject({ kind: "host", source: "local" });
    expect(byKey.api).toMatchObject({
      source: "remote",
      pluginVersion: "2.0.0-rc.9",
      contractSha256: "sha256-api",
    });
    expect(byKey.auth).toMatchObject({
      source: "remote",
      pluginVersion: "2.0.0-rc.8",
      contractSha256: "sha256-auth",
    });
    expect(byKey.votes).toMatchObject({ kind: "plugin", source: "local" });
    // the TS surface carries the backends
    const ts = readFileSync(join(tempDir, "ui/src/lib/runtime-map.gen.ts"), "utf8");
    expect(ts).toContain("RUNTIME_BACKENDS");
    expect(ts).toContain("pluginManifestUrl?: string;");
    expect(ts).toContain("integrity?: string;");
  });

  it("records each declared requirement's satisfier — shadowed ones become declined claims", async () => {
    const runtime = fixtureRuntime();
    runtime.plugins = {
      ...runtime.plugins,
      votes: {
        ...(runtime.plugins?.votes ?? {}),
        requires: ["api", "ghost"],
      },
    } as typeof runtime.plugins;
    vi.stubGlobal("fetch", (async (url: string | URL) => {
      const href = url.toString();
      if (href === "https://cdn.example.test/api/plugin.manifest.json") {
        return { ok: true, json: async () => pluginManifestAsset("2.0.0-rc.9", "sha256-api") };
      }
      if (href === "https://cdn.example.test/auth/plugin.manifest.json") {
        return { ok: true, json: async () => pluginManifestAsset("2.0.0-rc.8", "sha256-auth") };
      }
      throw new Error(`unexpected fetch ${href}`);
    }) as typeof fetch);

    const result = await vi
      .importActual<typeof import("effect")>("effect")
      .then(({ Effect }) =>
        Effect.runPromise(generateRuntimeMapEffect(tempDir, runtime, { env: "development" })),
      );

    expect(result).not.toBeNull();
    const map = JSON.parse(readFileSync(join(tempDir, ".bos/generated/runtime-map.json"), "utf8"));
    const votes = map.backends.find((b: { key: string }) => b.key === "votes");
    expect(votes.requires).toEqual(["api", "ghost"]);
    expect(votes.requirementStates).toEqual([
      { key: "api", satisfiedBy: "api" },
      { key: "ghost", satisfiedBy: null },
    ]);
    expect(map.declined).toContainEqual({
      owner: "votes",
      id: "requires:ghost",
      cause: "requirement-shadowed",
      detail: expect.stringContaining("ghost"),
    });
    const ts = readFileSync(join(tempDir, "ui/src/lib/runtime-map.gen.ts"), "utf8");
    expect(ts).toContain("satisfiedBy");
  });

  it("plugin records carry their placement origin — app-level auth vs the declared plugins map (ADR 0057)", async () => {
    const runtime = fixtureRuntime();
    runtime.auth = {
      ...runtime.auth!,
      ui: {
        name: "auth-ui",
        url: "https://cdn.example.test/auth-ui/",
        entry: "/manifest.gen.json",
        source: "remote",
      },
    } as RuntimeConfig["auth"];
    // the core ui route manifest — without it the ui source lands in `unresolved`
    writeFileSync(join(tempDir, "ui", "src", "manifest.gen.json"), JSON.stringify(routeManifest));
    runtime.plugins = {
      votes: {
        ...runtime.plugins!.votes,
        ui: {
          name: "votes-ui",
          url: "http://localhost:3110",
          entry: "/manifest.gen.json",
          source: "local",
          localPath: join(tempDir, "plugins", "votes"),
        },
      },
    } as RuntimeConfig["plugins"];
    vi.stubGlobal("fetch", (async (url: string | URL) => {
      const href = url.toString();
      if (href === "https://cdn.example.test/auth-ui/manifest.gen.json") {
        return { ok: true, json: async () => routeManifest };
      }
      if (href.endsWith("/plugin.manifest.json")) {
        return { ok: true, json: async () => pluginManifestAsset("2.0.0-rc.9", "sha256-x") };
      }
      throw new Error(`unexpected fetch ${href}`);
    }) as typeof fetch);

    const { Effect } = await vi.importActual<typeof import("effect")>("effect");
    await Effect.runPromise(generateRuntimeMapEffect(tempDir, runtime, { env: "development" }));

    const map = JSON.parse(readFileSync(join(tempDir, ".bos/generated/runtime-map.json"), "utf8"));
    const sourcesByKey = Object.fromEntries(map.sources.map((s: { key: string }) => [s.key, s]));
    expect(sourcesByKey.auth).toMatchObject({ kind: "auth-ui", origin: "app" });
    expect(sourcesByKey.votes).toMatchObject({ kind: "plugin-ui", origin: "declared" });
    expect(sourcesByKey.ui).toMatchObject({ kind: "core", origin: null });
    const byKey = Object.fromEntries(map.backends.map((b: { key: string }) => [b.key, b]));
    expect(byKey.auth).toMatchObject({ kind: "auth", origin: "app" });
    expect(byKey.votes).toMatchObject({ kind: "plugin", origin: "declared" });
    expect(byKey.host.origin).toBeUndefined();
    expect(byKey.api.origin).toBeUndefined();
    const ts = readFileSync(join(tempDir, "ui/src/lib/runtime-map.gen.ts"), "utf8");
    expect(ts).toContain('"origin": "app"');
    expect(ts).toContain('"origin": "declared"');
  });

  it("a remote plugin manifest that fails to fetch degrades loudly, not silently", async () => {
    const runtime = fixtureRuntime();
    runtime.api!.url = "https://broken.example.test/api/";
    vi.stubGlobal("fetch", (async () => {
      throw new Error("registry unreachable");
    }) as typeof fetch);

    const { Effect } = await vi.importActual<typeof import("effect")>("effect");
    const result = await Effect.runPromise(
      generateRuntimeMapEffect(tempDir, runtime, { env: "development" }),
    );

    expect(result?.unresolved.map((entry) => entry.key)).toContain("api");
    const map = JSON.parse(readFileSync(join(tempDir, ".bos/generated/runtime-map.json"), "utf8"));
    const apiBackend = map.backends.find((b: { key: string }) => b.key === "api");
    expect(apiBackend.note).toContain("registry unreachable");
    // the other backends still inventory
    expect(map.backends).toHaveLength(4);
  });

  it("a composition lockfile rides along as provenance — matching digests compose, drifting ones are named", async () => {
    const { Effect } = await vi.importActual<typeof import("effect")>("effect");
    const runtime = fixtureRuntime();
    // the serving ui digest — the lockfile will freeze a DIFFERENT one
    runtime.ui = {
      ...runtime.ui,
      digest: { manifest: "versions/ui-serving.json", integrity: "sha384-serving" },
    } as RuntimeConfig["ui"];
    // the ui route manifest — without it the ui source lands in `unresolved`
    // and never carries a serving digest to compare
    writeFileSync(join(tempDir, "ui", "src", "manifest.gen.json"), JSON.stringify(routeManifest));

    const lockConfig = BosConfigSchema.parse({
      account: "child.near",
      domain: "child.dev",
      app: {
        host: {
          development: "local:host",
          production: "https://cdn/host/",
          digest: { manifest: "versions/host-frozen.json", integrity: "sha384-host" },
        },
        ui: {
          development: "local:ui",
          production: "https://cdn/ui/",
          digest: { manifest: "versions/ui-frozen.json", integrity: "sha384-ui" },
        },
        api: {
          development: "local:api",
          production: "https://cdn/api/",
          digest: { manifest: "versions/api-frozen.json", integrity: "sha384-api" },
        },
      },
    });
    const lock = lockfileOf({ account: "child.near", gateway: "child.dev", config: lockConfig });

    await Effect.runPromise(
      generateRuntimeMapEffect(tempDir, runtime, { env: "development", lockfile: lock }),
    );

    const map = JSON.parse(readFileSync(join(tempDir, ".bos/generated/runtime-map.json"), "utf8"));
    expect(map.lockfile.pointerDigest).toBe(lock.pointerDigest);
    expect(map.lockfile.release).toBeNull();
    const uiDrift = map.lockfile.drift.find((entry: { key: string }) => entry.key === "ui");
    expect(uiDrift).toEqual({
      key: "ui",
      kind: "core",
      serving: "versions/ui-serving.json",
      frozen: "versions/ui-frozen.json",
    });
    // matching frozen digests produce no drift entries
    expect(
      map.lockfile.drift.find((entry: { key: string }) => entry.key === "host"),
    ).toBeUndefined();
    // the serving digests stay truthful — never replaced by the frozen ones
    const uiSource = map.sources.find((source: { key: string }) => source.key === "ui");
    expect(uiSource.digest).toBe("versions/ui-serving.json");
  });

  it("no lockfile — the map omits the provenance block entirely", async () => {
    const { Effect } = await vi.importActual<typeof import("effect")>("effect");
    const runtime = fixtureRuntime();
    await Effect.runPromise(generateRuntimeMapEffect(tempDir, runtime, { env: "development" }));
    const map = JSON.parse(readFileSync(join(tempDir, ".bos/generated/runtime-map.json"), "utf8"));
    expect(map.lockfile).toBeUndefined();
  });
});

describe("generateRuntimeMapEffect — unresolved fetch attribution (#652)", () => {
  let tempDir: string;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const routeManifest: PluginManifest = {
    manifestVersion: 2,
    routes: [{ id: "_public", type: "layout", mount: "public" }],
  } as PluginManifest;

  const pluginManifestAsset = {
    schemaVersion: 1,
    kind: "every-plugin/manifest",
    plugin: { name: "x", version: "1.0.0" },
    runtime: { remoteEntry: "./remoteEntry.js" },
  };

  function attributionRuntime(): RuntimeConfig {
    tempDir = mkdtempSync(join(tmpdir(), "runtime-map-attribution-"));
    mkdirSync(join(tempDir, "ui", "src", "lib"), { recursive: true });
    writeFileSync(join(tempDir, "ui", "src", "manifest.gen.json"), JSON.stringify(routeManifest));
    return {
      env: "development",
      account: "child.near",
      domain: "child.dev",
      networkId: "mainnet",
      host: {
        name: "host",
        url: "http://localhost:3000",
        entry: "/mf-manifest.json",
        source: "local",
        localPath: join(tempDir, "host"),
      },
      ui: {
        name: "ui",
        url: "http://localhost:3003",
        entry: "/mf-manifest.json",
        source: "local",
        localPath: join(tempDir, "ui"),
      },
      api: {
        name: "api",
        url: "https://cdn.example.test/api/",
        entry: "/mf-manifest.json",
        source: "remote",
      },
      auth: {
        name: "@everything-dev/auth-plugin",
        url: "https://cdn.example.test/auth/",
        entry: "/mf-manifest.json",
        source: "remote",
      },
      plugins: {
        nostr: {
          name: "nostr",
          url: "https://nostr-backend.example.test/",
          entry: "/mf-manifest.json",
          source: "remote",
          extendsRef: "bos://nostr.nearbuilders.org/nostr",
          ui: {
            name: "nostr-ui",
            url: "https://rotted-preview.example.test/ui/",
            entry: "/manifest.gen.json",
            source: "remote",
          },
        },
        pinned: {
          name: "pinned",
          url: "https://pinned-backend.example.test/",
          entry: "/mf-manifest.json",
          source: "remote",
          ui: {
            name: "pinned-ui",
            url: "https://declared.example.test/ui/",
            entry: "/manifest.gen.json",
            source: "remote",
          },
        },
      },
    } as RuntimeConfig;
  }

  const stubManifestFetches = () => {
    vi.stubGlobal("fetch", (async (url: string | URL) => {
      const href = url.toString();
      if (href.endsWith("/plugin.manifest.json")) {
        return { ok: true, json: async () => pluginManifestAsset };
      }
      throw new Error(`HTTP 404 Not Found`);
    }) as typeof fetch);
  };

  it("a failed ui manifest fetch is attributed — runtime identity, declared/inherited origin, URL, underlying error", async () => {
    const { Effect } = await vi.importActual<typeof import("effect")>("effect");
    const runtime = attributionRuntime();
    stubManifestFetches();

    const result = await Effect.runPromise(
      generateRuntimeMapEffect(tempDir, runtime, { env: "development" }),
    );

    const uiUnresolved = result!.unresolved.filter((entry) => entry.kind === "plugin-ui");
    const byKey = Object.fromEntries(uiUnresolved.map((entry) => [entry.key, entry.reason]));

    expect(byKey.nostr).toContain("https://rotted-preview.example.test/ui/manifest.gen.json");
    expect(byKey.nostr).toContain("HTTP 404 Not Found");
    expect(byKey.nostr).toContain("bos://child.near/child.dev");
    expect(byKey.nostr).toContain(
      "slot inherited from bos://nostr.nearbuilders.org/nostr via extends",
    );
    expect(byKey.pinned).toContain("https://declared.example.test/ui/manifest.gen.json");
    expect(byKey.pinned).toContain("bos://child.near/child.dev");
    expect(byKey.pinned).toContain("slot declared by this app");
  });

  it("strict mode fails with the enriched reason and keeps the offline-work hint", async () => {
    const { Effect } = await vi.importActual<typeof import("effect")>("effect");
    const runtime = attributionRuntime();
    stubManifestFetches();

    const error = await Effect.runPromise(
      generateRuntimeMapEffect(tempDir, runtime, {
        env: "development",
        strict: true,
      }),
    ).then(
      () => null,
      (e: Error) => e,
    );

    expect(error).not.toBeNull();
    expect(error!.message).toContain("bos://child.near/child.dev");
    expect(error!.message).toContain(
      "nostr (plugin-ui): fetch https://rotted-preview.example.test/ui/manifest.gen.json failed: HTTP 404 Not Found — runtime bos://child.near/child.dev, slot inherited from bos://nostr.nearbuilders.org/nostr via extends",
    );
    expect(error!.message).toContain("fix the source or set BOS_MAP_ALLOW_UNRESOLVED=1");
  });
});
