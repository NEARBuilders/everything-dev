import { isEffectCriticalSharedDep } from "../../shared-deps-spec";
import { isManifestDocumentUrl } from "../../ui/manifest/contract";

interface IdentityManifest {
  metaData?: { pluginVersion?: string; name?: string };
  shared?: Array<{ name: string; version?: string }>;
}

export interface SharedIdentityMismatch {
  name: string;
  expected: string;
  actual: string | null;
}

const MANIFEST_TIMEOUT_MS = 15_000;

function manifestUrl(remoteUrl: string): string {
  if (isManifestDocumentUrl(remoteUrl)) return remoteUrl;
  return remoteUrl.endsWith("/") ? `${remoteUrl}mf-manifest.json` : `${remoteUrl}/mf-manifest.json`;
}

function normalizeBaseUrl(remoteUrl: string): string {
  const withoutHash = remoteUrl.split("#")[0] ?? remoteUrl;
  return withoutHash.replace(
    /\/(mf-manifest(?:\.[a-f0-9]{8,})?\.json|remoteEntry(?:\.[^/]+)?\.js)$/i,
    "",
  );
}

export function compareSharedIdentity(
  remoteShared: Array<{ name: string; version?: string }> | undefined,
  expectedVersions: Map<string, string>,
): SharedIdentityMismatch[] {
  const mismatches: SharedIdentityMismatch[] = [];
  const remoteByName = new Map((remoteShared ?? []).map((s) => [s.name, s]));

  for (const [name, expected] of expectedVersions.entries()) {
    if (!isEffectCriticalSharedDep(name)) continue;
    const remoteEntry = remoteByName.get(name);
    if (!remoteEntry) continue;
    if (remoteEntry.version && remoteEntry.version !== expected) {
      mismatches.push({ name, expected, actual: remoteEntry.version });
    }
  }

  return mismatches;
}

export function describeSharedIdentityMismatch(
  pluginId: string,
  mismatches: SharedIdentityMismatch[],
  hostExpectation: string,
): string {
  const lines = mismatches.map(
    (m) =>
      `  ${m.name}: expected ${m.expected} (from ${hostExpectation}), got ${m.actual ?? "missing"}`,
  );
  const devHint =
    process.env.BOS_DEV_SERVER === "1"
      ? `\nIn development this usually means the plugin's rspack persistent cache was built against the previous dependency set — delete the plugin workspace's node_modules/.cache directory and restart "bos dev".\n`
      : "";
  return (
    `[SharedIdentity] Refusing to load plugin "${pluginId}": shared dependency version skew.\n` +
    `${lines.join("\n")}\n` +
    devHint +
    `Run "bos mf check" for the full report. Fix: rebuild and redeploy the host and this plugin together (single release train, e.g. "bos publish --deploy --packages local").`
  );
}

export async function fetchRemoteIdentityManifest(
  remoteUrl: string,
): Promise<IdentityManifest | null> {
  const url = isManifestDocumentUrl(remoteUrl)
    ? remoteUrl
    : manifestUrl(normalizeBaseUrl(remoteUrl));
  const res = await fetch(url, { signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS) });
  if (!res.ok) return null;
  return (await res.json()) as IdentityManifest;
}
