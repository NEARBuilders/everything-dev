import path from "node:path";
import { pluginModuleFederation } from "@module-federation/rsbuild-plugin";
import {
  defineConfig,
  type EnvironmentConfig,
  type PostCSSLoaderOptions,
  type PostCSSOptions,
  type RsbuildConfig,
  rspack,
} from "@rsbuild/core";
import { pluginReact } from "@rsbuild/plugin-react";
import { TanStackRouterRspack } from "@tanstack/router-plugin/rspack";
import { FixMfDataUriPlugin } from "../../build/rspack";
import { createUiSharedDeps, sharedVersionRecord } from "../../shared-deps-spec";
import { sanitizeContainerName } from "../../ui/manifest/contract";
import { isBuildInvocation, uiEntryFilename } from "../artifact-names";
import { cssLayersPlugin } from "./css-layers";
import { hashArtifactsPlugin } from "./hash-artifacts-plugin";
import { MANIFEST_FILENAME, restoreManifestPublicPath } from "./index";
import { uiManifestGenPlugin } from "./manifest-plugin";

/**
 * The full dual-environment rsbuild config for a manifest-composed ui source
 * (ADR 0008 §7 — the plugin build contract, not per-plugin config). The core
 * ui and every plugin ui source build from this one factory: `web` emits the
 * browser remote, `node` the commonjs SSR container; shared deps are strict
 * singletons in the given role.
 */
