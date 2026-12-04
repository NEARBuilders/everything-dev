# Plan 097: Release coherence — status never recommends an uncomposable release; `init --source` refuses skew (#1349, #1332)

> **Executor instructions**: Follow this plan step by step. Verify each step before
> moving on. STOP conditions at the bottom. Update the `docs/plans/README.md` status
> row when done unless your dispatcher maintains the index.
>
> **Drift check (run first)**: `git diff --stat a3d35ae7..HEAD -- packages/everything-dev/src/services/status.ts packages/everything-dev/src/cli/status.ts packages/everything-dev/src/services/scaffold/upgrade-source.ts packages/everything-dev/src/services/scaffold/init-flow.ts packages/everything-dev/src/services/resolution/init-source.ts packages/everything-dev/src/services/registry/resolution.ts`
> On mismatch with the excerpts below, STOP.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW-MED
- **Depends on**: none
- **Category**: bug / dx
- **Planned at**: commit `a3d35ae7`, 2026-12-04
- **Issues**: https://github.com/everything-project/everything-dev/issues/1349, https://github.com/everything-project/everything-dev/issues/1332

## Why this matters

`bos status` on a pinned child reported `2.0.0-rc.46 → 2.0.0-rc.47 — Run bos upgrade`,
but rc.47 has **no published version record** in the extends chain: following the
advice fails loud with "no version record … the release's manifest leg never
published it", after a wasted upgrade cycle that looks like an app bug. Meanwhile
`bos init --source .` from a framework-home worktree ahead of the deployed parent
produced a child that could not boot or typecheck (template bytes from unreleased
`main`, no release stamp, bundle/shared-singleton skew against the serving parent).

The deep rule: **a release is recommendable only when it is composable** — its
version record is published in the extends chain. One shared check, used by every
command that names a target release.

## Current state

- **`bos status` is npm-only**: `packages/everything-dev/src/services/status.ts` —
  `getStatus` (:102-164), `resolveUpdateDistTag` (:34-36), `pickDistTagVersion`
  (:39-44), `fetchLatestNpmVersion` (:54-75). **No version-record consultation
  anywhere.** The recommendation print is `packages/everything-dev/src/cli/status.ts`
  `warnIfOutdated` (:10-55): `compareSemver(installed, latest) < 0` → "Outdated
  packages detected … Run `bos upgrade`", fired on dev/build/start via
  `cli/main.ts:140`.
- **Upgrade already verifies records**: `services/scaffold/upgrade-source.ts:83-130`
  `resolveLatestReleaseForUpgrade` fail-louds when the Latest tag's version record is
  not published (:107-122). Its dry-run recommendation is computed from
  package/catalog diffs (`services/scaffold/upgrade.ts:183-194,282-311`), rendered at
  `cli/commands/scaffold.ts:209-244`.
- **The version-record machine**:
  `packages/everything-dev/src/services/registry/resolution.ts` — `resolveRelease`
  (:222-383; the "no version record in the extends chain … never published" error at
  :314-331, `reason: "absent"`), `resolvePlatformManifest` (:674-789; wrapper throw
  :775-781), shared chain walk `walkExtendsChain` (:61-109). Already consumed by
  upgrade, manifest, check, deploy, session, sync.
- **`init --source` bypasses the platform manifest entirely**:
  `packages/everything-dev/src/services/resolution/init-source.ts:88-147` —
  `resolveSourceDir` uses a `--source <dir>` as-is (:97-109, loads its authored
  config, no coherence check). Without `--source`, `services/scaffold/init-flow.ts:199-241`
  resolves the platform manifest and `downloadTarball` (:201-279) fetches **only the
  release-tag ref** (`releaseRefCandidates` = `v<version>`, init-source.ts:197-199;
  no `main` fallback when a ref is given).
- **Release stamping**: `init-flow.ts:329/394` passes
  `release: platform?.manifest.frameworkVersion` — **undefined in the `--source`
  path** (platform resolution is skipped when `input.source` is set, :206-238), so
  `applyReleaseField` (`init.ts:694-701`) deletes the field and the child has **no
  release pin** while its template bytes came from the worktree's `main`.
- **Tests**: `tests/unit/status-dist-tag.test.ts` (dist-tag helpers only);
  `tests/unit/upgrade-orchestration.test.ts`; init tests listed in the repo index.
  No test pins template-cut-from-tag vs `--source` behavior.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Framework suites | `pnpm run test:framework` | all pass |
| Status/upgrade units | `pnpm --filter everything-dev test -- status upgrade init` | all pass |

## Scope

**In scope**:
- `packages/everything-dev/src/services/status.ts` + `packages/everything-dev/src/cli/status.ts`
- A new shared helper beside `services/scaffold/upgrade-source.ts` (e.g.
  `services/release/recommendable.ts`) used by status and upgrade
- `packages/everything-dev/src/services/scaffold/init-flow.ts` + `services/resolution/init-source.ts`
- Tests: `tests/unit/status-dist-tag.test.ts` extensions, new
  `tests/unit/release-recommendable.test.ts`, init-source coherence test

**Out of scope**:
- `resolveRelease`/`resolvePlatformManifest` semantics (the machine is correct; this
  plan *consumes* it).
