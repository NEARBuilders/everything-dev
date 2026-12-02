import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as platformManifestModule from "../../../src/services/platform/manifest";
import * as resolutionModule from "../../../src/services/registry/resolution";
import * as initSourceModule from "../../../src/services/resolution/init-source";
import { upgradeTemplate } from "../../../src/services/scaffold/upgrade";
import {
  checkWorkflowRefs,
  detectWorkflowRefState,
  extractWorkflowRefs,
  type WorkflowWrapperRefs,
} from "../../../src/services/scaffold/upgrade-audit/checks/workflow-refs";

const PIN = "v2.0.0-rc.46";

const wrapper = (name: string, ref: string, extra = ""): string =>
  [
    "name: ci",
    "on:",
    "  push:",
    "jobs:",
    `  ${name}:`,
    `    uses: everything-project/everything-dev/.github/workflows/consumer-${name}.yml@${ref}`,
    "  checkout:",
    "    uses: actions/checkout@v5",
    extra,
  ]
    .filter((line) => line !== "")
    .join("\n");

const refsOf = (entries: Record<string, string>): WorkflowWrapperRefs[] =>
  Object.entries(entries).map(([path, content]) => ({ path, refs: extractWorkflowRefs(content) }));

let projectDir: string;

beforeEach(async () => {
  projectDir = mkdtempSync(join(tmpdir(), "workflow-refs-check-"));
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

const writeWrapper = (name: string, content: string) => {
  mkdirSync(join(projectDir, ".github", "workflows"), { recursive: true });
  writeFileSync(join(projectDir, ".github", "workflows", name), `${content}\n`);
};

const writeAuthoredConfig = (config: Record<string, unknown>) => {
  writeFileSync(join(projectDir, "bos.app.ts"), `export default ${JSON.stringify(config)};\n`);
};

describe("extractWorkflowRefs", () => {
  it("reads the ref off a stamped framework workflow", () => {
    expect(extractWorkflowRefs(wrapper("ci", PIN))).toEqual([PIN]);
  });

  it("reads @main off an unpinned wrapper", () => {
    expect(extractWorkflowRefs(wrapper("deploy", "main"))).toEqual(["main"]);
  });

  it("reads every framework ref in one file", () => {
    const content = [
      "jobs:",
      "  ci:",
      `    uses: everything-project/everything-dev/.github/workflows/consumer-ci.yml@${PIN}`,
      "  deploy:",
      "    uses: everything-project/everything-dev/.github/workflows/consumer-deploy.yml@main",
    ].join("\n");
    expect(extractWorkflowRefs(content)).toEqual([PIN, "main"]);
  });

  it("ignores third-party actions and local reusable workflows", () => {
    const content = [
      "jobs:",
      "  checkout:",
      "    uses: actions/checkout@main",
      "  child:",
      "    uses: ./.github/workflows/ci-child.yml@main",
    ].join("\n");
    expect(extractWorkflowRefs(content)).toEqual([]);
  });
});

describe("detectWorkflowRefState", () => {
  it("classifies matching refs as pinned-ok", () => {
    expect(detectWorkflowRefState(refsOf({ "ci.yml": wrapper("ci", PIN) }), PIN)).toBe("pinned-ok");
  });

  it("classifies @main refs as drift", () => {
    expect(detectWorkflowRefState(refsOf({ "ci.yml": wrapper("ci", "main") }), PIN)).toBe("drift");
  });

  it("classifies a framework-stamped sha pin as pinned-ok, not drift", () => {
    const sha = "a".repeat(40);
    expect(detectWorkflowRefState(refsOf({ "ci.yml": wrapper("ci", sha) }), PIN)).toBe("pinned-ok");
  });

  it("classifies an older tag as drift", () => {
    expect(detectWorkflowRefState(refsOf({ "ci.yml": wrapper("ci", "v2.0.0-rc.45") }), PIN)).toBe(
      "drift",
    );
  });

  it("classifies a partial drift as drift", () => {
    const wrappers = refsOf({
      "ci.yml": wrapper("ci", PIN),
      "deploy.yml": wrapper("deploy", "main"),
    });
    expect(detectWorkflowRefState(wrappers, PIN)).toBe("drift");
  });

  it("classifies the --source posture (refs at @main, no pin) as absent, not drift", () => {
    expect(detectWorkflowRefState(refsOf({ "ci.yml": wrapper("ci", "main") }), undefined)).toBe(
      "absent",
    );
  });

  it("classifies wrappers without framework refs as absent", () => {
    const content = "jobs:\n  checkout:\n    uses: actions/checkout@v5";
    expect(detectWorkflowRefState(refsOf({ "ci.yml": content }), PIN)).toBe("absent");
    expect(detectWorkflowRefState([], PIN)).toBe("absent");
  });
});

describe("checkWorkflowRefs", () => {
  it("stays quiet when every wrapper matches the authored release pin", async () => {
    writeAuthoredConfig({
      name: "test-app",
      extends: "bos://dev.everything.near/everything.dev",
      release: "2.0.0-rc.46",
    });
    writeWrapper("ci.yml", wrapper("ci", PIN));
    writeWrapper("deploy.yml", wrapper("deploy", PIN));

    const findings = await Effect.runPromise(checkWorkflowRefs(projectDir));
    expect(findings).toEqual([]);
  });

  it("warns naming the file when a hand edit leaves @main", async () => {
    writeAuthoredConfig({
      name: "test-app",
      extends: "bos://dev.everything.near/everything.dev",
      release: "2.0.0-rc.46",
    });
    writeWrapper("ci.yml", wrapper("ci", "main"));

    const findings = await Effect.runPromise(checkWorkflowRefs(projectDir));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.check).toBe("workflow-refs");
    expect(findings[0]?.path).toBe(".github/workflows/ci.yml");
    expect(findings[0]?.severity).toBe("warn");
    expect(findings[0]?.message).toContain("@main");
    expect(findings[0]?.message).toContain(`@${PIN}`);
    expect(findings[0]?.message).toMatch(/bos upgrade/);
  });

  it("warns on an older tag", async () => {
    writeAuthoredConfig({
      name: "test-app",
      extends: "bos://dev.everything.near/everything.dev",
      release: "2.0.0-rc.46",
    });
    writeWrapper("ci.yml", wrapper("ci", "v2.0.0-rc.45"));

    const findings = await Effect.runPromise(checkWorkflowRefs(projectDir));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain("@v2.0.0-rc.45");
  });

  it("warns only on the drifted wrappers when others match", async () => {
    writeAuthoredConfig({
      name: "test-app",
      extends: "bos://dev.everything.near/everything.dev",
      release: "2.0.0-rc.46",
    });
    writeWrapper("ci.yml", wrapper("ci", PIN));
    writeWrapper("deploy.yml", wrapper("deploy", "main"));
    writeWrapper("staging.yml", wrapper("staging", PIN));

    const findings = await Effect.runPromise(checkWorkflowRefs(projectDir));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.path).toBe(".github/workflows/deploy.yml");
  });

  it("classifies the --source posture (no authored release, refs at @main) as quiet", async () => {
    writeAuthoredConfig({
      name: "test-app",
      extends: "bos://dev.everything.near/everything.dev",
    });
    writeWrapper("ci.yml", wrapper("ci", "main"));

    const findings = await Effect.runPromise(checkWorkflowRefs(projectDir));
    expect(findings).toEqual([]);
  });

  it("is quiet on a tree without wrappers or an authored config", async () => {
    const findings = await Effect.runPromise(checkWorkflowRefs(projectDir));
    expect(findings).toEqual([]);
  });

  it("honors an explicitly passed pin without reading the authored config", async () => {
    writeWrapper("ci.yml", wrapper("ci", "main"));

    const findings = await Effect.runPromise(checkWorkflowRefs(projectDir, PIN));
    expect(findings).toHaveLength(1);
  });
});

