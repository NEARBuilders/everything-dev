import { existsSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Effect, Exit, Layer, ManagedRuntime } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildRuntimeClientConfig,
  type RuntimeConfig,
  resolveActiveRuntime,
} from "../../src/services/config";

const federationMocks = vi.hoisted(() => ({
  loadUiComposeModule: vi.fn(),
  loadCoreUiRouteConfig: vi.fn(),
  loadUiRouteConfig: vi.fn(),
  loadRouterModule: vi.fn(),
  localUiRemoteEntry: vi.fn(),
  waitForLocalContainer: vi.fn(),
}));

vi.mock("../../src/services/federation/loader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/federation/loader")>();
  const loaderService = {
    ensureSession: () => ({ mf: {} as never, generation: 1 }),
    verifyIntegrity: () => Effect.void,
    loadExpose: () => Effect.die("loadExpose must run through the module-level mocks"),
    loadRouterModule: () => Effect.die("loadRouterModule must run through the module-level mocks"),
  };
  const mutable = actual.FederationLoader as unknown as { layer: Layer.Layer<never, never> };
  mutable.layer = Layer.succeed(actual.FederationLoader, loaderService as never);
  return {
    ...actual,
    loadUiComposeModule: (...args: unknown[]) => federationMocks.loadUiComposeModule(...args),
    loadCoreUiRouteConfig: (...args: unknown[]) => federationMocks.loadCoreUiRouteConfig(...args),
    loadUiRouteConfig: (...args: unknown[]) => federationMocks.loadUiRouteConfig(...args),
    loadRouterModule: (...args: unknown[]) => federationMocks.loadRouterModule(...args),
  };
});

vi.mock("../../src/services/federation/containers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/federation/containers")>();
  const containersService = {
    localUiRemoteEntry: (...args: unknown[]) => federationMocks.localUiRemoteEntry(...args),
    waitForLocalContainer: (...args: unknown[]) => federationMocks.waitForLocalContainer(...args),
  };
  const mutable = actual.FederationContainers as unknown as { layer: Layer.Layer<never, never> };
  mutable.layer = Layer.succeed(actual.FederationContainers, containersService as never);
  return {
    ...actual,
    waitForLocalContainer: (...args: unknown[]) => federationMocks.waitForLocalContainer(...args),
    localUiRemoteEntry: (...args: unknown[]) => federationMocks.localUiRemoteEntry(...args),
  };
});

const { composeUi, composeClientPayload, createUiComposeCacheState, uiSources } = await import(
  "../../src/services/ui-compose"
);
const { FederationLifecycle } = await import("../../src/services/federation/lifecycle");

const CORE_MANIFEST = {
  name: "ui",
  manifestVersion: 2,
  routes: [
    { id: "_public", type: "layout", mount: "public", file: "_public.tsx" },
    {
      id: "_public/login-target",
      path: "/welcome",
      type: "route",
      parentId: "_public",
      file: "_public/welcome.tsx",
    },
    { id: "_authenticated", type: "layout", mount: "authenticated", file: "_authenticated.tsx" },
  ],
};

const CORE_REMOTE = {
  key: "ui",
  name: "ui",
  entry: "https://cdn.example.com/base-ui/remoteEntry.aaa.js",
};

/** Manifest fetch mock response exposing both accessors — the compose reads
 * the body as text (pin SRI verification) before parsing the JSON. */
const manifestResponse = (manifest: unknown) => ({
  ok: true,
  status: 200,
  json: async () => manifest,
  text: async () => JSON.stringify(manifest),
});

// The manifest's name IS the composition identity — the plugins/<key> layout
// key, which the authored config key must agree with (ADR 0008 §2, enforced
// at compose time). The MF container name is separate deployment detail.
const AUTH_MANIFEST = {
  name: "auth",
  manifestVersion: 2,
  routes: [
    { id: "_public/login", path: "/login", type: "route", file: "_public/login.tsx" },
    {
      id: "_authenticated/settings",
      path: "/settings",
      type: "route",
      parentId: "_authenticated",
      file: "_authenticated/settings.tsx",
    },
  ],
};