export interface UiRsbuildConfigOptions {
  /** the ui source root — contains package.json, src/, and the routes dir */
  workspaceRoot: string;
  /** the ui workspace's package.json (shared-dep version resolution) */
  pkg: {
    name: string;
    version?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  /** core provides the shared singletons; plugin remotes consume (`import: false`) */
  role: "provider" | "consumer";
  /** the composition key written into manifest.gen.json (the config-side key) */
  manifestName: string;
  devPort: number;
  webEntry: string;
  webExposes: Record<string, string>;
  nodeEntry: string;
  nodeExposes: Record<string, string>;
  copy?: Array<{
    from: string;
    to: string;
    globOptions?: { ignore?: string[] };
  }>;
  define?: Record<string, string>;
  /** routes dir relative to the rsbuild cwd — folder-form ui sources live at
   * `ui/src/routes` while the build runs from the plugin root */
  routesDirectory?: string;
  /** provider role only: expose surfaces catalogued into the manifest's
   * `components` capability block (ADR 0059 §4) */
  componentExposeFiles?: Array<{ expose: string; file: string }>;
}

export { sanitizeContainerName };

/**
 * The node environment never owns the routeTree write: the web env's
 * generator produces identical content, and both environments resolve the
 * same on-disk tree. Redirecting the node write to scratch removes the
 * concurrent-writers race on src/routeTree.gen.ts (the generator's
 * "Cannot overwrite" retry noise).
 */
const NODE_ROUTE_TREE_SCRATCH = "./node_modules/.cache/manifest-compose/routeTree.node.gen.ts";

const SSR_DIST_DIRNAME = "ssr";

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Clean policy for a build that excludes the node environment (#940): the web
 * dist root contains `dist/ssr` — a running dev stack's SSR container — and
 * rsbuild's clean empties the whole root, so the excluded subtree rides
 * `cleanDistPath.keep` verbatim. Undefined when the node environment builds:
 * its own dist root (`dist/ssr`) is cleaned and re-emitted by the build.
 */
export function ssrContainerCleanKeep(
  includeNodeEnv: boolean,
  ssrDistRoot: string,
): { enable: "auto"; keep: RegExp[] } | undefined {
  if (includeNodeEnv) return undefined;
  const posixRoot = ssrDistRoot.split(path.sep).join("/");
  return { enable: "auto", keep: [new RegExp(`^${escapeRegExp(posixRoot)}(/|$)`)] };
}

export function createUiRsbuildConfig(options: UiRsbuildConfigOptions): RsbuildConfig {
  const {
    workspaceRoot,
    pkg,
    role,
    manifestName,
    devPort,
    webEntry,
    webExposes,
    nodeEntry,
    nodeExposes,
    copy = [],
    define,
    routesDirectory,
    componentExposeFiles,
  } = options;
  const workspaceRootAbsolute = path.resolve(workspaceRoot);
  const normalizedName = sanitizeContainerName(pkg.name);
  const manifestGen = () =>
    uiManifestGenPlugin({
      workspaceRoot: workspaceRootAbsolute,
      pluginName: manifestName,
      ...(componentExposeFiles ? { componentExposeFiles } : {}),
    });
  const cssLayers = role === "consumer" ? cssLayersPlugin(manifestName) : cssLayersPlugin();

  const withCssLayers = (options: PostCSSLoaderOptions): void => {
    const prepend = (postcssOptions: PostCSSOptions): PostCSSOptions => ({
      ...postcssOptions,
      plugins: [cssLayers, ...(postcssOptions.plugins ?? [])],
    });
    if (typeof options.postcssOptions === "function") {
      const resolvePostcssOptions = options.postcssOptions;
      options.postcssOptions = (loaderContext) => prepend(resolvePostcssOptions(loaderContext));
      return;
    }
    options.postcssOptions = prepend(options.postcssOptions ?? {});
  };
  const uiSharedDeps = createUiSharedDeps({ role, workspaceRoot: workspaceRootAbsolute });
  const uiSharedVersions = sharedVersionRecord(uiSharedDeps);

  const isBuild = isBuildInvocation();
  const includeNodeEnv =
    process.env.BOS_UI_SSR_BUILD === "1" ||
    process.env.DEPLOY === "true" ||
    process.env.NODE_ENV !== "development";

  const ssrKeep = ssrContainerCleanKeep(
    includeNodeEnv,
    path.join(workspaceRootAbsolute, "dist", SSR_DIST_DIRNAME),
  );

  const webEnvironment: EnvironmentConfig = {
    plugins: [
      pluginReact(),
      manifestGen(),
      pluginModuleFederation(
        {
          name: normalizedName,
          filename: uiEntryFilename({ isBuild }),
          dts: false,
          exposes: webExposes,
          shared: uiSharedDeps,
        },
        { environment: "web" },
      ),
      ...(isBuild
        ? [
            hashArtifactsPlugin({
              entryBase: "remoteEntry",
              distRoot: path.join(workspaceRootAbsolute, "dist"),
              shared: uiSharedVersions,
            }),
          ]
        : []),
    ],
    source: { entry: { index: webEntry }, ...(define ? { define } : {}) },
    resolve: {
      alias: {
        "@/ui": path.join(workspaceRootAbsolute, "src", "ui.gen.ts"),
        "@": path.join(workspaceRootAbsolute, "src"),
      },
    },
    tools: {
      postcss: withCssLayers,
      rspack: (config) => {
        config.resolve ??= {};
        config.resolve.extensionAlias = { ".js": [".js", ".ts", ".tsx"] };
        const cssPlugin = config.plugins?.find((p) => p instanceof rspack.CssExtractRspackPlugin) as
          | { options?: Record<string, string> }
          | undefined;
        if (cssPlugin) {
          cssPlugin.options ??= {};
          cssPlugin.options.chunkFilename = "static/css/async/[name].[contenthash].css";
        }
        Object.assign(config, {
          target: "web",
          output: {
            ...config.output,
            publicPath: "auto",
            uniqueName: normalizedName,
            chunkFilename: "static/js/async/[name].[contenthash].js",
            crossOriginLoading: "anonymous",
          },
          resolve: {
            ...config.resolve,
            extensionAlias: { ".js": [".js", ".ts", ".tsx"] },
            fallback: { bufferutil: false, "utf-8-validate": false },
            extensionAlias: {
              ...config.resolve?.extensionAlias,
              ".js": [".js", ".ts", ".tsx"],
            },
          },
          infrastructureLogging: { level: "error" },
          stats: "errors-warnings",
          plugins: [
            ...(config.plugins ?? []),
            TanStackRouterRspack({
              target: "react",
              autoCodeSplitting: true,
              routeFileIgnorePattern: "\\.(test|spec)\\.(ts|tsx)$",
              generatedRouteTree: path.join(workspaceRootAbsolute, "src/routeTree.gen.ts"),
              ...(routesDirectory ? { routesDirectory } : {}),
            }),
            new FixMfDataUriPlugin(),
          ],
        });
        return config;
      },
    },
    output: {
      distPath: {
        root: path.join(workspaceRootAbsolute, "dist"),
        css: "static/css",
        js: "static/js",
      },
      assetPrefix: "auto",
      filename: { js: "[name].js", css: "style.css" },
      copy: [
        ...copy,
        { from: path.join(workspaceRootAbsolute, "src", MANIFEST_FILENAME), to: "./" },
      ],
      ...(ssrKeep ? { cleanDistPath: ssrKeep } : {}),
    },
  };

  const nodeEnvironment: EnvironmentConfig = {
    plugins: [
      pluginReact(),
      manifestGen(),
      pluginModuleFederation(
        {
          name: normalizedName,
          filename: uiEntryFilename({ isBuild, server: true }),
          dts: false,
          exposes: nodeExposes,
          shared: uiSharedDeps,
        },
        { target: "node", environment: "node" },
      ),
      restoreManifestPublicPath(path.resolve(workspaceRootAbsolute, "dist", "ssr")),
      ...(isBuild
        ? [
            hashArtifactsPlugin({
              entryBase: "remoteEntry.server",
              distRoot: path.resolve(workspaceRootAbsolute, "dist", "ssr"),
              shared: uiSharedVersions,
            }),
          ]
        : []),
    ],
    source: { entry: { index: nodeEntry } },
    resolve: {
      alias: {
        "@/ui": path.join(workspaceRootAbsolute, "src", "ui.gen.ts"),
        "@": path.join(workspaceRootAbsolute, "src"),
        "@tanstack/react-devtools": false,
        "@tanstack/react-router-devtools": false,
      },
    },
    tools: {
      postcss: withCssLayers,
      rspack: (config) => {
        config.resolve ??= {};
        config.resolve.extensionAlias = { ".js": [".js", ".ts", ".tsx"] };
        Object.assign(config, {
          output: { ...config.output, uniqueName: `${normalizedName}_server` },
          resolve: {
            ...config.resolve,
            extensionAlias: { ".js": [".js", ".ts", ".tsx"] },
            fallback: { bufferutil: false, "utf-8-validate": false },
            extensionAlias: {
              ...config.resolve?.extensionAlias,
              ".js": [".js", ".ts", ".tsx"],
            },
          },
          externals: [/^node:/],
          infrastructureLogging: { level: "error" },
          stats: "errors-warnings",
          plugins: [
            ...(config.plugins ?? []),
            TanStackRouterRspack({
              target: "react",
              autoCodeSplitting: false,
              routeFileIgnorePattern: "\\.(test|spec)\\.(ts|tsx)$",
              generatedRouteTree: NODE_ROUTE_TREE_SCRATCH,
              ...(routesDirectory ? { routesDirectory } : {}),
            }),
            new FixMfDataUriPlugin(),
          ],
        });
        return config;
      },
    },
    output: { distPath: { root: path.join(workspaceRootAbsolute, "dist", "ssr") } },
  };

  return defineConfig({
    environments: {
      web: webEnvironment,
      ...(includeNodeEnv ? { node: nodeEnvironment } : {}),
    },
    dev: {
      lazyCompilation: false,
      progressBar: false,
      writeToDisk: true,
      client: { overlay: false },
    },
    server: {
      port: Number(process.env.PORT) || devPort,
      host: "127.0.0.1",
      printUrls: ({ urls }) =>
        urls.filter((url) => url.includes("localhost") || url.includes("127.0.0.1")),
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
    },
  });
}
