import type { BosConfigInput } from "../../types";
import { readInstalledFrameworkVersion } from "../framework-version";
import {
  checkPlatformCompat,
  type Manifest,
  type ResolvePlatformManifestOptions,
  resolvePlatformManifest,
} from "../platform/manifest";
import { stampInheritedRemotes } from "../resolution/release-composition";
import { readWorkspaceCatalog } from "../workspace/catalog";
import { findWorkspaceRoot } from "../workspace/workspace";
import { collectRemoteDescriptors } from "./rollback";
import { resolveRemoteVersion } from "./version-manifest";

/**
 * The deploy train's composition plane (ADR 0034 amendment — release-scoped
 * extends inheritance): every remote remote the leaf does not author is a
 * base-runtime remote, and its bytes must come from the child's pinned release
 * instead of drifting with the parent's live config pointer.
 *
 * Without this plane, a root publish (rc.N+1) moves the inherited auth pin
 * while a platform-pinned child's own ui stays built against rc.N — the
 * host's shared-singleton guard (#546) refuses the composition at boot and
 * the child's health degrades after its next redeploy. Two layers close it:
 * the release manifest records its own remote-pin map (the `remotes` field,
 * composed on the release leg), and the deploy train stamps those pins onto
 * the inherited remotes of the child's publish payload — child-wins over the
 * parent's live pointer at every consumer boot.
 */

/**
 * Resolve the release manifest for a deploy: the authored `platform` pin via
 * record-first resolution (children), otherwise the latest pointer (root
 * runtimes). Returns null when no manifest is published — a normal state for
 * children pinned to pre-manifest releases. Resolution failures surface; the
 * caller warns and continues unpinned (the composition gate still
 * cross-checks the actual resolved bytes).
 */
export async function resolveReleaseManifestForDeploy(input: {
  configDir: string;
  authoredConfig: Record<string, unknown>;
  /** test/registry seam — threaded to the platform-manifest resolution */
  resolveOptions?: Partial<ResolvePlatformManifestOptions>;
}): Promise<Manifest | null> {
  const resolved = await resolvePlatformManifest({
    configDir: input.configDir,
    localConfig: input.authoredConfig,
    platformVersion: readInstalledFrameworkVersion(input.configDir, "everything-dev"),
    ...input.resolveOptions,
  });
  return resolved?.manifest ?? null;
}

/** Authored remote paths: every remote whose code source the leaf itself declares. */
export { authoredRemoteKeys } from "../resolution/release-composition";

export interface StampOutcome {
  stamped: string[];
}

/**
 * Stamp inherited remotes: for every `app.*` remote in the release manifest's
 * `remotes` map that the authored config does not author (see
 * `authoredRemoteKeys` — configuring a remote is not authoring it), write the release's
 * recorded production URL + pin into the payload. Child-wins deep merge then
 * shadows the parent's live config pointer at every consumer boot, so the
 * child composes exactly the bytes its pinned release published. Remotes the
 * child authors stay untouched, and a manifest without `remotes` (pre-amendment
 * releases) stamps nothing — the composition gate covers those children.
 */
export function stampRemotesFromRelease(input: {
  payload: Record<string, unknown>;
  authoredConfig: Record<string, unknown>;
  manifest: Manifest;
}): StampOutcome {
  const outcome = stampInheritedRemotes({
    config: input.payload,
    authoredConfig: input.authoredConfig,
    remotes: input.manifest.remotes,
    mode: "payload",
  });
  return { stamped: outcome.stamped };
}

export interface CompositionGateReport {
  ok: boolean;
  violations: string[];
}

export interface CompositionGateInput {
  configDir: string;
  authoredConfig: Record<string, unknown>;
  resolvedShape: Record<string, unknown>;
  resolvedRelease: Manifest | null;
  /**
   * The remote names the leaf-payload verification leg proved servable;
   * an unresolvable merged-shape remote outside this set is reported as a
   * violation instead of skipped-silently (inherited stamps are not covered
   * by that leg).
   */
  verifiedRemotes?: ReadonlySet<string>;
  /** test seam — threaded to the version-manifest fetch */
  fetchImpl?: typeof fetch;
}

