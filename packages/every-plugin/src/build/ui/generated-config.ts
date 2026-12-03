import fs from "node:fs";
import path from "node:path";
import { findBosConfigPath } from "../rspack/compose";

const UI_DIR = "ui";
const GENERATED_CONFIG_DIR = ".every-plugin";
const GENERATED_UI_CONFIG = "ui.rsbuild.config.generated.mjs";
/** ADR 0010 §3: present — exposes `./ui` + the manifest capability. */
const UI_EXPORTS_ENTRY = "src/ui-exports.ts";

/**
 * Folder-form UI source: a `ui/` directory with route files but no own
 * package.json — the plugin workspace owns the build (one dev process, one
 * deploy train). Workspace-form ui sources are NOT managed here.
 */
export function hasFolderFormUi(cwd: string): boolean {
  const uiDir = path.join(cwd, UI_DIR);
  return (
    fs.existsSync(path.join(uiDir, "src", "routes")) &&
    !fs.existsSync(path.join(uiDir, "package.json"))
  );
}

export function uiDistDirFor(cwd: string): string {
  return path.join(cwd, UI_DIR, "dist");
}

function generatedUiConfig(pluginId: string, componentExpose: string | null): string {
  const uiExposeEntry = componentExpose ? `, "./ui": "./ui/${componentExpose}"` : "";
  const capabilityEntry = componentExpose
    ? '\n  componentExposeFiles: [{ expose: "./ui", file: "' + componentExpose + '" }],'
    : "";
  return (
    [
      'import path from "node:path";',
      'import { createUiRsbuildConfig } from "every-plugin/build/ui";',
      'import pkg from "../package.json";',
      "",
      'const workspaceRoot = path.resolve(import.meta.dirname, "..", "ui");',
      "",
      "export default createUiRsbuildConfig({",
      "  workspaceRoot,",
      "  pkg,",
      '  role: "consumer",',
      "  manifestName: " + JSON.stringify(pluginId) + ",",
      "  devPort: Number(process.env.BOS_UI_PORT) || 0,",
      '  webEntry: "./ui/src/routeConfig.gen.ts",',
      '  webExposes: { "./routeConfig": "./ui/src/routeConfig.gen.ts"' + uiExposeEntry + " },",
      '  nodeEntry: "./ui/src/routeConfig.gen.ts",',
      '  nodeExposes: { "./routeConfig": "./ui/src/routeConfig.gen.ts"' + uiExposeEntry + " },",
    ].join("\n") +
    capabilityEntry +
    '\n  routesDirectory: "./ui/src/routes",\n});\n'
  );
}

/**
 * Canonical config-layout derivation: the composition key for a plugin
 * workspace — the `<key>` of the `plugins/<key>` directory relative to the
 * nearest `bos.config.json`. The dev server and the generated ui config
 * both key off this; no consumer keeps a private copy.
 */
export function pluginLayoutKey(cwd: string): string | null {
  const bosConfigPath = findBosConfigPath(cwd);
  const relativeWorkspace = bosConfigPath
    ? path.relative(path.dirname(bosConfigPath), cwd)
    : undefined;
  const [workspaceGroup, layoutKey] = relativeWorkspace?.split(path.sep) ?? [];
  return workspaceGroup === "plugins" && layoutKey ? layoutKey : null;
}

/**
 * Synthesize the rsbuild config for a folder-form ui source (the plugin
 * build contract, not per-plugin config — mirrors the rspack generated
 * config). Returns the config file path, or null when the workspace has no
 * folder-form ui source.
 */
export function ensureGeneratedUiRsbuildConfig(cwd: string): string | null {
  if (!hasFolderFormUi(cwd)) return null;
  // The manifest's name derives ONLY from the plugins/<key> layout key
  // (ADR 0008 §2) — a non-derivable key fails the build loudly, never the
  // container-name fallback that mis-keyed manifests.
  const pluginId = pluginLayoutKey(cwd);
  if (!pluginId) {
    throw new Error(
      `[every-plugin] cannot derive the ui's composition key from ${cwd} — no authored config (bos.app.ts / bos.config.json) found above a plugins/<key> directory. The manifest name is the layout key; the container name is never a fallback.`,
    );
  }
  const outDir = path.join(cwd, GENERATED_CONFIG_DIR);
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, GENERATED_UI_CONFIG);
  const componentExpose = fs.existsSync(path.join(cwd, UI_DIR, UI_EXPORTS_ENTRY))
    ? UI_EXPORTS_ENTRY
    : null;
  const next = generatedUiConfig(pluginId, componentExpose);
  if (!fs.existsSync(outPath) || fs.readFileSync(outPath, "utf8") !== next) {
    fs.writeFileSync(outPath, next);
  }
  return outPath;
}

const CORE_UI_MARKERS = {
  routes: "src/routes",
  contract: "src/contract.ts",
};

/**
 * Workspace-form core ui: the workspace IS the ui (own package.json, route
 * tree) and is not plugin-shaped — the /api counterpart of the plugin
 * workspace form. The entry stub is NOT a marker: it is generated
 * (ADR 0023), so a fresh clone has no bootstrap stubs until the first
 * generation pass.
 */
export function hasCoreUiWorkspace(cwd: string = process.cwd()): boolean {
  if (
    fs.existsSync(path.join(cwd, "plugin.dev.ts")) &&
    !fs.existsSync(path.join(cwd, "bos.dev.ts"))
  ) {
    throw new Error(
      "plugin.dev.ts is retired — rename it to bos.dev.ts (or run `bos upgrade`, which renames it with a backup under .bos/sync-backup/)",
    );
  }
  return (
    fs.existsSync(path.join(cwd, CORE_UI_MARKERS.routes)) &&
    !fs.existsSync(path.join(cwd, CORE_UI_MARKERS.contract)) &&
    !fs.existsSync(path.join(cwd, "bos.dev.ts"))
  );
}

function generatedCoreUiConfig(): string {
  return `import { defineConfig } from "@rsbuild/core";
import { readAuthoredConfigInput } from "everything-dev/config";
import { createCoreUiRsbuildConfig } from "every-plugin/build/ui";

export default defineConfig(async () =>
  createCoreUiRsbuildConfig(await readAuthoredConfigInput()),
);
`;
}

/**
 * Synthesize the rsbuild config for a workspace-form core ui with no local
 * `rsbuild.config.ts` — the /api generated-config model. A local file is an
 * override and wins untouched. Returns the workspace-relative config path,
 * or null when the workspace is not a core ui (or has a local config).
 */
export function ensureGeneratedCoreUiRsbuildConfig(cwd: string = process.cwd()): string | null {
  if (!hasCoreUiWorkspace(cwd)) return null;
  if (fs.existsSync(path.join(cwd, "rsbuild.config.ts"))) return null;
  const outDir = path.join(cwd, GENERATED_CONFIG_DIR);
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, GENERATED_UI_CONFIG);
  fs.writeFileSync(outPath, generatedCoreUiConfig());
  console.log("[every-plugin] rsbuild.config.ts not found — using the core ui build factory.");
  return path.join(GENERATED_CONFIG_DIR, GENERATED_UI_CONFIG);
}
