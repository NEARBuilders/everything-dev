# Plan 090: Registry-layer consolidation — one ref parser, pointer.ts derives through keys.ts, misplaced module moves, metadata key collision fixed

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `docs/plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 4dfe1466..HEAD -- packages/everything-dev/src/utils/bos-ref.ts packages/everything-dev/src/services/registry packages/everything-dev/src/services/resolution plugins/registry/src`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M (a day-ish)
- **Risk**: MED (both chain walkers and the pointer plane are load-bearing; the
  golden tests are the safety net)
- **Depends on**: none hard; land **before** docs/plans/089-discovery-index.md
  (both touch `keys.ts`)
- **Category**: tech-debt (consolidation)
- **Planned at**: commit `4dfe1466`, 2026-12-03
- **Issue**: https://github.com/everything-project/everything-dev/issues/1289

## Why this matters

ADR 0040's decision — "the typed key model owns the wire; consumers never
hand-build registry paths; `parseRuntimeRef` is the only `bos://` parser" — has
drifted. A second parser with different semantics (`parseBosRef`) is
load-bearing in both extends-chain walkers; the pointer plane derives live wire
keys by hand under a stale "pre-cutover TODO" header whose cutover already
shipped; a 354-line npm-packaging module lives in the registry directory; and
the registry plugin hand-builds a metadata key whose prefix collides with the
release thin tag. Every one of these means a future wire change must land in
two places and can silently miss one — the exact failure ADR 0040 exists to
prevent. This plan is the "condensing" pass the registry audit called for.

## Current state

- `packages/everything-dev/src/utils/bos-ref.ts:15-19` — the second parser:

```ts
export function parseBosRef(ref: string): { account: string; gateway: string } | null {
  const match = ref.match(/^bos:\/\/([^/]+)\/(.+)$/);
  if (!match?.[1] || !match[2]) return null;
  return { account: match[1], gateway: match[2] };
}
```

  Differences from `parseRuntimeRef` (`services/registry/keys.ts:57-72`): no
  fragment stripping, no percent-decoding, gateway = entire remainder (no
  sub-path split), returns `null` instead of throwing `RegistryRefError`.
  Callers (all must keep working): `services/registry/resolution.ts:78,100`,
  `services/resolution/session.ts:203,265`, `services/scaffold/init-source.ts:175`
  (verify with `grep -rn "parseBosRef" packages/ --include="*.ts"`).

- `packages/everything-dev/src/services/registry/pointer.ts:1-11` — the stale
  header, verbatim:

```
 * The release-pointer plane's pre-cutover wire (ADR 0040).
 * ...
 * TODO(cutover): delete the templates below and re-point the helpers onto
 * keyPathOf({ kind: "manifest" | "version" | "deployRecord", ... }).
```

  The cutover shipped (`services/registry/resolution.ts:509-518` rejects any
  pre-cutover tag loud; `CUTOVER_RELEASE` = rc.37), and pointer.ts's keys
  (`getManifestKey`/`getVersionKey`/`deployAuditKeyOf`, `:24-44`) **are** the
  live wire the train writes — duplicating `keys.ts:92-109`. Also
  `services/registry/resolution.ts:581` hand-builds the versions list prefix.

- `packages/everything-dev/src/services/registry/manifest-normalizer.ts` —
  354 lines of catalog rewriting / npm tarball staging; its only importer is
  `services/scaffold/init.ts:21`; the registry directory's `index.ts` does not
  document it.

- `plugins/registry/src/services/registry.ts:279-281` — the metadata key
  `` `apps/${accountId}/${gatewayId}/manifest` `` (no `.json`), read via a
  prefix list that also matches the thin tag `apps/<a>/<g>/manifest.json`
  (`keys.ts:92-93`) and takes `page.entries[0]` (`:494-500`) — a wrong-read
  hazard with undocumented server ordering.

