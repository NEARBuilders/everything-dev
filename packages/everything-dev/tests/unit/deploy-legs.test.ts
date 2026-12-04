import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ChildImagePin,
  resolveChildImagePin,
  resolveDeployPlan,
  resolveRailwayStep,
  resolveRuntimeTier,
  runPostPublishLegs,
} from "../../src/services/deploy/legs";
import { PROMOTE_PROBE_CONFIRM_BUDGET_MS } from "../../src/services/deploy/promote-probe";
import { digestOfManifest } from "../../src/services/platform/manifest-schema";

const { readManifestTagMock } = vi.hoisted(() => ({
  readManifestTagMock: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("../../src/services/registry/pointer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/services/registry/pointer")>();
  return { ...actual, readManifestTag: readManifestTagMock };
});

const digest64 = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const imageRef = {
  image: "ghcr.io/everything-project/everything-dev",
  source: "repository" as const,
};

function thinTag(version: string) {
  return { schemaVersion: 1, version, digest: digestOfManifest(JSON.stringify({ version })) };
}

const pin: ChildImagePin = {
  image: "ghcr.io/everything-project/everything-dev",
  tag: "v2.0.0-rc.14",
  digest: digest64,
};

describe("resolveRuntimeTier", () => {
  it("is root when BOS_IMAGE names an image", () => {
    expect(resolveRuntimeTier({ imageEnv: "ghcr.io/acme/runtime", hasDockerfile: false })).toBe(
      "root",
    );
  });

  it("is root when a Dockerfile exists at the config root", () => {
    expect(resolveRuntimeTier({ hasDockerfile: true })).toBe("root");
  });

  it("is child when the train cannot produce an image (ADR 0020/0021)", () => {
    expect(resolveRuntimeTier({ hasDockerfile: false })).toBe("child");
    expect(resolveRuntimeTier({ imageEnv: "", hasDockerfile: false })).toBe("child");
  });
});

describe("resolveDeployPlan", () => {
  it("prebuilt: an explicit digest handover wins over the tier, any tier", () => {
    for (const tier of ["root", "child"] as const) {
      expect(
        resolveDeployPlan({
          tier,
          childPin: pin,
          imageRef,
          digestHandover: digest64,
          hasDocker: false,
          hasDockerfile: false,
        }).image,
      ).toEqual({ action: "prebuilt", image: imageRef.image, digest: digest64 });
    }
  });

  it("pinned: a child with a platform pin resolves to the manifest ref without producing bytes", () => {
    expect(
      resolveDeployPlan({
        tier: "child",
        childPin: pin,
        imageRef,
        hasDocker: false,
        hasDockerfile: false,
      }).image,
    ).toEqual({ action: "pinned", image: pin.image, tag: pin.tag, digest: digest64 });
  });

  it("skip: a float child inherits the universal image without probing docker or the Dockerfile", () => {
    const plan = resolveDeployPlan({
      tier: "child",
      imageRef,
      hasDocker: false,
      hasDockerfile: false,
    });
    expect(plan.image.action).toBe("skip");
    expect(plan.image.action === "skip" && plan.image.reason).toContain("inherits");
  });

  it("build: a root runtime with docker and a Dockerfile builds", () => {
    expect(
      resolveDeployPlan({
        tier: "root",
        imageRef,
        hasDocker: true,
        hasDockerfile: true,
      }).image,
    ).toEqual({ action: "build", image: imageRef.image });
  });

  it("skip: a root runtime without an image ref, docker, or a Dockerfile", () => {
    const noRef = resolveDeployPlan({
      tier: "root",
      imageRef: undefined,
      hasDocker: true,
      hasDockerfile: true,
    });
    expect(noRef.image.action === "skip" && noRef.image.reason).toContain("BOS_IMAGE");

    const noDocker = resolveDeployPlan({
      tier: "root",
      imageRef,
      hasDocker: false,
      hasDockerfile: true,
    });
    expect(noDocker.image.action === "skip" && noDocker.image.reason).toContain("docker");

    const noDockerfile = resolveDeployPlan({
      tier: "root",
      imageRef,
      hasDocker: true,
      hasDockerfile: false,
    });
    expect(noDockerfile.image.action === "skip" && noDockerfile.image.reason).toContain(
      "Dockerfile",
    );
  });

  it("smoke boots a precomputed digest ref for pinned and prebuilt images", () => {
    const pinnedPlan = resolveDeployPlan({
      tier: "child",
      childPin: pin,
      imageRef,
      hasDocker: true,
      hasDockerfile: false,
      smokeRequested: true,
    });
    expect(pinnedPlan.smoke).toEqual({
      action: "boot",
      image: imageRef.image,
      ref: `${imageRef.image}@${digest64}`,
    });

    const prebuiltPlan = resolveDeployPlan({
      tier: "root",
      imageRef,
      digestHandover: digest64,
      hasDocker: true,
      hasDockerfile: false,
      smokeRequested: true,
    });
    expect(prebuiltPlan.smoke).toEqual({
      action: "boot",
      image: imageRef.image,
      ref: `${imageRef.image}@${digest64}`,
    });
  });

  it("smoke for a build boots the captured digest at execution time — no ref precomputed", () => {
    const plan = resolveDeployPlan({
      tier: "root",
      imageRef,
      hasDocker: true,
      hasDockerfile: true,
      smokeRequested: true,
    });
    expect(plan.smoke).toEqual({ action: "boot", image: imageRef.image });
  });

  it("smoke skips with a tier-specific reason when no digest can exist", () => {
    const floatChild = resolveDeployPlan({
      tier: "child",
      imageRef,
      hasDocker: true,
      hasDockerfile: false,
      smokeRequested: true,
    });
    expect(floatChild.smoke).toEqual({
      action: "skip",
      reason: expect.stringContaining("inherits the root's universal image"),
    });

    const rootNoDigest = resolveDeployPlan({
      tier: "root",
      imageRef: undefined,
      hasDocker: true,
      hasDockerfile: true,
      smokeRequested: true,
    });
    expect(rootNoDigest.smoke).toEqual({
      action: "skip",
      reason: expect.stringContaining("BOS_IMAGE_DIGEST"),
    });
  });

  it("a docker-less host plans the smoke as a loud skip even when a digest exists — the #1286 regression case", () => {
    const pinnedChild = resolveDeployPlan({
      tier: "child",
      childPin: pin,
      imageRef,
      hasDocker: false,
      hasDockerfile: false,
      smokeRequested: true,
    });
    expect(pinnedChild.image).toEqual({
      action: "pinned",
      image: pin.image,
      tag: pin.tag,
      digest: digest64,
    });
    expect(pinnedChild.smoke).toEqual({
      action: "skip",
      reason: "docker is not available — boot gate not run",
    });

    const prebuiltRoot = resolveDeployPlan({
      tier: "root",
      imageRef,
      digestHandover: digest64,
      hasDocker: false,
      hasDockerfile: false,
      smokeRequested: true,
    });
    expect(prebuiltRoot.image.action).toBe("prebuilt");
    expect(prebuiltRoot.smoke).toEqual({
      action: "skip",
      reason: "docker is not available — boot gate not run",
    });
  });

  it("a docker-present child with a pin still boots", () => {
    const plan = resolveDeployPlan({
      tier: "child",
      childPin: pin,
      imageRef,
      hasDocker: true,
      hasDockerfile: false,
      smokeRequested: true,
    });
    expect(plan.image.action).toBe("pinned");
    expect(plan.smoke).toEqual({
      action: "boot",
      image: imageRef.image,
      ref: `${imageRef.image}@${digest64}`,
    });
  });

  it("a docker-less root skips both the image build and the smoke", () => {
    const plan = resolveDeployPlan({
      tier: "root",
      imageRef,
      hasDocker: false,
      hasDockerfile: true,
      smokeRequested: true,
    });
    expect(plan.image).toEqual({ action: "skip", reason: "docker is not available" });
    expect(plan.smoke).toEqual({
      action: "skip",
      reason: "docker is not available — boot gate not run",
    });
  });

  it("omits the smoke step entirely when smoke was not requested", () => {
    const plan = resolveDeployPlan({
      tier: "child",
      childPin: pin,
      imageRef,
      hasDocker: false,
      hasDockerfile: false,
    });
    expect(plan.smoke).toBeUndefined();
  });
});

describe("resolveRailwayStep", () => {
  it("skips when no RAILWAY_TOKEN is set, in either tier", () => {
    for (const tier of ["root", "child"] as const) {
      const step = resolveRailwayStep({ tier, token: undefined, service: "app" });
      expect(step.action).toBe("skip");
      expect(step.action === "skip" && step.detail).toContain("RAILWAY_TOKEN");
    }
  });

  it("fails for a root runtime with a token but no configured service", () => {
    const step = resolveRailwayStep({ tier: "root", token: "token", service: undefined });
    expect(step.action).toBe("fail");
    expect(step.action === "fail" && step.detail).toContain("ci.railway.service");
  });

  it("soft-skips for a child runtime with a token but no configured service", () => {
    const step = resolveRailwayStep({ tier: "child", token: "token", service: undefined });
    expect(step.action).toBe("skip");
    expect(step.action === "skip" && step.detail).toContain("ci.railway.service");
  });

  it("fails for a root runtime with a service but no pinned digest — the train must pin its bytes", () => {
    const step = resolveRailwayStep({
      tier: "root",
      token: "token",
      service: "app",
      pinnedDigest: undefined,
    });
    expect(step.action).toBe("fail");
    expect(step.action === "fail" && step.detail).toContain("BOS_IMAGE_DIGEST");
  });

  it("redeploys for a float child without requiring a digest (ADR 0021)", () => {
    expect(resolveRailwayStep({ tier: "child", token: "token", service: "app" })).toEqual({
      action: "redeploy",
      service: "app",
    });
  });

  it("repoints-and-redeploys for a pinned child that carries a workspace token — the service source follows the pin", () => {
    expect(
      resolveRailwayStep({
        tier: "child",
        token: "workspace-token",
        workspaceToken: "workspace-token",
        service: "app",
        pinnedDigest: digest64,
        childPin: pin,
      }),
    ).toEqual({
      action: "repoint-and-redeploy",
      service: "app",
      image: `${pin.image}:${pin.tag}`,
    });
  });

  it("downgrades a pinned child with only a project token to a plain redeploy with the drift notice", () => {
    const step = resolveRailwayStep({
      tier: "child",
      token: "project-token",
      service: "app",
      pinnedDigest: digest64,
      childPin: pin,
    });
    expect(step).toMatchObject({ action: "redeploy", service: "app" });
    expect(step.action === "redeploy" && step.notice).toContain("service source connect");
    expect(step.action === "redeploy" && step.notice).toContain("RAILWAY_API_TOKEN");
  });

  it("a float child with only a project token redeploys without a notice", () => {
    const step = resolveRailwayStep({
      tier: "child",
      token: "project-token",
      service: "app",
    });
    expect(step).toEqual({ action: "redeploy", service: "app" });
  });

  it("redeploys for a child even when a digest pins the image (the project-token default)", () => {
    expect(
      resolveRailwayStep({
        tier: "child",
        token: "token",
        service: "app",
        pinnedDigest: digest64,
      }).action,
    ).toBe("redeploy");
  });

  it("repoints-and-redeploys for a root with a workspace token — the source follows the smoked digest, not the floating ref", () => {
    expect(
      resolveRailwayStep({
        tier: "root",
        token: "workspace-token",
        workspaceToken: "workspace-token",
        service: "app",
        pinnedDigest: digest64,
        image: imageRef.image,
      }),
    ).toEqual({
      action: "repoint-and-redeploy",
      service: "app",
      image: `${imageRef.image}@${digest64}`,
    });
  });

  it("downgrades a root with only a project token to a plain redeploy with the floating-ref notice", () => {
    const step = resolveRailwayStep({
      tier: "root",
      token: "project-token",
      service: "app",
      pinnedDigest: digest64,
      image: imageRef.image,
    });
    expect(step).toMatchObject({ action: "redeploy", service: "app" });
    expect(step.action === "redeploy" && step.notice).toContain("RAILWAY_API_TOKEN");
    expect(step.action === "redeploy" && step.notice).toContain("floating");
  });

  it("a root repoint requires both the image and the digest — project-token-only keeps the plain redeploy", () => {
    expect(
      resolveRailwayStep({
        tier: "root",
        token: "workspace-token",
        workspaceToken: "workspace-token",
        service: "app",
        pinnedDigest: digest64,
        image: undefined,
      }).action,
    ).toBe("redeploy");
  });

  it("skips for a ui-only child deploy even with token + service — SnapshotWatch adopts without a restart (#826)", () => {
    const step = resolveRailwayStep({
      tier: "child",
      token: "token",
      service: "app",
      uiOnlyDiff: true,
    });
    expect(step.action).toBe("skip");
    expect(step.action === "skip" && step.detail).toContain("ui-only deploy");
    expect(step.action === "skip" && step.detail).toContain("SnapshotWatch");
  });

  it("forceRailway overrides the ui-only skip", () => {
    expect(
      resolveRailwayStep({
        tier: "child",
        token: "token",
        service: "app",
        uiOnlyDiff: true,
        forceRailway: true,
      }).action,
    ).toBe("redeploy");
  });

  it("the ui-only skip never touches a root train", () => {
    expect(
      resolveRailwayStep({
        tier: "root",
        token: "workspace-token",
        workspaceToken: "workspace-token",
        service: "app",
        pinnedDigest: digest64,
        image: imageRef.image,
        uiOnlyDiff: true,
      }).action,
    ).toBe("repoint-and-redeploy");
  });
});

describe("resolveChildImagePin", () => {
  const manifest = {
    schemaVersion: 1,
    kind: "everything-dev/platform-manifest",
    frameworkVersion: "2.0.0-rc.14",
    everyPluginVersion: "1.0.0",
    image: { ref: "ghcr.io/everything-project/everything-dev", tags: ["v2.0.0-rc.14"] },
    catalog: {},
    sharedDeps: {},
    templateInventory: [],
    compat: { minChild: "1.0.0" },
  };
  const tag = {
    schemaVersion: 1,
    version: "2.0.0-rc.14",
    digest: digestOfManifest(JSON.stringify(manifest)),
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves the manifest's ref:tag and the registry digest through the thin-tag chain", async () => {
    const resolved = await resolveChildImagePin({
      configDir: mkdtempSync(join(tmpdir(), "bos-child-pin-")),
      localConfig: { extends: "bos://acct/gateway" },
      fetchTag: async () => tag,
      fetchRecord: async () => manifest,
      fetchDigest: async ({ ref }) => {
        expect(ref).toBe("ghcr.io/everything-project/everything-dev:v2.0.0-rc.14");
        return digest64;
      },
    });
    expect(resolved).toEqual({
      image: "ghcr.io/everything-project/everything-dev",
      tag: "v2.0.0-rc.14",
      digest: digest64,
    });
  });

  it("is undefined when no tag resolves — the float-redeploy fallback", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ entries: [] }), { status: 200 })),
    );
    const resolved = await resolveChildImagePin({
      configDir: mkdtempSync(join(tmpdir(), "bos-child-pin-")),
      localConfig: { extends: "bos://acct/gateway" },
      fetchTag: async () => null,
    });
    expect(resolved).toBeUndefined();
  });

  it("fails loudly when a pin is recorded but no matching record resolves", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ entries: [] }), { status: 200 })),
    );
    await expect(
      resolveChildImagePin({
        configDir: mkdtempSync(join(tmpdir(), "bos-child-pin-")),
        localConfig: { extends: "bos://acct/gateway", release: "9.9.9" },
        fetchTag: async () => tag,
        fetchRecord: async () => null,
      }),
    ).rejects.toThrow(/platform pin 9\.9\.9.*never published/s);
  });
});

