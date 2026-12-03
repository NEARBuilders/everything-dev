# Plan 084: Discovery lists the namespace-wide address — third-party apps become visible

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `docs/plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 4dfe1466..HEAD -- plugins/registry/src packages/everything-dev/src/services/registry/client.ts`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S (hours)
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `4dfe1466`, 2026-12-03
- **Issue**: https://github.com/everything-project/everything-dev/issues/1283

## Why this matters

The registry plugin's public directory (`listRegistryApps`) is blind to every
app it does not publish itself. The discovery scan passes a runtime ref, which
makes the primitive build the **two-segment** FastKV list URL
(`/v0/latest/<namespace>/<accountId>`), and FastKV treats that second path
segment as a **signer (predecessor) filter**. Verified live on 2026-12-03:

- `POST https://kv.main.fastnear.com/v0/latest/dev.everything.near` with
  `{"limit":5,"key_prefix":"apps/"}` → entries from multiple predecessors
  (`predecessor_id: "auth.everything.near"`, …).
- `POST https://kv.main.fastnear.com/v0/latest/dev.everything.near/dev.everything.near`
  (what the plugin sends) → **only** `predecessor_id: "dev.everything.near"` rows.

So every user/agent-published app is invisible to the directory. Nothing scale-
related (index-driven discovery, quotas, agent fleets) can even be observed
until this lands, which is why it executes first.

## Current state

- `plugins/registry/src/services/registry.ts` — the registry service; discovery
  and the public API implementations live here.
- `packages/everything-dev/src/services/registry/client.ts` — the FastKV HTTP
  client primitive (`everything-dev/registry`).

The discovery scan passes a ref (`registry.ts:301-307`):

```ts
for (;;) {
  const page = await client.list({
    ref: runtimeRefOf({ accountId: namespace, gatewayId: namespace }),
    keyPrefix: DISCOVERY_PREFIX,
    limit: 200,
    ...(pageToken ? { pageToken } : {}),
  });
```

The primitive turns a present ref into the two-segment URL
(`client.ts:170-177`):

```ts
const accountId = ref ? parseRuntimeRef(ref).accountId : REGISTRY_NAMESPACE_MAINNET;
const network = networkIdForAccount(accountId);
const namespace = registryNamespaceForNetwork(network, opts?.registry);
const base = registryBaseUrlForNetwork(network);
const path = ref
  ? `/v0/latest/${encodeURIComponent(namespace)}/${encodeURIComponent(accountId)}`
  : `/v0/latest/${encodeURIComponent(namespace)}`;
```

Two facts to honor:

1. The ref-less branch works (one segment, namespace-wide) but derives the
   network from the constant `REGISTRY_NAMESPACE_MAINNET` (`client.ts:171`) — a
   testnet or custom-registry caller listing without a ref silently scans
   mainnet. The plugin's namespace is configurable (`registryNamespace`
   variable) and can be `dev.allthethings.testnet`.
2. FastKV read URLs are documented in
   `docs/adr/0001-fastkv-registry-namespace-signer.md`: a key is visible under
   `<contract>/<signer>/<key>`; the namespace-wide form is
   `POST <base>/v0/latest/<contract>` with body `{limit, key_prefix, page_token}`.

Conventions: no code comments in implementation (repo standard); this is
plugin + framework-package code, so `pnpm run typecheck` and `pnpm run lint`
gate it, and the plugin's suite is `vitest` (`plugins/registry` script `test`).

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `pnpm install` | exit 0 |
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Primitive unit tests | `pnpm --filter everything-dev test:unit` | all pass |
| Plugin tests | `cd plugins/registry && pnpm test` | all pass |

## Scope

**In scope** (the only files you should modify):
- `packages/everything-dev/src/services/registry/client.ts` — add an explicit
  network for ref-less listings
- `packages/everything-dev/src/services/registry/client.ts` types
  (`RegistryListInput`) — same file
- `plugins/registry/src/services/registry.ts` — drop the ref from the
  discovery list call, pass the network explicitly
- `plugins/registry/src/__tests__/registry.test.ts` — update/extend mocks
- A unit test file beside the primitive's existing tests for the URL shape
- `docs/plans/README.md` — status row only

**Out of scope** (do NOT touch, even though they look related):
- `packages/everything-dev/src/services/registry/fastkv.ts` — separate read
  transport, unaffected
- The single-key read URL shape (`/v0/latest/<ns>/<account>/<key>`) — that
  two-segment form is correct for keyed reads; only the **list** path changes
- Any listing behavior beyond the address (caching, pagination semantics,
  resolution fan-out) — separate plans