- `plugins/registry/src/global.d.ts` + `plugins/registry/package.json` — the
  `virtual:drizzle-migrations.sql` declaration and the drizzle devDependency
  are vestigial: the plugin has no DB. Note the FRAMEWORK-OWNED header on
  `global.d.ts`: this repo is the framework home, so the fix here *is* the
  upstream template fix (AGENTS.md, "change placement").

Conventions: no code comments in implementation; golden wire tests live in
`packages/everything-dev/tests/unit/registry-keys.test.ts:64-90`.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `pnpm install` | exit 0 |
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Framework unit tests | `pnpm --filter everything-dev test:unit` | all pass |
| Host tests | `pnpm --filter host test` | all pass |
| Plugin tests | `cd plugins/registry && pnpm test` | all pass |

## Scope

**In scope**:
- `packages/everything-dev/src/utils/bos-ref.ts`
- `packages/everything-dev/src/services/registry/pointer.ts`
- `packages/everything-dev/src/services/registry/keys.ts` (add a versions-
  prefix helper; add the `appMetadata` key kind)
- `packages/everything-dev/src/services/registry/resolution.ts:581` (use the
  helper)
- `packages/everything-dev/src/services/registry/manifest-normalizer.ts` (move)
- `packages/everything-dev/src/services/scaffold/init.ts` (import update)
- `packages/everything-dev/tests/unit/registry-keys.test.ts`
- `plugins/registry/src/services/registry.ts` (metadata key + read)
- `plugins/registry/src/global.d.ts`, `plugins/registry/package.json` (vestige
  removal)
- `docs/plans/README.md` — status row only

**Out of scope** (do NOT touch, even though they look related):
- Merging the two extends-chain walkers into one — deliberately deferred
  (load-bearing on host boot + upgrade; needs its own characterization tests).
  This plan only removes the *parser* duplication. Record the deferred walker
  merge in the plan's README row.
- `services/registry/resolution.ts` walk semantics (depth caps, tri-state
  parent fetch) — separate findings, separate plans
- Any wire key's actual string value — byte-identical outputs only (except the
  plugin metadata key, whose migration Step 5 specifies)
- The drizzle migration machinery in *other* plugins that genuinely use it

## Git workflow

- Branch: `plan/090-registry-consolidation`
- Conventional commits, e.g. `refactor(registry): pointer plane derives through the typed key model`
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: `parseBosRef` delegates to `parseRuntimeRef`

Rewrite `utils/bos-ref.ts:15-19` to delegate, preserving the return contract:

