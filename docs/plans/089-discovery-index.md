# Plan 089: Index-driven discovery — tiny index records under their own prefix replace the full-namespace value scan

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `docs/plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 4dfe1466..HEAD -- packages/everything-dev/src/services/registry packages/everything-dev/src/services/deploy/train.ts plugins/registry/src`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M (a day-ish)
- **Risk**: MED (wire addition + discovery semantics; mitigated by the
  marker-gated fallback)
- **Depends on**: docs/plans/084-registry-discovery-address.md (the correct
  list address); benefits from docs/plans/090-registry-layer-consolidation.md
  landing first (both touch `keys.ts`)
- **Category**: perf (scale)
- **Planned at**: commit `4dfe1466`, 2026-12-03
- **Issue**: https://github.com/everything-project/everything-dev/issues/1288

## Why this matters

Discovery today transfers and parses **every key in the namespace** — every
config, version record, deploy record, and metadata entry — then resolves
every app's extends chain, to render one page of a directory. At agent scale
(thousands of publishers, publishes per hour, one audit key per publish) the
scan cost grows forever and the resolution fan-out hammers FastKV on every
cache expiry. FastKV's list is prefix-based with no server-side suffix filter,
so the fix is a **separate key family**: one tiny index record per runtime
under `index/…`, written in the publish train's existing atomic batch.
Discovery lists `index/` (small values only), and fetches configs only for the
apps it actually needs. The legacy scan stays as a marker-gated fallback until
the index population is complete.

## Current state

