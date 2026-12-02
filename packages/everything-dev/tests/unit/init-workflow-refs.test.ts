import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { stampWorkflowRefs } from "../../src/services/scaffold/sync";

let tmpRoot: string;

afterEach(() => {
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

const WRAPPER = [
  "jobs:",
  "  ci:",
  "    uses: everything-project/everything-dev/.github/workflows/consumer-ci.yml@main",
  "  checkout:",
  "    uses: actions/checkout@main",
].join("\n");

function scaffoldWrappers(files: Record<string, string>): string {
  tmpRoot = mkdtempSync(join(tmpdir(), "init-workflow-refs-"));
  mkdirSync(join(tmpRoot, ".github", "workflows"), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(tmpRoot, ".github", "workflows", name), `${content}\n`);
  }
  return join(tmpRoot, ".github", "workflows", "ci.yml");
}

describe("stampWorkflowRefs (init-side, #1069)", () => {
  it("pins the copied wrappers to the release tag and leaves third-party @main alone", () => {
    const file = scaffoldWrappers({ "ci.yml": WRAPPER });

    const unpinned = stampWorkflowRefs(tmpRoot, "v2.0.0-rc.46");

    expect(unpinned).toEqual([]);
    const content = readFileSync(file, "utf-8");
    expect(content).toContain("consumer-ci.yml@v2.0.0-rc.46");
    expect(content).not.toContain("consumer-ci.yml@main");
    expect(content).toContain("actions/checkout@main");
  });

  it("covers every wrapper workflow in the copied tree", () => {
    scaffoldWrappers({
      "ci.yml": WRAPPER,
      "deploy.yml":
        "jobs:\n  deploy:\n    uses: everything-project/everything-dev/.github/workflows/consumer-deploy.yml@main\n",
      "staging.yml":
        "jobs:\n  staging:\n    uses: everything-project/everything-dev/.github/workflows/consumer-staging.yml@main\n",
    });

    expect(stampWorkflowRefs(tmpRoot, "v2.0.0-rc.46")).toEqual([]);
    for (const name of ["ci.yml", "deploy.yml", "staging.yml"]) {
      const content = readFileSync(join(tmpRoot, ".github", "workflows", name), "utf-8");
      expect(content).not.toMatch(/everything-dev\/\.github\/workflows\/[^\s@]+@main\b/);
    }
  });

  it("keeps @main and reports the file when no pin resolved (--source scaffolds)", () => {
    const file = scaffoldWrappers({ "ci.yml": WRAPPER });

    const unpinned = stampWorkflowRefs(tmpRoot);

    expect(unpinned).toEqual([".github/workflows/ci.yml"]);
    expect(readFileSync(file, "utf-8")).toContain("consumer-ci.yml@main");
  });

  it("reports nothing when the wrappers carry no framework @main ref", () => {
    scaffoldWrappers({
      "ci.yml": WRAPPER.replace("consumer-ci.yml@main", "consumer-ci.yml@v2.0.0-rc.45"),
    });

    expect(stampWorkflowRefs(tmpRoot, "v2.0.0-rc.46")).toEqual([]);
  });

  it("is a no-op on a tree without workflow wrappers (minimal scaffold)", () => {
    tmpRoot = join(tmpdir(), "init-workflow-refs-");
    mkdirSync(tmpRoot, { recursive: true });

    expect(stampWorkflowRefs(tmpRoot, "v2.0.0-rc.46")).toEqual([]);
  });
});