const ROUTER_MODULE = { createRouter: vi.fn(), renderToStream: vi.fn(), getRouteHead: vi.fn() };
const CORE_ROUTE_CONFIG = { routeConfigLoaders: {}, rootMeta: { head: () => ({ meta: [] }) } };
const AUTH_ROUTE_CONFIG = { routeConfigLoaders: {} };

function createBaseRuntimeConfig(): RuntimeConfig {
  return {
    env: "production",
    account: "linktree.near",
    domain: "linktree.com",
    networkId: "mainnet",
    title: "Linktree",
    description: "",
    host: {
      name: "host",
      url: "https://linktree.com",
      entry: "https://linktree.com/mf-manifest.json",
      source: "remote",
    },
    ui: {
      name: "ui",
      url: "https://cdn.example.com/base-ui",
      entry: "https://cdn.example.com/base-ui/mf-manifest.json",
      entryUrl: "https://cdn.example.com/base-ui/remoteEntry.aaa.js",
      source: "remote",
      integrity: "sha384-base",
      ssrUrl: "https://cdn.example.com/base-ui-ssr",
      ssrIntegrity: "sha384-base-ssr",
      ssrEntryUrl: "https://cdn.example.com/base-ui-ssr/remoteEntry.server.aaa.js",
    },
  } as RuntimeConfig;
}

function configWithPlugin(): RuntimeConfig {
  const config = createBaseRuntimeConfig();
  config.plugins = {
    auth: {
      name: "auth",
      url: "https://cdn.example.com/auth",
      entry: "https://cdn.example.com/auth/mf-manifest.json",
      source: "remote",
      ui: {
        name: "auth-ui",
        url: "https://cdn.example.com/auth-ui",
        entry: "https://cdn.example.com/auth-ui/mf-manifest.json",
        browserManifestUrl: "https://cdn.example.com/auth-ui/mf-manifest.json",
        entryUrl: "https://cdn.example.com/auth-ui/remoteEntry.aaa.js",
        source: "remote",
        ssrUrl: "https://cdn.example.com/auth-ui-ssr",
        ssrIntegrity: "sha384-a",
        ssrEntryUrl: "https://cdn.example.com/auth-ui-ssr/remoteEntry.server.aaa.js",
      },
    } as never,
  };
  return config;
}

const construct = vi.fn(
  async (input: {
    plugins: Array<{ key: string; mfName?: string }>;
    resolve: (ref: { key: string }) => Promise<{ manifest: unknown }>;
    rootOptions?: unknown;
  }) => {
    // mirror the real engine: refs sort by key before digestion
    const refs = [...input.plugins].sort((a, b) => a.key.localeCompare(b.key));
    const resolved = [];
    for (const ref of refs) resolved.push(await input.resolve(ref));
    const { digestOf } = await import("everything-dev/ui/manifest");
    return {
      rootRoute: { id: "composed-tree" },
      routeTree: { id: "composed-tree" },
      declined: [],
      nav: { items: [] },
      manifests: [],
      digest: await digestOf({
        plugins: refs.map((p) => ({ key: p.key, mfName: p.mfName ?? p.key })),
        manifests: resolved.map((r) => r.manifest),
      }),
    };
  },
);

const realFetch = globalThis.fetch.bind(globalThis);
const cdnAwareFetch = async (url: unknown) => {
  const target = String(url);
  if (target.startsWith("https://cdn.example.com/base-ui/")) {
    return manifestResponse(CORE_MANIFEST);
  }
  if (target.startsWith("https://cdn.example.com/auth-ui/")) {
    return manifestResponse(AUTH_MANIFEST);
  }
  if (target.startsWith("http://127.0.0.1:") || target.startsWith("http://localhost:")) {
    return realFetch(url as Parameters<typeof realFetch>[0]);
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => "{}" };
};

const fetchMock = vi.fn(cdnAwareFetch);
let cache = createUiComposeCacheState();
const makeLifecycleRuntime = () => ManagedRuntime.make(FederationLifecycle.layer);
let lifecycleRuntime: ReturnType<typeof makeLifecycleRuntime> | undefined;
let disposeFederation: (() => Promise<void>) | undefined;

