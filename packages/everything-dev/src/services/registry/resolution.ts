/**
 * The resolution state machine: one
 * authored pin or latest query in, one structured outcome out.
 *
 * Queries: `Pinned | Range | Latest → Resolved | Unresolved`.
 * - `Pinned(ref, release)` scans the extends chain's version records —
 *   immutable, so a root release never strands a child pin (#574).
 * - `Latest(ref)` reads the manifest tag — the moving pointer.
 * - `Unresolved` carries a structured reason (`absent | unreachable |
 *   integrityFailure`) plus manifest context: what the tag serves, the
 *   extends chain walked, and the dead-end diagnostic — when the chain
 *   terminates at a runtime that publishes no manifest legs, the outcome
 *   says so with the terminus's last write date (the permanent lesson of
 *   the false FastKV data-loss alarm: `dev.everything.dev` is an abandoned
 *   dead-end gateway; the release root is `dev.everything.near/everything.dev`).
 * - The thin-tag digest chain: post-cutover the tag is `{ version, digest }`;
 *   resolution verifies the digest against the fetched version record's bytes
 *   before returning — a mismatch is `Unresolved(integrityFailure)`, never a
 *   silent pass.
 *
 * The cache (`registry/cache.ts`) is the stand-in layer: pin-match + TTL,
 * offline dev only. All I/O is injectable — the test seam.
 */
import { createHash } from "node:crypto";
import { getExtendsRef, parseBosRef } from "../../utils/bos-ref";
import { compareSemver, parsePlatformPin, satisfiesConstraint } from "../../utils/semver";
import { CUTOVER_RELEASE, type Manifest, ManifestSchema } from "../platform/manifest-schema";
import { fetchParentConfig } from "../resolution/init-source";
import {
  MANIFEST_CACHE_TTL_MS,
  type ManifestCacheRead,
  type ManifestCacheRecord,
  readManifestCache,
  writeManifestCache,
} from "./cache";
import { registryClientShape } from "./client";
import { fetchConfigHistory, fetchRegistryKey, fetchRegistryKeyOrNull } from "./fastkv";
import { parseRuntimeRef, type RuntimeRef, runtimeRefOf } from "./keys";
import { getVersionKey, getVersionRelKey, MANIFEST_TAG_REL_KEY } from "./pointer";

export interface ExtendsChainNode {
  account: string;
  gateway: string;
}

export interface ExtendsChainWalk {
  /** child → root, nearest first — `chain[0]` is the local extends target */
  chain: ExtendsChainNode[];
  /** the most rootward `repository` seen — parent configs override the child's */
  repository?: string;
  /** set when the walk revisits a node — a pathological extends chain */
  circularAt?: string;
}

/**
 * The ONE extends-chain walk (child → root via registry parent configs): the
 * resolution machine and the upgrade source resolution share this
 * implementation. A fetch failure (throw or null) stops the walk — the chain
 * gathered so far is still returned.
 */
export async function walkExtendsChain(input: {
  localConfig: Record<string, unknown>;
  localRepository?: string;
  fetchParent?: (account: string, gateway: string) => Promise<Record<string, unknown> | null>;
}): Promise<ExtendsChainWalk> {
  const fetchParent =
    input.fetchParent ??
    (async (account: string, gateway: string) =>
      fetchParentConfig(account, gateway)
        .then((config) => config as Record<string, unknown>)
        .catch(() => null));
  const chain: ExtendsChainNode[] = [];
  let repository = input.localRepository;

  const startsRef = getExtendsRef(input.localConfig);
  let cursor: ExtendsChainNode | null =
    typeof startsRef === "string" && startsRef.startsWith("bos://")
      ? (parseBosRef(startsRef) ?? null)
      : null;
  const visited = new Set<string>();
  let circularAt: string | undefined;

  while (cursor) {
    const ref = `bos://${cursor.account}/${cursor.gateway}`;
    if (visited.has(ref)) {
      circularAt = ref;
      break;
    }
    visited.add(ref);
    chain.push(cursor);

    const parentConfig = await fetchParent(cursor.account, cursor.gateway);
    if (!parentConfig) break;
    if (typeof parentConfig.repository === "string" && parentConfig.repository) {
      repository = parentConfig.repository;
    }
    const nextRef = getExtendsRef(parentConfig);
    cursor =
      typeof nextRef === "string" && nextRef.startsWith("bos://")
        ? (parseBosRef(nextRef) ?? null)
        : null;
  }

  return {
    chain,
    ...(repository !== undefined ? { repository } : {}),
    ...(circularAt ? { circularAt } : {}),
  };
}