describe("runPostPublishLegs", () => {
  let sessionRoot: string | undefined;

  afterEach(() => {
    if (sessionRoot) rmSync(sessionRoot, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  function baseDeps() {
    return {
      buildAndPushImage: vi.fn(),
      hasDocker: vi.fn().mockResolvedValue(true),
      runSmoke: vi.fn().mockResolvedValue({ ok: true, image: "x", summary: "boot ok" }),
      deployImageToRailway: vi.fn().mockResolvedValue(undefined),
      repointServiceSource: vi.fn().mockResolvedValue(undefined),
      resolveChildImagePin: vi.fn().mockResolvedValue(undefined),
      rollbackToPreviousSnapshot: vi.fn(),
      sampleRuntimeState: vi.fn().mockResolvedValue(undefined),
      waitForPromotion: vi.fn().mockResolvedValue({ verified: true, reason: "ok", samples: 3 }),
      detectOwedWork: vi.fn().mockResolvedValue({
        npmOwed: false,
        manifestOwed: false,
        release: false,
        detail: { unpublished: [], pointerExists: false },
      }),
    };
  }

  it("pinned child with a workspace token: pins the manifest ref, boots the digest, repoints the service before the redeploy", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-pin-"));
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    vi.stubEnv("RAILWAY_API_TOKEN", "workspace-token");
    vi.stubEnv("BOS_IMAGE", "");
    const deps = { ...baseDeps(), resolveChildImagePin: vi.fn().mockResolvedValue(pin) };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        railwayService: "app",
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        localConfig: { extends: "bos://acct/gateway" },
      },
      deps,
    );

    expect(outcome.failure).toBeUndefined();
    expect(outcome.image).toBe(pin.image);
    expect(outcome.imageDigest).toBe(digest64);
    expect(outcome.legs.image?.status).toBe("ok");
    expect(outcome.legs.image?.detail).toContain(`pinned ${pin.image}:${pin.tag}`);
    expect(deps.buildAndPushImage).not.toHaveBeenCalled();
    expect(deps.runSmoke).toHaveBeenCalledWith(
      expect.objectContaining({
        image: `${pin.image}@${digest64}`,
        account: "acct",
        gateway: "gw",
      }),
    );
    expect(deps.repointServiceSource).toHaveBeenCalledWith({
      service: "app",
      image: `${pin.image}:${pin.tag}`,
      configDir: sessionRoot,
    });
    expect(deps.deployImageToRailway).toHaveBeenCalledWith({
      service: "app",
      configDir: sessionRoot,
    });
    expect(outcome.legs.railway?.detail).toBe(`pinned ${pin.image}:${pin.tag}, redeployed app`);
  });

  it("the promote probe: a baseline sample precedes the redeploy and the poll verifies against the published pointer", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-probe-ok-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    const deps = { ...baseDeps(), resolveChildImagePin: vi.fn().mockResolvedValue(pin) };
    const order: string[] = [];
    deps.sampleRuntimeState.mockImplementation(async () => {
      order.push("sample");
      return undefined;
    });
    deps.deployImageToRailway.mockImplementation(async () => {
      order.push("redeploy");
    });
    deps.waitForPromotion.mockImplementation(async () => {
      order.push("poll");
      return { verified: true, reason: "fresh process serving this train's pointer", samples: 3 };
    });

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        railwayService: "app",
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        localConfig: { extends: "bos://acct/gateway" },
        publishedPointerDigest: "ptr-digest-train",
        probeBaseUrl: "https://gw.example.test",
      },
      deps,
    );

    expect(outcome.failure).toBeUndefined();
    expect(order).toEqual(["sample", "redeploy", "poll"]);
    expect(deps.waitForPromotion).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: "https://gw.example.test",
        expectedPointerDigest: "ptr-digest-train",
      }),
    );
    expect(outcome.legs.railway?.status).toBe("ok");
  });

  it("the promote probe: an unverified rotation fails the leg loud instead of reporting green", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-probe-stale-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    const deps = { ...baseDeps(), resolveChildImagePin: vi.fn().mockResolvedValue(pin) };
    deps.waitForPromotion.mockResolvedValue({
      verified: false,
      reason:
        "the same process that served before the redeploy is still serving (rotation did not happen)",
      samples: 48,
    });

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        railwayService: "app",
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        localConfig: { extends: "bos://acct/gateway" },
        publishedPointerDigest: "ptr-digest-train",
        probeBaseUrl: "https://gw.example.test",
      },
      deps,
    );

    expect(outcome.failure).toContain("Railway deploy unverified");
    expect(outcome.failure).toContain("rotation did not happen");
    expect(outcome.legs.railway?.status).toBe("failed");
    expect(deps.deployImageToRailway).toHaveBeenCalled();
  });

  it("the manifest leg: a release pointer serving the published version passes and boots", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-manifest-ok-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    readManifestTagMock.mockResolvedValue(thinTag("2.0.0-rc.14"));
    const deps = { ...baseDeps(), resolveChildImagePin: vi.fn().mockResolvedValue(pin) };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        localConfig: { extends: "bos://acct/gateway" },
        release: true,
        publishedFrameworkVersion: "2.0.0-rc.14",
      },
      deps,
    );

    expect(readManifestTagMock).toHaveBeenCalledWith("acct", "gw", undefined);
    expect(deps.runSmoke).toHaveBeenCalled();
    expect(outcome.failure).toBeUndefined();
    expect(outcome.legs.smoke?.status).toBe("ok");
  });

  it("the manifest leg: a release pointer serving a foreign version fails the smoke and rolls back", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-manifest-red-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    readManifestTagMock.mockResolvedValue(thinTag("1.9.9"));
    const deps = {
      ...baseDeps(),
      resolveChildImagePin: vi.fn().mockResolvedValue(pin),
      rollbackToPreviousSnapshot: vi.fn().mockResolvedValue({ ok: true, blockHeight: 42 }),
    };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        localConfig: { extends: "bos://acct/gateway" },
        release: true,
        publishedFrameworkVersion: "2.0.0-rc.14",
      },
      deps,
    );

    expect(outcome.failure).toContain("release pointer serves 1.9.9, expected 2.0.0-rc.14");
    expect(outcome.failure).toContain("config rolled back to block 42");
    expect(deps.runSmoke).not.toHaveBeenCalled();
    expect(deps.rollbackToPreviousSnapshot).toHaveBeenCalled();
    expect(outcome.legs.smoke?.status).toBe("failed");
  });

  it("the manifest leg: a legacy rich-shape pointer fails the schema decode and rolls back", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-manifest-legacy-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    readManifestTagMock.mockResolvedValue({ frameworkVersion: "2.0.0-rc.14" });
    const deps = {
      ...baseDeps(),
      resolveChildImagePin: vi.fn().mockResolvedValue(pin),
      rollbackToPreviousSnapshot: vi.fn().mockResolvedValue({ ok: true, blockHeight: 42 }),
    };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        localConfig: { extends: "bos://acct/gateway" },
        release: true,
        publishedFrameworkVersion: "2.0.0-rc.14",
      },
      deps,
    );

    expect(outcome.failure).toContain(
      "release pointer failed thin-tag schema decode, expected 2.0.0-rc.14",
    );
    expect(deps.runSmoke).not.toHaveBeenCalled();
    expect(deps.rollbackToPreviousSnapshot).toHaveBeenCalled();
    expect(outcome.legs.smoke?.status).toBe("failed");
  });

  it("the manifest leg: an absent release pointer fails and rolls back", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-manifest-absent-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    readManifestTagMock.mockResolvedValue(null);
    const deps = {
      ...baseDeps(),
      resolveChildImagePin: vi.fn().mockResolvedValue(pin),
      rollbackToPreviousSnapshot: vi.fn().mockResolvedValue({ ok: true, blockHeight: 42 }),
    };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        localConfig: { extends: "bos://acct/gateway" },
        release: true,
        publishedFrameworkVersion: "2.0.0-rc.14",
      },
      deps,
    );

    expect(outcome.failure).toContain("release pointer absent, expected 2.0.0-rc.14");
    expect(deps.rollbackToPreviousSnapshot).toHaveBeenCalled();
    expect(outcome.legs.smoke?.status).toBe("failed");
  });

  it("the manifest leg: a registry read failure fails and rolls back", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-manifest-read-err-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    readManifestTagMock.mockRejectedValue(new Error("registry unreachable"));
    const deps = {
      ...baseDeps(),
      resolveChildImagePin: vi.fn().mockResolvedValue(pin),
      rollbackToPreviousSnapshot: vi.fn().mockResolvedValue({ ok: true, blockHeight: 42 }),
    };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        localConfig: { extends: "bos://acct/gateway" },
        release: true,
        publishedFrameworkVersion: "2.0.0-rc.14",
      },
      deps,
    );

    expect(outcome.failure).toContain("release pointer read failed: registry unreachable");
    expect(deps.rollbackToPreviousSnapshot).toHaveBeenCalled();
    expect(outcome.legs.smoke?.status).toBe("failed");
  });

  it("a non-release train skips the manifest-leg pointer read entirely", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-manifest-skip-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    readManifestTagMock.mockRejectedValue(new Error("must not be read on a non-release train"));
    const deps = { ...baseDeps(), resolveChildImagePin: vi.fn().mockResolvedValue(pin) };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        localConfig: { extends: "bos://acct/gateway" },
        publishedFrameworkVersion: "2.0.0-rc.14",
      },
      deps,
    );

    expect(readManifestTagMock).not.toHaveBeenCalled();
    expect(deps.runSmoke).toHaveBeenCalled();
    expect(outcome.failure).toBeUndefined();
    expect(outcome.legs.smoke?.status).toBe("ok");
  });

  it("fails before any leg when the pin cannot resolve", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-pin-fail-"));
    vi.stubEnv("BOS_IMAGE", "");
    const deps = {
      ...baseDeps(),
      resolveChildImagePin: vi.fn().mockRejectedValue(new Error("the registry has no manifest")),
    };

    const outcome = await runPostPublishLegs(
      { sessionRoot, env: "production", smoke: true, railwayService: "app", runtimeConfig: null },
      deps,
    );

    expect(outcome.failure).toContain("Image pin failed");
    expect(outcome.legs.image?.status).toBe("failed");
    expect(deps.deployImageToRailway).not.toHaveBeenCalled();
    expect(deps.runSmoke).not.toHaveBeenCalled();
  });

  it("float child: skips the image leg, blind redeploy, no repoint", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-float-"));
    vi.stubEnv("RAILWAY_TOKEN", "token");
    vi.stubEnv("BOS_IMAGE", "");
    const deps = baseDeps();

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        railwayService: "app",
        runtimeConfig: null,
      },
      deps,
    );

    expect(outcome.legs.image?.status).toBe("skipped");
    expect(outcome.legs.smoke?.status).toBe("skipped");
    expect(deps.repointServiceSource).not.toHaveBeenCalled();
    expect(deps.deployImageToRailway).toHaveBeenCalledWith({
      service: "app",
      configDir: sessionRoot,
    });
    expect(outcome.legs.railway?.detail).toBe("redeployed app");
  });

  it("a docker-less pinned child skips the smoke loud instead of rolling the publish back (#1286)", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-no-docker-"));
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    vi.stubEnv("BOS_IMAGE", "");
    const deps = {
      ...baseDeps(),
      hasDocker: vi.fn().mockResolvedValue(false),
      resolveChildImagePin: vi.fn().mockResolvedValue(pin),
      rollbackToPreviousSnapshot: vi.fn(),
    };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        railwayService: "app",
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        localConfig: { extends: "bos://acct/gateway" },
      },
      deps,
    );

    expect(outcome.failure).toBeUndefined();
    expect(deps.hasDocker).toHaveBeenCalled();
    expect(deps.runSmoke).not.toHaveBeenCalled();
    expect(deps.rollbackToPreviousSnapshot).not.toHaveBeenCalled();
    expect(outcome.legs.image?.status).toBe("ok");
    expect(outcome.legs.smoke).toEqual({
      status: "skipped",
      detail: "docker is not available — boot gate not run",
    });
    expect(deps.deployImageToRailway).toHaveBeenCalledWith({
      service: "app",
      configDir: sessionRoot,
    });
  });

  it("root: keeps the prebuilt path — no pin resolution, no repoint", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-root-"));
    writeFileSync(join(sessionRoot, "Dockerfile"), "FROM scratch");
    vi.stubEnv("RAILWAY_TOKEN", "token");
    vi.stubEnv("BOS_IMAGE", "");
    const deps = baseDeps();

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        imageDigestInput: digest64,
        railwayService: "app",
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        repository: "https://github.com/everything-project/everything-dev",
      },
      deps,
    );

    expect(deps.resolveChildImagePin).not.toHaveBeenCalled();
    expect(deps.repointServiceSource).not.toHaveBeenCalled();
    expect(outcome.legs.image?.status).toBe("ok");
    expect(outcome.legs.image?.detail).toContain("pre-pushed");
    expect(deps.runSmoke).toHaveBeenCalledWith(
      expect.objectContaining({ image: `ghcr.io/everything-project/everything-dev@${digest64}` }),
    );
    expect(deps.deployImageToRailway).toHaveBeenCalled();
  });

  it("root with a workspace token: repoints the service source to the smoked digest before the redeploy", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-root-ws-"));
    writeFileSync(join(sessionRoot, "Dockerfile"), "FROM scratch");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    vi.stubEnv("RAILWAY_API_TOKEN", "workspace-token");
    vi.stubEnv("BOS_IMAGE", "");
    const deps = baseDeps();

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        imageDigestInput: digest64,
        railwayService: "app",
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        repository: "https://github.com/everything-project/everything-dev",
      },
      deps,
    );

    expect(outcome.failure).toBeUndefined();
    expect(deps.runSmoke).toHaveBeenCalledWith(
      expect.objectContaining({ image: `ghcr.io/everything-project/everything-dev@${digest64}` }),
    );
    expect(deps.repointServiceSource).toHaveBeenCalledWith({
      service: "app",
      image: `ghcr.io/everything-project/everything-dev@${digest64}`,
      configDir: sessionRoot,
    });
    expect(deps.deployImageToRailway).toHaveBeenCalledWith({
      service: "app",
      configDir: sessionRoot,
    });
    expect(outcome.legs.railway?.detail).toBe(
      `pinned ghcr.io/everything-project/everything-dev@${digest64}, redeployed app`,
    );
  });

  it("root: a red smoke returns before the Railway leg — no repoint, no redeploy", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-root-smoke-fail-"));
    writeFileSync(join(sessionRoot, "Dockerfile"), "FROM scratch");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    vi.stubEnv("RAILWAY_API_TOKEN", "workspace-token");
    vi.stubEnv("BOS_IMAGE", "");
    const deps = {
      ...baseDeps(),
      runSmoke: vi.fn().mockResolvedValue({ ok: false, image: "x", error: "boot exited" }),
      rollbackToPreviousSnapshot: vi.fn().mockResolvedValue({ ok: true, blockHeight: 221569616 }),
    };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: true,
        imageDigestInput: digest64,
        railwayService: "app",
        runtimeConfig: null,
        account: "acct",
        domain: "gw",
        repository: "https://github.com/everything-project/everything-dev",
      },
      deps,
    );

    expect(outcome.failure).toContain("Post-publish smoke failed");
    expect(deps.rollbackToPreviousSnapshot).toHaveBeenCalled();
    expect(deps.repointServiceSource).not.toHaveBeenCalled();
    expect(deps.deployImageToRailway).not.toHaveBeenCalled();
    expect(outcome.legs.railway).toBeUndefined();
  });

  it("workspace token: owns the leg when set — the project token is dropped, the pin still repoints", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-ws-"));
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    vi.stubEnv("RAILWAY_API_TOKEN", "workspace-token");
    vi.stubEnv("BOS_IMAGE", "");
    const deps = { ...baseDeps(), resolveChildImagePin: vi.fn().mockResolvedValue(pin) };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: false,
        railwayService: "app",
        runtimeConfig: null,
        localConfig: { extends: "bos://acct/gateway" },
      },
      deps,
    );

    expect(outcome.failure).toBeUndefined();
    expect(deps.repointServiceSource).toHaveBeenCalledWith({
      service: "app",
      image: `${pin.image}:${pin.tag}`,
      configDir: sessionRoot,
    });
    expect(process.env.RAILWAY_TOKEN).toBeUndefined();
  });

  it("workspace token with a set-but-empty project token (GitHub absent-secret shape) still repoints", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-ws-empty-"));
    vi.stubEnv("RAILWAY_TOKEN", "");
    vi.stubEnv("RAILWAY_API_TOKEN", "workspace-token");
    vi.stubEnv("BOS_IMAGE", "");
    const deps = { ...baseDeps(), resolveChildImagePin: vi.fn().mockResolvedValue(pin) };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: false,
        railwayService: "app",
        runtimeConfig: null,
        localConfig: { extends: "bos://acct/gateway" },
      },
      deps,
    );

    expect(outcome.failure).toBeUndefined();
    expect(deps.repointServiceSource).toHaveBeenCalled();
    expect(process.env.RAILWAY_TOKEN).toBeUndefined();
  });

  it("pinned child with a project token: redeploy-only — no repoint attempted despite the pin", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-tier-"));
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    vi.stubEnv("RAILWAY_API_TOKEN", "");
    vi.stubEnv("BOS_IMAGE", "");
    const deps = { ...baseDeps(), resolveChildImagePin: vi.fn().mockResolvedValue(pin) };

    const outcome = await runPostPublishLegs(
      {
        sessionRoot,
        env: "production",
        smoke: false,
        railwayService: "app",
        runtimeConfig: null,
        localConfig: { extends: "bos://acct/gateway" },
      },
      deps,
    );

    expect(outcome.failure).toBeUndefined();
    expect(deps.repointServiceSource).not.toHaveBeenCalled();
    expect(deps.deployImageToRailway).toHaveBeenCalledWith({
      service: "app",
      configDir: sessionRoot,
    });
    expect(outcome.legs.railway?.status).toBe("ok");
    expect(outcome.legs.railway?.detail).toBe(`redeployed app`);
  });

  const probeInput = (sessionRoot: string) => ({
    sessionRoot,
    env: "production" as const,
    smoke: true,
    railwayService: "app",
    runtimeConfig: null,
    account: "acct",
    domain: "gw",
    localConfig: { extends: "bos://acct/gateway" },
    publishedPointerDigest: "ptr-digest-train",
    probeBaseUrl: "https://gw.example.test",
  });

  const railwayDeployment = {
    id: "d-new",
    status: "SUCCESS",
    createdAt: "2026-11-29T16:25:02.000Z",
    createdMs: Date.parse("2026-11-29T16:25:02.000Z"),
  };

  it("the promote probe: a deployment Railway reports FAILED fails the leg without polling", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-probe-railway-failed-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    const deps = {
      ...baseDeps(),
      resolveChildImagePin: vi.fn().mockResolvedValue(pin),
      waitForRailwayDeployment: vi.fn().mockResolvedValue({
        status: "failed",
        deployment: { ...railwayDeployment, status: "CRASHED" },
        attempts: 4,
      }),
    };

    const outcome = await runPostPublishLegs(probeInput(sessionRoot), deps);

    expect(outcome.failure).toContain("Railway deployment d-new ended CRASHED");
    expect(outcome.legs.railway?.status).toBe("failed");
    expect(deps.deployImageToRailway).toHaveBeenCalled();
    expect(deps.waitForRailwayDeployment).toHaveBeenCalledWith(
      expect.objectContaining({
        service: "app",
        configDir: sessionRoot,
        notBefore: expect.any(Number),
      }),
    );
    expect(deps.waitForPromotion).not.toHaveBeenCalled();
  });

  it("the promote probe: once Railway reports the deployment live, the confirmation gets the short budget", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-probe-railway-live-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    const deps = {
      ...baseDeps(),
      resolveChildImagePin: vi.fn().mockResolvedValue(pin),
      waitForRailwayDeployment: vi.fn().mockResolvedValue({
        status: "success",
        deployment: railwayDeployment,
        attempts: 3,
      }),
    };

    const outcome = await runPostPublishLegs(probeInput(sessionRoot), deps);

    expect(outcome.failure).toBeUndefined();
    expect(outcome.legs.railway?.status).toBe("ok");
    expect(deps.waitForPromotion).toHaveBeenCalledWith(
      expect.objectContaining({
        budgetMs: PROMOTE_PROBE_CONFIRM_BUDGET_MS,
        windowStart: expect.any(Number),
      }),
    );
  });

  it("the promote probe: when Railway cannot say, the confirmation keeps the full budget", async () => {
    sessionRoot = mkdtempSync(join(tmpdir(), "bos-legs-probe-railway-unknown-"));
    vi.stubEnv("BOS_IMAGE", "");
    vi.stubEnv("RAILWAY_TOKEN", "project-token");
    const deps = {
      ...baseDeps(),
      resolveChildImagePin: vi.fn().mockResolvedValue(pin),
      waitForRailwayDeployment: vi.fn().mockResolvedValue({
        status: "unknown",
        detail: "railway deployment list failed or printed an unreadable shape",
        attempts: 3,
      }),
    };

    const outcome = await runPostPublishLegs(probeInput(sessionRoot), deps);

    expect(outcome.failure).toBeUndefined();
    const poll = deps.waitForPromotion.mock.calls[0]?.[0] as { budgetMs: number };
    expect(poll.budgetMs).toBeGreaterThan(PROMOTE_PROBE_CONFIRM_BUDGET_MS);
  });
});
