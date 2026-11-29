import type { ClientRuntimeConfig } from "./config";

/**
 * The client runtime payload cache (E7): one window of `buildClientConfigCached`
 * results, keyed by tenant/origin/auth/digest. Its lifecycle belongs to the
 * serving snapshot — the swap flips it with the compose cache so a new
 * generation never serves stale entries computed against old deployment URLs.
 */
export interface CachedClientConfig {
  expiresAt: number;
  value: ClientRuntimeConfig;
}

export interface ClientConfigCacheState {
  entries: Map<string, CachedClientConfig>;
}

export function createClientConfigCacheState(): ClientConfigCacheState {
  return { entries: new Map() };
}

/**
 * Read-through accessor owning the state's invariants — prune expired, serve
 * hits, compute+store+cap on miss. Not an Effect Cache: the serving snapshot
 * owns the lifecycle and the read path stays synchronous.
 */
export function cachedClientConfig(
  state: ClientConfigCacheState,
  cacheKey: string,
  ttlMs: number,
  capacity: number,
  now: number,
  compute: () => ClientRuntimeConfig,
): ClientRuntimeConfig {
  for (const [key, entry] of state.entries) {
    if (entry.expiresAt <= now) state.entries.delete(key);
  }
  const cached = state.entries.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.value;
  const value = compute();
  state.entries.set(cacheKey, { value, expiresAt: now + ttlMs });
  while (state.entries.size > capacity) {
    const oldestKey = state.entries.keys().next().value;
    if (oldestKey === undefined) break;
    state.entries.delete(oldestKey);
  }
  return value;
}
