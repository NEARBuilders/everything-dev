import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  type Manifest,
  ManifestSchema,
  manifestTagOf,
} from "../../src/services/platform/manifest-schema";
import {
  type ResolutionQuery,
  type ResolutionSeams,
  resolveRelease,
} from "../../src/services/registry/resolution";

const ROOT = "bos://dev.everything.near/everything.dev";

function manifest(frameworkVersion: string): Manifest {
  return ManifestSchema.parse({
    schemaVersion: 1,
    kind: "everything-dev/platform-manifest",
    frameworkVersion,
    everyPluginVersion: "1.0.0",
    image: { ref: "ghcr.io/everything-project/everything-dev", tags: [`v${frameworkVersion}`] },
    catalog: { effect: "4.0.0" },
    sharedDeps: {},
    templateInventory: [],
    compat: { minChild: "1.0.0" },
  });
}

/** A seam set over in-memory homes: one runtime (ROOT) with an optional tag
 * and version records; the extends chain is a single-node config pointing at
 * it. `throwOnRecord`/`throwOnTag` simulate an unreachable registry. */
function harness(opts?: {
  tag?: unknown;
  records?: Record<string, Manifest>;
  throwOnTag?: Error;
  throwOnRecord?: Error;
  cache?: { pin?: string; fresh?: boolean };
}) {
  const recordTexts: Record<string, string> = {};
  for (const [version, record] of Object.entries(opts?.records ?? {})) {
    recordTexts[version] = JSON.stringify(record);
  }
  const seams: Partial<ResolutionSeams> = {
    readManifestTag: async () => {
      if (opts?.throwOnTag) throw opts.throwOnTag;
      return opts?.tag ?? null;
    },
    readVersionRecord: async (_ref, release) => {
      if (opts?.throwOnRecord) throw opts.throwOnRecord;
      return recordTexts[release] ?? null;
    },
    parseManifest: (value) => ManifestSchema.parse(value),
    fetchParent: async () => null,
    cacheRead: (pin) => {
      if (!opts?.cache) return { state: "miss" };
      const record = {
        schemaVersion: 1,
        kind: "everything-dev/platform-manifest-cache" as const,
        resolvedAt: new Date(opts.cache.fresh === false ? 0 : Date.now()).toISOString(),
        source: { account: "dev.everything.near", gateway: "everything.dev" },
        manifest: manifest(opts.cache.pin ?? "1.0.0"),
        provenance: "record" as const,
      };
      const pinMatch = pin === undefined || record.manifest.frameworkVersion === pin;
      if (!pinMatch) return { state: "stale", record };
      return opts.cache.fresh === false ? { state: "stale", record } : { state: "hit", record };
    },
    cacheWrite: () => {},
    lastWriteAt: async () => "2026-08-20T00:00:00.000Z",
  };
  const localConfig = { extends: "bos://dev.everything.near/everything.dev" };
  return { seams, localConfig };
}

const pinned = (release: string): ResolutionQuery => ({ kind: "Pinned", release });