// ---------------------------------------------------------------------------
// the machine

export type ResolutionQuery =
  | { readonly kind: "Pinned"; readonly release: string; readonly ref?: RuntimeRef }
  | { readonly kind: "Range"; readonly range: string; readonly platformVersion?: string }
  | { readonly kind: "Latest"; readonly ref?: RuntimeRef };

/** What the tag home serves: the thin `{ version, digest }` pointer
 * (post-cutover), the full manifest (the pre-cutover pointer), or nothing. */
export type TagServes = "thin" | "full" | "none";

export interface DeadEndContext {
  ref: RuntimeRef;
  /** The terminus's last registry write, when the history endpoint served one. */
  lastWrite?: string;
}

/** A type alias (not an interface) so the shape stays assignable to
 * `Record<string, unknown>` across the RPC contract boundary. */
export type ResolutionContext = {
  /** child → root, nearest first — the chain that was scanned */
  chain: readonly RuntimeRef[];
  tagServes: TagServes;
  /** the node a read or parse failed on, when the outcome is unreachable */
  failureAt?: { account: string; gateway: string };
  /** set when the chain terminates at a runtime that publishes no manifest
   * legs — "is this the runtime you meant?" */
  deadEnd?: DeadEndContext;
};

export type ResolutionOutcome =
  | {
      readonly state: "Resolved";
      readonly manifest: Manifest;
      /** the chain node that served the bytes */
      readonly source: { account: string; gateway: string };
      /** which home resolved the query: a version record (pinned), the
       * manifest tag (latest), or the cache stand-in */
      readonly from: "version" | "manifest" | "cache";
      readonly provenance: "record" | "pointer";
      readonly fromCache: boolean;
    }
  | {
      readonly state: "Unresolved";
      readonly reason: "absent" | "unreachable" | "integrityFailure";
      readonly detail?: string;
      readonly context: ResolutionContext;
    };

export interface ResolutionSeams {
  /** The tag home (`manifest.json` post-cutover). Null = absent; throws =
   * unreachable. */
  readManifestTag(ref: RuntimeRef): Promise<unknown>;
  /** The immutable version record's raw bytes (the digest chain verifies
   * over text). Null = absent; throws = unreachable. */
  readVersionRecord(ref: RuntimeRef, release: string): Promise<string | null>;
  listVersionRecords(ref: RuntimeRef): Promise<string[]>;
  /** Parse a full manifest or record payload. Throws on a corrupt payload —
   * the machine records it as unreachable. */
  parseManifest(value: unknown): Manifest;
  fetchParent(account: string, gateway: string): Promise<Record<string, unknown> | null>;
  /** The offline-dev cache lookup; `release` is the pin-match key when the
   * query is pinned. */
  cacheRead(release?: string): ManifestCacheRead;
  cacheWrite(record: ManifestCacheRecord): void;
  /** Best-effort last-write date for the dead-end diagnostic — failures are
   * swallowed (the field is simply omitted). */
  lastWriteAt?(ref: RuntimeRef): Promise<string | undefined>;
}

const refOf = (node: ExtendsChainNode): RuntimeRef =>
  runtimeRefOf({ accountId: node.account, gatewayId: node.gateway });

/** True when the tag payload is the thin `{ version, digest }` pointer —
 * the post-cutover wire that carries its own integrity reference. */
