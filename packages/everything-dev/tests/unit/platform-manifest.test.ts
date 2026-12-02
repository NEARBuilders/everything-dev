import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkPlatformCompat,
  composePlatformManifest,
  computeTemplateInventory,
  type Manifest,
  ManifestSchema,
  serializePlatformManifest,
} from "../../src/services/platform/manifest";
import { getManifestKey } from "../../src/services/registry/pointer";

const tmpRoot = join(import.meta.dirname, ".platform-manifest-fixture");

afterEach(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

const baseInputs = {
  frameworkVersion: "2.0.0-rc.14",
  everyPluginVersion: "3.0.0-rc.9",
  imageRef: "ghcr.io/everything-project/everything-dev",
  catalog: { react: "19.2.4", effect: "4.0.0-rc.112", zod: "4.6.5" } as Record<string, string>,
  templateInventory: [{ path: "package.json", sha256: "a".repeat(64) }],
  compatMinChild: "1.53.0",
};

describe("composePlatformManifest", () => {
  it("composes the release contract: schema, kind, versions, image tags, compat floor", () => {
    const manifest = composePlatformManifest(baseInputs);
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.kind).toBe("everything-dev/platform-manifest");
    expect(manifest.frameworkVersion).toBe("2.0.0-rc.14");
    expect(manifest.everyPluginVersion).toBe("3.0.0-rc.9");
    // only the derivable version tag — sha-tags are git facts an image build
    // cannot see; derivation keys off ref@v<version> (ADR 0034 pt 2)
    expect(manifest.image.ref).toBe("ghcr.io/everything-project/everything-dev");
    expect(manifest.image.tags).toEqual(["v2.0.0-rc.14"]);
    expect(manifest.compat).toEqual({ minChild: "1.53.0" });
  });

  it("carries the serving build's git sha when the compose context has one (#537) and drops the field when it does not", () => {
    const withSha = composePlatformManifest({ ...baseInputs, gitSha: "a".repeat(40) });
    expect(withSha.gitSha).toBe("a".repeat(40));
    expect(ManifestSchema.parse(JSON.parse(serializePlatformManifest(withSha)))).toEqual(withSha);
    const withoutSha = composePlatformManifest(baseInputs);
    expect("gitSha" in withoutSha).toBe(false);
  });

  it("serializes deterministically — same inputs, byte-identical manifest", () => {
    const a = serializePlatformManifest(composePlatformManifest(baseInputs));
    const b = serializePlatformManifest(composePlatformManifest({ ...baseInputs }));
    expect(a).toBe(b);
  });

  it("composes sharedDeps from the release catalog — critical deps pin exact versions, non-critical stay ranged", () => {
    const manifest = composePlatformManifest(baseInputs);
    // effect is effect-critical → exact-version pin with strictVersion (shared-deps-spec)
    expect(manifest.sharedDeps.effect).toMatchObject({
      version: "4.0.0-rc.112",
      requiredVersion: "4.0.0-rc.112",
      singleton: true,
      strictVersion: true,
    });
    // zod is a non-critical singleton → requiredVersion false
    expect(manifest.sharedDeps.zod).toMatchObject({
      version: "4.6.5",
      requiredVersion: false,
      strictVersion: false,
    });
    // react comes from the ui spec list
    expect(manifest.sharedDeps.react).toMatchObject({
      version: "19.2.4",
      requiredVersion: "19.2.4",
      strictVersion: true,
    });
  });

  it("parses back through the published schema", () => {
    const manifest = composePlatformManifest(baseInputs);
    expect(ManifestSchema.parse(JSON.parse(serializePlatformManifest(manifest)))).toEqual(manifest);
  });
});

describe("getManifestKey", () => {
  it("names the well-known tag beside the published config", () => {
    expect(getManifestKey("dev.everything.near", "everything.dev")).toBe(
      "apps/dev.everything.near/everything.dev/manifest.json",
    );
  });
});

