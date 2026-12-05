import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as platformManifest from "../../src/services/platform/manifest";
import * as fastkvModule from "../../src/services/registry/fastkv";
import type { ResolutionSeams } from "../../src/services/registry/resolution";
import { clearRecommendableReleaseMemo } from "../../src/services/release/recommendable";
import * as initSourceModule from "../../src/services/resolution/init-source";
import * as initModule from "../../src/services/scaffold/init";
import {
  InitFlowService,
  type InitOptions,
  resolveSourceReleaseStamp,
} from "../../src/services/scaffold/init-flow";
import * as httpClient from "../../src/utils/http-client";

const tempDirs: string[] = [];
const warns: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  clearRecommendableReleaseMemo();
  warns.length = 0;
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const CHAIN_REF = "bos://record.near/chain.dev";

function makeSourceDir(version?: string, withConfig = true): string {
  const dir = mkdtempSync(join(tmpdir(), "init-source-release-"));
  tempDirs.push(dir);
  if (withConfig) {
    writeFileSync(
      join(dir, "bos.config.json"),
      `${JSON.stringify({ extends: CHAIN_REF, account: "src.near", domain: "src.dev" })}\n`,
    );
  }
  if (version) {
    mkdirSync(join(dir, "packages", "everything-dev"), { recursive: true });
    writeFileSync(
      join(dir, "packages", "everything-dev", "package.json"),
      `${JSON.stringify({ version })}\n`,
    );
  }
  return dir;
}

function manifestFor(version: string) {
  return platformManifest.composePlatformManifest({
    frameworkVersion: version,
    everyPluginVersion: version,
    imageRef: "ghcr.io/everything-project/everything-dev",
    catalog: { "everything-dev": `^${version}`, "every-plugin": `^${version}` },
    templateInventory: [],
    compatMinChild: "2.0.0-rc.10",
  });
}

interface SeamFixture {
  published: string[];
  countReads?: { n: number };
  failReads?: boolean;
}

function seamsWith(fixture: SeamFixture): Partial<ResolutionSeams> {
  return {
    readManifestTag: async () => {
      const head = fixture.published.at(-1) ?? "9.9.9";
      return { schemaVersion: 1, version: head, digest: "0".repeat(64) };
    },
    readVersionRecord: async (_ref, release) => {
      if (fixture.countReads) fixture.countReads.n += 1;
      if (fixture.failReads) throw new Error("socket hang up");
      return fixture.published.includes(release) ? JSON.stringify(manifestFor(release)) : null;
    },
    listVersionRecords: async () => fixture.published,
  };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    warns.push(args.map(String).join(" "));
  });
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("resolveSourceReleaseStamp — the --source coherence gate", () => {
  it("a published source stamps the release it was cut from", async () => {
    const dir = makeSourceDir("2.0.0-rc.46");
    const gate = await resolveSourceReleaseStamp({
      sourceDir: dir,
      parentConfig: null,
      fetchParent: async () => ({}),
      seams: seamsWith({ published: ["2.0.0-rc.46"] }),
    });
    expect(gate).toEqual({ stamp: "2.0.0-rc.46" });
  });

  it("an unreleased source refuses by default, naming both escapes", async () => {
    const dir = makeSourceDir("2.0.0-rc.48");
    const gate = await resolveSourceReleaseStamp({
      sourceDir: dir,
      parentConfig: null,
      fetchParent: async () => ({}),
      seams: seamsWith({ published: ["2.0.0-rc.46"] }),
    });
    expect(gate.stamp).toBeUndefined();
    expect(gate.refusal).toContain("no published release record");
    expect(gate.refusal).toContain("ahead of everything published");
    expect(gate.refusal).toContain("without --source");
    expect(gate.refusal).toContain("--allow-unreleased-source");
  });

  it("--allow-unreleased-source proceeds loudly with NO release pin and consults nothing", async () => {
    const dir = makeSourceDir("2.0.0-rc.48");
    const reads = { n: 0 };
    const gate = await resolveSourceReleaseStamp({
      sourceDir: dir,
      parentConfig: null,
      allowUnreleasedSource: true,
      seams: seamsWith({ published: [], countReads: reads, failReads: true }),
    });
    expect(gate.refusal).toBeUndefined();
    expect(gate.stamp).toBeUndefined();
    expect(gate.warning).toContain("--allow-unreleased-source");
    expect(gate.warning).toContain("no release pin");
    expect(reads.n).toBe(0);
  });

  it("an undeterminable source version refuses without inferring one", async () => {
    const dir = makeSourceDir(undefined, true);
    const gate = await resolveSourceReleaseStamp({
      sourceDir: dir,
      parentConfig: null,
      fetchParent: async () => ({}),
      seams: seamsWith({ published: ["2.0.0-rc.46"] }),
    });
    expect(gate.stamp).toBeUndefined();
    expect(gate.refusal).toContain("Cannot determine the framework version");
    expect(gate.refusal).toContain("--allow-unreleased-source");
  });

  it("an exact authored release wins over the package version", async () => {
    const dir = makeSourceDir("9.9.9");
    const gate = await resolveSourceReleaseStamp({
      sourceDir: dir,
      parentConfig: { release: "2.0.0-rc.46" },
      fetchParent: async () => ({}),
      seams: seamsWith({ published: ["2.0.0-rc.46"] }),
    });
    expect(gate.stamp).toBe("2.0.0-rc.46");
  });

  it("a range-shaped authored release falls through to the package version", async () => {
    const dir = makeSourceDir("2.0.0-rc.46");
    const gate = await resolveSourceReleaseStamp({
      sourceDir: dir,
      parentConfig: { release: "^2.0.0-rc.14" },
      fetchParent: async () => ({}),
      seams: seamsWith({ published: ["2.0.0-rc.46"] }),
    });
    expect(gate.stamp).toBe("2.0.0-rc.46");
  });

  it("an unreadable registry refuses with the escape instead of claiming absence", async () => {
    const dir = makeSourceDir("2.0.0-rc.48");
    const gate = await resolveSourceReleaseStamp({
      sourceDir: dir,
      parentConfig: null,
      fetchParent: async () => ({}),
      seams: seamsWith({ published: [], failReads: true }),
    });
    expect(gate.refusal).toContain("could not be read");
    expect(gate.refusal).toContain("--allow-unreleased-source");
  });
});