describe("checkWorkflowRefs legacy JSON config", () => {
  it("derives the pin from a legacy bos.config.json release", async () => {
    const legacyDir = mkdtempSync(join(tmpdir(), "workflow-refs-legacy-"));
    try {
      writeFileSync(
        join(legacyDir, "bos.config.json"),
        `${JSON.stringify({
          extends: "bos://dev.everything.near/everything.dev",
          release: "2.0.0-rc.46",
        })}\n`,
      );
      mkdirSync(join(legacyDir, ".github", "workflows"), { recursive: true });
      writeFileSync(
        join(legacyDir, ".github", "workflows", "ci.yml"),
        `${wrapper("ci", "main")}\n`,
      );

      const findings = await Effect.runPromise(checkWorkflowRefs(legacyDir));
      expect(findings).toHaveLength(1);
    } finally {
      rmSync(legacyDir, { recursive: true, force: true });
    }
  });
});

const wiringTempDirs: string[] = [];

const makeManifest = (frameworkVersion: string, catalog: Record<string, string>) => ({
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
});

describe("upgradeTemplate dry-run workflow-ref drift surfacing", () => {
  beforeEach(() => {
    vi.spyOn(resolutionModule, "resolveRelease").mockResolvedValue({
      state: "Resolved",
      manifest: makeManifest("2.0.0", {
        "everything-dev": "^2.0.0",
        "every-plugin": "^2.0.0",
      }).manifest,
      source: { account: "dev.everything.near", gateway: "everything.dev" },
      from: "manifest",
      provenance: "pointer",
      fromCache: false,
    } as never);
    vi.spyOn(initSourceModule, "fetchParentConfig").mockResolvedValue({
      repository: "https://github.com/everything-project/everything-dev",
    } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of wiringTempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const makeUpgradeProjectDir = (ciRef: string | undefined): string => {
    const dir = mkdtempSync(join(tmpdir(), "workflow-ref-drift-upgrade-"));
    wiringTempDirs.push(dir);
    mkdirSync(join(dir, "ui"), { recursive: true });

    writeFileSync(
      join(dir, "bos.app.ts"),
      `export default ${JSON.stringify({
        name: "test-app",
        extends: "bos://dev.everything.near/everything.dev",
        account: "test.near",
        domain: "test.dev",
        release: "2.0.0",
        ui: { path: "ui" },
      })};\n`,
    );

    writeFileSync(
      join(dir, "package.json"),
      `${JSON.stringify({
        name: "monorepo",
        private: true,
        workspaces: {
          packages: ["ui"],
          catalog: {
            "everything-dev": "^2.0.0",
            "every-plugin": "^2.0.0",
          },
        },
        dependencies: {
          "everything-dev": "catalog:",
          "every-plugin": "catalog:",
        },
      })}\n`,
    );

    writeFileSync(join(dir, "ui", "package.json"), `${JSON.stringify({ name: "ui" })}\n`);

    if (ciRef !== undefined) {
      mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
      writeFileSync(join(dir, ".github", "workflows", "ci.yml"), `${wrapper("ci", ciRef)}\n`);
    }

    return dir;
  };

  it("flags drifted wrapper refs in notes and workflowRefDrift without flipping updatesAvailable", async () => {
    const result = await upgradeTemplate(makeUpgradeProjectDir("main"), { dryRun: true });

    expect(result.status).toBe("dry-run");
    expect(result.updatesAvailable).toBe(false);
    expect(result.workflowRefDrift).toHaveLength(1);
    expect(result.workflowRefDrift?.[0]?.path).toBe(".github/workflows/ci.yml");
    expect(result.workflowRefDrift?.[0]?.message).toContain("@main");
    expect(result.workflowRefDrift?.[0]?.message).toContain("@v2.0.0");
    expect(result.notes?.join("\n")).toMatch(
      /workflow-refs: \.github\/workflows\/ci\.yml — pins the framework workflow at @main/,
    );
  });

  it("stays quiet when the wrappers match the authored release pin", async () => {
    const result = await upgradeTemplate(makeUpgradeProjectDir("v2.0.0"), { dryRun: true });

    expect(result.status).toBe("dry-run");
    expect(result.updatesAvailable).toBe(false);
    expect(result.workflowRefDrift).toBeUndefined();
    expect(result.notes?.join("\n") ?? "").not.toMatch(/workflow-refs/);
  });

  it("classifies a tree without wrappers as absent and stays quiet", async () => {
    const result = await upgradeTemplate(makeUpgradeProjectDir(undefined), { dryRun: true });

    expect(result.status).toBe("dry-run");
    expect(result.updatesAvailable).toBe(false);
    expect(result.workflowRefDrift).toBeUndefined();
  });
});