const compose = (config: RuntimeConfig) => lifecycleRuntime!.runPromise(composeUi(config, cache));
const composeExit = (config: RuntimeConfig) =>
  lifecycleRuntime!.runPromiseExit(composeUi(config, cache));
const composeClient = (config: RuntimeConfig) =>
  lifecycleRuntime!.runPromise(composeClientPayload(config, cache));

beforeEach(async () => {
  vi.clearAllMocks();
  cache = createUiComposeCacheState();
  lifecycleRuntime = makeLifecycleRuntime();
  await lifecycleRuntime!.runPromise(FederationLifecycle);
  disposeFederation = () => lifecycleRuntime!.dispose();
  fetchMock.mockImplementation(cdnAwareFetch);
  vi.stubGlobal("fetch", fetchMock);
  federationMocks.loadUiComposeModule.mockImplementation(() =>
    Effect.succeed({ constructTree: construct }),
  );
  federationMocks.loadCoreUiRouteConfig.mockImplementation(() => Effect.succeed(CORE_ROUTE_CONFIG));
  federationMocks.loadUiRouteConfig.mockImplementation(() => Effect.succeed(AUTH_ROUTE_CONFIG));
  federationMocks.loadRouterModule.mockImplementation(() => Effect.succeed(ROUTER_MODULE));
  federationMocks.localUiRemoteEntry.mockImplementation(
    ({ name, localRoot }: { name: string; localRoot: string }) =>
      Effect.try({
        try: () => {
          const containerPath = path.join(localRoot, "dist", "ssr", "remoteEntry.server.js");
          const containerVersion = existsSync(containerPath)
            ? String(statSync(containerPath).mtimeMs)
            : "pending";
          return { name, localPath: localRoot, ssrUrl: "http://127.0.0.1:1/ssr", containerVersion };
        },
        catch: (cause) => new Error(`localUiRemoteEntry stub failed: ${String(cause)}`),
      }),
  );
  federationMocks.waitForLocalContainer.mockImplementation(() => Effect.void);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await disposeFederation?.();
  disposeFederation = undefined;
});

describe("uiSources", () => {
  it("resolves core plus plugin ui sources, sorted by key, with mfNames from config", () => {
    const sources = uiSources(configWithPlugin());
    expect(sources.map((source) => source.key)).toEqual(["auth", "ui"]);
    expect(sources.map((source) => source.mfName)).toEqual(["auth-ui", "ui"]);
    expect(sources.find((source) => source.key === "auth")?.uiEntry).toBe(
      "https://cdn.example.com/auth-ui/remoteEntry.aaa.js",
    );
    expect(sources.find((source) => source.key === "ui")?.manifestUrl).toBe(
      "https://cdn.example.com/base-ui/manifest.gen.json",
    );
  });

  it("is empty of plugins when none declare ui", () => {
    expect(uiSources(createBaseRuntimeConfig()).map((source) => source.key)).toEqual(["ui"]);
  });

  it("skips plugin ui sources with no production URL", () => {
    const config = configWithPlugin();
    config.plugins!.auth!.ui = {
      name: "auth-ui",
      url: "",
      entry: "",
      source: "remote",
    };
    expect(uiSources(config).map((source) => source.key)).toEqual(["ui"]);
  });

  it("prefers the pin-resolved compose manifest URL over the slot-root fixed name (#826)", () => {
    const config = configWithPlugin();
    config.ui.manifestUrl =
      "https://cdn.example.com/base-ui/versions/0123456789abcdef/manifest.gen.json";
    config.plugins!.auth!.ui!.manifestUrl =
      "https://cdn.example.com/auth-ui/versions/0123456789abcdef/manifest.gen.json";
    const sources = uiSources(config);
    expect(sources.find((source) => source.key === "ui")?.manifestUrl).toBe(
      "https://cdn.example.com/base-ui/versions/0123456789abcdef/manifest.gen.json",
    );
    expect(sources.find((source) => source.key === "auth")?.manifestUrl).toBe(
      "https://cdn.example.com/auth-ui/versions/0123456789abcdef/manifest.gen.json",
    );
  });
});

