import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { defineConfig } from "tsdown";

const SHEBANG = "#!/usr/bin/env node\n";

// The dts emit of src/ui/auth.ts resolves the client-plugin chain through
// better-near-auth's built dist. When those types are missing (stale or
// unbuilt dependency), rolldown-plugin-dts silently collapses the whole
// chain to `any` — shipped verbatim to npm. Guard both ends: the dep types
// must resolve before the build, and the emitted client factory must not
// be `any` after it.
const require = createRequire(import.meta.url);

function declaredTypesPath(packageDir: string, subpath: string): string | null {
  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf-8")) as {
    exports?: Record<string, unknown>;
  };
  const entry = manifest.exports?.[subpath];
  if (!entry || typeof entry !== "object") return null;
  const types = (entry as Record<string, unknown>).types;
  if (typeof types !== "string") return null;
  const distTypes = join(packageDir, types);
  return distTypes.startsWith(join(packageDir, "src")) ? null : distTypes;
}

function workspacePackageDir(name: string): string {
  try {
    return join(require.resolve(`${name}/package.json`), "..");
  } catch {
    return join(import.meta.dirname, "..", name);
  }
}

function assertWorkspaceDtsDependencies() {
  const packages: Record<string, readonly string[]> = {
    "every-plugin": ["."],
    "better-near-auth": [".", "./client"],
  };
  for (const [name, subpaths] of Object.entries(packages)) {
    const packageDir = workspacePackageDir(name);
    for (const subpath of subpaths) {
      const typesPath = declaredTypesPath(packageDir, subpath);
      if (!typesPath || !existsSync(typesPath)) {
        throw new Error(
          `dts prerequisite missing: ${name}${subpath === "." ? "" : subpath} has no built ` +
            `dist types (${typesPath ?? "no non-src types entry"}). Run pnpm --filter ${name} build.`,
        );
      }
    }
  }
}
assertWorkspaceDtsDependencies();

/**
 * Every exports subpath advertising dist types must resolve to a file this
 * build emits. Chunk emission (an entry importing the source) produces JS
 * without declarations, so a source missing from the entry list ships a types
 * path that does not exist and every consumer's tsc fails with TS7016 (#839).
 */
// The dts emit is per-entry across parallel rolldown-plugin-dts workers; on
// fresh CI checkouts the ui/auth emit has (rarely, non-deterministically)
// raced the dependency-types resolution and collapsed the plugin chain to
// `any` (2026-11-09: red on the first GH attempt, green on rerun with zero
// source delta). The guard is therefore self-healing: one declarations-only
// re-emit — serial, no JS bundle — before failing. The build only goes red
// on persistent collapse, which is a real regression worth a human.
async function assertAuthClientDtsTypes(): Promise<void> {
  const authDtsPath = join("dist", "ui", "auth.d.mts");
  const collapsed = async (): Promise<boolean> =>
    /declare function createAuthClient\(.*\): any;/.test(
      await readFile(authDtsPath, "utf-8").catch(() => ""),
    );
  if (!(await collapsed())) return;
  if (process.env.BOS_TS_DOWN_DTS_REEMIT) {
    throw new Error(
      "dist/ui/auth.d.mts emitted createAuthClient(): any after re-emit — the better-auth " +
        "plugin-chain inference collapsed persistently. Check that better-near-auth's dist " +
        "types are built and fresh.",
    );
  }
  console.warn("[tsdown] ui/auth dts collapsed to any — re-emitting declarations");
  process.env.BOS_TS_DOWN_DTS_REEMIT = "1";
  execSync("pnpm exec tsdown --dts", { stdio: "inherit", cwd: import.meta.dirname });
  if (await collapsed()) {
    throw new Error(
      "dist/ui/auth.d.mts emitted createAuthClient(): any after re-emit — the better-auth " +
        "plugin-chain inference collapsed persistently. Check that better-near-auth's dist " +
        "types are built and fresh.",
    );
  }
}

function assertExportsDistTypesExist() {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf-8")) as {
    exports?: Record<string, unknown>;
  };
  const missing: string[] = [];
  for (const [subpath, entry] of Object.entries(manifest.exports ?? {})) {
    if (typeof entry !== "object" || entry === null) continue;
    const types = (entry as Record<string, unknown>).types;
    if (typeof types !== "string") continue;
    if (types.startsWith("./src/") || types.startsWith("src/")) continue;
    if (!existsSync(join(import.meta.dirname, types))) missing.push(`${subpath} → ${types}`);
  }
  if (missing.length > 0) {
    throw new Error(
      `exports map points at missing dist types — add the sources to the tsdown entry list:\n  ${missing.join("\n  ")}`,
    );
  }
}

