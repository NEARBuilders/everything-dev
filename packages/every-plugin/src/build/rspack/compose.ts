import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { CacheOptions, Compiler, RspackPluginInstance } from "@rspack/core";
import { DevGenerationPlugin } from "./dev-generation-plugin";
import { FixMfDataUriPlugin } from "./fix-mf-data-uri-plugin";
import { EmitPluginManifest, EveryPluginBuild } from "./plugin";

class EveryPluginComposedBuild implements RspackPluginInstance {
  name = "EveryPluginComposedBuild";

  constructor(private readonly dts: boolean = false) {}

  apply(compiler: Compiler) {
    new EmitPluginManifest().apply(compiler);
    new EveryPluginBuild({ dts: this.dts }).apply(compiler);
    new FixMfDataUriPlugin().apply(compiler);
  }
}

export interface PluginBaseConfigOptions {
  drizzle?: boolean;
  externals?: string[];
  extraPlugins?: unknown[];
  content?: false;
  cwd?: string;
  rspack?: Partial<PluginBaseConfig>;
}

const pluginRequire = createRequire(import.meta.url);

function loadContentCompiler(): (new (options?: { cwd?: string }) => unknown) | null {
  for (const request of ["./content", "./content.cjs", "./content.ts"]) {
    try {
      const mod = pluginRequire(request) as {
        ContentCompilerPlugin?: new (options?: { cwd?: string }) => unknown;
      };
      if (mod.ContentCompilerPlugin) return mod.ContentCompilerPlugin;
    } catch {}
  }
  return null;
}

const CONFIG_FILENAMES = ["bos.config.json", "bos.app.ts"] as const;

export function findBosConfigPath(from: string = process.cwd()): string | null {
  let current = path.resolve(from);
  while (true) {
    for (const filename of CONFIG_FILENAMES) {
      const candidate = path.join(current, filename);
      if (fs.existsSync(candidate)) return candidate;
    }
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function loadDrizzleMigrationsPlugin(): ((...args: unknown[]) => unknown) | null {
  try {
    const mod = pluginRequire("@proj-airi/unplugin-drizzle-orm-migrations/rspack");
    return (mod as { default?: (...args: unknown[]) => unknown }).default ?? mod;
  } catch {
    return null;
  }
}

export interface PluginBaseConfig {
  externals: string[];
  devtool: false | "source-map";
  plugins: unknown[];
  infrastructureLogging: { level: "error" };
  stats: "errors-warnings";
  cache?: CacheOptions;
}

const WORKSPACE_CACHE_ANCHORS = ["pnpm-lock.yaml", "pnpm-workspace.yaml"] as const;

function sharedCacheAnchors(from: string): string[] {
  const anchors: string[] = [];
  let current = path.resolve(from);
  while (true) {
    for (const filename of WORKSPACE_CACHE_ANCHORS) {
      const candidate = path.join(current, filename);
      if (fs.existsSync(candidate)) anchors.push(candidate);
    }
    const parent = path.dirname(current);
    if (parent === current) return anchors;
    current = parent;
  }
}

function persistentCacheConfig(workspace: string): CacheOptions {
  if (process.env.DEPLOY === "true") return false;
  const anchors = [...sharedCacheAnchors(workspace), path.join(workspace, "package.json")];
  const bosConfig = findBosConfigPath(workspace);
  if (bosConfig) anchors.push(bosConfig);
  return { type: "persistent", buildDependencies: anchors };
}

export function createPluginBaseConfig(options: PluginBaseConfigOptions = {}): PluginBaseConfig {
  const shouldDeploy = process.env.DEPLOY === "true";
  const workspace = options.cwd ?? process.cwd();
  const plugins: unknown[] = [new EveryPluginComposedBuild(false)];

  if (process.env.BOS_DEV_SERVER === "1") {
    plugins.push(new DevGenerationPlugin());
  }

  if (options.content !== false && fs.existsSync(path.join(workspace, "velite.config.ts"))) {
    const ContentCompilerPlugin = loadContentCompiler();
    if (!ContentCompilerPlugin) {
      throw new Error(
        `createPluginBaseConfig: "${workspace}" declares velite.config.ts but the content compiler could not be loaded — reinstall every-plugin or set content: false to wire it by hand`,
      );
    }
    plugins.push(new ContentCompilerPlugin({ cwd: workspace }));
  }

  if (options.drizzle !== false) {
    const drizzlePlugin = loadDrizzleMigrationsPlugin();
    if (drizzlePlugin) {
      plugins.push(drizzlePlugin());
    } else if (options.drizzle === true) {
      throw new Error(
        "createPluginBaseConfig({ drizzle: true }) requires @proj-airi/unplugin-drizzle-orm-migrations to be installed.",
      );
    }
  }

  return {
    ...options.rspack,
    externals: options.externals ?? options.rspack?.externals ?? ["pg", "@electric-sql/pglite"],
    devtool: options.rspack?.devtool ?? (shouldDeploy ? false : "source-map"),
    plugins: [...plugins, ...(options.extraPlugins ?? [])],
    infrastructureLogging: options.rspack?.infrastructureLogging ?? { level: "error" },
    stats: options.rspack?.stats ?? "errors-warnings",
    cache: options.rspack?.cache ?? persistentCacheConfig(workspace),
  };
}
