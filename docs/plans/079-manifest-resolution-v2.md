# Plan 079: Manifest resolution v2 — caret-tolerant pins + per-dep compat windows

> **Executor instructions**: This plan implements issue #586 against the ratified
> v1 record ([ADR 0034](../adr/0034-platform-release-manifest.md)). The v1
> invariant ("the pin is exact in v1 — no ranges", ADR 0034 Decision pt 3) is
> **amended by this plan** — the ADR's Consequences→future-seams entry and §stale-pin
> semantics are the context, not the constraint. Re-verify every premise against the
> current tip before executing; the plan was written at the commit below.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED (resolution precedence + release-manifest schema are release-gating surfaces)
- **Depends on**: #585 (landed — `versions/<v>.json` records make range resolution sound; the gate the issue named has lifted); ADR 0042 (frozen composition) unaffected
- **Category**: architecture / dx
- **Planned at**: 2026-12-01 (commit `34dc42ab`)
- **Issue**: https://github.com/NEARBuilders/everything-dev/issues/586
- **Landed**: phases 1–2 via #1199/#1202; phases 3–4 (the drift alarm + the records) complete the plan.

## Why this matters

A child today records one exact pin (`release: "2.0.0-rc.14"`); every platform patch
is a pin bump across every child. Caret-tolerant pins let a child track a release
line; per-dep compat windows let a release express what it actually tolerates instead
of one global floor. #585's slot-first record resolution makes this sound: old pins
resolve forever, so a range scan over published records cannot strand a child.

## Current state (verified at `34dc42ab`)

- Resolution queries are two-shaped: `{ kind: "Pinned", release } | { kind: "Latest" }`
  (`services/registry/resolution.ts:113`, constructed at `:575`). Pinned resolution is
  slot-first — the chain is scanned for the immutable `versions/<v>.json` record; a
  record that published resolves forever; absence fails loud with the re-pin remedy
  (`:609-615`); the offline `.bos/manifest.json` cache stands in **only on record-read
  failure**, never to satisfy an absent record.
- Compat is verified additively by `checkPlatformCompat`
  (`services/platform/manifest.ts:218`): global `compat.minChild` floor + release
  ceiling for `platformVersion`; strict singletons demand exact equality; non-strict
  singletons check the release's `requiredVersion` range. No per-dep windows, no pin
  ranges.
- The drift alarm is `bos upgrade --check` (CI drift gate, `scaffold/upgrade.ts:98`).
- Authored form: `release: "<version>"` in `bos.app.ts`; `bos upgrade` is the re-pin
  path.

## Scope

**In scope**: caret (`^`) and tilde (`~`) platform pins; resolution precedence;
per-dep compat windows (`sharedDeps.<name>.compat`); drift-alarm semantics for range
pins; ADR 0034 amendment + book publishing chapter update.

**Out of scope**: changing strict-singleton exactness; the federation
`pluginVersion` equality check (a sibling, untouched); authored-config schema
versions; the upgrade migration itself (`bos upgrade` re-pin behavior changes only in
what it reports).

## Phase 1 — range resolution (pure, tested first)

1. Pin grammar: the authored `release:` value parses as exact, `^x.y.z`-prerelease,
   or `~x.y.z`-prerelease. Unknown grammar → fail loud at resolution (never
   interpret-or-ignore).
2. `ResolutionQuery` gains `{ kind: "Range", range }`. Resolution scans the chain's
   published version records and picks the **highest release whose version
   satisfies the range and clears the release's own `compat.minChild`** —
   deterministically, independent of chain scan order (sort by semver, tie-break on
   publish recency only if semver-equal, which should not happen).
3. Precedence: exact match wins over everything; no satisfying release → fail loud
   citing the range and the releases seen. **Never a silent downgrade, never a
   cache-satisfied miss** — the offline cache participates only where it already
   does (record-read failure stand-in).
4. Unit tests: determinism (highest-in-window regardless of scan order), exact
   beats range, empty window → loud, prerelease boundaries (`^2.0.0-rc.14` includes
   `2.0.0-rc.20`, excludes `2.1.0` unless caret-major allows), record-read failure
   path unchanged.

**Gates**: framework unit suite green; the four acceptance behaviors from #586
asserted.

## Phase 2 — per-dep compat windows

1. Release-manifest schema gains `sharedDeps.<name>.compat: { minChild, maxChild? }`
   (optional; absence = today's behavior).
2. `checkPlatformCompat` enforces the window **where present**, falling back to the
   global floor otherwise; the strict/non-strict split is preserved untouched above
   it.
3. The three call sites (`bos platform manifest`, deploy smoke's in-image read,
   `bos mf check`) get the behavior for free — they share the implementation;
   their snapshots/tests re-pin.

**Gates**: host + framework suites green; a manifest with windows and one without
both resolve in the smoke-gate fixture.

## Phase 3 — drift alarm semantics for ranges — DONE 2026-12-01

1. ✅ `bos upgrade --check` defines "behind" for a range pin as: a published release
   exists that satisfies the range, clears `compat.minChild`, and is **newer** than
   the currently resolved one → exit 1 with the upgrade target named. Resolution
   already-latest → clean.
2. ✅ Exact pins keep today's semantics unchanged.

**Gates**: CI drift-gate fixtures for both pin shapes; the check exits clean on a
fresh checkout of a freshly released line.

## Phase 4 — records — DONE 2026-12-01

1. ✅ ADR 0034 amendment: the no-ranges invariant is superseded; record the grammar,
   precedence, never-downgrade rule, and the window fallback order.
2. ✅ Book publishing chapter: children track release lines; when a bump is owed.

**Gates**: `pnpm run docs:check` green.

## STOP conditions

- A range scan would need to consult the offline cache to *satisfy* a range — stop;
  that violates the ADR 0046/0034 trust spine; fail loud and report instead.
- The compat window schema cannot round-trip through the image's boot-frozen
  manifest read without an `mf check` compat-gate update — stop and extend that
  gate in the same phase, never after.

## Maintenance notes

- Phase 1 is the whole risk; land it alone behind the pure tests and soak before
  phase 2 touches the schema.
- `bos upgrade` remains the re-pin path; a range pin's *resolution* may drift with
  new releases, but the authored field only moves when the operator says so.
