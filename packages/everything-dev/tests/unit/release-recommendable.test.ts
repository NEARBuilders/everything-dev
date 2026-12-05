import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as platformManifest from "../../src/services/platform/manifest";
import type { ResolutionSeams } from "../../src/services/registry/resolution";
import {
  clearRecommendableReleaseMemo,
  recommendableRelease,
} from "../../src/services/release/recommendable";
import {
  readExtendedRootSource,
  resolveLatestReleaseForUpgrade,
} from "../../src/services/scaffold/upgrade-source";

const CHAIN_REF = "bos://record.near/chain.dev";
const tempDirs: string[] = [];

afterEach(() => {
  clearRecommendableReleaseMemo();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeDir(release?: string, withPackageJson = false): string {
  const dir = mkdtempSync(join(tmpdir(), "recommendable-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "bos.config.json"),
    `${JSON.stringify(
      {
        extends: CHAIN_REF,
        account: "child.near",
        domain: "child.dev",
        ...(release ? { release } : {}),
      },
      null,
      2,
    )}\n`,
  );
  if (withPackageJson) {
    writeFileSync(
      join(dir, "package.json"),
      `${JSON.stringify({
        name: "child",
        private: true,
        dependencies: { "everything-dev": "^2.0.0-rc.14", "every-plugin": "^2.0.0-rc.14" },
      })}\n`,
    );
  }
  return dir;
}

function makeRootDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "recommendable-root-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "bos.config.json"),
    `${JSON.stringify({ account: "self.near", domain: "self.dev" })}\n`,
  );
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
  listed?: string[];
  failReads?: boolean;
  tagVersion?: string;
  countReads?: { n: number };
}

function seamsWith(fixture: SeamFixture): Partial<ResolutionSeams> {
  return {
    readManifestTag: async () => {
      const head = fixture.tagVersion ?? fixture.published.at(-1) ?? "9.9.9";
      const text = JSON.stringify(manifestFor(head));
      return {
        schemaVersion: 1,
        version: head,
        digest: createHash("sha256").update(text).digest("hex"),
      };
    },
    readVersionRecord: async (_ref, release) => {
      if (fixture.countReads) fixture.countReads.n += 1;
      if (fixture.failReads) throw new Error("socket hang up");
      return fixture.published.includes(release) ? JSON.stringify(manifestFor(release)) : null;
    },
    listVersionRecords: async () => fixture.listed ?? fixture.published,
  };
}

describe("recommendableRelease", () => {
  it("a target whose version record is published in the extends chain is recommendable", async () => {
    const dir = makeDir();
    const outcome = await recommendableRelease(dir, "2.0.0-rc.46", {
      seams: seamsWith({ published: ["2.0.0-rc.46"] }),
    });
    expect(outcome).toEqual({ recommendable: true });
  });

  it("an npm-only target — no record anywhere in the chain — is record-absent", async () => {
    const dir = makeDir();
    const outcome = await recommendableRelease(dir, "2.0.0-rc.47", {
      seams: seamsWith({ published: ["2.0.0-rc.46"] }),
    });
    expect(outcome.recommendable).toBe(false);
    if (!outcome.recommendable) {
      expect(outcome.reason).toBe("record-absent");
      expect(outcome.detail).toContain("no version record");
    }
  });

  it("a failed record read is record-unreadable — distinct from absent", async () => {
    const dir = makeDir();
    const outcome = await recommendableRelease(dir, "2.0.0-rc.47", {
      seams: seamsWith({ published: [], failReads: true }),
    });
    expect(outcome.recommendable).toBe(false);
    if (!outcome.recommendable) {
      expect(outcome.reason).toBe("record-unreadable");
      expect(outcome.detail).toContain("socket hang up");
    }
  });

  it("a directory with no authored config cannot consult a chain — recommendable", async () => {
    const dir = mkdtempSync(join(tmpdir(), "recommendable-empty-"));
    tempDirs.push(dir);
    const outcome = await recommendableRelease(dir, "2.0.0-rc.47", {
      seams: seamsWith({ published: [], failReads: true }),
    });
    expect(outcome).toEqual({ recommendable: true });
  });

  it("a root runtime (no extends) consults its own version records", async () => {
    const dir = makeRootDir();
    const reads = { n: 0 };
    const published = await recommendableRelease(dir, "2.0.0-rc.46", {
      seams: seamsWith({ published: ["2.0.0-rc.46"], countReads: reads }),
    });
    expect(published).toEqual({ recommendable: true });
    expect(reads.n).toBe(1);
    const absent = await recommendableRelease(dir, "2.0.0-rc.47", {
      seams: seamsWith({ published: ["2.0.0-rc.46"] }),
    });
    expect(absent.recommendable).toBe(false);
    if (!absent.recommendable) expect(absent.reason).toBe("record-absent");
  });

  it("repeats within the TTL reuse the memo — one registry read", async () => {
    const dir = makeDir();
    const reads = { n: 0 };
    const seams = seamsWith({ published: ["2.0.0-rc.46"], countReads: reads });
    await recommendableRelease(dir, "2.0.0-rc.46", { seams });
    await recommendableRelease(dir, "2.0.0-rc.46", { seams });
    expect(reads.n).toBe(1);
  });

  it("cacheTtlMs 0 bypasses the memo", async () => {
    const dir = makeDir();
    const reads = { n: 0 };
    const seams = seamsWith({ published: ["2.0.0-rc.46"], countReads: reads });
    await recommendableRelease(dir, "2.0.0-rc.46", { seams, cacheTtlMs: 0 });
    await recommendableRelease(dir, "2.0.0-rc.46", { seams, cacheTtlMs: 0 });
    expect(reads.n).toBe(2);
  });
});

describe("upgrade parity — a surfaced target always has a record", () => {
  it("a range pin whose highest candidate lacks a record resolves to the highest published one", async () => {
    const dir = makeDir("^2.0.0-rc.14", true);
    const source = await readExtendedRootSource(dir, {
      fetchParent: async () => ({}),
      seams: seamsWith({
        published: ["2.0.0-rc.14", "2.0.0-rc.16"],
        listed: ["2.0.0-rc.17", "2.0.0-rc.16", "2.0.0-rc.14"],
      }),
    });
    expect(source.platform.manifest.frameworkVersion).toBe("2.0.0-rc.16");
    expect(source.authoredRange).toEqual({ range: "^2.0.0-rc.14", resolvesTo: "2.0.0-rc.16" });
  });

  it("no candidate in the window has a record — no range target surfaces", async () => {
    const dir = makeDir("^2.0.0-rc.14", true);
    const source = await readExtendedRootSource(dir, {
      fetchParent: async () => ({}),
      seams: seamsWith({
        published: ["2.0.0-rc.16"],
        listed: ["2.0.0-rc.17"],
      }),
    });
    expect(source.authoredRange).toBeUndefined();
  });

  it("the Latest tag naming a record-less release fails loud before any upgrade work", async () => {
    const dir = makeDir();
    const error = await resolveLatestReleaseForUpgrade({
      localConfig: { extends: CHAIN_REF },
      configDir: dir,
      options: {
        fetchParent: async () => ({}),
        seams: seamsWith({ published: [], tagVersion: "2.0.0-rc.47" }),
      },
    }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("2.0.0-rc.47");
    expect((error as Error).message).toContain("version record is not published");
  });

  it("the Latest tag naming a published release verifies and resolves", async () => {
    const dir = makeDir();
    const platform = await resolveLatestReleaseForUpgrade({
      localConfig: { extends: CHAIN_REF },
      configDir: dir,
      options: {
        fetchParent: async () => ({}),
        seams: seamsWith({ published: ["2.0.0-rc.46"], tagVersion: "2.0.0-rc.46" }),
      },
    });
    expect(platform.manifest.frameworkVersion).toBe("2.0.0-rc.46");
    expect(platform.fromCache).toBe(false);
    expect(platform.provenance).toBe("pointer");
  });
});
