import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as platformManifestModule from "../../src/services/platform/manifest";
import * as resolutionModule from "../../src/services/registry/resolution";
import * as initSourceModule from "../../src/services/resolution/init-source";
import * as sessionModule from "../../src/services/resolution/session";
import * as initModule from "../../src/services/scaffold/init";
import * as syncModule from "../../src/services/scaffold/sync";
import {
  UPSTREAM_ISSUE_URL,
  upgradeTemplate,
  upgradeTemplateEffect,
} from "../../src/services/scaffold/upgrade";
import {
  isUpgradePhaseError,
  runDeadlinePhase,
  UpgradeDeadlineError,
  UpgradePhaseFailure,
} from "../../src/services/scaffold/upgrade-phases";
import * as upgradeSourceModule from "../../src/services/scaffold/upgrade-source";
import * as catalogOverridesModule from "../../src/services/workspace/catalog-overrides";
import * as sharedDepsModule from "../../src/services/workspace/shared-deps";

const tempDirs: string[] = [];

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    spawnSync: vi.fn(),
  };
});

function makeManifest(frameworkVersion: string, catalog: Record<string, string>) {
  return {
    manifest: platformManifestModule.composePlatformManifest({
      frameworkVersion,
      everyPluginVersion: frameworkVersion,
      imageRef: "ghcr.io/everything-project/everything-dev",
      catalog,
      templateInventory: [],
      compatMinChild: frameworkVersion,
    }),
    source: { account: "dev.everything.near", gateway: "everything.dev" },
    fromCache: false,
  };
}

function mockRelease(composed: ReturnType<typeof makeManifest>) {
  return vi.spyOn(resolutionModule, "resolveRelease").mockResolvedValue({
    state: "Resolved",
    manifest: composed.manifest,
    source: composed.source,
    from: "manifest",
    provenance: "pointer",
    fromCache: false,
  } as never);
}

function mockSyncTemplate(result?: Partial<Record<string, unknown>>) {
  return vi.spyOn(syncModule, "syncTemplate").mockResolvedValue({
    status: "synced",
    updated: [],
    skipped: [],
    added: [],
    conflicted: [],
    ...result,
  } as never);
}

