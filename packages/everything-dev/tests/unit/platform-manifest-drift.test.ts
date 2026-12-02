import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BosBuilder } from "../../src/handlers/shared";
import {
  checkPlatformCompat,
  ManifestSchema,
  ManifestService,
  type PlatformCompatViolation,
  type ResolvedPlatformManifest,
} from "../../src/services/platform/manifest";
import type { Manifest } from "../../src/services/platform/manifest-schema";

const { registerUpgrade } = await import("../../src/handlers/upgrade");

let dir: string;
let originalCwd: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "platform-drift-"));
  originalCwd = process.cwd();
  process.chdir(dir);
  writeFileSync(
    join(dir, "bos.app.ts"),
    `export default ${JSON.stringify({
      name: "drift-child",
      account: "child.near",
      extends: "bos://dev.everything.near/everything.dev",
      release: "2.0.0-rc.16",
    })};\n`,
  );
});

afterEach(() => {
  process.chdir(originalCwd);
  rmSync(dir, { recursive: true, force: true });
});

const PUBLISHED = ManifestSchema.parse({
  schemaVersion: 1,
  kind: "everything-dev/platform-manifest",
  frameworkVersion: "2.0.0-rc.18",
  everyPluginVersion: "3.0.0-rc.10",
  image: { ref: "ghcr.io/everything-project/everything-dev", tags: ["v2.0.0-rc.18"] },
  catalog: {},
  sharedDeps: {},
  templateInventory: [],
  compat: { minChild: "2.0.0-rc.16" },
});

const WINDOWED = ManifestSchema.parse({
  ...PUBLISHED,
  sharedDeps: {
    react: {
      version: "19.3.0",
      requiredVersion: false,
      singleton: true,
      strictVersion: false,
      eager: false,
      shareScope: "default",
      compat: { minChild: "19.3.0" },
    },
  },
});

function resolved(
  source: { account: string; gateway: string },
  manifest: Manifest = PUBLISHED,
): ResolvedPlatformManifest {
  return { manifest, source, fromCache: false, provenance: "record" };
}

function serviceWith(
  resolve: (opts: {
    configDir: string;
    localConfig: Record<string, unknown>;
  }) => Promise<ResolvedPlatformManifest | null>,
  check: typeof checkPlatformCompat = () => [],
): Layer.Layer<ManifestService> {
  return Layer.succeed(
    ManifestService,
    ManifestService.of({
      resolvePlatformManifest: resolve,
      composePlatformManifest: () => {
        throw new Error("not exercised by this test");
      },
      checkPlatformCompat: check,
      readInImagePlatformManifest: () => null,
    }),
  );
}

function effectHandlerFor(
  layer: Layer.Layer<ManifestService>,
): (
  fn: (opts: unknown, input: unknown) => Generator,
) => (opts: unknown, input: unknown) => Promise<unknown> {
  return (fn) => (opts, input) =>
    // eslint-disable-next-line effecttsgo/any-unknown-in-error-context -- test harness mirrors @orpc middlewareGen interop
    Effect.runPromise(Effect.gen(() => fn(opts, input)).pipe(Effect.provide(layer)));
}

function builderWith(layer: Layer.Layer<ManifestService>): BosBuilder {
  const effectHandler = effectHandlerFor(layer);
  return {
    upgrade: { effect: effectHandler },
    typesGen: { effect: effectHandler },
    typecheck: { effect: effectHandler },
    mfCheck: { effect: effectHandler },
    manifest: { effect: effectHandler },
  } as unknown as BosBuilder;
}

function manifestEffect(
  layer: Layer.Layer<ManifestService>,
  input: { check: boolean } = { check: false },
): Promise<unknown> {
  const router = registerUpgrade(builderWith(layer)) as unknown as {
    manifest: (opts: unknown, input: unknown) => Promise<unknown>;
  };
  return router.manifest({ context: {} }, input);
}

function mfCheckEffect(layer: Layer.Layer<ManifestService>): Promise<unknown> {
  const router = registerUpgrade(builderWith(layer)) as unknown as {
    mfCheck: (opts: unknown, input: unknown) => Promise<unknown>;
  };
  return router.mfCheck({ context: {} }, { timeoutMs: 5_000 });
}