describe("computeTemplateInventory", () => {
  it("hashes the ownership inventory from the release source, skips missing files, sorts by path", () => {
    mkdirSync(join(tmpRoot, "api", "src"), { recursive: true });
    mkdirSync(join(tmpRoot, ".agents", "skills", "x"), { recursive: true });
    writeFileSync(join(tmpRoot, "package.json"), "{}\n");
    writeFileSync(join(tmpRoot, "api", "src", "global.d.ts"), "// types\n");
    writeFileSync(join(tmpRoot, ".agents", "skills", "x", "SKILL.md"), "skill\n");

    const inventory = computeTemplateInventory(tmpRoot);
    const paths = inventory.map((entry) => entry.path);
    expect(paths).toContain("package.json");
    expect(paths).toContain("api/src/global.d.ts");
    expect(paths).toContain(".agents/skills/x/SKILL.md");
    // the db seam is app-owned (ADR 0033) — never inventoried
    expect(paths).not.toContain("api/src/db/layer.ts");
    expect(paths).toEqual([...paths].sort());
    for (const entry of inventory) {
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

describe("checkPlatformCompat", () => {
  const manifest = composePlatformManifest(baseInputs);

  it("accepts a child inside the compat window with matching singleton versions", () => {
    const violations = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.14",
      catalog: baseInputs.catalog,
    });
    expect(violations).toEqual([]);
  });

  it("rejects a child older than the compat floor", () => {
    const violations = checkPlatformCompat(manifest, {
      platformVersion: "1.52.0",
      catalog: baseInputs.catalog,
    });
    expect(violations.some((v) => v.kind === "minChild")).toBe(true);
  });

  it("rejects a child newer than the release", () => {
    const violations = checkPlatformCompat(manifest, {
      platformVersion: "2.1.0",
      catalog: baseInputs.catalog,
    });
    expect(violations.some((v) => v.kind === "minChild")).toBe(true);
  });

  it("rejects a skewed strict shared dep (singleton versions must agree exactly)", () => {
    const violations = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.14",
      catalog: { ...baseInputs.catalog, effect: "4.0.0-rc.100" },
    });
    expect(violations.some((v) => v.kind === "shared-dep" && v.name === "effect")).toBe(true);
  });

  it("rejects a missing strict shared dep", () => {
    const violations = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.14",
      catalog: { zod: "4.6.5" },
    });
    expect(violations.some((v) => v.kind === "shared-dep" && v.name === "effect")).toBe(true);
  });
});

