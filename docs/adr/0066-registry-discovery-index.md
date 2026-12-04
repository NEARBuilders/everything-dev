# 0066 — The registry discovery index family

Date: 2026-12-03

Status: Accepted

Depends on: ADR 0001 (FastKV registry — namespace=signer, action-indexed writes), ADR 0040 (the typed key model this family extends), plan 084 (the namespace-wide list address discovery lists).

## Context

The registry plugin's public directory (`listRegistryApps`) discovered runtimes by listing **every key in the namespace** — every config, version record, deploy record, and metadata entry — then resolving every discovered app's extends chain, to render one page. FastKV's list is prefix-based with no server-side suffix filter, so a `apps/` prefix scan cannot exclude the heavyweight families: at agent scale (thousands of publishers, publishes per hour, one audit record per publish) the scan transfers and parses a namespace that grows forever, and the per-page resolution fan-out hammers FastKV on every cache expiry.

## Decision

1. **A new top-level key family: `index/<account>/<gateway>.json`.** Outside `apps/` — that placement is the load-bearing choice: discovery lists `index/` and receives only index entries, because the prefix space contains nothing else. The record is tiny and fixed-shape: `{account, gateway, network, publishedAt, configDigest}` — `configDigest` is the published config's pointer digest, so a directory page can name what it lists without reading the configs behind it.

2. **The publish train writes it in the existing atomic batch.** The index entry rides the same `registryEntries` transaction as the config key, the deploy audit record, and (on release legs) the version record + thin tag. Its lifecycle is the config key's lifecycle: the train never tombstones the config key (a rollback re-publishes the restored config and refreshes the index entry in the same batch), so no tombstone branch exists — if a config-null path ever enters the train, the index key must ride it in the same transaction.

3. **Discovery is index-first with a zero-entry fallback.** The registry plugin lists `index/` (limit 200, paginated), parses each key against the strict `index/<account>/<gateway>.json` form, validates the record's `account`/`gateway` against the key identity, and resolves apps by ref — the config is fetched through the same client when the resolver needs it. An index scan yielding zero entries falls back to the legacy `apps/` scan exactly as before: zero is the marker for "no post-plan-089 publish in this namespace". Resolution fan-out is capped at 8 concurrent; memoization stays out of scope.

4. **Mixed window, accepted.** Runtimes last published before this family shipped have no index record and are invisible to index-first discovery until their next publish. The fallback only covers namespaces with no post-089 publisher at all, not mixed namespaces — a mixed namespace serves index entries only.

## Consequences

- Discovery transfer cost becomes ∝ app count, with tiny values; version records, deploy records, and configs stop riding every directory page.
- The legacy scan survives as the pre-089 fallback and as the reference implementation for the fallback tests.
- `bos deploy --status`, rollback, and history readers are untouched — the `apps/…` families keep their semantics; the index family is additive.
- **Open question, recorded not decided**: a backfill command for legacy runtimes (one `bos publish` per runtime also refreshes its index entry; a bulk reindex is unnecessary until a mixed-namespace directory demands it).
- This family is the seed of the derived directory index (quotas, search, moderation-by-delisting all want a DB derived from these records). Do not add fields to the index record casually — it is wire surface governed by this ADR.