/**
 * The deploy-train composition gate: cross-compare the shared-singleton
 * versions of every pinned UI remote in the extends-merged shape (the boot
 * guard's mirror, #546), plus — for authored platform pins — the ADR 0034
 * compat check of the child against its own release. Runs after pin
 * verification, before publish.
 */
export async function runCompositionGate(
  input: CompositionGateInput,
): Promise<CompositionGateReport> {
  const violations: string[] = [
    ...(await compositionSkewViolations(input.resolvedShape, {
      ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
      ...(input.verifiedRemotes ? { verifiedRemotes: input.verifiedRemotes } : {}),
    })),
  ];
  if (typeof input.authoredConfig.release === "string" && input.resolvedRelease) {
    violations.push(...platformCompatViolations(input.resolvedRelease, input.configDir));
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Cross-compare each pinned UI remote's embedded shared-singleton versions. An
 * unresolvable pin the pin/SRI verification leg already proved servable is
 * skipped (transient fetch failure); any unresolvable pin outside that set is
 * reported — the boot's version-manifest derivation would refuse it anyway.
 */
export async function compositionSkewViolations(
  merged: Record<string, unknown>,
  opts: { fetchImpl?: typeof fetch; verifiedRemotes?: ReadonlySet<string> } = {},
): Promise<string[]> {
  const uiRemotes = collectRemoteDescriptors(merged as BosConfigInput).filter(
    (ref) => ref.remote === "app.ui" || ref.remote.endsWith(".ui"),
  );
  if (uiRemotes.length === 0) return [];

  const versionsByName = new Map<string, Array<{ remote: string; version: string }>>();
  const violations: string[] = [];

  await Promise.all(
    uiRemotes.map(async ({ remote, base, digest }) => {
      try {
        const resolved = await resolveRemoteVersion({
          base,
          digest,
          ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
        });
        for (const [name, version] of Object.entries(resolved.sharedVersions ?? {})) {
          const uses = versionsByName.get(name) ?? [];
          uses.push({ remote, version });
          versionsByName.set(name, uses);
        }
      } catch (error) {
        if (opts.verifiedRemotes?.has(remote)) return;
        const reason = error instanceof Error ? error.message : String(error);
        violations.push(
          `Pinned UI remote "${remote}" version manifest does not serve at its production URL (${reason}) — ` +
            `a consumer boot cannot derive its shared singletons; investigate the storage origin or redeploy the bundle.`,
        );
      }
    }),
  );

  for (const [name, uses] of versionsByName) {
    const first = uses[0];
    if (!first) continue;
    const diverged = uses.find((use) => use.version !== first.version);
    if (!diverged) continue;
    violations.push(
      `Shared singleton "${name}" skew across UI sources: "${first.remote}" was built against ` +
        `${first.version}, "${diverged.remote}" against ${diverged.version} — the composition refuses to load ` +
        `a split module graph. Redeploy the older bundle: \`bos upgrade\` realigns the platform pin, ` +
        `\`bos deploy\` rebuilds against it (issue #546).`,
    );
  }
  return violations;
}

/**
 * The ADR 0034 compat check, scoping the child's installed framework version
 * and workspace catalog against its OWN pinned release — a child resolving
 * via record-first never fails for being older than the parent's latest.
 */
export function platformCompatViolations(manifest: Manifest, configDir: string): string[] {
  const root = findWorkspaceRoot(configDir)?.dir ?? configDir;
  const violations = checkPlatformCompat(manifest, {
    platformVersion: readInstalledFrameworkVersion(configDir, "everything-dev"),
    catalog: readWorkspaceCatalog(root),
  });
  return violations.map(
    (violation) =>
      `${violation.message} — run \`bos upgrade\` to realign your platform pin with \`bos deploy\``,
  );
}
