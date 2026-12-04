/**
 * The core ui's generated bootstrap stubs — the mechanical files an app must
 * never author or edit (ADR 0023): the web MF entry, the `./Hydrate`
 * bootstrap, the SSR router module, the `./compose` expose, and the ambient
 * globals. `generateCodeArtifacts` emits them whenever the core-ui workspace
 * exists on disk — independent of the resolved environment (#1336) —
 * regenerated from the installed package version, gitignored (`*.gen.*`).
 *
 * The generated hydrate/SSR stubs wire the app's AUTHORED seams into the
 * framework machinery: the router policy factory (`src/router.tsx`) and the
 * app override exports from `src/app.ts` (`apiConnectionError`, `appLocale`).
 * The seam files are scaffolded once by `bos init` and owned by the app; the
 * stubs themselves carry zero app-specific content.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const CORE_UI_STUBS: Record<string, string> = {
  "src/entry.gen.ts": `// GENERATED FILE — do not edit. Regenerated from the installed framework version
// by \`bos dev\` / \`bos build\` / \`bos typecheck\` (gitignored).
import "./styles.css";
import { runEntry } from "everything-dev/ui/entry";

runEntry(() => import("./hydrate.gen"));
`,
  "src/hydrate.gen.tsx": `// GENERATED FILE — do not edit. Regenerated from the installed framework version
// by \`bos dev\` / \`bos build\` / \`bos typecheck\` (gitignored).
import "./styles.css";
import { hydrate as coreHydrate } from "everything-dev/ui/hydrate";
import { apiConnectionError } from "./app";
import { createQueryClient, createRouter } from "./router";

export function hydrate() {
  return coreHydrate({
    routeConfig: () => import("./routeConfig.gen"),
    manifest: () => import("./manifest.gen.json"),
    createRouter,
    createQueryClient,
    apiConnectionError,
  });
}

export default hydrate;
`,
  "src/router.server.gen.tsx": `// GENERATED FILE — do not edit. Regenerated from the installed framework version
// by \`bos dev\` / \`bos build\` / \`bos typecheck\` (gitignored).
import { createServerRouterModule } from "everything-dev/ui/router-server";
import { appLocale } from "./app";
import { createQueryClient, createRouter } from "./router";
import { routeTree } from "./routeTree.gen";

const routerModule = createServerRouterModule({
  defaultRouteTree: routeTree,
  createRouter,
  createQueryClient,
  locale: appLocale,
});

export default routerModule;
`,
  "src/compose.gen.ts": `// GENERATED FILE — do not edit. Regenerated from the installed framework version
// by \`bos dev\` / \`bos build\` / \`bos typecheck\` (gitignored).
export type {
  ConstructedTree,
  ConstructInput,
  ConstructPluginRef,
  NavManifest,
  PluginManifest,
  ResolvedPlugin,
  RouteConfigModule,
  RouteOptionsBundle,
} from "everything-dev/ui/manifest";
export { CORE_UI_PLUGIN_KEY, ComposePayloadSchema } from "everything-dev/ui/manifest";
export { constructTree } from "everything-dev/ui/compose";
`,
  "src/globals.gen.ts": `// GENERATED FILE — do not edit. Regenerated from the installed framework version
// by \`bos dev\` / \`bos build\` / \`bos typecheck\` (gitignored).
/// <reference types="@rsbuild/core/types" />
`,
};

/**
 * Emits the stub set into the ui source root. Returns the stub paths whose
 * content actually changed (empty when everything is already current) — the
 * same-content suppression keeps dev watchers from regen loops.
 */
export function emitCoreUiStubs(uiRoot: string): string[] {
  const written: string[] = [];
  for (const [relPath, content] of Object.entries(CORE_UI_STUBS)) {
    const fullPath = join(uiRoot, relPath);
    if (existsSync(fullPath) && readFileSync(fullPath, "utf-8") === content) continue;
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content);
    written.push(relPath);
  }
  return written;
}