- `keyPathOf`, the wire key layout, `manifest.json`/`versions/`/`deploys/` keys

## Git workflow

- Branch: `plan/084-discovery-address`
- Conventional commits, e.g. `fix(registry): list the namespace-wide FastKV address so third-party apps are discoverable`
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Add an explicit network to ref-less listings in the primitive

In `client.ts`, extend `RegistryListInput` (near `client.ts:80-87`) with an
optional `network?: "mainnet" | "testnet"`. In `listLatest` (`client.ts:166-184`),
resolve the account/network as:

```ts
const accountId = ref ? parseRuntimeRef(ref).accountId : REGISTRY_NAMESPACE_MAINNET;
const network = input.network ?? (ref ? networkIdForAccount(accountId) : "mainnet");
const namespace = registryNamespaceForNetwork(network, opts?.registry);
const base = registryBaseUrlForNetwork(network);
const path = ref
  ? `/v0/latest/${encodeURIComponent(namespace)}/${encodeURIComponent(accountId)}`
  : `/v0/latest/${encodeURIComponent(namespace)}`;
```

Behavior is unchanged for every existing caller (the only caller passing no ref
is none today; ref callers keep deriving network from the account).

**Verify**: `pnpm --filter everything-dev test:unit` → all pass.

### Step 2: Point discovery at the one-segment form

In `plugins/registry/src/services/registry.ts`, `listNamespaceConfigs`
(`:294-336`): remove `ref` from the `client.list` call and pass the network
derived from the plugin's namespace. The plugin already computes `namespace`
(the configured registry namespace account). Derive the network the same way
the primitive does — `networkIdForAccount` — if it is exported from
`everything-dev/registry`; if it is not exported, export it (one-line change in
the package's exports) rather than duplicating the suffix logic.

```ts
const page = await client.list({
  keyPrefix: DISCOVERY_PREFIX,
  limit: 200,
  network: networkIdForAccount(namespace),
  ...(pageToken ? { pageToken } : {}),
});
```

Update the comment-free convention: the existing explanatory comment at
`:295-297` describes the old ref-based behavior — replace it with a single
`KEEP`-style comment only if it records a non-obvious decision (the address
choice is now self-evident from the code; prefer deleting the comment per repo
standard).

**Verify**: `cd plugins/registry && pnpm test` → all pass (update the mocked
client expectations: `client.list` should now receive no `ref` and a `network`).

### Step 3: Pin the URL shape with a unit test

In the primitive's unit test area (create or extend the suite beside
`tests/unit/registry-keys.test.ts` — same directory, same style): assert that
`client.list({ keyPrefix: "apps/", limit: 200, network: "testnet" })` fetches
`https://kv.test.fastnear.com/v0/latest/dev.allthethings.testnet` (one path
segment after the base — no account segment), and that a ref'd list still
produces the two-segment keyed form. Use the same fetch-mocking pattern the
neighboring tests use; if none mock fetch, inject `opts.fetchImpl` and capture
the URL.

**Verify**: `pnpm --filter everything-dev test:unit` → new tests pass.

### Step 4: Sanity-check against the live endpoint (read-only)

Run:

```bash
curl -s -X POST "https://kv.main.fastnear.com/v0/latest/dev.everything.near" \
  -H "Content-Type: application/json" -d '{"limit":5,"key_prefix":"apps/"}' | head -c 400
```

**Verify**: the JSON contains entries whose `predecessor_id` differs from
`dev.everything.near` (e.g. `auth.everything.near`). This is the live proof the
one-segment form is namespace-wide.

### Step 5: Full gates

**Verify**: `pnpm run typecheck && pnpm run lint` → both exit 0.

## Test plan

- Primitive: URL-shape tests (Step 3) are the regression pin.
- Plugin: update `src/__tests__/registry.test.ts` mocks for the new `list`
  input; add one test asserting `listNamespaceConfigs` passes `network` and no
  `ref`.

## STOP conditions

- If the live probe in Step 4 returns only self-signed rows (FastKV semantics
  changed), STOP and report — the premise is gone.
- If `networkIdForAccount` cannot be exported without a circular import, STOP
  and report the import cycle instead of duplicating the account-suffix logic.
- If updating the plugin tests reveals the mocked client is typed against `ref`
  being mandatory in a way that requires a public-API breaking change, STOP and
  report.

## Maintenance note

Plan 089 (index-driven discovery) builds on this address; do not reorder it
before this plan. Reviewers should watch that no call site reintroduces a
ref'd namespace-wide list. The two-segment list form remains meaningful
(signer-filtered listing) — if a future feature wants it, name it explicitly
in `RegistryListInput` instead of overloading `ref`.