describe("manifest handler — release drift (issue #546)", () => {
  it("reports the published parent platform against the stale pin instead of a cryptic pin-not-found error", async () => {
    const resolve = vi.fn(async (opts: { localConfig: Record<string, unknown> }) => {
      if (typeof opts.localConfig.release === "string") {
        throw new Error(
          "platform pin 2.0.0-rc.16 not found in the extends chain (bos://dev.everything.near/everything.dev) — publish the release or clear the pin",
        );
      }
      return resolved({
        account: "dev.everything.near",
        gateway: "everything.dev",
      });
    });
    const result = (await manifestEffect(serviceWith(resolve))) as {
      status: string;
      version: string | null;
      drift?: { pinned: string; published: string };
      error?: string;
    };

    expect(resolve).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("fail");
    expect(result.version).toBe("2.0.0-rc.18");
    expect(result.drift).toEqual({ pinned: "2.0.0-rc.16", published: "2.0.0-rc.18" });
    expect(result.error).toContain("parent release is 2.0.0-rc.18");
    expect(result.error).toContain("you target 2.0.0-rc.16");
    expect(result.error).toContain("bos upgrade");
  });

  it("resolves normally when the pin still matches the chain", async () => {
    const resolve = vi.fn(async () =>
      resolved({ account: "dev.everything.near", gateway: "everything.dev" }),
    );
    const result = (await manifestEffect(serviceWith(resolve))) as {
      status: string;
      version: string | null;
      drift?: unknown;
    };

    expect(resolve).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("ok");
    expect(result.version).toBe("2.0.0-rc.18");
    expect(result.drift).toBeUndefined();
  });
});

describe("bos mf check — the release compat gate with per-dep windows (plan 079 phase 2)", () => {
  it("a child below a dep's compat window fails with the window-naming message", async () => {
    writeFileSync(
      join(dir, "pnpm-workspace.yaml"),
      ["packages:", "  - packages/*", "catalog:", '  react: "19.2.4"', ""].join("\n"),
    );
    const resolve = vi.fn(async () =>
      resolved({ account: "dev.everything.near", gateway: "everything.dev" }, WINDOWED),
    );
    const result = (await mfCheckEffect(serviceWith(resolve, checkPlatformCompat))) as {
      status: string;
      manifest?: { ok: boolean; violations: PlatformCompatViolation[] };
    };

    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve.mock.calls[0]?.[0]).toMatchObject({ platformVersion: undefined });
    expect(result.status).toBe("fail");
    expect(result.manifest?.ok).toBe(false);
    expect(result.manifest?.violations).toHaveLength(1);
    expect(result.manifest?.violations[0]).toMatchObject({ kind: "shared-dep", name: "react" });
    expect(result.manifest?.violations[0]?.message).toContain("below the release's compat window");
    expect(result.manifest?.violations[0]?.message).toContain("floor 19.3.0");
  });

  it("a manifest without windows keeps the gate green for a matching child", async () => {
    writeFileSync(
      join(dir, "pnpm-workspace.yaml"),
      ["packages:", "  - packages/*", "catalog:", '  react: "19.2.4"', ""].join("\n"),
    );
    const resolve = vi.fn(async () =>
      resolved({ account: "dev.everything.near", gateway: "everything.dev" }),
    );
    const result = (await mfCheckEffect(serviceWith(resolve, checkPlatformCompat))) as {
      status: string;
      manifest?: { ok: boolean; violations: PlatformCompatViolation[] };
    };

    expect(result.status).toBe("ok");
    expect(result.manifest?.ok).toBe(true);
    expect(result.manifest?.violations).toEqual([]);
  });
});

describe("bos platform manifest --check — the compat report with per-dep windows (plan 079 phase 2)", () => {
  it("a violating child reports the window message through the real compat check", async () => {
    writeFileSync(
      join(dir, "pnpm-workspace.yaml"),
      ["packages:", "  - packages/*", "catalog:", '  react: "19.2.4"', ""].join("\n"),
    );
    const resolve = vi.fn(async () =>
      resolved({ account: "dev.everything.near", gateway: "everything.dev" }, WINDOWED),
    );
    const result = (await manifestEffect(serviceWith(resolve, checkPlatformCompat), {
      check: true,
    })) as {
      status: string;
      version: string | null;
      compat?: { ok: boolean; violations: PlatformCompatViolation[] };
    };

    expect(result.status).toBe("ok");
    expect(result.compat?.ok).toBe(false);
    expect(result.compat?.violations).toHaveLength(1);
    expect(result.compat?.violations[0]?.message).toContain("below the release's compat window");
    expect(result.compat?.violations[0]?.message).toContain("floor 19.3.0");
  });

  it("a manifest without windows reports a clean compat", async () => {
    writeFileSync(
      join(dir, "pnpm-workspace.yaml"),
      ["packages:", "  - packages/*", "catalog:", '  react: "19.2.4"', ""].join("\n"),
    );
    const resolve = vi.fn(async () =>
      resolved({ account: "dev.everything.near", gateway: "everything.dev" }),
    );
    const result = (await manifestEffect(serviceWith(resolve, checkPlatformCompat), {
      check: true,
    })) as {
      status: string;
      compat?: { ok: boolean; violations: PlatformCompatViolation[] };
    };

    expect(result.compat?.ok).toBe(true);
    expect(result.compat?.violations).toEqual([]);
  });
});