beforeEach(() => {
  mockRelease(
    makeManifest("2.0.0", {
      "everything-dev": "^2.0.0",
      "every-plugin": "^2.0.0",
    }),
  );
  vi.spyOn(initSourceModule, "fetchParentConfig").mockResolvedValue({
    repository: "https://github.com/everything-project/everything-dev",
  } as never);
  vi.spyOn(sessionModule, "openResolution").mockResolvedValue({
    config: { account: "test.near", domain: "test.dev" },
  } as never);
  vi.spyOn(sharedDepsModule, "syncResolvedSharedDeps").mockResolvedValue({
    mode: "bos->catalog",
    hostMode: "local",
    bosConfigChanged: false,
    catalogChanged: false,
    generatedChanged: false,
    resolved: { deps: {}, generatedDigest: "" },
  } as never);
  vi.spyOn(initModule, "runPnpmInstallForUpgrade").mockResolvedValue();
  vi.spyOn(initModule, "runTypesGen").mockResolvedValue();
  vi.mocked(spawnSync).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeProjectDir(catalog: Record<string, string>, release?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "upgrade-orchestration-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "ui"), { recursive: true });

  writeFileSync(
    join(dir, "bos.app.ts"),
    `export default ${JSON.stringify(
      {
        name: "test-app",
        extends: "bos://dev.everything.near/everything.dev",
        account: "test.near",
        domain: "test.dev",
        ...(release ? { release } : {}),
        ui: { path: "ui" },
      },
      null,
      2,
    )};\n`,
  );

  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify({
      name: "monorepo",
      private: true,
      workspaces: {
        packages: ["ui"],
        catalog,
      },
      dependencies: {
        "everything-dev": "catalog:",
        "every-plugin": "catalog:",
      },
    })}\n`,
  );

  writeFileSync(join(dir, "ui", "package.json"), `${JSON.stringify({ name: "ui" })}\n`);

  return dir;
}

async function rejectionOf<T extends new (...args: never[]) => unknown>(promise: Promise<unknown>) {
  const rejected = await promise.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(rejected).toBeDefined();
  return rejected as InstanceType<T>;
}

describe("upgrade orchestration phase errors (the #1043 typed layer)", () => {
  it("attributes an apply-phase failure with the phase and the exact legacy message", async () => {
    vi.spyOn(catalogOverridesModule, "verifyReleaseAgeExcludes").mockReturnValue([
      "everything-dev",
    ]);
    mockRelease(
      makeManifest("3.0.0", {
        "everything-dev": "^3.0.0",
        "every-plugin": "^2.0.0",
      }),
    );
    mockSyncTemplate();
    const projectDir = makeProjectDir({
      "everything-dev": "^2.0.0",
      "every-plugin": "^2.0.0",
    });

    const error = await rejectionOf<typeof UpgradePhaseFailure>(
      upgradeTemplate(projectDir, { dryRun: false, noInstall: true, noSync: false }),
    );

    expect(isUpgradePhaseError(error)).toBe(true);
    expect(error).toBeInstanceOf(UpgradePhaseFailure);
    expect(error.phase).toBe("apply");
    expect(error.message).toBe(
      "pnpm-workspace.yaml is missing minimumReleaseAgeExclude rows for everything-dev — " +
        "the install would fail pnpm's supply-chain holdback; re-run `bos upgrade` (reconciliation repairs the file)",
    );
  });

  it("attributes the migration sync conflict with the phase and the sync's error", async () => {
    mockRelease(
      makeManifest("3.0.0", {
        "everything-dev": "^3.0.0",
        "every-plugin": "^2.0.0",
      }),
    );
    mockSyncTemplate({
      status: "conflicted",
      error: "Local edits conflict with the upstream template",
    });
    const projectDir = makeProjectDir({
      "everything-dev": "^3.0.0",
      "every-plugin": "^2.0.0",
    });

    const error = await rejectionOf<typeof UpgradePhaseFailure>(
      upgradeTemplate(projectDir, {
        dryRun: false,
        noInstall: true,
        noSync: false,
        migrationsOnly: true,
      }),
    );

    expect(error).toBeInstanceOf(UpgradePhaseFailure);
    expect(error.phase).toBe("sync");
    expect(error.message).toBe("Local edits conflict with the upstream template");
  });

  it("attributes the install-drift gate with the migrate phase and the drift message", async () => {
    mockRelease(makeManifest("3.0.0", { "everything-dev": "3.0.0", "every-plugin": "2.0.0" }));
    mockSyncTemplate();
    const projectDir = makeProjectDir({ "everything-dev": "^3.0.0", "every-plugin": "^2.0.0" });
    mkdirSync(join(projectDir, "node_modules", "everything-dev"), { recursive: true });
    writeFileSync(
      join(projectDir, "node_modules", "everything-dev", "package.json"),
      `${JSON.stringify({ name: "everything-dev", version: "3.0.0-rc.1" })}\n`,
    );

    const error = await rejectionOf<typeof UpgradePhaseFailure>(
      upgradeTemplate(projectDir, {
        dryRun: false,
        noInstall: true,
        noSync: false,
        migrationsOnly: true,
      }),
    );

    expect(error).toBeInstanceOf(UpgradePhaseFailure);
    expect(error.phase).toBe("migrate");
    expect(error.message).toMatch(/release target 3\.0\.0/);
  });

  it("interrupts a hung resolve leg at the injected deadline with UpgradeDeadlineError", async () => {
    vi.spyOn(upgradeSourceModule, "readExtendedRootSource").mockImplementation(
      () => new Promise(() => {}),
    );
    const projectDir = makeProjectDir({
      "everything-dev": "^2.0.0",
      "every-plugin": "^2.0.0",
    });

    const error = await rejectionOf<typeof UpgradeDeadlineError>(
      Effect.runPromise(
        upgradeTemplateEffect(projectDir, { dryRun: false, noInstall: true }, { resolve: 10 }),
      ),
    );

    expect(isUpgradePhaseError(error)).toBe(true);
    expect(error).toBeInstanceOf(UpgradeDeadlineError);
    expect(error.phase).toBe("resolve");
    expect(error.message).toContain("resolve phase did not finish within 10ms");
  });

  it("the dry-run surfaces the pending composition migration for a child that declares no map", async () => {
    vi.spyOn(initSourceModule, "fetchParentConfig").mockResolvedValue({
      repository: "https://github.com/everything-project/everything-dev",
      plugins: { votes: { production: "https://cdn.example.test/votes/" } },
    } as never);
    const projectDir = makeProjectDir({
      "everything-dev": "^2.0.0",
      "every-plugin": "^2.0.0",
    });

    const result = await upgradeTemplate(projectDir, { dryRun: true, noInstall: true });

    expect(result.status).toBe("dry-run");
    expect(result.pendingPluginComposition).toEqual(["votes"]);
    expect(result.notes?.some((note) => note.includes("composition migration pending"))).toBe(true);
  });

  it("the preflight conflict stays a result, not a typed failure", async () => {
    mockRelease(
      makeManifest("3.0.0", {
        "everything-dev": "^3.0.0",
        "every-plugin": "^2.0.0",
      }),
    );
    mockSyncTemplate({
      status: "conflicted",
      conflicted: ["biome.json"],
      error: "Local edits conflict with the upstream template",
    });
    const projectDir = makeProjectDir({
      "everything-dev": "^2.0.0",
      "every-plugin": "^2.0.0",
    });

    const result = await upgradeTemplate(projectDir, {
      dryRun: false,
      noInstall: true,
      noSync: false,
    });

    expect(result.status).toBe("error");
    expect(result.error).toContain("bos upgrade --force");
    expect(result.error).toContain(UPSTREAM_ISSUE_URL);
    expect(vi.mocked(spawnSync)).not.toHaveBeenCalled();
  });

  it("a failed re-exec'd migration child stays a result carrying the child's error", async () => {
    mockRelease(
      makeManifest("3.0.0", {
        "everything-dev": "^3.0.0",
        "every-plugin": "^2.0.0",
      }),
    );
    mockSyncTemplate();
    const projectDir = makeProjectDir({
      "everything-dev": "^2.0.0",
      "every-plugin": "^2.0.0",
    });
    vi.mocked(spawnSync).mockReturnValue({
      status: 1,
      stdout: JSON.stringify({ status: "error", error: "child boom" }),
      stderr: "",
    } as never);

    const result = await upgradeTemplate(projectDir, {
      dryRun: false,
      noInstall: false,
      noSync: false,
    });

    expect(result.status).toBe("error");
    expect(result.error).toBe("Migration phase failed: child boom");
  });
});

describe("isUpgradePhaseError", () => {
  it("narrows exactly the phase-error union and renders messages", () => {
    const sync = new UpgradePhaseFailure({ phase: "sync", cause: new Error("x") });
    expect(isUpgradePhaseError(sync)).toBe(true);
    expect(isUpgradePhaseError(new Error("x"))).toBe(false);
    expect(isUpgradePhaseError(null)).toBe(false);
    expect(sync.toString()).toBe("x");
    const deadline = new UpgradeDeadlineError({ phase: "install", duration: "10 minutes" });
    expect(isUpgradePhaseError(deadline)).toBe(true);
    expect(deadline.toString()).toContain("install phase did not finish within 10m 0s");
    expect(deadline.toString()).toContain("child process was terminated");
  });

  it("the deadline message is honest about non-cancellable legs", () => {
    const resolve = new UpgradeDeadlineError({ phase: "resolve", duration: "2 minutes" });
    expect(resolve.toString()).toContain("abandoned at its deadline");
    expect(resolve.toString()).not.toContain("child process was terminated");
  });

  it("an install deadline leg aborts the leg's signal at the deadline", async () => {
    let aborted = false;
    const leg = (signal: AbortSignal) =>
      new Promise<void>((_, reject) => {
        signal.addEventListener("abort", () => {
          aborted = true;
          reject(signal.reason);
        });
      });

    const error = await rejectionOf<typeof UpgradeDeadlineError>(
      Effect.runPromise(runDeadlinePhase("install", 10, leg)),
    );

    expect(error).toBeInstanceOf(UpgradeDeadlineError);
    expect(error.phase).toBe("install");
    expect(aborted).toBe(true);
  });
});

describe("upgrade --check — range-pin drift alarm (plan 079 phase 3)", () => {
  const CHAIN_HEAD = "3.0.0";
  const RANGE_TARGET = "2.0.0-rc.16";
  const CATALOG = { "everything-dev": "2.0.0-rc.14", "every-plugin": "2.0.0-rc.9" };

  const manifestFor = (frameworkVersion: string) =>
    platformManifestModule.composePlatformManifest({
      frameworkVersion,
      everyPluginVersion: frameworkVersion,
      imageRef: "ghcr.io/everything-project/everything-dev",
      catalog: CATALOG,
      templateInventory: [],
      compatMinChild: "2.0.0-rc.10",
    });

  const resolvedOutcome = (frameworkVersion: string) => ({
    state: "Resolved",
    manifest: manifestFor(frameworkVersion),
    source: { account: "dev.everything.near", gateway: "everything.dev" },
    from: "version",
    provenance: "record",
    fromCache: false,
  });

  const mockRangeResolution = (rangeTarget: string | undefined) =>
    vi.spyOn(resolutionModule, "resolveRelease").mockImplementation(async (input) => {
      const { query } = input;
      if (query.kind === "Latest") return resolvedOutcome(CHAIN_HEAD) as never;
      if (query.kind === "Pinned") return resolvedOutcome(query.release) as never;
      if (query.platformVersion === undefined) {
        throw new Error(
          "the Range query must carry the installed platformVersion — the compat-floor input",
        );
      }
      return rangeTarget
        ? (resolvedOutcome(rangeTarget) as never)
        : ({
            state: "Unresolved",
            reason: "absent",
            detail: "no published release satisfies the range",
            context: { chain: [], tagServes: "none" },
          } as never);
    });

  const rangeInputs = () =>
    vi
      .mocked(resolutionModule.resolveRelease)
      .mock.calls.map((call) => call[0])
      .filter((input) => input?.query.kind === "Range");

  const checkOptions = { check: true, dryRun: false, noInstall: true, noSync: false } as const;

  it("a range pin behind is behind: exit-1 verdict naming the resolved target", async () => {
    mockRangeResolution(RANGE_TARGET);
    const projectDir = makeProjectDir(CATALOG, "^2.0.0-rc.14");

    const result = await upgradeTemplate(projectDir, checkOptions);

    expect(result.status).toBe("dry-run");
    expect(result.updatesAvailable).toBe(true);
    expect(result.release?.authoredRange).toEqual({
      range: "^2.0.0-rc.14",
      resolvesTo: "2.0.0-rc.16",
      installed: "2.0.0-rc.14",
    });
    expect(result.notes?.join("\n")).toContain("range pin ^2.0.0-rc.14 resolves to 2.0.0-rc.16");
    expect(result.notes?.join("\n")).toContain("installed 2.0.0-rc.14");
    expect(rangeInputs()).toHaveLength(1);
    expect(rangeInputs()[0]?.query).toMatchObject({
      range: "^2.0.0-rc.14",
      platformVersion: "2.0.0-rc.14",
    });
  });

  it("a range pin already at the newest in-window release stays clean", async () => {
    mockRangeResolution("2.0.0-rc.14");
    const projectDir = makeProjectDir(CATALOG, "~2.0.0-rc.14");

    const result = await upgradeTemplate(projectDir, checkOptions);

    expect(result.status).toBe("dry-run");
    expect(result.updatesAvailable).toBe(false);
    expect(result.release?.authoredRange).toMatchObject({ resolvesTo: "2.0.0-rc.14" });
    expect(result.notes?.join("\n") ?? "").not.toMatch(/range pin/);
  });

  it("a floor-exceeding newer release is not a target — the alarm asks resolution with the installed floor", async () => {
    mockRangeResolution("2.0.0-rc.14");
    const projectDir = makeProjectDir(CATALOG, "^2.0.0-rc.14");

    const result = await upgradeTemplate(projectDir, checkOptions);

    expect(result.status).toBe("dry-run");
    expect(result.updatesAvailable).toBe(false);
    expect(result.release?.authoredRange).toMatchObject({
      range: "^2.0.0-rc.14",
      resolvesTo: "2.0.0-rc.14",
      installed: "2.0.0-rc.14",
    });
  });

  it("a range pin whose window resolves to nothing stays clean — no valid target is no owed upgrade", async () => {
    mockRangeResolution(undefined);
    const projectDir = makeProjectDir(CATALOG, "^9.0.0-rc.1");

    const result = await upgradeTemplate(projectDir, checkOptions);

    expect(result.status).toBe("dry-run");
    expect(result.updatesAvailable).toBe(false);
    expect(result.release?.authoredRange).toBeUndefined();
  });

  it("an exact pin keeps today's semantics — behind on head movement, never range-shaped", async () => {
    mockRangeResolution(RANGE_TARGET);
    const stale = makeProjectDir(CATALOG, "2.0.0-rc.14");
    const staleResult = await upgradeTemplate(stale, checkOptions);
    expect(staleResult.status).toBe("dry-run");
    expect(staleResult.updatesAvailable).toBe(true);
    expect(staleResult.release?.authoredRange).toBeUndefined();

    const current = makeProjectDir(CATALOG, CHAIN_HEAD);
    const currentResult = await upgradeTemplate(current, checkOptions);
    expect(currentResult.status).toBe("dry-run");
    expect(currentResult.updatesAvailable).toBe(false);
    expect(rangeInputs()).toHaveLength(0);
  });

  it("checks range-pin wrappers against the resolved target, not the raw range", async () => {
    mockRangeResolution(RANGE_TARGET);
    const projectDir = makeProjectDir(CATALOG, "^2.0.0-rc.14");
    mkdirSync(join(projectDir, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(projectDir, ".github", "workflows", "ci.yml"),
      "jobs:\n  ci:\n    uses: everything-project/everything-dev/.github/workflows/consumer-ci.yml@v2.0.0-rc.16\n",
    );

    const result = await upgradeTemplate(projectDir, checkOptions);

    expect(result.workflowRefDrift).toBeUndefined();
    expect(result.notes?.join("\n") ?? "").not.toMatch(/workflow-refs/);
  });
});