describe("composeUi", () => {
  it("composes core + plugin manifests through the core engine, digest-cached", async () => {
    const config = configWithPlugin();
    const first = await compose(config);
    const second = await compose(config);

    expect(first.routeTree).toEqual({ id: "composed-tree" });
    expect(first.routerModule).toBe(ROUTER_MODULE);
    expect(second).toBe(first);
    expect(construct).toHaveBeenCalledTimes(1);

    const constructInput = construct.mock.calls[0]![0] as {
      plugins: Array<{ key: string; mfName: string }>;
      rootOptions: unknown;
    };
    expect(constructInput.plugins).toEqual([
      { key: "auth", mfName: "auth-ui" },
      { key: "ui", mfName: "ui" },
    ]);
    expect(constructInput.rootOptions).toBe(CORE_ROUTE_CONFIG.rootMeta);

    const resolvedAuth = await (
      construct.mock.calls[0]![0] as { resolve: (ref: { key: string }) => Promise<unknown> }
    ).resolve({ key: "auth" });
    expect(resolvedAuth).toMatchObject({
      key: "auth",
      manifest: AUTH_MANIFEST,
      routeConfig: AUTH_ROUTE_CONFIG,
    });
  });

  it("manifest content changes invalidate the cached variant", async () => {
    const config = configWithPlugin();
    const first = await compose(config);

    const changed = {
      ...AUTH_MANIFEST,
      routes: [...AUTH_MANIFEST.routes, { id: "_public/signup", path: "/signup", type: "route" }],
    };
    fetchMock.mockImplementation(async (url: unknown) => {
      const target = String(url);
      if (target.startsWith("https://cdn.example.com/auth-ui/")) {
        return manifestResponse(changed);
      }
      return manifestResponse(CORE_MANIFEST);
    });

    cache.remoteManifests.clear();

    const second = await compose(config);
    expect(second.digest).not.toBe(first.digest);
    expect(second).not.toBe(first);
    expect(construct).toHaveBeenCalledTimes(2);
  });

  it("deployment-only changes (integrity bumps) keep the hydration digest but recompose the variant", async () => {
    const config = configWithPlugin();
    const first = await compose(config);

    const bumped = structuredClone(config);
    (bumped.plugins!.auth!.ui as { ssrIntegrity: string }).ssrIntegrity = "sha384-rebuilt";
    const second = await compose(bumped);

    expect(second.digest).toBe(first.digest);
    expect(second).not.toBe(first);
    expect(construct).toHaveBeenCalledTimes(2);
  });

  it("builds the client payload with plugin web entries and embedded manifests", async () => {
    const variant = await compose(configWithPlugin());

    expect(variant.clientPayload.digest).toBe(variant.digest);
    expect(variant.clientPayload.remotes).toEqual([
      {
        key: "auth",
        name: "auth-ui",
        entry: "https://cdn.example.com/auth-ui/remoteEntry.aaa.js",
        manifestUrl: "https://cdn.example.com/auth-ui/mf-manifest.json",
      },
      CORE_REMOTE,
    ]);
    expect(variant.clientPayload.manifests).toEqual([AUTH_MANIFEST, CORE_MANIFEST]);
  });

  it("local plugin ui remotes carry no manifestUrl — a relative entry resolves against the page origin and registers the wrong container", async () => {
    const config = configWithPlugin();
    // a local plugin ui remote only exists in development (dev targets resolve
    // only there) — and the fixed-name fallback is the dev contract
    config.env = "development";
    config.plugins!.auth!.ui = {
      name: "auth-ui",
      url: "http://localhost:4111",
      entry: "/mf-manifest.json",
      source: "local",
      ssrUrl: "http://localhost:4111/ssr",
    } as never;

    fetchMock.mockImplementation(async (url: unknown) => {
      const target = String(url);
      if (target === "http://localhost:4111/manifest.gen.json") {
        return manifestResponse(AUTH_MANIFEST);
      }
      return manifestResponse(CORE_MANIFEST);
    });
    cache.remoteManifests.clear();

    const client = await composeClient(config);

    expect(client?.clientPayload.remotes).toEqual([
      {
        key: "auth",
        name: "auth-ui",
        entry: "http://localhost:4111/remoteEntry.js",
      },
      CORE_REMOTE,
    ]);
  });

  it("drops a plugin whose manifest cannot be fetched and composes the core", async () => {
    const config = configWithPlugin();
    fetchMock.mockImplementation(async (url: unknown) => {
      const target = String(url);
      if (target.startsWith("https://cdn.example.com/auth-ui/")) {
        return { ok: false, status: 500, json: async () => ({}), text: async () => "{}" };
      }
      return cdnAwareFetch(url);
    });

    const variant = await compose(config);

    // the broken source drops itself; the core composes and the payload
    // carries only healthy sources — the digest (over the healthy set) still
    // verifies, and the variant recovers when the source comes back
    expect(variant.clientPayload.remotes).toEqual([CORE_REMOTE]);
    expect(variant.clientPayload.manifests).toEqual([CORE_MANIFEST]);
    expect(variant.routeTree).toEqual({ id: "composed-tree" });
    expect(construct).toHaveBeenCalledTimes(1);
    expect(construct.mock.calls[0]![0].plugins).toEqual([{ key: "ui", mfName: "ui" }]);
  });

  it("drops a plugin whose route config cannot load and composes the core (#1259)", async () => {
    const config = configWithPlugin();
    federationMocks.loadUiRouteConfig.mockImplementation(() =>
      Effect.fail(new Error("route config broken")),
    );

    const variant = await compose(config);

    expect(construct).toHaveBeenCalledTimes(1);
    expect(construct.mock.calls[0]![0].plugins).toEqual([{ key: "ui", mfName: "ui" }]);
    expect(variant.clientPayload.remotes).toEqual([CORE_REMOTE]);
    expect(variant.routeTree).toEqual({ id: "composed-tree" });
  });

  it("drops a plugin whose manifest names itself something else (identity mismatch)", async () => {
    const config = configWithPlugin();
    fetchMock.mockImplementation(async (url: unknown) => {
      const target = String(url);
      if (target.startsWith("https://cdn.example.com/auth-ui/")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ...AUTH_MANIFEST, name: "not-auth" }),
          text: async () => JSON.stringify({ ...AUTH_MANIFEST, name: "not-auth" }),
        };
      }
      return cdnAwareFetch(url);
    });

    const variant = await compose(config);

    expect(variant.clientPayload.remotes).toEqual([CORE_REMOTE]);
    expect(variant.clientPayload.manifests).toEqual([CORE_MANIFEST]);
  });

  it("drops a local plugin ui source with no usable manifest and composes the core (#1259)", async () => {
    const localRoot = await mkdtemp(path.join(tmpdir(), "ui-compose-local-missing-manifest-"));
    await mkdir(path.join(localRoot, "src"), { recursive: true });

    const config = {
      ...configWithPlugin(),
      env: "development",
    } as RuntimeConfig;
    config.plugins!.auth!.ui = {
      name: "auth-ui",
      source: "local",
      localPath: localRoot,
    } as never;

    const variant = await compose(config);
    expect(construct).toHaveBeenCalledTimes(1);
    const constructInput = construct.mock.calls[0]![0] as {
      plugins: Array<{ key: string }>;
    };
    expect(constructInput.plugins).toEqual([{ key: "ui", mfName: "ui" }]);
    expect(variant.clientPayload.remotes).toEqual([CORE_REMOTE]);

    await rm(localRoot, { recursive: true, force: true });
  });

  it("drops a local plugin ui source whose manifest names itself something else (#1259)", async () => {
    const localRoot = await mkdtemp(path.join(tmpdir(), "ui-compose-local-mismatch-"));
    await mkdir(path.join(localRoot, "src"), { recursive: true });
    await writeFile(
      path.join(localRoot, "src", "manifest.gen.json"),
      JSON.stringify({ ...AUTH_MANIFEST, name: "not-auth" }),
    );

    const config = {
      ...configWithPlugin(),
      env: "development",
    } as RuntimeConfig;
    config.plugins!.auth!.ui = {
      name: "auth-ui",
      source: "local",
      localPath: localRoot,
    } as never;

    const variant = await compose(config);
    expect(construct).toHaveBeenCalledTimes(1);
    const constructInput = construct.mock.calls[0]![0] as {
      plugins: Array<{ key: string }>;
    };
    expect(constructInput.plugins).toEqual([{ key: "ui", mfName: "ui" }]);
    expect(variant.clientPayload.remotes).toEqual([CORE_REMOTE]);

    await rm(localRoot, { recursive: true, force: true });
  });

  it("drops a local plugin ui source whose SSR container never becomes ready (#1259)", async () => {
    const localRoot = await mkdtemp(path.join(tmpdir(), "ui-compose-local-container-down-"));
    await mkdir(path.join(localRoot, "src"), { recursive: true });
    await mkdir(path.join(localRoot, "dist", "ssr"), { recursive: true });
    await writeFile(
      path.join(localRoot, "src", "manifest.gen.json"),
      JSON.stringify({ ...AUTH_MANIFEST, name: "auth" }),
    );

    const config = {
      ...configWithPlugin(),
      env: "development",
    } as RuntimeConfig;
    config.plugins!.auth!.ui = {
      name: "auth-ui",
      source: "local",
      localPath: localRoot,
    } as never;
    federationMocks.waitForLocalContainer.mockImplementation(() =>
      Effect.fail(new Error("container never ready")),
    );

    await compose(config);
    expect(construct).toHaveBeenCalledTimes(1);
    const constructInput = construct.mock.calls[0]![0] as {
      plugins: Array<{ key: string }>;
    };
    expect(constructInput.plugins).toEqual([{ key: "ui", mfName: "ui" }]);

    await rm(localRoot, { recursive: true, force: true });
  });

  it("local dev composes through the same MF loaders via the local dist container", async () => {
    const localRoot = await mkdtemp(path.join(tmpdir(), "ui-compose-local-"));
    const fixture = async (name: string, manifestName: string) => {
      const root = path.join(localRoot, name);
      await mkdir(path.join(root, "src"), { recursive: true });
      await mkdir(path.join(root, "dist", "ssr"), { recursive: true });
      await writeFile(
        path.join(root, "src", "manifest.gen.json"),
        JSON.stringify({
          name: manifestName,
          manifestVersion: 2,
          routes: [{ id: "_public", type: "layout", mount: "public", file: "_public.tsx" }],
        }),
      );
      await writeFile(path.join(root, "dist", "ssr", "remoteEntry.server.js"), "");
      return root;
    };
    const coreFixture = await fixture("core-ui", "ui");
    // the manifest names itself by the layout key (== the config key); the
    // directory/container name ("auth-ui") stays deployment detail
    const authFixture = await fixture("auth-ui", "auth");

    const config = {
      ...configWithPlugin(),
      env: "development",
      ui: { ...createBaseRuntimeConfig().ui, source: "local", localPath: coreFixture },
    } as RuntimeConfig;
    config.plugins!.auth!.ui!.localPath = authFixture;

    const variant = await compose(config);

    expect(federationMocks.loadUiComposeModule).toHaveBeenCalledTimes(1);
    expect(federationMocks.loadCoreUiRouteConfig).toHaveBeenCalledTimes(1);
    expect(federationMocks.loadRouterModule).toHaveBeenCalledTimes(1);
    expect(federationMocks.loadUiRouteConfig).toHaveBeenCalledTimes(1);

    const composeEntry = federationMocks.loadUiComposeModule.mock.calls[0]![0] as {
      ssrUrl?: string;
      containerVersion?: string;
      localPath?: string;
    };
    expect(composeEntry.ssrUrl).toContain("/ssr");
    expect(composeEntry.containerVersion).toBeDefined();
    expect(composeEntry.localPath).toContain("ui");

    expect(variant.routerModule).toBe(ROUTER_MODULE);
    expect(variant.clientPayload.remotes).toEqual([
      {
        key: "auth",
        name: "auth-ui",
        entry: "https://cdn.example.com/auth-ui/remoteEntry.aaa.js",
      },
      CORE_REMOTE,
    ]);

    await rm(localRoot, { recursive: true, force: true });
  });

  it("fails loudly when the core manifest cannot be fetched (plugin sources drop, core does not)", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
      text: async () => "{}",
    });
    const result = await composeExit(configWithPlugin());
    expect(Exit.isFailure(result)).toBe(true);
    expect(construct).not.toHaveBeenCalled();
  });

  it("fails the compose loud when the fetched manifest does not match the resolved pin's SRI", async () => {
    const config = configWithPlugin();
    config.ui.manifestIntegrity = "sha384-not-the-deployed-manifest";
    const result = await composeExit(config);
    expect(Exit.isFailure(result)).toBe(true);
    const rendered = JSON.stringify(result, (_key, value) =>
      value instanceof Error ? { message: value.message } : value,
    );
    expect(rendered).toContain("do not match the resolved pin's SRI");
    expect(construct).not.toHaveBeenCalled();
  });

  it("the client config embeds the compose payload verbatim", async () => {
    const config = configWithPlugin();
    const variant = await compose(config);
    const request = new Request("https://linktree.com/");
    const clientConfig = buildRuntimeClientConfig(
      config,
      request,
      resolveActiveRuntime(config, request),
      false,
      variant.clientPayload,
    );
    expect(clientConfig.ui?.compose).toEqual(variant.clientPayload);
  });
});

