import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Cause, Effect, Exit, Layer } from "effect";
import type { BosEnv } from "everything-dev/config";
import type { RuntimeConfig } from "everything-dev/types";
import { afterEach, describe, expect, it } from "vitest";
import type { UiComposeError } from "../../src/services/errors";
import { FederationContainers } from "../../src/services/federation/containers";
import { FederationLoader } from "../../src/services/federation/loader";
import {
  type ComposedUi,
  composeUi,
  createUiComposeCacheState,
  resolvePluginSsrEntry,
  type UiSource,
  uiSources,
} from "../../src/services/ui-compose";

const LoaderNever = Layer.succeed(FederationLoader, {
  ensureSession: () => {
    throw new Error("the compose session opened before the build-request gate resolved");
  },
} as unknown as FederationLoader["Service"]);

const ComposeLayers = Layer.mergeAll(FederationContainers.layer, LoaderNever);

const tmpRoots: string[] = [];

afterEach(async () => {
  await Promise.all(tmpRoots.map((root) => rm(root, { recursive: true, force: true })));
  tmpRoots.length = 0;
});

const makeRoot = async (): Promise<string> => {
  const root = await mkdtemp(path.join(tmpdir(), "ssr-build-gate-"));
  tmpRoots.push(root);
  return root;
};

const makeRootWithContainer = async (): Promise<string> => {
  const root = await makeRoot();
  await mkdir(path.join(root, "dist", "ssr"), { recursive: true });
  await writeFile(path.join(root, "dist", "ssr", "remoteEntry.server.js"), "module.exports = {};");
  return root;
};

const localPluginSource = (localRoot: string, ssrBuildRequested?: boolean): UiSource => ({
  key: "counter",
  mfName: "counter_ui",
  localRoot,
  ssrBuildRequested,
});

const lastGood = (): NonNullable<ReturnType<typeof createUiComposeCacheState>["lastGood"]> => ({
  savedAt: Date.now(),
  variant: {
    digest: "stub",
    routeTree: null,
    routerModule: null,
    nav: { items: [] },
    clientPayload: { digest: "stub", remotes: [], manifests: [] },
  } as unknown as ComposedUi,
});

describe("uiSources — the supervisor wire rides the compose entry", () => {
  it("carries ssrBuildRequested from the core ui and plugin ui slots", () => {
    const config = {
      env: "development",
      ui: {
        name: "ui",
        url: "http://localhost:3003",
        entry: "/remoteEntry.js",
        source: "local",
        localPath: "/tmp/ui",
        ssrBuildRequested: true,
      },
      plugins: {
        counter: {
          name: "counter",
          url: "http://localhost:3010",
          entry: "",
          source: "local",
          ui: {
            name: "counter-ui",
            url: "http://localhost:3011",
            entry: "/remoteEntry.js",
            source: "local",
            localPath: "/tmp/counter/ui",
            ssrBuildRequested: false,
          },
        },
      },
    } as unknown as RuntimeConfig;

    const sources = uiSources(config);
    expect(sources.find((s) => s.key === "ui")?.ssrBuildRequested).toBe(true);
    expect(sources.find((s) => s.key === "counter")?.ssrBuildRequested).toBe(false);
  });
});

describe("resolvePluginSsrEntry — wait ⟺ build requested", () => {
  const resolve = (source: UiSource, cache = createUiComposeCacheState()) =>
    Effect.runPromise(
      resolvePluginSsrEntry(source, { env: "development" as BosEnv, cache }).pipe(
        Effect.provide(FederationContainers.layer),
      ),
    );
  it("a source without a build request skips the wait entirely — no dist server, no timeout path", async () => {
    const root = await makeRoot();
    const startedAt = Date.now();

    const result = await resolve(localPluginSource(root, false));

    expect(result).toBeNull();
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });

  it("a requested build with the container ready resolves its entry", async () => {
    const root = await makeRootWithContainer();

    const result = await resolve(localPluginSource(root, true));

    expect(result).not.toBeNull();
    expect((result as { entry: { name: string } }).entry.name).toBe("counter_ui");
  });

  it("a requested build with no dist yet enters the wait — the recovery floor serves last-good", async () => {
    const root = await makeRoot();
    const cache = createUiComposeCacheState();
    cache.lastGood = lastGood();
    const startedAt = Date.now();

    const result = await resolve(localPluginSource(root, true), cache);

    expect(result).not.toBeNull();
    expect((result as { recovered: unknown }).recovered).toBeDefined();
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(400);
  });
});

describe("composeUi — the core's wait is gated on its own build request", () => {
  const coreConfig = async (ssrBuildRequested: boolean): Promise<RuntimeConfig> => {
    const root = await makeRoot();
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(
      path.join(root, "src", "manifest.gen.json"),
      JSON.stringify({ name: "ui", manifestVersion: 2, routes: [] }),
    );
    return {
      env: "development",
      ui: {
        name: "ui",
        url: `http://localhost:3003`,
        entry: "/remoteEntry.js",
        source: "local",
        localPath: root,
        ssrBuildRequested,
      },
    } as unknown as RuntimeConfig;
  };

  it("a local core ui without a build request fails the compose fast — supervisor/host skew, named", async () => {
    const config = await coreConfig(false);
    const cache = createUiComposeCacheState();
    const startedAt = Date.now();

    const exit = await Effect.runPromiseExit(
      composeUi(config, cache).pipe(Effect.provide(ComposeLayers)),
    );

    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isSuccess(exit)) throw new Error("unreachable");
    const error = Cause.squash(exit.cause) as UiComposeError;
    expect(error._tag).toBe("UiComposeError");
    expect(error.message).toContain("no SSR build request");
    expect(Date.now() - startedAt).toBeLessThan(10_000);
  });

  it("a requested core build enters the wait path — the recovery floor serves last-good", async () => {
    const config = await coreConfig(true);
    const cache = createUiComposeCacheState();
    cache.lastGood = lastGood();

    const variant = await Effect.runPromise(
      composeUi(config, cache).pipe(Effect.provide(ComposeLayers)),
    );

    expect(variant.digest).toBe("stub");
  });
});
