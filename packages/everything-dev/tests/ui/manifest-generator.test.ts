import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePluginManifest } from "every-plugin/ui/manifest";
import { generateUiManifest } from "every-plugin/ui/manifest-generator";
import { describe, expect, it } from "vitest";

const fixtureRoot = fileURLToPath(new URL("../fixtures/ui", import.meta.url));

// The router generator stages its output under <cwd>/.tanstack/tmp and renames
// it into the fixture — keep fixtures on that same filesystem, since CI runners
// serve os.tmpdir() (/tmp) on a separate device and the rename dies with EXDEV.
const tempRoot = fileURLToPath(new URL("../../.tanstack", import.meta.url));

async function withFixture(name: string, run: (dir: string) => Promise<void>): Promise<void> {
  await mkdir(tempRoot, { recursive: true });
  const dir = await mkdtemp(path.join(tempRoot, "manifest-gen-"));
  try {
    await cp(path.join(fixtureRoot, name), path.join(dir, name), { recursive: true });
    await run(path.join(dir, name));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const goldenManifest = {
  name: "auth",
  manifestVersion: 2,
  routes: [
    { id: "_authenticated", type: "layout", mount: "authenticated", file: "_authenticated.tsx" },
    { id: "_public", type: "layout", mount: "public", file: "_public.tsx" },
    {
      id: "_authenticated/_dashboard",
      type: "layout",
      parentId: "_authenticated",
      file: "_authenticated/_dashboard.tsx",
    },
    {
      id: "_authenticated/settings",
      path: "/settings",
      type: "route",
      parentId: "_authenticated",
      file: "_authenticated/settings.tsx",
    },
    {
      id: "_public/login",
      path: "/login",
      type: "route",
      parentId: "_public",
      file: "_public/login.tsx",
    },
    {
      id: "_public/",
      path: "/",
      type: "index",
      parentId: "_public",
      file: "_public/index.tsx",
    },
    {
      id: "_authenticated/_dashboard/dashboard",
      path: "/dashboard",
      type: "route",
      parentId: "_authenticated/_dashboard",
      file: "_authenticated/_dashboard/dashboard.tsx",
    },
    {
      id: "_authenticated/settings/profile",
      path: "/profile",
      type: "route",
      parentId: "_authenticated/settings",
      file: "_authenticated/settings/profile.tsx",
    },
    {
      id: "_authenticated/settings/",
      path: "/",
      type: "index",
      parentId: "_authenticated/settings",
      file: "_authenticated/settings/index.tsx",
    },
  ],
};

describe("generateUiManifest", () => {
  it("derives mounts, parentage, and parent-relative paths from route files only", async () => {
    await withFixture("basic", async (dir) => {
      const manifest = await generateUiManifest({ workspaceRoot: dir, pluginName: "auth" });
      expect(manifest).toEqual(goldenManifest);
    });
  });

  it("writes manifest.gen.json, routeConfig.gen.ts, and the stock routeTree.gen.ts", async () => {
    await withFixture("basic", async (dir) => {
      await generateUiManifest({ workspaceRoot: dir, pluginName: "auth" });
      const manifestFile = JSON.parse(
        await readFile(path.join(dir, "src/manifest.gen.json"), "utf8"),
      );
      expect(manifestFile).toEqual(goldenManifest);

      const routeConfig = await readFile(path.join(dir, "src/routeConfig.gen.ts"), "utf8");
      expect(routeConfig).toContain('await import("everything-dev/ui/ssr-registry")');
      expect(routeConfig).toContain("registerSsrExposeResolver(ssr)");
      expect(routeConfig).not.toContain("import { registerSsrExposeResolver }");
      expect(routeConfig).toContain('"_public/login": async (ssr) => {');
      expect(routeConfig).toContain("registerSsrExposeResolver(ssr);");
      expect(routeConfig).toContain('return import("./routes/_public/login")');
      expect(routeConfig).toContain('return import("./routes/_authenticated/settings/index")');
      expect(routeConfig).toContain('import { Route as __rootRoute } from "./routes/__root"');
      expect(routeConfig).toContain(
        'import type { RouteConfigModule, RouteOptionsBundle } from "everything-dev/ui/manifest"',
      );
      expect(routeConfig).not.toContain("-ignored");

      const routeTree = await readFile(path.join(dir, "src/routeTree.gen.ts"), "utf8");
      expect(routeTree).toContain("_addFileChildren");
    });
  });

  it("supports a custom typeImport specifier for generated route configs", async () => {
    await withFixture("basic", async (dir) => {
      await generateUiManifest({ workspaceRoot: dir, pluginName: "auth", typeImport: "pkg/types" });
      const routeConfig = await readFile(path.join(dir, "src/routeConfig.gen.ts"), "utf8");
      expect(routeConfig).toContain(
        'import type { RouteConfigModule, RouteOptionsBundle } from "pkg/types"',
      );
    });
  });

  it("carries a route's search, loader-dependency, context, params, caching and ssr contract into the generated route config", async () => {
    await withFixture("route-contract", async (dir) => {
      await generateUiManifest({ workspaceRoot: dir, pluginName: "auth" });
      const generated = (await import(path.join(dir, "src/routeConfig.gen.ts"))) as {
        routeConfigLoaders: Record<string, () => Promise<Record<string, unknown>>>;
      };
      const options = await generated.routeConfigLoaders["_public/login"]!();

      const validateSearch = options.validateSearch as (s: Record<string, unknown>) => unknown;
      expect(validateSearch({ redirect: "/settings" })).toEqual({ redirect: "/settings" });
      expect(validateSearch({})).toEqual({ redirect: "/" });
      expect(options.ssr).toBe(false);
      const loaderDeps = options.loaderDeps as (a: { search: { redirect: string } }) => unknown;
      expect(loaderDeps({ search: { redirect: "/x" } })).toEqual({ redirect: "/x" });
      const [middleware] = (
        options.search as {
          middlewares: Array<(a: { search: unknown; next: (s: unknown) => unknown }) => unknown>;
        }
      ).middlewares;
      expect(middleware?.({ search: { page: 2 }, next: (next) => next })).toEqual({ page: 2 });
      expect((options.context as () => unknown)()).toEqual({ fromContext: true });
      const params = options.params as { parse: (raw: Record<string, string>) => unknown };
      expect(params.parse({ id: "7" })).toEqual({ id: "7" });
      expect(options.staleTime).toBe(1000);
      expect(options.gcTime).toBe(2000);
      expect(options.preloadStaleTime).toBe(3000);
      expect(options.pendingMs).toBe(100);
      expect(options.pendingMinMs).toBe(200);
      expect(options.shouldReload).toBe(false);
    });
  });

  it("rejects unknown mounts as a hard generation error", async () => {
    await withFixture("unknown-mount", async (dir) => {
      await expect(generateUiManifest({ workspaceRoot: dir, pluginName: "auth" })).rejects.toThrow(
        /unknown mount "_bogus".*known: public, authenticated, admin, org, team/,
      );
    });
  });

  it("rejects root-level pathed routes — every route must live under a mount", async () => {
    await withFixture("root-level-route", async (dir) => {
      await expect(generateUiManifest({ workspaceRoot: dir, pluginName: "auth" })).rejects.toThrow(
        /route "cli" .* must live under a mount/,
      );
    });
  });

  it("refuses manifests from an unsupported contract major at load time", () => {
    const skewed = { ...goldenManifest, manifestVersion: goldenManifest.manifestVersion + 1 };
    expect(() => parsePluginManifest(skewed)).toThrow(/manifest version/);
    expect(parsePluginManifest(goldenManifest).manifestVersion).toBe(
      goldenManifest.manifestVersion,
    );
  });
});