```ts
import { RegistryRefError, parseRuntimeRef } from "../services/registry/keys";

export function parseBosRef(ref: string): { account: string; gateway: string } | null {
  try {
    const { accountId, gatewayId } = parseRuntimeRef(ref as `bos://${string}`);
    return { account: accountId, gateway: gatewayId };
  } catch {
    return null;
  }
}
```

Behavioral deltas to accept (they are the point): fragments are stripped;
gateway segments are percent-decoded; a gateway with a sub-path now returns
only the first segment where it previously returned the whole remainder. Check
each caller from the grep before committing — the walkers use the result to
build parent refs, and parent refs are re-serialized with the gateway alone, so
the sub-path change is semantically safe *if* no caller relied on the remainder
form. If any caller's behavior changes in a way its tests catch, STOP and
report the caller.

**Verify**: `pnpm --filter everything-dev test && pnpm --filter host test` →
all pass.

### Step 2: pointer.ts derives through `keyPathOf`

Implement the file's own TODO:

- `getManifestKey` / `getVersionKey` / `deployAuditKeyOf` call
  `keyPathOf({ kind: "manifest" | "version" | "deployRecord", ref, ... })`;
  byte-identical strings out.
- Delete the stale header (lines 1-11); replace with nothing (repo comment
  standard) — the code now says what it does.
- For the versions list prefix at `resolution.ts:581`, add and export a
  `versionsPrefixOf(ref)` helper from `keys.ts`
  (`["apps", accountId, gatewayId, "versions", ""].join("/")` — note the
  trailing empty segment yields the trailing slash) and use it there.

**Verify**: `pnpm --filter everything-dev test:unit` → pass.

### Step 3: Golden tests pin pointer ≡ keys

Extend `tests/unit/registry-keys.test.ts`: for a fixed ref and version/ts,
assert `getManifestKey(ref) === keyPathOf({ kind: "manifest", ref })`,
`getVersionKey(ref, v) === keyPathOf({ kind: "version", ref, version: v })`,
`deployAuditKeyOf(...)` likewise. These are the drift alarm for the future.

**Verify**: `pnpm --filter everything-dev test:unit` → pass.

### Step 4: Move `manifest-normalizer` out of the registry directory

`git mv packages/everything-dev/src/services/registry/manifest-normalizer.ts packages/everything-dev/src/services/release/manifest-normalizer.ts`
(create the `release/` directory), update the single import in
`services/scaffold/init.ts`, and run the stray-artifact check
(`node scripts/stray-artifacts-guard.mjs` if runnable standalone, else rely on
CI's gate) to catch any leftover declaration files.

**Verify**: `pnpm --filter everything-dev test && pnpm run typecheck` → pass.

### Step 5: The plugin's metadata key moves into the typed model

In `keys.ts`, add `{ kind: "appMetadata"; ref: RuntimeRef }` → wire
`apps/<accountId>/<gatewayId>/meta.json`. In the plugin
(`services/registry.ts`):

- `getRegistryMetadataKey` returns `keyPathOf({ kind: "appMetadata", ref })`.
- `prepareRegistryMetadataWrite` writes the new key.
- `getRegistryMetadata` reads the new key **exactly** (single-key read via the
  plugin's `client.read`/`kvGet` path, not a prefix list), falling back to the
  old `…/manifest` key when the new key is absent. Writes go to the new key
  only; the old key becomes dead weight per the ADR-accepted pattern.
- The thin-tag prefix collision (`…/manifest` vs `…/manifest.json`) is thereby
  eliminated for all new writes.

**Verify**: `cd plugins/registry && pnpm test` → pass; add a test: thin tag
present + no metadata → returns `null` (the wrong-read case, now fixed).

### Step 6: Drop the registry plugin's drizzle vestige

Remove the `virtual:drizzle-migrations.sql` module declaration from
`plugins/registry/src/global.d.ts` (delete the file if that is its only
content), the drizzle devDependency from `plugins/registry/package.json`, and
the `unplugin-drizzle-orm-migrations` reference if the plugin's build config
references it (grep first — `grep -rn "drizzle" plugins/registry/`). If the
plugin build (`every-plugin build`) injects the virtual module
unconditionally for all plugins, deleting only the declaration may break the
build — in that case keep `global.d.ts` but delete the devDependency only, and
record that in the commit message.

**Verify**: `cd plugins/registry && pnpm test && pnpm run build` → both pass.

### Step 7: Full gates

**Verify**: `pnpm run typecheck && pnpm run lint` → both exit 0. Then
`pnpm --filter host test` (the host boots through the touched walkers).

## Test plan

Golden equivalence tests (Step 3), the metadata wrong-read regression test
(Step 5), and the existing host/everything-dev suites are the net. No new
test harness beyond the extensions named.

## STOP conditions

- Any caller of `parseBosRef` whose tests fail after Step 1's behavioral
  deltas — report the caller; the sub-path/decode change needs a case-by-case
  verdict.
- If `keyPathOf` cannot produce byte-identical strings for any pointer-plane
  key (e.g. ts normalization differences), STOP with the diff — a silent key
  change breaks reads of existing rows.
- If the plugin build fails after the drizzle removal in a way that requires
  framework changes beyond `plugins/registry/`, STOP and report.

## Maintenance note

The deferred walker merge (one `walkExtendsChain` core parameterized by seams)
is the next consolidation step once this plan's golden tests land — it is
bigger and needs characterization tests of its own. Reviewers should reject
new hand-built `apps/…` key strings anywhere in the repo; the rule after this
plan is `keyPathOf` or a helper derived from it, everywhere.