describe("checkPlatformCompat — per-dep compat windows (plan 079 phase 2)", () => {
  const dep = (
    overrides: Partial<Manifest["sharedDeps"][string]>,
  ): Manifest["sharedDeps"][string] => ({
    version: "19.3.0",
    requiredVersion: false,
    singleton: true,
    strictVersion: false,
    eager: false,
    shareScope: "default",
    ...overrides,
  });

  const strictDep = (compat: { minChild?: string; maxChild?: string }) =>
    dep({
      version: "19.3.0",
      requiredVersion: "19.3.0",
      strictVersion: true,
      ...(compat.minChild || compat.maxChild ? { compat } : {}),
    });

  function manifestWithWindows(
    sharedDeps: Record<string, Manifest["sharedDeps"][string]>,
    compat = { minChild: "2.0.0-rc.17" },
  ): Manifest {
    return ManifestSchema.parse({
      schemaVersion: 1,
      kind: "everything-dev/platform-manifest",
      frameworkVersion: "2.0.0-rc.18",
      everyPluginVersion: "3.0.0-rc.10",
      image: { ref: "ghcr.io/everything-project/everything-dev", tags: ["v2.0.0-rc.18"] },
      catalog: {},
      sharedDeps,
      templateInventory: [],
      compat,
    });
  }

  it("a dep inside its declared window passes when the strict check also passes", () => {
    const manifest = manifestWithWindows({
      react: strictDep({ minChild: "19.0.0", maxChild: "20.0.0" }),
    });
    const violations = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.18",
      catalog: { react: "19.3.0" },
    });
    expect(violations).toEqual([]);
  });

  it("a dep below its window floor is reported with the window named", () => {
    const manifest = manifestWithWindows({
      react: dep({ compat: { minChild: "19.0.0", maxChild: "20.0.0" } }),
    });
    const violations = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.18",
      catalog: { react: "18.3.4" },
    });
    expect(violations).toHaveLength(1);
    const window = violations[0]!;
    expect(window).toMatchObject({ kind: "shared-dep", name: "react" });
    expect(window.message).toContain("18.3.4");
    expect(window.message).toContain("below the release's compat window");
    expect(window.message).toContain("floor 19.0.0");
    expect(window.message).toContain("ceiling 20.0.0");
  });

  it("a dep above its window ceiling is reported — the window bounds are inclusive (at the ceiling passes, past it fails)", () => {
    const manifest = manifestWithWindows({
      react: dep({ compat: { minChild: "19.0.0", maxChild: "20.0.0" } }),
    });
    const atCeiling = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.18",
      catalog: { react: "20.0.0" },
    });
    expect(atCeiling).toEqual([]);
    const pastCeiling = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.18",
      catalog: { react: "20.0.1" },
    });
    expect(pastCeiling).toHaveLength(1);
    expect(pastCeiling[0]!.message).toContain("above the release's compat window");
    expect(pastCeiling[0]!.message).toContain("ceiling 20.0.0");
  });

  it("the window floor bound is inclusive (at the floor passes, one patch below fails)", () => {
    const manifest = manifestWithWindows({
      zod: dep({
        version: "4.6.5",
        compat: { minChild: "4.6.5" },
      }),
    });
    const atFloor = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.18",
      catalog: { zod: "4.6.5" },
    });
    expect(atFloor).toEqual([]);
    const belowFloor = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.18",
      catalog: { zod: "4.6.4" },
    });
    expect(belowFloor).toHaveLength(1);
    expect(belowFloor[0]!.message).toContain("below the release's compat window");
    expect(belowFloor[0]!.message).toContain("floor 4.6.5");
  });

  it("a strict singleton violating both its exactness and its window reports both violations", () => {
    const manifest = manifestWithWindows({
      react: strictDep({ minChild: "19.2.0" }),
    });
    const violations = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.18",
      catalog: { react: "19.1.0" },
    });
    expect(violations).toHaveLength(2);
    expect(violations.some((v) => v.message.includes("strict singleton"))).toBe(true);
    expect(violations.some((v) => v.message.includes("below the release's compat window"))).toBe(
      true,
    );
  });

  it("a dep without compat keeps today's behavior — only the strict violation, no window message", () => {
    const manifest = manifestWithWindows({ react: strictDep({}) });
    const violations = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.18",
      catalog: { react: "19.2.4" },
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ kind: "shared-dep", name: "react" });
    expect(violations[0]!.message).not.toContain("compat window");
  });

  it("a missing child version skips the window check but still reports the strict violation", () => {
    const manifest = manifestWithWindows({
      react: strictDep({ minChild: "19.0.0" }),
    });
    const violations = checkPlatformCompat(manifest, {
      platformVersion: "2.0.0-rc.18",
      catalog: {},
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]!.message).toContain("missing from the child catalog");
  });

  it("a windowed release manifest round-trips the published bytes (the in-image and smoke reads parse it)", () => {
    const manifest = manifestWithWindows({
      react: strictDep({ minChild: "19.0.0", maxChild: "20.0.0" }),
    });
    expect(ManifestSchema.parse(JSON.parse(serializePlatformManifest(manifest)))).toEqual(manifest);
  });

  it("a malformed window bound is rejected at the schema — semver-or-absent", () => {
    const bad = {
      schemaVersion: 1,
      kind: "everything-dev/platform-manifest",
      frameworkVersion: "2.0.0-rc.18",
      everyPluginVersion: "3.0.0-rc.10",
      image: { ref: "ghcr.io/everything-project/everything-dev", tags: ["v2.0.0-rc.18"] },
      catalog: {},
      sharedDeps: { react: strictDep({ minChild: "^19.0.0" }) },
      templateInventory: [],
      compat: { minChild: "2.0.0-rc.17" },
    };
    expect(() => ManifestSchema.parse(bad)).toThrow();
    expect(() =>
      ManifestSchema.parse({
        ...bad,
        sharedDeps: { react: strictDep({ maxChild: "not-a-version" }) },
      }),
    ).toThrow();
    expect(() =>
      ManifestSchema.parse({ ...bad, sharedDeps: { react: strictDep({}) } }),
    ).not.toThrow();
  });
});