function isThinTag(value: unknown): value is { version: string; digest: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { version?: unknown }).version === "string" &&
    typeof (value as { digest?: unknown }).digest === "string"
  );
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function probeDeadEnd(
  seams: ResolutionSeams,
  terminus: ExtendsChainNode,
): Promise<DeadEndContext | undefined> {
  try {
    const tag = await seams.readManifestTag(refOf(terminus));
    if (tag) return undefined;
  } catch {
    // unreachable tag home — keep probing
  }
  const deadEnd: DeadEndContext = { ref: refOf(terminus) };
  if (seams.lastWriteAt) {
    try {
      const lastWrite = await seams.lastWriteAt(refOf(terminus));
      if (lastWrite) deadEnd.lastWrite = lastWrite;
    } catch {
      // best-effort
    }
  }
  return deadEnd;
}

export async function resolveRelease(input: {
  query: ResolutionQuery;
  localConfig: Record<string, unknown>;
  localRepository?: string;
  /** The cache location for the default (pre-cutover) seams. */
  configDir?: string;
  /** Partial overrides over the production seams — the test hook. */
  seams?: Partial<ResolutionSeams>;
  fetchParent?: (account: string, gateway: string) => Promise<Record<string, unknown> | null>;
  now?: () => number;
}): Promise<ResolutionOutcome> {
  const now = input.now ?? Date.now;
  const defaults = productionSeams(input.configDir ?? process.cwd(), now);
  const seams: ResolutionSeams = { ...defaults, ...input.seams };
  const { chain } = await walkExtendsChain({
    localConfig: input.localConfig,
    ...(input.localRepository !== undefined ? { localRepository: input.localRepository } : {}),
    ...(input.fetchParent ? { fetchParent: input.fetchParent } : {}),
  });
  const chainRefs = chain.map(refOf);

  const writeCache = (
    manifest: Manifest,
    node: ExtendsChainNode,
    provenance: "record" | "pointer",
  ): void => {
    seams.cacheWrite({
      schemaVersion: 1,
      kind: "everything-dev/platform-manifest-cache",
      resolvedAt: new Date(now()).toISOString(),
      source: { account: node.account, gateway: node.gateway },
      manifest,
      provenance,
    });
  };

  const deadEndProbe = async (): Promise<DeadEndContext | undefined> => {
    const terminus = chain.at(-1);
    return terminus ? probeDeadEnd(seams, terminus) : undefined;
  };

  if (input.query.kind === "Pinned") {
    const release = input.query.release;
    for (const node of chain) {
      let text: string | null;
      try {
        text = await seams.readVersionRecord(refOf(node), release);
      } catch (error) {
        // The record read failed: the offline cache may stand in (pin-match
        // + TTL — an offline-dev aid, not stale-pin grace) — otherwise the
        // outcome is unreachable with the failure node named.
        const cached = seams.cacheRead(release);
        if (cached.state === "hit") {
          return {
            state: "Resolved",
            manifest: cached.record.manifest,
            source: cached.record.source,
            from: "cache",
            provenance: cached.record.provenance ?? "record",
            fromCache: true,
          };
        }
        return {
          state: "Unresolved",
          reason: "unreachable",
          detail: error instanceof Error ? error.message : String(error),
          context: { chain: chainRefs, tagServes: "none", failureAt: node },
        };
      }
      if (text !== null) {
        let manifest: Manifest;
        try {
          manifest = seams.parseManifest(JSON.parse(text));
        } catch (error) {
          return {
            state: "Unresolved",
            reason: "unreachable",
            detail: error instanceof Error ? error.message : String(error),
            context: { chain: chainRefs, tagServes: "none", failureAt: node },
          };
        }
        writeCache(manifest, node, "record");
        return {
          state: "Resolved",
          manifest,
          source: { account: node.account, gateway: node.gateway },
          from: "version",
          provenance: "record",
          fromCache: false,
        };
      }
    }
    // Record miss across the chain — the release's manifest leg never
    // published (the npm-version-exists / manifest-not-published race,
    // #568). Remotes are immutable, so this state means the release deploy
    // must be re-run.
    const deadEnd = await deadEndProbe();
    return {
      state: "Unresolved",
      reason: "absent",
      detail:
        "no version record in the extends chain" +
        (chainRefs.length > 0 ? ` (${chainRefs.join(" → ")})` : "") +
        ` — the release's manifest leg never published ${release}; re-run the release deploy (or \`bos upgrade\` to re-pin)`,
      context: {
        chain: chainRefs,
        tagServes: "none",
        ...(deadEnd ? { deadEnd } : {}),
      },
    };
  }

  if (input.query.kind === "Range") {
    const range = input.query.range;
    const parsedRange = parsePlatformPin(range);
    if (parsedRange?.kind !== "range") {
      throw new Error(
        `platform range "${range}": not a supported pin — use an exact release ("2.0.0-rc.14"), a caret ("^2.0.0-rc.14"), or a tilde ("~2.0.0-rc.14")`,
      );
    }
    const platformVersion = input.query.platformVersion;
    const satisfying: Array<{ version: string; node: ExtendsChainNode }> = [];
    const published: string[] = [];
    for (const node of chain) {
      let versions: string[];
      try {
        versions = await seams.listVersionRecords(refOf(node));
      } catch (error) {
        return {
          state: "Unresolved",
          reason: "unreachable",
          detail: error instanceof Error ? error.message : String(error),
          context: { chain: chainRefs, tagServes: "none", failureAt: node },
        };
      }
      for (const version of versions) {
        published.push(version);
        if (satisfiesConstraint(version, range)) satisfying.push({ version, node });
      }
    }
    satisfying.sort((a, b) => compareSemver(b.version, a.version));
    for (let i = 1; i < satisfying.length; i += 1) {
      const current = satisfying[i];
      const prior = satisfying[i - 1];
      if (!current || !prior) continue;
      if (compareSemver(current.version, prior.version) === 0) {
        throw new Error(
          `platform range "${range}": ambiguous candidates publish the same version (${current.version} at bos://${current.node.account}/${current.node.gateway} and bos://${prior.node.account}/${prior.node.gateway}) — refusing to pick`,
        );
      }
    }
    const unpublishable: string[] = [];
    const aboveFloor: string[] = [];
    for (const candidate of satisfying) {
      let text: string | null;
      try {
        text = await seams.readVersionRecord(refOf(candidate.node), candidate.version);
      } catch (error) {
        return {
          state: "Unresolved",
          reason: "unreachable",
          detail: `the version record read failed for candidate ${candidate.version}: ${
            error instanceof Error ? error.message : String(error)
          }`,
          context: { chain: chainRefs, tagServes: "none", failureAt: candidate.node },
        };
      }
      if (text === null) {
        unpublishable.push(candidate.version);
        continue;
      }
      let manifest: Manifest;
      try {
        manifest = seams.parseManifest(JSON.parse(text));
      } catch (error) {
        return {
          state: "Unresolved",
          reason: "unreachable",
          detail: error instanceof Error ? error.message : String(error),
          context: { chain: chainRefs, tagServes: "none", failureAt: candidate.node },
        };
      }
      if (platformVersion && compareSemver(platformVersion, manifest.compat.minChild) < 0) {
        aboveFloor.push(candidate.version);
        continue;
      }
      writeCache(manifest, candidate.node, "record");
      return {
        state: "Resolved",
        manifest,
        source: { account: candidate.node.account, gateway: candidate.node.gateway },
        from: "version",
        provenance: "record",
        fromCache: false,
      };
    }
    const deadEnd = await deadEndProbe();
    const seen =
      satisfying.length > 0
        ? `candidates seen (highest first): ${satisfying.map((c) => c.version).join(", ")}`
        : `published releases seen: ${
            [...new Set(published)].sort((a, b) => compareSemver(b, a)).join(", ") || "none"
          }`;
    const notes =
      (aboveFloor.length > 0 && platformVersion
        ? `; ${aboveFloor.join(", ")} exceed the child's platform ${platformVersion} (their compat floor)`
        : "") +
      (unpublishable.length > 0 ? `; no record published for ${unpublishable.join(", ")}` : "");
    return {
      state: "Unresolved",
      reason: "absent",
      detail:
        `no published release resolves the platform range ${range} (${seen}${notes})` +
        ` — widen the range or run \`bos upgrade\` to move to the chain's latest`,
      context: {
        chain: chainRefs,
        tagServes: "none",
        ...(deadEnd ? { deadEnd } : {}),
      },
    };
  }

  // Latest: read the tag — the moving pointer.
  let unreachable: { detail: string; node: ExtendsChainNode } | undefined;
  let tagServes: TagServes = "none";
  for (const node of chain) {
    let tag: unknown;
    try {
      tag = await seams.readManifestTag(refOf(node));
    } catch (error) {
      unreachable = {
        detail: error instanceof Error ? error.message : String(error),
        node,
      };
      break;
    }
    if (!tag) continue;
    if (isThinTag(tag)) {
      tagServes = "thin";
      let text: string | null;
      try {
        text = await seams.readVersionRecord(refOf(node), tag.version);
      } catch (error) {
        return {
          state: "Unresolved",
          reason: "unreachable",
          detail: error instanceof Error ? error.message : String(error),
          context: { chain: chainRefs, tagServes, failureAt: node },
        };
      }
      if (text === null) {
        return {
          state: "Unresolved",
          reason: "absent",
          detail: `the manifest tag names ${tag.version} but its version record is absent at ${refOf(node)}`,
          context: { chain: chainRefs, tagServes },
        };
      }
      if (sha256Hex(text) !== tag.digest) {
        return {
          state: "Unresolved",
          reason: "integrityFailure",
          detail: `the manifest tag's digest does not match the version record's bytes at ${refOf(node)} — refusing`,
          context: { chain: chainRefs, tagServes },
        };
      }
      let manifest: Manifest;
      try {
        manifest = seams.parseManifest(JSON.parse(text));
      } catch (error) {
        return {
          state: "Unresolved",
          reason: "unreachable",
          detail: error instanceof Error ? error.message : String(error),
          context: { chain: chainRefs, tagServes, failureAt: node },
        };
      }
      writeCache(manifest, node, "pointer");
      return {
        state: "Resolved",
        manifest,
        source: { account: node.account, gateway: node.gateway },
        from: "manifest",
        provenance: "pointer",
        fromCache: false,
      };
    }
    // Strict cutover: a full manifest at the tag home is the
    // pre-cutover pointer. NO dual-read, NO legacy parser — refuse with the
    // redeploy instruction.
    tagServes = "full";
    return {
      state: "Unresolved",
      reason: "absent",
      detail: `the runtime you extend publishes a pre-cutover composition — it must redeploy on ≥ ${CUTOVER_RELEASE}`,
      context: { chain: chainRefs, tagServes },
    };
  }

  if (unreachable) {
    return {
      state: "Unresolved",
      reason: "unreachable",
      detail: unreachable.detail,
      context: { chain: chainRefs, tagServes, failureAt: unreachable.node },
    };
  }

  const cached = seams.cacheRead();
  if (cached.state === "hit") {
    return {
      state: "Resolved",
      manifest: cached.record.manifest,
      source: cached.record.source,
      from: "cache",
      provenance: cached.record.provenance ?? "pointer",
      fromCache: true,
    };
  }
  const deadEnd = await deadEndProbe();
  return {
    state: "Unresolved",
    reason: "absent",
    context: {
      chain: chainRefs,
      tagServes,
      ...(deadEnd ? { deadEnd } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// the production seams — the cutover wire (`manifest.json` thin tag +
// `versions/<v>.json` immutable records, derived through pointer.ts so the
// key model stays one file).

const VERSION_RECORD_KEY_PATTERN = /versions\/([^/]+)\.json$/;
const VERSION_LIST_PAGE_LIMIT = 200;

function productionSeams(configDir: string, now: () => number): ResolutionSeams {
  return {
    async readManifestTag(ref) {
      const { accountId, gatewayId } = parseRuntimeRef(ref);
      const raw = await fetchRegistryKeyOrNull<unknown>(accountId, gatewayId, MANIFEST_TAG_REL_KEY);
      return raw ?? null;
    },
    async readVersionRecord(ref, release) {
      const { accountId, gatewayId } = parseRuntimeRef(ref);
      // NOT the OrNull variant: a read failure must stay distinguishable
      // from a clean absent record — the machine fails loud with the node
      // named on a failure and treats null as absence. The key is the
      // SEGMENT relative to `apps/<account>/<gateway>/` — fetchRegistryKey
      // owns the prefix; a full key here double-prefixes and reads absent
      // forever (the stranded-pin incident).
      const raw = await fetchRegistryKey<unknown>(accountId, gatewayId, getVersionRelKey(release));
      return raw === null ? null : JSON.stringify(raw);
    },
    async listVersionRecords(ref) {
      const { accountId, gatewayId } = parseRuntimeRef(ref);
      const prefix = `apps/${accountId}/${gatewayId}/versions/`;
      const versions: string[] = [];
      let pageToken: string | null = null;
      do {
        const page = await registryClientShape.list({
          ref,
          keyPrefix: prefix,
          limit: VERSION_LIST_PAGE_LIMIT,
          includeMetadata: true,
          ...(pageToken ? { pageToken } : {}),
        });
        for (const entry of page.entries) {
          const match = VERSION_RECORD_KEY_PATTERN.exec(entry.key);
          if (match?.[1]) versions.push(match[1]);
        }
        pageToken = page.pageToken;
      } while (pageToken);
      return versions;
    },
    parseManifest(value) {
      return ManifestSchema.parse(value);
    },
    fetchParent(account, gateway) {
      return fetchParentConfig(account, gateway)
        .then((config) => config as Record<string, unknown>)
        .catch(() => null);
    },
    cacheRead(release) {
      return readManifestCache({
        configDir,
        ...(release !== undefined ? { pin: release } : {}),
        now,
      });
    },
    cacheWrite(record) {
      writeManifestCache({ configDir, record });
    },
    async lastWriteAt(ref) {
      try {
        const { accountId, gatewayId } = parseRuntimeRef(ref);
        const entries = await fetchConfigHistory({
          accountId,
          gatewayId,
          limit: 1,
          keyPath: MANIFEST_TAG_REL_KEY,
        });
        const ns = entries[0]?.blockTimestampNs;
        if (!ns) return undefined;
        const ms = Number(ns) / 1_000_000;
        return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
      } catch {
        return undefined;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// the compatibility adapter — the old resolver's exact signature and
// semantics, implemented on the machine. Callers consume the machine through
// this shape until the outcome-typed migration.

export interface ResolvedPlatformManifest {
  manifest: Manifest;
  source: { account: string; gateway: string };
  fromCache: boolean;
  /** Where the resolved bytes came from (#574): an immutable version record
   * (an exact pin's target) or the moving tag (unpinned "latest"
   * resolution). */
  provenance: "record" | "pointer";
}

export type PlatformManifestCache = ManifestCacheRecord;

export interface ResolvePlatformManifestOptions {
  configDir: string;
  localConfig: Record<string, unknown>;
  /** The thin-tag read (#574) — the moving `manifest.json` home. Null =
   * absent; the machine rejects a full (pre-cutover) tag loud. */
  fetchTag?: (account: string, gateway: string) => Promise<unknown>;
  /** The immutable version-record read (#574) — an exact pin's target.
   * Throws on read failure (distinct from a clean absent record). */
  fetchRecord?: (account: string, gateway: string, version: string) => Promise<unknown>;
  listVersions?: (account: string, gateway: string) => Promise<string[]>;
  fetchParent?: (account: string, gateway: string) => Promise<Record<string, unknown> | null>;
  platformVersion?: string;
  cacheRead?: () => PlatformManifestCache | null;
  cacheWrite?: (cached: PlatformManifestCache) => void;
  /** injectable clock for the cache-freshness check (test seam) */
  now?: () => number;
  /** injectable freshness bound (test seam); defaults to {@link MANIFEST_CACHE_TTL_MS} */
  cacheTtlMs?: number;
}

export async function resolvePlatformManifest(
  opts: ResolvePlatformManifestOptions,
): Promise<ResolvedPlatformManifest | null> {
  const authored =
    typeof opts.localConfig.release === "string" && opts.localConfig.release
      ? opts.localConfig.release
      : undefined;
  const parsedPin = authored ? parsePlatformPin(authored) : undefined;
  if (authored && !parsedPin) {
    throw new Error(
      `platform pin "${authored}": not a supported release pin — use an exact version ("2.0.0-rc.14"), a caret ("^2.0.0-rc.14"), or a tilde ("~2.0.0-rc.14")`,
    );
  }

  const overrides: Partial<ResolutionSeams> = {};
  if (opts.fetchTag) {
    overrides.readManifestTag = async (ref) => {
      const { accountId, gatewayId } = parseRuntimeRef(ref);
      return opts.fetchTag!(accountId, gatewayId);
    };
  }
  if (opts.fetchRecord) {
    overrides.readVersionRecord = async (ref, release) => {
      const { accountId, gatewayId } = parseRuntimeRef(ref);
      const raw = await opts.fetchRecord!(accountId, gatewayId, release);
      return raw === null || raw === undefined ? null : JSON.stringify(raw);
    };
  }
  if (opts.listVersions) {
    overrides.listVersionRecords = async (ref) => {
      const { accountId, gatewayId } = parseRuntimeRef(ref);
      return opts.listVersions!(accountId, gatewayId);
    };
  }
  if (opts.cacheRead) {
    overrides.cacheRead = (release) => {
      const record = opts.cacheRead?.();
      if (!record) return { state: "miss" };
      const now = (opts.now ?? Date.now)();
      const ttl = opts.cacheTtlMs ?? MANIFEST_CACHE_TTL_MS;
      const resolvedAt = Date.parse(record.resolvedAt);
      if (Number.isNaN(resolvedAt) || now - resolvedAt > ttl) return { state: "stale", record };
      if (release !== undefined && record.manifest.frameworkVersion !== release) {
        return { state: "stale", record };
      }
      return { state: "hit", record };
    };
  }
  if (opts.cacheWrite) {
    overrides.cacheWrite = (record) => opts.cacheWrite?.(record);
  }

  const query: ResolutionQuery =
    !parsedPin || parsedPin.kind === "exact"
      ? parsedPin
        ? { kind: "Pinned", release: parsedPin.release }
        : { kind: "Latest" }
      : {
          kind: "Range",
          range: parsedPin.range,
          ...(opts.platformVersion ? { platformVersion: opts.platformVersion } : {}),
        };
  const outcome = await resolveRelease({
    query,
    localConfig: opts.localConfig,
    configDir: opts.configDir,
    ...(opts.now ? { now: opts.now } : {}),
    ...(Object.keys(overrides).length > 0 ? { seams: overrides } : {}),
    ...(opts.fetchParent ? { fetchParent: opts.fetchParent } : {}),
  });

  if (outcome.state === "Resolved") {
    return {
      manifest: outcome.manifest,
      source: outcome.source,
      fromCache: outcome.fromCache,
      provenance: outcome.provenance,
    };
  }

  // Unresolved → the old failure surface: null for clean absence on
  // latest, loud errors for everything a caller must act on.
  const chainUrls = outcome.context.chain.join(" → ");
  if (outcome.reason === "unreachable") {
    if (query.kind === "Pinned") {
      const node = outcome.context.failureAt;
      const recordKey = node
        ? getVersionKey(node.account, node.gateway, query.release)
        : getVersionRelKey(query.release);
      throw new Error(
        `platform pin ${query.release}: the version record read failed (${recordKey}): ${outcome.detail}`,
      );
    }
    if (query.kind === "Range") {
      throw new Error(
        `${outcome.detail ?? "the version record read failed"}` +
          (chainUrls ? ` — chain: ${chainUrls}` : ""),
      );
    }
    throw new Error(outcome.detail ?? "the manifest tag read failed");
  }
  if (query.kind === "Pinned") {
    throw new Error(
      `platform pin ${query.release}: no version record in the extends chain` +
        (chainUrls ? ` (${chainUrls})` : "") +
        ` — the release's manifest leg never published it; re-run the release deploy (or \`bos upgrade\` to re-pin)`,
    );
  }
  if (query.kind === "Range") {
    throw new Error(
      `${outcome.detail ?? "no published release satisfies the range"}` +
        (chainUrls ? ` (${chainUrls})` : ""),
    );
  }
  return null;
}
