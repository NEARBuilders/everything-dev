import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { warnIfOutdated } from "../../src/cli/status";
import * as configModule from "../../src/config";
import * as stalenessModule from "../../src/infra/staleness";
import * as platformManifest from "../../src/services/platform/manifest";
import * as fastkvModule from "../../src/services/registry/fastkv";
import * as initSourceModule from "../../src/services/resolution/init-source";
import * as snapshotModule from "../../src/services/scaffold/snapshot";
import { getStatus } from "../../src/services/status";
import * as httpClient from "../../src/utils/http-client";

const tempDirs: string[] = [];
const PARENT_REF = "bos://parent.near/parent.dev";

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function manifestFor(version: string) {
  return platformManifest.composePlatformManifest({
    frameworkVersion: version,
    everyPluginVersion: version,
    imageRef: "ghcr.io/everything-project/everything-dev",
    catalog: { "everything-dev": `^${version}`, "every-plugin": `^${version}` },
    templateInventory: [],
    compatMinChild: version,
  });
}

function makeProjectDir(installed: string): string {
  const dir = mkdtempSync(join(tmpdir(), "status-update-target-"));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, "bos.config.json"),
    `${JSON.stringify({ extends: PARENT_REF, account: "child.near", domain: "child.dev" })}\n`,
  );
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify({
      name: "child",
      private: true,
      dependencies: { "everything-dev": `^${installed}`, "every-plugin": `^${installed}` },
    })}\n`,
  );
  return dir;
}

function mockNpmLatest(version: string) {
  vi.spyOn(httpClient, "fetchJsonOrNull").mockImplementation(async (url: string) => {
    if (url.endsWith("/latest")) return { version };
    if (url.startsWith("https://registry.npmjs.org/")) {
      return { "dist-tags": { latest: "1.53.2", rc: version } };
    }
    return null;
  });
}

function mockRegistryRecords(records: Record<string, unknown>) {
  const read = async (_account: string, _gateway: string, keyPath: string) =>
    records[keyPath] ?? null;
  vi.spyOn(fastkvModule, "fetchRegistryKey").mockImplementation(read);
  vi.spyOn(fastkvModule, "fetchRegistryKeyOrNull").mockImplementation(read);
  vi.spyOn(fastkvModule, "fetchBosConfigFromFastKv").mockResolvedValue({} as never);
  vi.spyOn(initSourceModule, "fetchParentConfig").mockResolvedValue({} as never);
}

beforeEach(() => {
  vi.spyOn(configModule, "readAuthoredConfigInput").mockImplementation(
    async () => ({ extends: PARENT_REF, account: "child.near", domain: "child.dev" }) as never,
  );
  vi.spyOn(snapshotModule, "readSnapshot").mockResolvedValue(null);
  vi.spyOn(stalenessModule, "checkEnvironmentStaleness").mockResolvedValue({
    findings: [],
  } as never);
  mockNpmLatest("2.0.0-rc.47");
  mockRegistryRecords({});
});

describe("getStatus — the update target is classified against the release records", () => {
  it("npm-ahead-of-records → updateTarget null with the blocked note", async () => {
    const dir = makeProjectDir("2.0.0-rc.46");
    const result = await getStatus(dir);
    expect(result.status).toBe("ok");
    expect(result.updateTarget).toBeNull();
    expect(result.blockedUpdate).toContain("2.0.0-rc.47");
    expect(result.blockedUpdate).toContain("never published");
    expect(result.blockedUpdate).toContain("stay pinned");
  });

  it("a recommendable npm target carries updateTarget for the advice", async () => {
    const dir = makeProjectDir("2.0.0-rc.46");
    mockRegistryRecords({
      "versions/2.0.0-rc.47.json": manifestFor("2.0.0-rc.47"),
    });
    const result = await getStatus(dir);
    expect(result.updateTarget).toBe("2.0.0-rc.47");
    expect(result.blockedUpdate).toBeUndefined();
  });

  it("a current install consults no registry — no target classification at all", async () => {
    const dir = makeProjectDir("2.0.0-rc.47");
    const recordSpy = vi.spyOn(fastkvModule, "fetchRegistryKey");
    const result = await getStatus(dir);
    expect(recordSpy).not.toHaveBeenCalled();
    expect(result.updateTarget).toBeUndefined();
    expect(result.blockedUpdate).toBeUndefined();
  });

  it("an unreadable registry withholds advice without claiming the record is absent", async () => {
    const dir = makeProjectDir("2.0.0-rc.46");
    vi.spyOn(fastkvModule, "fetchRegistryKey").mockRejectedValue(
      new Error("registry read failed: socket hang up"),
    );
    vi.spyOn(fastkvModule, "fetchRegistryKeyOrNull").mockRejectedValue(
      new Error("registry read failed: socket hang up"),
    );
    vi.spyOn(fastkvModule, "fetchBosConfigFromFastKv").mockResolvedValue({} as never);
    vi.spyOn(initSourceModule, "fetchParentConfig").mockResolvedValue({} as never);
    const result = await getStatus(dir);
    expect(result.updateTarget).toBeNull();
    expect(result.blockedUpdate).toContain("could not be verified");
    expect(result.blockedUpdate).not.toContain("never published");
  });
});

describe("warnIfOutdated — the renderer contract", () => {
  function lineOf(spy: ReturnType<typeof vi.spyOn>): string {
    return spy.mock.calls.map((call) => call.map(String).join(" ")).join("\n");
  }

  it("renders the blocked note instead of the upgrade advice when the target is not recommendable", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    await warnIfOutdated(
      {
        status: async () => ({
          status: "ok",
          packages: [
            {
              name: "everything-dev",
              installed: "2.0.0-rc.46",
              latest: "2.0.0-rc.47",
              isLinked: false,
            },
          ],
          updateTarget: null,
          blockedUpdate:
            "2.0.0-rc.47 is published to npm but its release record never published — not a valid upgrade target yet; stay pinned",
        }),
      },
      "build",
    );
    const out = lineOf(logSpy);
    expect(out).toContain("not a valid upgrade target yet");
    expect(out).not.toContain("Run");
    expect(out).not.toContain("bos upgrade");
  });

  it("renders the normal upgrade advice for a recommendable target", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    await warnIfOutdated(
      {
        status: async () => ({
          status: "ok",
          packages: [
            {
              name: "everything-dev",
              installed: "2.0.0-rc.46",
              latest: "2.0.0-rc.47",
              isLinked: false,
            },
          ],
          updateTarget: "2.0.0-rc.47",
        }),
      },
      "build",
    );
    const out = lineOf(logSpy);
    expect(out).toContain("Run");
    expect(out).toContain("bos upgrade");
    expect(out).not.toContain("not a valid upgrade target");
  });

  it("a current install prints nothing", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    await warnIfOutdated(
      {
        status: async () => ({
          status: "ok",
          packages: [
            {
              name: "everything-dev",
              installed: "2.0.0-rc.47",
              latest: "2.0.0-rc.47",
              isLinked: false,
            },
          ],
        }),
      },
      "build",
    );
    expect(lineOf(logSpy)).not.toContain("Outdated");
  });

  it("a child deliberately pinned to the record-less version itself stays silent", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    await warnIfOutdated(
      {
        status: async () => ({
          status: "ok",
          packages: [
            {
              name: "everything-dev",
              installed: "2.0.0-rc.47",
              latest: "2.0.0-rc.47",
              isLinked: false,
            },
          ],
          updateTarget: null,
          blockedUpdate: "never reached — not behind",
        }),
      },
      "build",
    );
    expect(lineOf(logSpy)).not.toContain("not behind");
    expect(lineOf(logSpy)).not.toContain("Outdated");
  });
});
