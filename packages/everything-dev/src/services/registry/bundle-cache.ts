import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Bundle disk cache — last-known-good bytes (ADR 0011): when origin bytes
 * fail the MF pipeline's SRI verification, these serve instead of a hard
 * failure. One entrance: the federation loader's pin-checked write-through,
 * under an implicit root (cwd/.bos/bundle-cache). Keyed like the CDN layout
 * (`<account>/<gateway>/<rest>`) and never a deployment: a fallback only
 * serves bytes that re-verify against the current pin.
 */

export function bundleCacheRoot(input?: { cacheDir?: string }): string {
  return path.resolve(input?.cacheDir ?? joinDefault());
}

function joinDefault(): string {
  return path.join(process.cwd(), ".bos", "bundle-cache");
}

export function bundleCachePath(url: string, input?: { cacheDir?: string }): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const match = /^\/bundles\/([^/]+)\/([^/]+)\/(.+)$/.exec(parsed.pathname);
  if (!match) return null;
  const [, account, gateway, rest] = match;
  if (!account || !gateway || !rest || rest.endsWith("/")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return null;
  }
  const root = path.resolve(bundleCacheRoot(input));
  const filePath = path.resolve(root, account, gateway, decoded);
  if (!filePath.startsWith(root + path.sep)) return null;
  return filePath;
}

export async function readBundleCache(
  url: string,
  input?: { cacheDir?: string },
): Promise<Uint8Array | null> {
  const filePath = bundleCachePath(url, input);
  if (!filePath) return null;
  try {
    return new Uint8Array(await readFile(filePath));
  } catch {
    return null;
  }
}

export async function writeBundleCache(
  url: string,
  bytes: Uint8Array,
  input?: { cacheDir?: string },
): Promise<void> {
  const filePath = bundleCachePath(url, input);
  if (!filePath) return;
  try {
    await mkdir(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, filePath);
  } catch {
    // cache writes are best-effort — never fail the serving path
  }
}