describe("two apps with different uis compose in one host (#1036)", () => {
  const APPB_CORE_MANIFEST = {
    name: "ui",
    manifestVersion: 2,
    routes: [{ id: "_admin", type: "layout", mount: "admin", file: "_admin.tsx" }],
  };
  const APPC_CORE_MANIFEST = {
    name: "ui",
    manifestVersion: 2,
    routes: [{ id: "_org", type: "layout", mount: "org", file: "_org.tsx" }],
  };

  const appPullPlugin = (key: string) =>
    ({
      name: key,
      url: `https://cdn.example.com/${key}-api`,
      entry: `https://cdn.example.com/${key}-api/mf-manifest.json`,
      source: "remote",
      ui: {
        name: `${key}-ui`,
        url: `https://cdn.example.com/${key}-ui`,
        entry: `https://cdn.example.com/${key}-ui/mf-manifest.json`,
        browserManifestUrl: `https://cdn.example.com/${key}-ui/mf-manifest.json`,
        entryUrl: `https://cdn.example.com/${key}-ui/remoteEntry.aaa.js`,
        source: "remote",
        ssrUrl: `https://cdn.example.com/${key}-ui-ssr`,
        ssrIntegrity: `sha384-${key}`,
        ssrEntryUrl: `https://cdn.example.com/${key}-ui-ssr/remoteEntry.server.aaa.js`,
      },
    }) as never;

  const configWithTwoAppPulls = (): RuntimeConfig => {
    const config = createBaseRuntimeConfig();
    config.plugins = {
      appb: appPullPlugin("appb"),
      appc: appPullPlugin("appc"),
    };
    return config;
  };

  const serveAppPulls = (): void => {
    fetchMock.mockImplementation(async (url: unknown) => {
      const target = String(url);
      if (target.startsWith("https://cdn.example.com/appb-ui/")) {
        return manifestResponse(APPB_CORE_MANIFEST);
      }
      if (target.startsWith("https://cdn.example.com/appc-ui/")) {
        return manifestResponse(APPC_CORE_MANIFEST);
      }
      return manifestResponse(CORE_MANIFEST);
    });
    cache.remoteManifests.clear();
  };

  it("composes each pulled app's core ui under its per-app key without container-name collision", async () => {
    serveAppPulls();
    const config = configWithTwoAppPulls();

    expect(uiSources(config).map((source) => [source.key, source.mfName])).toEqual([
      ["appb", "appb-ui"],
      ["appc", "appc-ui"],
      ["ui", "ui"],
    ]);

    const variant = await compose(config);

    const constructInput = construct.mock.calls[0]![0] as {
      plugins: Array<{ key: string; mfName: string }>;
    };
    expect(constructInput.plugins).toEqual([
      { key: "appb", mfName: "appb-ui" },
      { key: "appc", mfName: "appc-ui" },
      { key: "ui", mfName: "ui" },
    ]);

    expect(variant.clientPayload.remotes).toEqual([
      {
        key: "appb",
        name: "appb-ui",
        entry: "https://cdn.example.com/appb-ui/remoteEntry.aaa.js",
        manifestUrl: "https://cdn.example.com/appb-ui/mf-manifest.json",
      },
      {
        key: "appc",
        name: "appc-ui",
        entry: "https://cdn.example.com/appc-ui/remoteEntry.aaa.js",
        manifestUrl: "https://cdn.example.com/appc-ui/mf-manifest.json",
      },
      CORE_REMOTE,
    ]);
    expect(variant.clientPayload.manifests.map((manifest) => manifest.name)).toEqual([
      "appb",
      "appc",
      "ui",
    ]);
  });

  it("mirrors the per-app keys into the client payload — SSR/client digest parity holds", async () => {
    serveAppPulls();
    const config = configWithTwoAppPulls();
    const variant = await compose(config);
    const client = await composeClient(config);

    expect(client?.digest).toBe(variant.digest);
    expect(client?.clientPayload).toEqual(variant.clientPayload);
  });

  it("still drops a source whose manifest names itself neither its key nor the core key", async () => {
    serveAppPulls();
    fetchMock.mockImplementation(async (url: unknown) => {
      const target = String(url);
      if (target.startsWith("https://cdn.example.com/appb-ui/")) {
        const misnamed = { ...APPB_CORE_MANIFEST, name: "something-else" };
        return manifestResponse(misnamed);
      }
      if (target.startsWith("https://cdn.example.com/appc-ui/")) {
        return manifestResponse(APPC_CORE_MANIFEST);
      }
      return manifestResponse(CORE_MANIFEST);
    });
    cache.remoteManifests.clear();

    const variant = await compose(configWithTwoAppPulls());

    expect(variant.clientPayload.remotes.map((remote) => remote.key)).toEqual(["appc", "ui"]);
    expect(variant.clientPayload.manifests.map((manifest) => manifest.name)).toEqual([
      "appc",
      "ui",
    ]);
  });
});

