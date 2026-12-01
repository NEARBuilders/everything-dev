import { PLATFORM_CDN_ORIGIN } from "../deploy/cdn";
import { type DistFile, uploadWorkspaceDist } from "../deploy/storage";

export const BUILD_CACHE_REMOTE_ENV = "BOS_BUILD_CACHE_REMOTE";
export const BUILD_CACHE_WORKSPACE = "build-cache";
export const REMOTE_BUILD_CACHE_VERSION = 1;

export interface RemoteBuildCacheKey {
  readonly member: string;
  readonly inputHash: string;
  readonly envKey: string;
}

export interface RemoteBuildCacheDistRecord {
  readonly entry: string;
  readonly hash: string;
  readonly anchorHash: string;
  readonly files: Record<string, [number, number]>;
}

export interface RemoteBuildCacheFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface RemoteBuildCacheHit {
  readonly dist: RemoteBuildCacheDistRecord;
  readonly files: readonly RemoteBuildCacheFile[];
}

export interface RemoteBuildCache {
  restore(key: RemoteBuildCacheKey): Promise<RemoteBuildCacheHit | null>;
  publish(input: {
    key: RemoteBuildCacheKey;
    dist: RemoteBuildCacheDistRecord;
    files: readonly RemoteBuildCacheFile[];
  }): Promise<void>;
}

export interface RemoteBuildCacheConfig {
  readonly account: string;
  readonly gateway: string;
  readonly storageOrigin?: string;
  readonly readBase?: string;
  readonly apiKey?: string;
  readonly fetchImpl?: typeof fetch;
}

interface RemoteBuildCacheDocument {
  version: number;
  envKey: string;
  member: string;
  inputHash: string;
  dist: RemoteBuildCacheDistRecord;
}

const encodeSegment = (value: string): string => encodeURIComponent(value);

const encodePath = (value: string): string => value.split("/").map(encodeSegment).join("/");

const keyPrefix = (key: RemoteBuildCacheKey): string =>
  `${encodeSegment(key.member)}/${encodeSegment(key.envKey)}/${key.inputHash}`;

const documentOf = (
  key: RemoteBuildCacheKey,
  dist: RemoteBuildCacheDistRecord,
): RemoteBuildCacheDocument => ({
  version: REMOTE_BUILD_CACHE_VERSION,
  envKey: key.envKey,
  member: key.member,
  inputHash: key.inputHash,
  dist,
});

function parseDocument(bytes: unknown): RemoteBuildCacheDocument {
  if (!bytes || typeof bytes !== "object") {
    throw new Error("[build-cache] remote entry is not an object");
  }
  const document = bytes as Partial<RemoteBuildCacheDocument>;
  const dist = document.dist;
  if (
    document.version !== REMOTE_BUILD_CACHE_VERSION ||
    typeof document.envKey !== "string" ||
    typeof document.member !== "string" ||
    typeof document.inputHash !== "string" ||
    !dist ||
    typeof dist.entry !== "string" ||
    typeof dist.hash !== "string" ||
    typeof dist.anchorHash !== "string" ||
    !dist.files ||
    typeof dist.files !== "object"
  ) {
    throw new Error("[build-cache] remote entry failed the shape gate");
  }
  for (const value of Object.values(dist.files)) {
    if (!Array.isArray(value) || value.length !== 2) {
      throw new Error("[build-cache] remote entry failed the shape gate");
    }
  }
  return document as RemoteBuildCacheDocument;
}

export function createRemoteBuildCache(config: RemoteBuildCacheConfig): RemoteBuildCache {
  const fetchImpl = config.fetchImpl ?? fetch;
  const readBase = (config.readBase ?? PLATFORM_CDN_ORIGIN).replace(/\/$/, "");
  const objectBase =
    `${readBase}/bundles/${encodeURIComponent(config.account)}/` +
    `${encodeURIComponent(config.gateway)}/${BUILD_CACHE_WORKSPACE}`;

  return {
    async restore(key) {
      const response = await fetchImpl(`${objectBase}/${keyPrefix(key)}/entry.json`);
      if (response.status === 404) return null;
      if (!response.ok) {
        throw new Error(`[build-cache] remote entry fetch failed: ${response.status}`);
      }
      const document = parseDocument(await response.json());
      if (document.member !== key.member || document.inputHash !== key.inputHash) {
        throw new Error("[build-cache] remote entry does not match the requested key");
      }
      const files = await Promise.all(
        Object.keys(document.dist.files).map(async (path) => {
          const fileResponse = await fetchImpl(
            `${objectBase}/${keyPrefix(key)}/files/${encodePath(path)}`,
          );
          if (!fileResponse.ok) {
            throw new Error(
              `[build-cache] remote file fetch failed: ${path} ${fileResponse.status}`,
            );
          }
          return { path, bytes: new Uint8Array(await fileResponse.arrayBuffer()) };
        }),
      );
      return { dist: document.dist, files };
    },

    async publish({ key, dist, files }) {
      if (!config.storageOrigin) {
        throw new Error(
          "[build-cache] remote publish needs an upload origin — set BOS_STORAGE_ORIGIN",
        );
      }
      const prefix = keyPrefix(key);
      const payload: DistFile[] = files.map((file) => ({
        path: `${prefix}/files/${encodePath(file.path)}`,
        bytes: file.bytes,
      }));
      payload.push({
        path: `${prefix}/entry.json`,
        bytes: new TextEncoder().encode(`${JSON.stringify(documentOf(key, dist), null, 2)}\n`),
      });
      await uploadWorkspaceDist({
        origin: config.storageOrigin,
        account: config.account,
        gateway: config.gateway,
        workspace: BUILD_CACHE_WORKSPACE,
        files: payload,
        ...(config.apiKey ? { apiKey: config.apiKey } : {}),
        ...(config.fetchImpl ? { fetchImpl: config.fetchImpl } : {}),
      });
    },
  };
}

export function isRemoteBuildCacheEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const value = env[BUILD_CACHE_REMOTE_ENV];
  return value === "1" || value === "true";
}

export function remoteBuildCacheFromEnv(input: {
  env?: Record<string, string | undefined>;
  account?: string | null;
  gateway?: string | null;
  fetchImpl?: typeof fetch;
}): RemoteBuildCache | null {
  if (!isRemoteBuildCacheEnabled(input.env)) return null;
  if (!input.account || !input.gateway) return null;
  const env = input.env ?? process.env;
  const storageOrigin = env.BOS_STORAGE_ORIGIN?.replace(/\/$/, "");
  const readBase = env.BOS_BUNDLE_CDN_ORIGIN?.replace(/\/$/, "");
  return createRemoteBuildCache({
    account: input.account,
    gateway: input.gateway,
    ...(storageOrigin ? { storageOrigin } : {}),
    ...(readBase ? { readBase } : {}),
    ...(env.BOS_STORAGE_API_KEY ? { apiKey: env.BOS_STORAGE_API_KEY } : {}),
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
  });
}