- `packages/everything-dev/src/services/registry/keys.ts` — the typed key
  model. `RegistryKey` union + `keyPathOf` (`:85-111`); `singleSegment` guard
  (`:74-81`). This is where the wire layout is owned (ADR 0040: "consumers
  never hand-build registry paths").
- `packages/everything-dev/src/services/deploy/train.ts:935-937,1131-1164` —
  the publish batch: `registryEntries: Record<string, string | null>` composes
  the config key, the per-deploy audit record, and on release legs the
  version record + thin tag; one atomic transaction carries all of it
  (rollback/tombstones write `null`).
- `plugins/registry/src/services/registry.ts:294-338` — `listNamespaceConfigs`:
  the scan (after plan 084 it lists `apps/` namespace-wide via the one-segment
  form), filters client-side to `*/bos.config.json`, keeps `rawConfig`.
- `plugins/registry/src/services/registry.ts:520-542` — `listRegistryApps`:
  resolves every discovered app (`resolveDiscovered`, unbounded
  `Promise.allSettled`, `:408-427`) before slicing one page.
- `packages/everything-dev/tests/unit/registry-keys.test.ts:64-90` — golden
  wire-key tests; extend these.
- ADR 0040 (`docs/adr/0040-registry-wire-cutover.md`) governs the typed key
  model — a new key family is a wire addition and needs the ADR ledger's
  blessing (Step 6).

Conventions: no code comments in implementation; ADR discipline per
`docs/adr/README.md` (next free number via
`ls docs/adr | sort | grep -v README | tail -1`).

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `pnpm install` | exit 0 |
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Framework package tests | `pnpm --filter everything-dev test:unit` | all pass |
| Plugin tests | `cd plugins/registry && pnpm test` | all pass |

## Scope

**In scope**:
- `packages/everything-dev/src/services/registry/keys.ts` — new key kind
- `packages/everything-dev/src/services/registry/index.ts` — export the kind
  (follow the file's existing export list)
- `packages/everything-dev/src/services/deploy/train.ts` — write the index
  entry in the publish batch
- `plugins/registry/src/services/registry.ts` — index-first discovery with
  fallback
- `packages/everything-dev/tests/unit/registry-keys.test.ts` — golden tests
- `plugins/registry/src/__tests__/registry.test.ts` — discovery tests
- `docs/adr/00NN-registry-index-family.md` (create) — the wire addition
- `docs/plans/README.md` — status row only

**Out of scope** (do NOT touch, even though they look related):
- The resolution fan-out (`resolveDiscovered` concurrency, memoization) —
  follow-up perf work; this plan only changes *what discovery reads*
- The existing `apps/…` key families and their readers (rollback, history,
  `bos deploy --status`)
- A reindex/backfill command for pre-existing runtimes — record as an open
  question in the ADR; the fallback covers the gap
- `manifest.json`/`versions/` semantics (ADR 0040's thin-tag plane)

## Git workflow

- Branch: `plan/089-discovery-index`
- Conventional commits, e.g. `feat(registry): discovery index family written in the publish batch`
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: The key kind

In `keys.ts`, extend the `RegistryKey` union with
`{ kind: "discovery"; ref: RuntimeRef }` and a `keyPathOf` case producing
`index/<accountId>/<gatewayId>.json` — note the **new top-level prefix
`index/`**, outside `apps/`. This placement is the load-bearing decision:
FastKV's list is prefix-based with no suffix filter, so discovery must be able
to list `index/` and receive only index entries. `parseRuntimeRef` already
validates the ref; no extra segment guards are needed (both components are
single-segment by construction). Update the file-header key-layout comment if
one exists (the SKILL.md at `packages/everything-dev/skills/registry/SKILL.md`
also lists the key layout — update its table in the same commit).

**Verify**: `pnpm --filter everything-dev test:unit` → pass.

### Step 2: Golden tests

Extend `tests/unit/registry-keys.test.ts`:
`keyPathOf({ kind: "discovery", ref: "bos://a.near/app.dev" })` →
`"index/a.near/app.dev.json"`. Add a collision case: a gateway containing `/`
is rejected by `parseRuntimeRef`'s regex (the ref grammar makes multi-segment
gateways impossible at this seam — assert the throw for
`"bos://a.near/g/team"` is NOT triggered here since that parses as gateway +
path; instead assert `keyPathOf` output for a path-carrying ref is rejected:
add `singleSegment`-style guard if the union allows path — it does not for
`discovery`; state the type so no path field exists).

**Verify**: `pnpm --filter everything-dev test:unit` → pass.

### Step 3: The train writes it

In `train.ts`, where `registryEntries` is composed (`:935-937` and the audit
record write at `:1131-1156`), add the index entry to the same batch:

```ts
const indexKey = keyPathOf({ kind: "discovery", ref: runtimeRefOf({ accountId: account, gatewayId: gateway }) });
registryEntries[indexKey] = JSON.stringify({
  account,
  gateway,
  network,
  publishedAt,
  configDigest: pointerDigest(publishPayload),
});
```

Reusing `publishedAt` (already computed at `:916`) and `pointerDigest`
(already computed at `:918`). Rollback/tombstone handling: when the train
tombstones the config (`exactPayload` restore with `null`), it must tombstone
the index entry too — mirror whatever `input.restorePlatformPointer` /
first-release-rollback logic does for the config key (`:1162-1164`) for the
index key as well. Read that logic carefully; the invariant is: **the index
entry's lifecycle is bound to the config key's lifecycle in the same
transaction.**

**Verify**: `pnpm --filter everything-dev test` → pass; extend any train unit
tests that assert the exact `registryEntries` payload (grep
`registryEntries` in `tests/`).

### Step 4: The plugin reads index-first

In `plugins/registry/src/services/registry.ts`, `listNamespaceConfigs`:

1. List `keyPrefix: "index/"` (network per plan 084's mechanism), limit 200,
   paginate via `pageToken`.
2. Parse each `index/<account>/<gateway>.json` key (a local
   `parseDiscoveryIndexKey` mirroring `parseRegistryConfigKey` at `:967-977`)
   and each value (a `{account, gateway, network, publishedAt, configDigest}`
   shape — define a schema in the plugin consistent with its existing zod or
   Effect Schema usage in `contract.ts`).
3. Return `DiscoveredConfig[]`-compatible results: keep `accountId`,
   `gatewayId`; `rawConfig` is no longer available — change `DiscoveredConfig`
   to carry an optional `rawConfig` and set it only in the fallback path, and
   make `resolveDiscovered`/`resolveRuntime` accept a ref-only item (they
   already resolve by ref for parents — the app resolution path reads the
   config itself via the same client, so a missing `rawConfig` means "fetch
   it").
4. **Fallback**: if the index scan yields zero entries, run the legacy
   `apps/` scan exactly as today. Zero is the marker: a namespace with any
   post-089 publish has index entries. Document the mixed window (old runtimes
   invisible to index-first mode until their next publish) in the ADR.
5. While in this file, cap `resolveDiscovered`'s fan-out with a small
   concurrency pool (8) — a one-line map-with-concurrency helper; full
   memoization remains out of scope.

**Verify**: `cd plugins/registry && pnpm test` → pass; update
`src/__tests__/registry.test.ts` mocks for both modes (index present /
fallback).

### Step 5: Metadata unchanged

`getRegistryMetadata` and per-page metadata reads stay exactly as they are
(their prefix-collision fix belongs to plan 090).

**Verify**: `cd plugins/registry && pnpm test` → pass.

### Step 6: The ADR

Create `docs/adr/00NN-registry-index-family.md` (next free number per the ADR
README's discipline; run the `ls | tail` check): context (prefix-only listing,
scan cost at agent scale), decision (the `index/` family, atomic-batch
write, lifecycle bound to the config key, zero-entry fallback, mixed-window
limitation), consequences (discovery cost ∝ app count with tiny values;
tombstones keep the index honest; open question: backfill command for legacy
runtimes — recorded, not decided). Update the SKILL.md key-layout table if not
done in Step 1.

**Verify**: `pnpm run docs:check` → exit 0.

### Step 7: Full gates

**Verify**: `pnpm run typecheck && pnpm run lint` → both exit 0.

## Test plan

Golden key tests (Step 2), train-batch membership tests (Step 3), plugin
index-first + fallback tests (Step 4). The fallback path's tests are the
safety net for the mixed window.

## STOP conditions

- If the live list endpoint rejects a `key_prefix: "index/"` body (unknown
  prefix handling changed), STOP with the probe output.
- If the train's rollback logic cannot cleanly tombstone the index key in the
  same transaction shape, STOP and report the exact obstruction — a divergent
  lifecycle is worse than no index.
- If the plugin's `DiscoveredConfig` refactor cascades into `getRegistryApp` /
  `getRegistryAppByHost` in ways that exceed "pass through the optional
  rawConfig", STOP and report the blast radius rather than expanding the plan.

## Maintenance note

This family is the seed of the derived directory index (quotas, search,
moderation-by-delisting all want a DB derived from these records). The ADR's
open question (backfill) should become its own small plan once the family
ships. Do not add fields to the index record casually — it is wire surface
governed by the ADR.