- The release train itself (why rc.47's record never published is a CI question —
  file/ping separately; noted in Maintenance).
- Offline `.bos/manifest.json` cache fallback behavior.

## Git workflow

- Branch: `agent/097-release-coherence`
- Conventional commits per step.

## Steps

### Step 1: The shared recommendable-release check

Create `services/release/recommendable.ts`:

```ts
// Returns { recommendable: true } or { recommendable: false, reason } where reason
// distinguishes: "record-absent" (npm has it; the extends chain has no version record)
// from "record-unreadable" (read failure — the offline-cache stand-in case).
recommendableRelease(projectDir, targetVersion): Promise<...>
```

Implement it over `resolveRelease`/`resolvePlatformManifest` (reuse, do not fork the
chain walk). Keep the rc-aware comparison in
`packages/everything-dev/src/utils/semver.ts` — never hand-roll semver (a recorded
repo rule).

**Verify**: unit test with fixture extends-chain records: published target →
recommendable; npm-only target → `record-absent`; unreachable registry →
`record-unreadable`.

### Step 2: `bos status` consults it

In `services/status.ts` `getStatus`: keep the npm fetch for "behind" detection, but
classify the target: `recommendableRelease(projectDir, latest)` — when not
recommendable, the payload carries `updateTarget: null` plus a distinct
`blockedUpdate` note (`"rc.47 is published to npm but its release record never
published — not a valid upgrade target yet; stay pinned"`). `cli/status.ts`
`warnIfOutdated` renders the blocked note instead of "Run bos upgrade" when
`updateTarget` is null, and still renders the normal advice when recommendable.

**Verify**: extend `tests/unit/status-dist-tag.test.ts` (or a new status unit test):
npm-ahead-of-records fixture → blocked note, no upgrade advice; healthy → advice as
today.

### Step 3: `upgrade --check` parity

`resolveLatestReleaseForUpgrade` already fail-louds on absent records for the
*Latest* path; verify the range-shaped recommendation (`upgrade.ts:276-288`) also
routes through the shared check so a caret/range pin never surfaces a target without
a record. If it already does (via `resolveLatestReleaseForUpgrade`), just add the
assertion test; if not, route it through `recommendableRelease`.

**Verify**: unit test: range pin whose highest candidate lacks a record → check
reports behind-but-blocked (or not-behind, matching whatever the existing upgrade
contract says — read it first and match).

### Step 4: `init --source` coherence

In `init-flow.ts` / `init-source.ts`:

1. Read the source worktree's framework version (its package version / authored
   release). Attempt `recommendableRelease(projectDir → source root, version)`.
2. When the record is **absent** (the worktree is ahead of everything published):
   refuse by default with a message naming the skew and the two escapes —
   `bos init` without `--source` (release-pinned template from the chain) or an
   explicit `--allow-unreleased-source` flag that proceeds with a loud warning and
   stamps NO release pin (today's behavior, but deliberate and visible).
3. When the record resolves: stamp `release: <version>` as the non-source path does,
   so the child pins what it was cut from.
4. Template-cut-from-tag rule stays: without `--source`, templates are cut from the
   release tag (already true — add the regression assertion).

**Verify**: init unit/integration test (fixture source dir): unreleased source →
refusal naming the fix; `--allow-unreleased-source` → proceeds, warning printed, no
release pin; published source → release stamped.

## Test plan

- `release-recommendable.test.ts` (Step 1) as above.
- Status blocked-note test (Step 2); upgrade parity assertion (Step 3); init-source
  coherence tests (Step 4).
- Pattern: `tests/unit/status-dist-tag.test.ts` for status fixtures; init tests
  follow `tests/unit/init-composition.test.ts`.

## Done criteria

- [ ] `bos status` in an npm-ahead-of-records fixture prints the blocked note and no
      upgrade advice (test)
- [ ] Recommendable target → normal advice (test)
- [ ] `init --source` from an unreleased worktree refuses with the two escapes;
      `--allow-unreleased-source` proceeds loudly without a pin (test)
- [ ] Published `--source` stamps `release:` (test)
- [ ] `pnpm run typecheck` / `lint` / `test:framework` green; README row updated

## STOP conditions

- `resolveRelease` cannot be invoked outside a full resolution session cheaply enough
  for `bos status`'s hot path (it fires on every dev/build/start via
  `cli/main.ts:140`) — measure; if the registry read costs >100ms, add a short TTL
  cache and report the numbers.
- The `--source` version cannot be determined reliably from a worktree (no release
  field, dirty state) — report what you found; do not infer a version from git
  describe.
- The blocked note's wording collides with `warnIfOutdated`'s existing renderer
  contract (it returns strings consumed elsewhere) — report the consumers.

## Maintenance notes

- Reviewers should scrutinize: the blocked note must not fire when the child is
  pinned TO the record-less version deliberately (compare against installed, not
  just npm latest).
- Follow-up (separate issue, not this plan): why the release train published npm
  packages without publishing rc.47's version record — the train's gate should have
  caught this (issue #1332 point 3). Hand to the maintainers if not already tracked.
- `recommendableRelease` is the intended single door: future commands that name a
  target release (deploy hints, tenant wizards) should call it, not re-derive.
