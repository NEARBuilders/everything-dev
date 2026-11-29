#!/usr/bin/env node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readFrameworkVersion } from "../packages/everything-dev/src/services/deploy/image";
import {
  computeOwedWork,
  type OwedWork,
  type PointerRead,
} from "../packages/everything-dev/src/services/deploy/owed";
import { ManifestTagSchema } from "../packages/everything-dev/src/services/platform/manifest-schema";
import { readManifestTag } from "../packages/everything-dev/src/services/registry/pointer";
import {
  DEFAULT_PARENT_ACCOUNT,
  DEFAULT_PARENT_GATEWAY,
} from "../packages/everything-dev/src/services/scaffold/init-flow";

const NPM_REGISTRY = "https://registry.npmjs.org";

export interface PublishablePackage {
  name: string;
  version: string;
}

export function publishablePackages(rootDir: string): PublishablePackage[] {
  const packagesDir = join(rootDir, "packages");
  const found: PublishablePackage[] = [];
  let entries: string[];
  try {
    entries = readdirSync(packagesDir);
  } catch {
    return found;
  }
  for (const entry of entries) {
    const pkgPath = join(packagesDir, entry, "package.json");
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
        name?: unknown;
        version?: unknown;
        private?: unknown;
      };
      if (pkg.private === true) continue;
      if (typeof pkg.name !== "string" || typeof pkg.version !== "string") continue;
      found.push({ name: pkg.name, version: pkg.version });
    } catch {}
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

export async function probeNpmPublished(
  pkg: PublishablePackage,
  fetchImpl: typeof fetch,
): Promise<boolean | null> {
  try {
    const response = await fetchImpl(
      `${NPM_REGISTRY}/${pkg.name}/${pkg.version}?cachebust=${Date.now()}`,
      { headers: { accept: "application/json" } },
    );
    if (response.status === 404) return false;
    if (!response.ok) return null;
    return true;
  } catch {
    return null;
  }
}

export interface GatheredOwedWork {
  owed: OwedWork;
  localVersion?: string;
  pointerRead: PointerRead;
}

export interface GatherOwedWorkInput {
  configDir: string;
  account?: string;
  gateway?: string;
  registry?: string;
  fetchImpl?: typeof fetch;
}

export async function gatherOwedWork(input: GatherOwedWorkInput): Promise<GatheredOwedWork> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const localVersion = readFrameworkVersion(input.configDir);
  const packages = publishablePackages(input.configDir);
  const unpublished: PublishablePackage[] = [];
  for (const pkg of packages) {
    const published = await probeNpmPublished(pkg, fetchImpl);
    if (published === false) unpublished.push(pkg);
    else if (published === null) {
      console.warn(`  npm read failed for ${pkg.name}@${pkg.version} — treated as not owed`);
    }
  }
  const account = input.account ?? DEFAULT_PARENT_ACCOUNT;
  const gateway = input.gateway ?? DEFAULT_PARENT_GATEWAY;
  let pointerRead: PointerRead;
  try {
    const tag = await readManifestTag<unknown>(account, gateway, input.registry);
    pointerRead = tag
      ? { state: "present", frameworkVersion: ManifestTagSchema.parse(tag).version }
      : { state: "absent" };
  } catch (error) {
    throw new Error(
      `could not read the published platform release pointer (apps/${account}/${gateway}/manifest.json) — ` +
        `the release leg must never be guessed (#573 deleted the unknown-state skip path): ` +
        `${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const owed = computeOwedWork({
    pointer: pointerRead,
    ...(localVersion !== undefined ? { localFrameworkVersion: localVersion } : {}),
    unpublished,
  });
  return { owed, ...(localVersion !== undefined ? { localVersion } : {}), pointerRead };
}

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const rootDir = join(import.meta.dirname, "..");
  const gathered = await gatherOwedWork({
    configDir: rootDir,
    ...(arg("--account") !== undefined ? { account: arg("--account") } : {}),
    ...(arg("--gateway") !== undefined ? { gateway: arg("--gateway") } : {}),
  });
  const { owed } = gathered;
  console.log(
    [
      `release=${owed.release}`,
      `npm_owed=${owed.npmOwed}`,
      `manifest_owed=${owed.manifestOwed}`,
      `local_version=${gathered.localVersion ?? ""}`,
      `pointer_version=${owed.detail.pointerFrameworkVersion ?? ""}`,
    ].join("\n"),
  );
  console.error(
    [
      "Owed-work evidence (stdout lines feed $GITHUB_OUTPUT):",
      ...owed.detail.unpublished.map((pkg) => `  not on npm: ${pkg.name}@${pkg.version}`),
      `  local framework version: ${gathered.localVersion ?? "unknown"}`,
      `  pointer framework version: ${owed.detail.pointerFrameworkVersion ?? "unset"}`,
      `  release leg: ${owed.release} (npmOwed=${owed.npmOwed}, manifestOwed=${owed.manifestOwed})`,
    ].join("\n"),
  );
}

const isMain =
  process.argv[1] !== undefined &&
  (await import("node:url")).pathToFileURL(process.argv[1]).href === import.meta.url;

if (isMain) {
  main().catch((error) => {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
