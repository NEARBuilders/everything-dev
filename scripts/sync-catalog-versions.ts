#!/usr/bin/env node

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  readWorkspaceCatalog,
  writeWorkspaceCatalog,
} from "../packages/everything-dev/src/services/workspace/catalog";
import { catalogMirrorPath, renderCatalogMirror } from "./lib/catalog-mirror";

const FRAMEWORK_PACKAGES = ["everything-dev", "every-plugin", "better-near-auth"];

const rootDir = join(import.meta.dirname, "..");

const catalog = readWorkspaceCatalog(rootDir);
if (Object.keys(catalog).length === 0) {
  console.error("No catalog found in pnpm-workspace.yaml");
  process.exit(1);
}

const emitCatalogMirror = (rows: Record<string, string>) => {
  const content = renderCatalogMirror(rows);
  const mirrorPath = catalogMirrorPath(rootDir);
  writeFileSync(mirrorPath, content);
  const written = readFileSync(mirrorPath, "utf-8");
  if (written !== content) {
    throw new Error(
      "v2-catalog.ts self-check failed: re-read content diverged from written content",
    );
  }
  console.log(`Catalog mirror emitted: ${Object.keys(rows).length} rows.`);
};

let changed = false;

for (const packageName of FRAMEWORK_PACKAGES) {
  const pkgJsonPath = join(rootDir, "packages", packageName, "package.json");
  let pkgVersion: string | undefined;
  try {
    const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf-8")) as { version?: string };
    pkgVersion = pkg.version;
  } catch {
    console.warn(`Could not read ${pkgJsonPath}, skipping ${packageName}`);
    continue;
  }

  if (!pkgVersion) {
    console.warn(`No version field in ${pkgJsonPath}, skipping ${packageName}`);
    continue;
  }

  const newValue = `^${pkgVersion}`;
  if (catalog[packageName] !== newValue) {
    console.log(`${packageName}: ${catalog[packageName]} → ${newValue}`);
    catalog[packageName] = newValue;
    changed = true;
  }
}

if (changed) {
  writeWorkspaceCatalog(rootDir, catalog);
  console.log("Catalog versions synced.");
} else {
  console.log("Catalog versions already up to date.");
}

const mirror = readWorkspaceCatalog(rootDir);
emitCatalogMirror(mirror);
