import process from "node:process";
import { describe, expect, it } from "vitest";
import {
  FRAMEWORK_HOME,
  frameworkHomeFromEnv,
  frameworkImageRef,
  frameworkIssueUrl,
  frameworkRepoUrl,
  resolveFrameworkHome,
} from "../../src/services/framework-home";
import { composePlatformManifest } from "../../src/services/platform/manifest";

describe("framework-home", () => {
  it("pins the real external home — the rename alarm, everything else derives (#1256)", () => {
    expect(FRAMEWORK_HOME).toBe("everything-project/everything-dev");
  });

  it("derives the URL family from the home", () => {
    expect(frameworkRepoUrl()).toBe(`https://github.com/${FRAMEWORK_HOME}`);
    expect(frameworkIssueUrl()).toBe(`https://github.com/${FRAMEWORK_HOME}/issues`);
    expect(frameworkImageRef()).toBe(`ghcr.io/${FRAMEWORK_HOME}`);
    expect(frameworkImageRef("Fork/Repo")).toBe("ghcr.io/fork/repo");
  });

  it("resolves record homes over the constant fallback", () => {
    expect(resolveFrameworkHome(undefined)).toBe(FRAMEWORK_HOME);
    expect(resolveFrameworkHome("fork/everything-dev")).toBe("fork/everything-dev");
  });

  it("reads the train environment", () => {
    expect(frameworkHomeFromEnv({})).toBeUndefined();
    expect(frameworkHomeFromEnv({ GITHUB_REPOSITORY: "Fork/Repo" })).toBe("fork/repo");
    expect(frameworkHomeFromEnv({ GITHUB_REPOSITORY: "not-a-slug" })).toBeUndefined();
  });
});

describe("composePlatformManifest frameworkHome", () => {
  const base = {
    frameworkVersion: "1.2.3",
    everyPluginVersion: "1.0.0",
    catalog: {},
    templateInventory: [],
    compatMinChild: "1.2.3",
  };

  it("stamps the constant home outside CI and derives the image ref", () => {
    const manifest = composePlatformManifest(base);
    expect(manifest.frameworkHome).toBe(FRAMEWORK_HOME);
    expect(manifest.image.ref).toBe(frameworkImageRef());
  });

  it("prefers an explicit home and derives the image ref from it", () => {
    const manifest = composePlatformManifest({ ...base, frameworkHome: "fork/repo" });
    expect(manifest.frameworkHome).toBe("fork/repo");
    expect(manifest.image.ref).toBe("ghcr.io/fork/repo");
  });

  it("stamps the environment home over the constant", () => {
    const previous = process.env.GITHUB_REPOSITORY;
    process.env.GITHUB_REPOSITORY = "fork/repo";
    try {
      const manifest = composePlatformManifest(base);
      expect(manifest.frameworkHome).toBe("fork/repo");
      expect(manifest.image.ref).toBe("ghcr.io/fork/repo");
    } finally {
      if (previous === undefined) delete process.env.GITHUB_REPOSITORY;
      else process.env.GITHUB_REPOSITORY = previous;
    }
  });
});
