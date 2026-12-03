import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { run } from "../../utils/run";
import { generateCodeArtifacts } from "../codegen/artifacts";
import { openResolution } from "../resolution/session";
import { syncResolvedSharedDeps } from "./shared-deps";
import { findWorkspaceRoot } from "./workspace";

export interface InstallDriftEntry {
  surface: "authored-config" | "workspace-catalog";
  detail: string;
}

export interface InstallWorkspaceResult {
  deps: "rendered" | "clean";
  drift: InstallDriftEntry[];
  pnpmVersion?: string | null;
  prepare?: "ran" | "skipped";
  types?: "ok" | "failed";
  typesError?: string;
}

const TRACKED_PACKAGE_SURFACES = ["pnpm-workspace.yaml", "package.json"] as const;

const snapshotPackageSurfaces = (workspaceRoot: string): Map<string, string> => {
  const snapshot = new Map<string, string>();
  for (const name of TRACKED_PACKAGE_SURFACES) {
    const path = join(workspaceRoot, name);
    if (existsSync(path)) snapshot.set(path, readFileSync(path, "utf8"));
  }
  return snapshot;
};

const restorePackageSurfaces = (snapshot: Map<string, string>): void => {
  for (const [path, bytes] of snapshot) {
    if (existsSync(path) && readFileSync(path, "utf8") !== bytes) writeFileSync(path, bytes);
  }
};

export async function installWorkspace(opts: {
  configDir: string;
  mode: "full" | "check";
}): Promise<InstallWorkspaceResult> {
  const workspaceRoot = findWorkspaceRoot(opts.configDir)?.dir ?? opts.configDir;
  const snapshot = opts.mode === "check" ? snapshotPackageSurfaces(workspaceRoot) : null;

  const sync = await syncResolvedSharedDeps({ configDir: opts.configDir, hostMode: "local" });

  const drift: InstallDriftEntry[] = [];
  if (sync.bosConfigChanged) {
    drift.push({
      surface: "authored-config",
      detail: "shared dep versions re-stamped from the workspace catalog",
    });
  }
  if (sync.catalogChanged) {
    drift.push({
      surface: "workspace-catalog",
      detail: "catalog versions updated by the dependency render",
    });
  }
  const deps: "rendered" | "clean" = drift.length > 0 ? "rendered" : "clean";

  if (opts.mode === "check") {
    if (snapshot) restorePackageSurfaces(snapshot);
    return { deps, drift };
  }

  await run("pnpm", ["install"], { cwd: workspaceRoot });
  const version = await run("pnpm", ["--version"], { cwd: workspaceRoot, capture: true });

  let prepare: "ran" | "skipped" = "skipped";
  const pkgPath = join(workspaceRoot, "package.json");
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      scripts?: Record<string, string>;
    };
    if (pkg.scripts?.prepare) {
      await run("pnpm", ["run", "prepare"], { cwd: workspaceRoot });
      prepare = "ran";
    }
  }

  let types: "ok" | "failed" = "ok";
  let typesError: string | undefined;
  try {
    const env = process.env.NODE_ENV === "production" ? "production" : "development";
    const refreshed = await openResolution({ cwd: opts.configDir, env });
    if (!refreshed?.config || !refreshed.runtime) {
      throw new Error("Failed to load the authored config");
    }
    await generateCodeArtifacts(opts.configDir, refreshed.config, {
      env,
      extendsChain: [...refreshed.chain],
      runtimeConfig: refreshed.runtime,
      forceRouteTree: true,
      runtimeMapStrict: true,
    });
  } catch (error) {
    types = "failed";
    typesError = error instanceof Error ? error.message : "Unknown error";
  }

  return {
    deps,
    drift,
    pnpmVersion: version?.stdout.trim() || null,
    prepare,
    types,
    ...(typesError ? { typesError } : {}),
  };
}