describe("resolveRelease — the resolution state machine (ticket 03)", () => {
  it("Pinned, version record serves on the root → Resolved(from: version)", async () => {
    const h = harness({ records: { "2.0.0": manifest("2.0.0") } });
    const outcome = await resolveRelease({
      query: pinned("2.0.0"),
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Resolved",
      from: "version",
      provenance: "record",
      fromCache: false,
      source: { account: "dev.everything.near", gateway: "everything.dev" },
    });
  });

  it("the thin-tag digest chain verifies the record's bytes — mismatch is Unresolved, never a silent pass", async () => {
    const record = manifest("3.0.0");
    const digest = createHash("sha256").update(JSON.stringify(record)).digest("hex");
    const good = harness({
      tag: { version: "3.0.0", digest },
      records: { "3.0.0": record },
    });
    const resolved = await resolveRelease({
      query: { kind: "Latest" },
      localConfig: good.localConfig,
      seams: good.seams,
    });
    expect(resolved).toMatchObject({
      state: "Resolved",
      from: "manifest",
      provenance: "pointer",
    });

    const tampered = harness({
      tag: { version: "3.0.0", digest },
      records: { "3.0.0": manifest("3.0.1") }, // different bytes, same claimed digest
    });
    const outcome = await resolveRelease({
      query: { kind: "Latest" },
      localConfig: tampered.localConfig,
      seams: tampered.seams,
    });
    expect(outcome).toMatchObject({ state: "Unresolved", reason: "integrityFailure" });
  });

  it("a thin tag whose record is absent is Unresolved(absent), not a pass", async () => {
    const h = harness({ tag: { version: "3.0.0", digest: "beef" } });
    const outcome = await resolveRelease({
      query: { kind: "Latest" },
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({ state: "Unresolved", reason: "absent" });
    if (outcome.state === "Unresolved") {
      expect(outcome.detail).toContain("3.0.0");
    }
  });

  it("a pinned record read failure with a fresh pin-matched cache → the cache stand-in", async () => {
    const h = harness({
      throwOnRecord: new Error("registry unreachable"),
      cache: { pin: "2.0.0", fresh: true },
    });
    // the cached manifest must BE the pinned release — harness builds it from cache.pin
    const outcome = await resolveRelease({
      query: pinned("2.0.0"),
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({ state: "Resolved", from: "cache", fromCache: true });
  });

  it("a pinned record read failure with a cache that is NOT the pin → Unresolved(unreachable)", async () => {
    const h = harness({
      throwOnRecord: new Error("registry unreachable"),
      cache: { pin: "1.0.0", fresh: true }, // cached release ≠ the pinned 2.0.0
    });
    const outcome = await resolveRelease({
      query: pinned("2.0.0"),
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Unresolved",
      reason: "unreachable",
      context: { failureAt: { account: "dev.everything.near", gateway: "everything.dev" } },
    });
  });

  it("a pinned record miss across the chain is Unresolved(absent) — the cache never stands in for a clean miss", async () => {
    const h = harness({ records: {}, cache: { pin: "2.0.0", fresh: true } });
    const outcome = await resolveRelease({
      query: pinned("2.0.0"),
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    // #574 semantics: absence means the release leg never published — the
    // actionable error, not a masked stand-in.
    expect(outcome).toMatchObject({ state: "Unresolved", reason: "absent" });
    if (outcome.state === "Unresolved") {
      expect(outcome.detail).toContain("2.0.0");
    }
  });

  it("cold cache + absent → Unresolved naming the chain and the dead end", async () => {
    const h = harness({ tag: null, records: {} });
    const outcome = await resolveRelease({
      query: { kind: "Latest" },
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Unresolved",
      reason: "absent",
      context: {
        chain: [ROOT],
        tagServes: "none",
        deadEnd: { ref: ROOT, lastWrite: "2026-08-20T00:00:00.000Z" },
      },
    });
  });

  it("Latest, tag absent + fresh cache → the cache stand-in", async () => {
    const h = harness({ tag: null, cache: { fresh: true } });
    const outcome = await resolveRelease({
      query: { kind: "Latest" },
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Resolved",
      from: "cache",
      provenance: "record",
      fromCache: true,
    });
  });

  it("Latest, tag absent + stale cache → Unresolved", async () => {
    const h = harness({ tag: null, cache: { fresh: false } });
    const outcome = await resolveRelease({
      query: { kind: "Latest" },
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Unresolved",
      reason: "absent",
      context: { deadEnd: { ref: ROOT } },
    });
  });

  it("Latest + unreachable tag home → Unresolved(unreachable) with the failure node named", async () => {
    const h = harness({ throwOnTag: new Error("FastKV request failed") });
    const outcome = await resolveRelease({
      query: { kind: "Latest" },
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Unresolved",
      reason: "unreachable",
      detail: "FastKV request failed",
      context: {
        failureAt: { account: "dev.everything.near", gateway: "everything.dev" },
      },
    });
  });

  it("a full (pre-cutover) tag → strict rejection: Unresolved(absent) naming the redeploy floor", async () => {
    const h = harness({ tag: manifest("1.5.0") });
    const outcome = await resolveRelease({
      query: { kind: "Latest" },
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Unresolved",
      reason: "absent",
      detail:
        "the runtime you extend publishes a pre-cutover composition — it must redeploy on ≥ 2.0.0-rc.37",
      context: { tagServes: "full" },
    });
  });

  it("a thin tag whose digest mismatches the record's bytes → Unresolved(integrityFailure)", async () => {
    const record = manifest("2.0.0-rc.37");
    const h = harness({
      tag: { schemaVersion: 1, version: "2.0.0-rc.37", digest: "deadbeef" },
      records: { "2.0.0-rc.37": record },
    });
    const outcome = await resolveRelease({
      query: { kind: "Latest" },
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Unresolved",
      reason: "integrityFailure",
      context: { tagServes: "thin" },
    });
  });

  it("a thin tag + byte-identical record → Resolved through the digest chain", async () => {
    const record = manifest("2.0.0-rc.37");
    const tag = manifestTagOf(record, JSON.stringify(record));
    const h = harness({
      tag,
      records: { "2.0.0-rc.37": record },
    });
    const outcome = await resolveRelease({
      query: { kind: "Latest" },
      localConfig: h.localConfig,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Resolved",
      from: "manifest",
      provenance: "pointer",
      fromCache: false,
    });
    expect(outcome.state === "Resolved" && outcome.manifest.frameworkVersion).toBe("2.0.0-rc.37");
  });
});

describe("resolveRelease — Range queries (issue #586 plan 079 phase 1)", () => {
  interface ChainNode {
    account: string;
    gateway: string;
    versions?: string[];
    records?: Record<string, Manifest>;
    config?: Record<string, unknown>;
    failRecordReads?: Error;
  }

  function chainHarness(nodes: ChainNode[], cache?: { pin?: string; fresh?: boolean }) {
    const byNode = new Map(nodes.map((n) => [`${n.account}/${n.gateway}`, n]));
    const recordTexts = new Map<string, Map<string, string>>();
    for (const node of nodes) {
      const texts = new Map<string, string>();
      for (const [version, record] of Object.entries(node.records ?? {})) {
        texts.set(version, JSON.stringify(record));
      }
      recordTexts.set(`${node.account}/${node.gateway}`, texts);
    }
    const walkParent = async (account: string, gateway: string) =>
      byNode.get(`${account}/${gateway}`)?.config ?? null;
    const seams: Partial<ResolutionSeams> = {
      readManifestTag: async () => null,
      readVersionRecord: async (ref, release) => {
        const node = byNode.get(`${parseRefAccount(ref)}/${parseRefGateway(ref)}`);
        if (node?.failRecordReads) throw node.failRecordReads;
        return (
          recordTexts.get(`${parseRefAccount(ref)}/${parseRefGateway(ref)}`)?.get(release) ?? null
        );
      },
      listVersionRecords: async (ref) =>
        byNode.get(`${parseRefAccount(ref)}/${parseRefGateway(ref)}`)?.versions ?? [],
      parseManifest: (value) => ManifestSchema.parse(value),
      cacheRead: (pin) => {
        if (!cache) return { state: "miss" };
        const record = {
          schemaVersion: 1,
          kind: "everything-dev/platform-manifest-cache" as const,
          resolvedAt: new Date(cache.fresh === false ? 0 : Date.now()).toISOString(),
          source: { account: "dev.everything.near", gateway: "everything.dev" },
          manifest: manifest(cache.pin ?? "1.0.0"),
          provenance: "record" as const,
        };
        const pinMatch = pin === undefined || record.manifest.frameworkVersion === pin;
        if (!pinMatch) return { state: "stale", record };
        return cache.fresh === false ? { state: "stale", record } : { state: "hit", record };
      },
      cacheWrite: () => {},
      lastWriteAt: async () => "2026-08-20T00:00:00.000Z",
    };
    return { seams, fetchParent: walkParent };
  }

  function parseRefAccount(ref: string): string {
    return ref.replace(/^bos:\/\//, "").split("/")[0];
  }

  function parseRefGateway(ref: string): string {
    return ref.replace(/^bos:\/\//, "").split("/")[1];
  }

  const child = { extends: "bos://child.near/child" };
  const rootChild = { extends: "bos://root.near/root" };

  it("the highest satisfying release wins regardless of chain scan order", async () => {
    const rootVersions = ["2.0.0-rc.14", "2.0.0-rc.22"];
    const childVersions = ["2.0.0-rc.20"];
    const manifests = {
      "2.0.0-rc.14": manifest("2.0.0-rc.14"),
      "2.0.0-rc.20": manifest("2.0.0-rc.20"),
      "2.0.0-rc.22": manifest("2.0.0-rc.22"),
    };

    const childThenRoot = chainHarness([
      {
        account: "child.near",
        gateway: "child",
        versions: childVersions,
        records: { "2.0.0-rc.20": manifests["2.0.0-rc.20"] },
        config: { extends: "bos://root.near/root" },
      },
      {
        account: "root.near",
        gateway: "root",
        versions: rootVersions,
        records: {
          "2.0.0-rc.14": manifests["2.0.0-rc.14"],
          "2.0.0-rc.22": manifests["2.0.0-rc.22"],
        },
      },
    ]);
    const one = await resolveRelease({
      query: { kind: "Range", range: "^2.0.0-rc.14" },
      localConfig: child,
      seams: childThenRoot.seams,
      fetchParent: childThenRoot.fetchParent,
    });

    const rootThenChild = chainHarness([
      {
        account: "root.near",
        gateway: "root",
        versions: [...rootVersions].reverse(),
        records: {
          "2.0.0-rc.22": manifests["2.0.0-rc.22"],
          "2.0.0-rc.14": manifests["2.0.0-rc.14"],
        },
        config: { extends: "bos://child.near/child" },
      },
      {
        account: "child.near",
        gateway: "child",
        versions: [...childVersions].reverse(),
        records: { "2.0.0-rc.20": manifests["2.0.0-rc.20"] },
      },
    ]);
    const two = await resolveRelease({
      query: { kind: "Range", range: "^2.0.0-rc.14" },
      localConfig: { extends: "bos://root.near/root" },
      seams: rootThenChild.seams,
      fetchParent: rootThenChild.fetchParent,
    });

    expect(one).toMatchObject({ state: "Resolved", provenance: "record", fromCache: false });
    expect(two).toMatchObject({ state: "Resolved", provenance: "record", fromCache: false });
    expect(one.state === "Resolved" && one.manifest.frameworkVersion).toBe("2.0.0-rc.22");
    expect(two.state === "Resolved" && two.manifest.frameworkVersion).toBe("2.0.0-rc.22");
    expect(one.state === "Resolved" && one.source).toEqual({
      account: "root.near",
      gateway: "root",
    });
  });

  it("a caret prerelease floor keeps the pick on its own line: rc.20 in, 2.1.0 and the stable 2.0.0 out", async () => {
    const h = chainHarness([
      {
        account: "root.near",
        gateway: "root",
        versions: ["2.1.0", "2.0.0", "2.0.0-rc.20", "2.0.0-rc.14"],
        records: {
          "2.1.0": manifest("2.1.0"),
          "2.0.0": manifest("2.0.0"),
          "2.0.0-rc.20": manifest("2.0.0-rc.20"),
          "2.0.0-rc.14": manifest("2.0.0-rc.14"),
        },
      },
    ]);
    const outcome = await resolveRelease({
      query: { kind: "Range", range: "^2.0.0-rc.14" },
      localConfig: rootChild,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({ state: "Resolved" });
    expect(outcome.state === "Resolved" && outcome.manifest.frameworkVersion).toBe("2.0.0-rc.20");
  });

  it("a tilde floor stays within the major.minor: the highest 2.0.x prerelease wins over a 2.1 candidate", async () => {
    const h = chainHarness([
      {
        account: "root.near",
        gateway: "root",
        versions: ["2.1.0-rc.1", "2.0.0-rc.20", "2.0.0-rc.14"],
        records: {
          "2.1.0-rc.1": manifest("2.1.0-rc.1"),
          "2.0.0-rc.20": manifest("2.0.0-rc.20"),
          "2.0.0-rc.14": manifest("2.0.0-rc.14"),
        },
      },
    ]);
    const outcome = await resolveRelease({
      query: { kind: "Range", range: "~2.0.0-rc.14" },
      localConfig: rootChild,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome.state === "Resolved" && outcome.manifest.frameworkVersion).toBe("2.0.0-rc.20");
  });

  it("a candidate above the child's platform (its own compat floor) is skipped for the highest that clears", async () => {
    const above = manifest("2.0.0-rc.30");
    above.compat.minChild = "2.1.0";
    const below = manifest("2.0.0-rc.20");
    const h = chainHarness([
      {
        account: "root.near",
        gateway: "root",
        versions: ["2.0.0-rc.30", "2.0.0-rc.20"],
        records: { "2.0.0-rc.30": above, "2.0.0-rc.20": below },
      },
    ]);
    const floorAware = await resolveRelease({
      query: { kind: "Range", range: "^2.0.0-rc.14", platformVersion: "2.0.0-rc.16" },
      localConfig: rootChild,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(floorAware.state === "Resolved" && floorAware.manifest.frameworkVersion).toBe(
      "2.0.0-rc.20",
    );

    const constraintOnly = await resolveRelease({
      query: { kind: "Range", range: "^2.0.0-rc.14" },
      localConfig: rootChild,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(constraintOnly.state === "Resolved" && constraintOnly.manifest.frameworkVersion).toBe(
      "2.0.0-rc.30",
    );
  });

  it("an empty window fails loud citing the range and the candidates seen", async () => {
    const h = chainHarness([
      {
        account: "root.near",
        gateway: "root",
        versions: ["2.0.0-rc.14", "2.0.0-rc.20"],
        records: {
          "2.0.0-rc.14": manifest("2.0.0-rc.14"),
          "2.0.0-rc.20": manifest("2.0.0-rc.20"),
        },
      },
    ]);
    const outcome = await resolveRelease({
      query: { kind: "Range", range: "^3.0.0-rc.1" },
      localConfig: rootChild,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({ state: "Unresolved", reason: "absent" });
    if (outcome.state === "Unresolved") {
      expect(outcome.detail).toContain("^3.0.0-rc.1");
      expect(outcome.detail).toContain("2.0.0-rc.20");
    }
  });

  it("an empty window with a warm cache still fails loud — the cache never satisfies a range miss", async () => {
    const h = chainHarness(
      [
        {
          account: "root.near",
          gateway: "root",
          versions: ["2.0.0-rc.14"],
          records: { "2.0.0-rc.14": manifest("2.0.0-rc.14") },
        },
      ],
      { pin: "2.0.0-rc.14", fresh: true },
    );
    const outcome = await resolveRelease({
      query: { kind: "Range", range: "^3.0.0-rc.1" },
      localConfig: rootChild,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Unresolved",
      reason: "absent",
      context: { tagServes: "none" },
    });
  });

  it("a record-read failure inside the scan is Unresolved(unreachable) — no cache stand-in, no skip-and-continue", async () => {
    const h = chainHarness(
      [
        {
          account: "root.near",
          gateway: "root",
          versions: ["2.0.0-rc.20", "2.0.0-rc.14"],
          failRecordReads: new Error("registry unreachable"),
        },
      ],
      { pin: "2.0.0-rc.14", fresh: true },
    );
    const outcome = await resolveRelease({
      query: { kind: "Range", range: "^2.0.0-rc.14" },
      localConfig: rootChild,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({
      state: "Unresolved",
      reason: "unreachable",
      detail: expect.stringContaining("2.0.0-rc.20"),
      context: { failureAt: { account: "root.near", gateway: "root" } },
    });
  });

  it("a listed candidate whose record is absent falls to the next candidate — absence is per-record", async () => {
    const h = chainHarness([
      {
        account: "root.near",
        gateway: "root",
        versions: ["2.0.0-rc.20", "2.0.0-rc.14"],
        records: { "2.0.0-rc.14": manifest("2.0.0-rc.14") },
      },
    ]);
    const outcome = await resolveRelease({
      query: { kind: "Range", range: "^2.0.0-rc.14" },
      localConfig: rootChild,
      seams: h.seams,
      fetchParent: h.fetchParent,
    });
    expect(outcome).toMatchObject({ state: "Resolved", provenance: "record" });
    expect(outcome.state === "Resolved" && outcome.manifest.frameworkVersion).toBe("2.0.0-rc.14");
  });

  it("a range that is not caret/tilde grammar fails loud before any read", async () => {
    const h = chainHarness([
      {
        account: "root.near",
        gateway: "root",
        versions: ["2.0.0-rc.14"],
        records: { "2.0.0-rc.14": manifest("2.0.0-rc.14") },
      },
    ]);
    await expect(
      resolveRelease({
        query: { kind: "Range", range: ">=2.0.0" },
        localConfig: child,
        seams: h.seams,
        fetchParent: h.fetchParent,
      }),
    ).rejects.toThrow(/not a supported pin/);
  });

  it("two candidates publishing the same version fail loud as ambiguous", async () => {
    const h = chainHarness([
      {
        account: "child.near",
        gateway: "child",
        versions: ["2.0.0-rc.20"],
        records: { "2.0.0-rc.20": manifest("2.0.0-rc.20") },
        config: { extends: "bos://root.near/root" },
      },
      {
        account: "root.near",
        gateway: "root",
        versions: ["2.0.0-rc.20"],
        records: { "2.0.0-rc.20": manifest("2.0.0-rc.20") },
      },
    ]);
    await expect(
      resolveRelease({
        query: { kind: "Range", range: "^2.0.0-rc.14" },
        localConfig: child,
        seams: h.seams,
        fetchParent: h.fetchParent,
      }),
    ).rejects.toThrow(/ambiguous/);
  });
});
