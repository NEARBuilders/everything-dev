import { deployRecordTsOf } from "./deploy-record";
import { fetchRegistryKey } from "./fastkv";
import { keyPathOf, MANIFEST_TAG_REL_KEY, runtimeRefOf } from "./keys";

export { MANIFEST_TAG_REL_KEY };

/** The pointer key relative to `apps/<account>/<gateway>/` — the form
 * `fetchRegistryKey` takes (it wraps with the runtime prefix) and the form
 * the history endpoint's `keyPath` parameter takes. The full-key helpers
 * below derive through the typed key model — one derivation per wire key. */

export function getVersionRelKey(version: string): string {
  return `versions/${version}.json`;
}

export function getManifestKey(accountId: string, gatewayId: string): string {
  return keyPathOf({ kind: "manifest", ref: runtimeRefOf({ accountId, gatewayId }) });
}

export function getVersionKey(accountId: string, gatewayId: string, version: string): string {
  return keyPathOf({ kind: "version", ref: runtimeRefOf({ accountId, gatewayId }), version });
}

/** The per-deploy audit record's key — the timestamp is munged into a
 * FastKV-safe path form. */
export function deployAuditKeyOf(
  accountId: string,
  gatewayId: string,
  publishedAt: string,
): string {
  return keyPathOf({
    kind: "deployRecord",
    ref: runtimeRefOf({ accountId, gatewayId }),
    ts: deployRecordTsOf(publishedAt),
  });
}

/** The release classifier's pointer read: absent (null) means no release has
 * published; a read failure throws — an unknown state must never silently
 * classify a release as non-release. The keyPath is RELATIVE —
 * `fetchRegistryKey` wraps it with the runtime prefix (a full key here
 * double-prefixes the wire key and reads a key that can never exist). */
export function readManifestTag<T>(
  accountId: string,
  gatewayId: string,
  registry?: string,
): Promise<T | null> {
  return fetchRegistryKey<T>(accountId, gatewayId, MANIFEST_TAG_REL_KEY, registry);
}

/** The release leg's immutability check: the version record must either be
 * absent or hold byte-identical content — a divergent republish is a burned
 * version. */
export function readVersionRecord<T>(
  accountId: string,
  gatewayId: string,
  version: string,
  registry?: string,
): Promise<T | null> {
  return fetchRegistryKey<T>(accountId, gatewayId, getVersionRelKey(version), registry);
}
