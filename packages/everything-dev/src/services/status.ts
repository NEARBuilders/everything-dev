import { existsSync } from "node:fs";
import { join } from "node:path";
import { MISSING_CONFIG_MESSAGE, readAuthoredConfigInput } from "../config";
import type { StalenessFinding, StatusResult } from "../contract";
import { checkEnvironmentStaleness } from "../infra/staleness";
import { fetchJsonOrNull } from "../utils/http-client";
import { compareSemver } from "../utils/semver";
import { readInstalledFrameworkVersion, resolveFrameworkPackage } from "./framework-version";
import { fetchBosConfigFromFastKv } from "./registry/fastkv";
import { recommendableRelease } from "./release/recommendable";
import { readSnapshot } from "./scaffold/snapshot";
import { findWorkspaceRoot } from "./workspace/workspace";

const FRAMEWORK_PACKAGES = ["everything-dev", "every-plugin"];

const CATALOG_TOOL_PACKAGES = [
  "@rspack/core",
  "@rspack/cli",
  "@rsbuild/core",
  "@rsbuild/plugin-react",
  "@module-federation/enhanced",
  "@module-federation/node",
  "@module-federation/rsbuild-plugin",
  "@module-federation/runtime-core",
  "@module-federation/sdk",
  "@module-federation/dts-plugin",
] as const;

const PRERELEASE_PATTERN = /-[0-9A-Za-z.-]+$/;

/**
 * The dist-tag to compare an installed version against: prerelease installs
 * track the `rc` dist-tag (the changesets pre-mode train), stable installs
 * track `latest`. Falls back to `latest` when no `rc` tag is published.
 */
export function resolveUpdateDistTag(installed: string | undefined): "rc" | "latest" {
  return installed && PRERELEASE_PATTERN.test(installed) ? "rc" : "latest";
}

/** The version a given dist-tag currently points at, or null when absent. */
export function pickDistTagVersion(
  distTags: Record<string, string> | undefined,
  tag: "rc" | "latest",
): string | null {
  return distTags?.[tag] ?? null;
}

/**
 * Semver-ordered comparison of two version strings: -1 when `a` is older than
 * `b`, 1 when newer, 0 when equal. Unparseable versions compare as equal —
 * the update check must never fire on versions it cannot order (that is how
 * an install ahead of npm got flagged "outdated" with a downgrade arrow).
 */
export { compareSemver } from "../utils/semver";

async function fetchLatestNpmVersion(
  packageName: string,
  tag: "rc" | "latest",
): Promise<string | null> {
  if (tag === "latest") {
    return fetchJsonOrNull<{ version: string }>(
      `https://registry.npmjs.org/${packageName}/latest`,
      {
        headers: { Accept: "application/json" },
        retries: 0,
      },
    ).then((data) => data?.version ?? null);
  }
  const packument = await fetchJsonOrNull<{ "dist-tags"?: Record<string, string> }>(
    `https://registry.npmjs.org/${packageName}`,
    {
      headers: { Accept: "application/vnd.npm.install-v1+json" },
      retries: 0,
    },
  );
  return pickDistTagVersion(packument?.["dist-tags"], tag);
}

function readInstalledVersion(projectDir: string, packageName: string): string | undefined {
  return readInstalledFrameworkVersion(projectDir, packageName);
}

function checkEnvFile(projectDir: string): "found" | "missing" | "example-only" {
  if (existsSync(join(projectDir, ".env"))) return "found";
  if (existsSync(join(projectDir, ".env.example"))) return "example-only";
  return "missing";
}

async function checkParentReachable(
  extendsRef: string | undefined,
): Promise<{ reachable: boolean; detail?: string } | undefined> {
  if (!extendsRef?.startsWith("bos://")) return undefined;
  try {
    await fetchBosConfigFromFastKv(extendsRef);
    return { reachable: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return /^No config found for/.test(message)
      ? { reachable: false, detail: "parent has no published config" }
      : { reachable: false, detail: message };
  }
}

export async function getStatus(projectDir: string): Promise<StatusResult> {
  const authored = await readAuthoredConfigInput(projectDir);
  if (!authored) {
    return {
      status: "error",
      error: `${MISSING_CONFIG_MESSAGE} in current directory`,
      packages: [],
      envFile: "missing",
    };
  }

  const config = authored as Record<string, unknown>;

  const packageNames = [...FRAMEWORK_PACKAGES];
  for (const name of CATALOG_TOOL_PACKAGES) {
    if (readInstalledVersion(projectDir, name)) {
      packageNames.push(name);
    }
  }

  const packages = await Promise.all(
    packageNames.map(async (name) => {
      const resolved = resolveFrameworkPackage(projectDir, name);
      const tag = FRAMEWORK_PACKAGES.includes(name)
        ? resolveUpdateDistTag(resolved.installedVersion)
        : "latest";
      const latest = await fetchLatestNpmVersion(name, tag);
      return {
        name,
        installed: resolved.installedVersion,
        latest: latest ?? undefined,
        isLinked: resolved.isLinked,
        specifier: resolved.specifier,
      };
    }),
  );

  const snapshot = await readSnapshot(projectDir);

  const behindFramework = packages.filter(
    (p) =>
      FRAMEWORK_PACKAGES.includes(p.name) &&
      !p.isLinked &&
      p.installed !== undefined &&
      p.latest !== undefined &&
      compareSemver(p.installed, p.latest) < 0,
  );
  const lead = behindFramework[0];
  let updateTarget: string | null | undefined;
  let blockedUpdate: string | undefined;
  if (lead?.latest) {
    const target = lead.latest;
    const outcome = await recommendableRelease(projectDir, target);
    if (outcome.recommendable) {
      updateTarget = target;
    } else {
      updateTarget = null;
      blockedUpdate =
        outcome.reason === "record-absent"
          ? `${target} is published to npm but its release record never published — not a valid upgrade target yet; stay pinned`
          : `${target} could not be verified against the release records (${outcome.detail ?? "registry read failed"}) — upgrade advice withheld until it verifies; stay pinned`;
    }
  }

  const extendsRef = config.extends as string | undefined;
  const parent = await checkParentReachable(extendsRef);

  let staleness: StalenessFinding[] | undefined;
  try {
    const stalenessRoot = findWorkspaceRoot(projectDir)?.dir ?? projectDir;
    staleness = (await checkEnvironmentStaleness(stalenessRoot)).findings;
  } catch {
    staleness = undefined;
  }

  return {
    status: "ok",
    extends: extendsRef,
    account: config.account as string | undefined,
    domain: config.domain as string | undefined,
    packages,
    staleness,
    lastSync: snapshot?.timestamp,
    envFile: checkEnvFile(projectDir),
    parentReachable: parent?.reachable,
    ...(parent?.reachable === false && parent.detail ? { parentUnreachable: parent.detail } : {}),
    ...(updateTarget !== undefined ? { updateTarget } : {}),
    ...(blockedUpdate !== undefined ? { blockedUpdate } : {}),
  };
}
