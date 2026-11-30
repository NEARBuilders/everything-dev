#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readWorkspaceCatalog } from "../packages/everything-dev/src/services/workspace/catalog";
import { catalogMirrorPath, renderCatalogMirror } from "./lib/catalog-mirror";

const rootDir = join(import.meta.dirname, "..");

const mirrorPath = catalogMirrorPath(rootDir);
let actual: string;
try {
  actual = readFileSync(mirrorPath, "utf-8");
} catch {
  console.error(`Catalog mirror missing: ${mirrorPath}`);
  console.error("Regenerate it: pnpm run sync-catalog");
  process.exit(1);
}

const expected = renderCatalogMirror(readWorkspaceCatalog(rootDir));
if (actual !== expected) {
  console.error(
    "Catalog mirror (v2-catalog.ts) drifted from the parent pnpm-workspace.yaml catalog.",
  );
  console.error("The v1→v2 migration would write outdated pins into migrated children.");
  console.error("Regenerate it: pnpm run sync-catalog");
  process.exit(1);
}

console.log("Catalog mirror is fresh.");
