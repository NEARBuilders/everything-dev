import { readFileSync } from "node:fs";
import path from "node:path";
import {
  firstUiSingletonSkew,
  resolvedUiSharedVersions,
} from "every-plugin/shared-deps-spec";
import type { RuntimeConfig } from "../../types";

export interface DevUiCoherenceOptions {
  /** the local-side version resolver — the same resolution the ui build
   * performs; overridable in tests */
  resolveVersions?: (workspaceRoot: string) => Record<string, string>;
}

const uiPackageName = (uiLocalPath: string, fallback: string): string => {
  try {
    const pkg = JSON.parse(readFileSync(path.join(uiLocalPath, "package.json"), "utf8")) as {
      name?: string;
    };
    if (pkg.name) return pkg.name;
  } catch {}
  return fallback;
};

/**
 * The serving core ui's singleton set: a pinned remote's version manifest
 * record, or — for a local core ui — the resolution its own build embeds.
 * An unpinned remote core ui exposes no record; nothing can be compared
 * there (no npm lookups to synthesize one).
 */
const servingUiSingletonVersions = (
  ui: RuntimeConfig["ui"],
  resolveVersions: (workspaceRoot: string) => Record<string, string>,
): Record<string, string> | null => {
  if (ui.sharedVersions) return ui.sharedVersions;
  if (ui.source === "local" && ui.localPath) return resolveVersions(ui.localPath);
  return null;
};

/**
 * The dev-plane singleton coherence check (#1346): every local plugin ui
 * workspace's resolved singleton set against the serving core ui's set.
 * A mismatch is the two-copies-of-React shape — the page crashes in the
 * browser while the session stays green — so the boot refuses to spawn
 * instead. Returns human-readable failures; empty means coherent.
 */
export const devUiCoherenceFailures = (
  runtimeConfig: RuntimeConfig,
  options: DevUiCoherenceOptions = {},
): string[] => {
  const resolveVersions = options.resolveVersions ?? resolvedUiSharedVersions;
  let serving: Record<string, string> | null;
  try {
    serving = servingUiSingletonVersions(runtimeConfig.ui, resolveVersions);
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
    return [`the core ui cannot resolve its shared singletons (its build would fail too): ${message}`];
  }
  if (!serving) return [];
  const failures: string[] = [];
  for (const [id, plugin] of Object.entries(runtimeConfig.plugins ?? {})) {
    const ui = plugin?.ui;
    if (ui?.source !== "local" || !ui.localPath) continue;
    let local: Record<string, string>;
    try {
      local = resolveVersions(ui.localPath);
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
      failures.push(
        `plugin ui "${id}" cannot resolve its shared singletons (its build would fail too): ${message}`,
      );
      continue;
    }
    const skew = firstUiSingletonSkew(serving, local);
    if (!skew) continue;
    const filter = uiPackageName(ui.localPath, id);
    failures.push(
      `plugin ui "${id}" resolves ${skew.name} ${skew.localVersion} but the serving core ui embeds ` +
        `${skew.name} ${skew.servingVersion} — two copies of ${skew.name} crash the page at runtime. ` +
        `Fix: align the plugin's ${skew.name} version with the catalog: ` +
        `pnpm --filter ${filter} add ${skew.name}@${skew.servingVersion}`,
    );
  }
  return failures;
};