export default defineConfig({
  entry: [
    "src/types.ts",
    "src/descriptor/index.ts",
    "src/config.ts",
    "src/ui/remote.tsx",
    "src/ui/ssr-registry.ts",
    "src/services/resolution/session.ts",
    "src/services/registry/index.ts",
    "src/services/registry/dag.ts",
    "src/services/registry/bundle-cache.ts",
    "src/services/resolution/resolver.ts",
    "src/services/registry/digest.ts",
    "src/services/deploy/rollback.ts",
    "src/services/auth/near-signer.ts",
    "src/services/auth/custody-signer.ts",
    "src/services/deploy/version-manifest.ts",
    "src/services/version/status.ts",
    "src/services/registry/fastkv.ts",
    "src/services/snapshot/schema.ts",
    "src/contract.meta.ts",
    "src/services/dev/logs.ts",
    "src/services/dev/adopt.ts",
    "src/db/index.ts",
    "src/services/federation/service.ts",
    "src/services/deploy/integrity.ts",
    "src/services/verify/index.ts",
    "src/plugin.ts",
    "src/cli.ts",
    "src/cli/init.ts",
    "src/ui/types.ts",
    "src/ui/runtime.ts",
    "src/ui/head.ts",
    "src/ui/host-surface.tsx",
    "src/ui/inspect.tsx",
    "src/ui/i18n.tsx",
    "src/ui/metadata.ts",
    "src/ui/router.ts",
    "src/ui/api.ts",
    "src/ui/auth.ts",
    "src/ui/version-check.ts",
    "src/api/auth-middleware.ts",
    "src/ui/tenant.ts",
    "src/ui/entry.ts",
    "src/ui/hydrate.tsx",
    "src/ui/router-client.tsx",
    "src/ui/router-server.tsx",
    "src/ui/router-defaults.tsx",
    "src/ui/router-error.tsx",
    "src/ui/manifest/index.ts",
    "src/ui/compose.ts",
    "src/ui/composition-events.ts",
    "src/ui/manifest-generator.ts",
    "src/services/hosting/adapter.ts",
    "src/services/hosting/docker.ts",
    "src/services/hosting/fly.ts",
    "src/services/hosting/secrets.ts",
  ],
  format: ["cjs", "esm"],
  dts: { tsconfig: "./tsconfig.dts.json" },
  clean: true,
  outDir: "dist",
  treeshake: true,
  sourcemap: true,
  minify: false,
  unbundle: true,
  deps: {
    onlyBundle: false,
    alwaysBundle: [
      // The upload app ships src-only exports; bundling its client keeps the
      // published dist free of a runtime edge into raw .ts sources under
      // node_modules (node cannot type-strip those).
      /^@everything-dev\/upload-app(\/.*)?$/,
    ],
    neverBundle: [
      "effect",
      "zod",
      /^@module-federation\/.*/,
      /^@orpc\/.*/,
      /^@standard-schema\/.*/,
      /^@effect\/.*/,
      /^@rsbuild\/.*/,
      /^@tanstack\/.*/,
      // MF shared singletons — the ui-surface dist must import them
      // externally; bundling them drags CJS-interop helpers into client code.
      "react",
      "react-dom",
      "react/jsx-runtime",
      "react-dom/client",
      "@lingui/core",
      "@lingui/react",
      "chalk",
      "every-plugin",
      "tar",
      "glob",
      "@clack/prompts",
      "execa",
      "defu",
      "openapi-types",
      "pg",
      "@electric-sql/pglite",
      /^drizzle-orm(\/.*)?$/,
    ],
  },
  async onSuccess() {
    assertExportsDistTypesExist();
    await assertAuthClientDtsTypes();
    for (const file of ["cli.mjs", "cli.cjs"]) {
      const filepath = join("dist", file);
      try {
        const content = await readFile(filepath, "utf8");
        if (!content.startsWith("#!")) {
          await writeFile(filepath, SHEBANG + content);
        }
        await chmod(filepath, 0o755);
      } catch (err) {
        console.warn(`[tsdown] Failed to set shebang/permissions on ${file}: ${String(err)}`);
      }
    }
  },
});