describe("composeClientPayload", () => {
  it("mirrors the SSR variant's client payload and digest exactly", async () => {
    const config = configWithPlugin();
    const variant = await compose(config);
    const client = await composeClient(config);

    expect(client).toEqual({ digest: variant.digest, clientPayload: variant.clientPayload });
    expect(client?.clientPayload.remotes).toEqual([
      {
        key: "auth",
        name: "auth-ui",
        entry: "https://cdn.example.com/auth-ui/remoteEntry.aaa.js",
        manifestUrl: "https://cdn.example.com/auth-ui/mf-manifest.json",
      },
      CORE_REMOTE,
    ]);
    expect(client?.clientPayload.manifests).toEqual([AUTH_MANIFEST, CORE_MANIFEST]);
  });

  it("returns undefined when no plugin declares a ui — the bundled core-only tree is already complete", async () => {
    const client = await composeClient(createBaseRuntimeConfig());
    expect(client).toBeUndefined();
  });

  it("builds the payload without touching any MF loader or the construction engine", async () => {
    await composeClient(configWithPlugin());

    expect(federationMocks.loadUiComposeModule).not.toHaveBeenCalled();
    expect(federationMocks.loadCoreUiRouteConfig).not.toHaveBeenCalled();
    expect(federationMocks.loadUiRouteConfig).not.toHaveBeenCalled();
    expect(federationMocks.loadRouterModule).not.toHaveBeenCalled();
    expect(construct).not.toHaveBeenCalled();
  });

  it("fails when the core manifest cannot be fetched — the payload path never fails silent either", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
      text: async () => "{}",
    });
    cache.remoteManifests.clear();
    const result = await Effect.runPromiseExit(composeClientPayload(configWithPlugin(), cache));
    expect(Exit.isFailure(result)).toBe(true);
  });
});