describe("init flow wiring — the gate sits before the template source", () => {
  function flowService() {
    return Effect.runPromise(Effect.provide(InitFlowService, InitFlowService.Live));
  }

  const parentConfig = {
    title: "t",
    description: "d",
    plugins: {},
  } as unknown as InitOptions["parentConfig"];

  function baseInput(source?: string): InitOptions {
    const directory = mkdtempSync(join(tmpdir(), "init-source-flow-"));
    tempDirs.push(directory);
    return {
      directory,
      extends: "bos://dev.everything.near/everything.dev",
      account: "child.near",
      domain: "child.dev",
      noInstall: true,
      ...(source ? { source } : {}),
    } as InitOptions;
  }

  beforeEach(() => {
    vi.spyOn(httpClient, "fetchJsonOrNull").mockResolvedValue(null);
    vi.spyOn(fastkvModule, "fetchRegistryKey").mockResolvedValue(null);
    vi.spyOn(fastkvModule, "fetchRegistryKeyOrNull").mockResolvedValue(null);
    vi.spyOn(fastkvModule, "fetchBosConfigFromFastKv").mockResolvedValue({} as never);
    vi.spyOn(initSourceModule, "fetchParentConfig").mockResolvedValue({} as never);
  });

  it("an unreleased source refuses before any template resolution", async () => {
    const sourceDir = makeSourceDir("2.0.0-rc.48");
    const spy = vi
      .spyOn(initModule, "resolveSourceDir")
      .mockRejectedValue(new Error("sentinel-stop"));
    const flow = await flowService();
    const result = await Effect.runPromise(
      flow.run({
        ...baseInput(sourceDir),
        parentConfig,
      } as InitOptions),
    );
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.error).toContain("no published release record");
      expect(result.error).toContain("--allow-unreleased-source");
    }
    expect(spy).not.toHaveBeenCalled();
    expect(warns.join("\n")).toContain("no published release record");
  });

  it("--allow-unreleased-source proceeds through to the template phase with a warning", async () => {
    const sourceDir = makeSourceDir("2.0.0-rc.48");
    const spy = vi.spyOn(initModule, "resolveSourceDir").mockImplementation(async (opts) => {
      expect(opts.source).toBe(sourceDir);
      throw new Error("sentinel-stop");
    });
    const flow = await flowService();
    const result = await Effect.runPromise(
      flow.run({
        ...baseInput(sourceDir),
        parentConfig,
        allowUnreleasedSource: true,
      } as InitOptions),
    );
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.error).toContain("sentinel-stop");
    }
    expect(spy).toHaveBeenCalledTimes(1);
    expect(warns.join("\n")).toContain("--allow-unreleased-source");
  });

  it("without --source the template is cut from the release tag (regression)", async () => {
    vi.spyOn(platformManifest, "resolvePlatformManifest").mockResolvedValue({
      manifest: manifestFor("2.0.0-rc.46"),
      source: { account: "dev.everything.near", gateway: "everything.dev" },
      fromCache: false,
      provenance: "record",
    });
    const spy = vi.spyOn(initModule, "resolveSourceDir").mockImplementation(async (opts) => {
      expect(opts.ref).toBe("v2.0.0-rc.46");
      expect(opts.source).toBeUndefined();
      throw new Error("sentinel-stop");
    });
    const flow = await flowService();
    const result = await Effect.runPromise(
      flow.run({
        ...baseInput(),
        parentConfig,
      } as InitOptions),
    );
    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.error).toContain("sentinel-stop");
    }
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
