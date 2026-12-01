# Plan 078: SSR as a composition pin — implementation (measure → pin-presence gate → always-emit → the flip → tenant collapse)

> **Executor instructions**: This plan implements the ratified design in
> [ssr-composition-pin-design.md](./ssr-composition-pin-design.md) — read it first;
> it carries the seam survey (file:line, verified at `48b18831`), the four-plane
> collapse table, and the decision record. Design-first decisions are settled; do
> not re-litigate the target shape. GLOSSARY vocabulary applies: Variant `ssr|csr`,
> EntryResolver, the two digests; "skew" stays reserved for generation mixing.

## Status

- **Priority**: P1
- **Effort**: L (five phases; phase 0 is measurement only)
- **Risk**: MED (phases 1–2) / HIGH (phase 3 — the serving-gate default flip; phase 4 — tenant contract)
- **Depends on**: design ratified (#1179); ADR 0049 generation-scoped composition (landed); the #469/#471 regression net and bench harness (landed); #1087 compose-gate design (rides phase 2 like plan 069 phase 2)
- **Category**: dx / architecture
- **Planned at**: 2026-12-01 (commit `48b18831`)
- **Issue**: https://github.com/NEARBuilders/everything-dev/issues/472

## Why this matters

Dev and prod answer "why did this page SSR?" with different rules, and the #472
default question is only hard because the gate asks where the source lives instead of
whether a verified SSR entry exists. Production already strips unpinned tenants to
CSR; this plan makes dev obey the same rule and retires the env var that makes SSR a
mode instead of an artifact property.

## Phase 0 — measure (no code)

1. Run `TestSSRBench` (`tests/regression/http/bench_test.go`, `BOS_SSR_BENCH=1`) for
   the dev variants; record readiness/TTFB/Server-Timing into
   `.scratch/ssr-first-paint/` alongside the ADR 0049 baseline (5.4s rebuild era).
2. Measure the always-node-env dev delta: one `dev:ssr` leg vs one `dev:csr` leg,
   same churn script, comparing per-keystroke rebuild time and boot readiness.
3. Write the numbers into this plan's Phase 3 section (the flip's tolerance) as a
   committed edit.

**Gates**: numbers committed; the flip's default decision (phase 3) cites them.

## Phase 1 — the pin-presence gate (behavior-neutral)

1. Replace the `isSsrAvailable` ternary (`ui-compose.ts:101-104`) with a
   materialized-pin check: the core ui source must resolve an SSR entry
   (loopback-synthesized dev entry or pinned prod entry) before `composeUi` runs;
   absent → `composeClientPayload` CSR shell exactly as today
   (`ssr-render.ts:177-205`). Per-request call site (`ssr-render.ts:177`) and boot
   call site (`program.ts:102`) move to the new predicate.
2. `BOS_SSR` still flows builder intent in this phase — only the gate's input
   changes. Every stack shape must render exactly as today.
3. Pin the gate table (design → acceptance bar) as a host unit test: the eight
   stack-shape rows, one assertion each.

**Gates**: `pnpm --filter host test` green; the four Playwright SSR variants green;
`grep -rn "isSsrAvailable" host/src` returns only the new predicate's definition
site (or nothing, if the predicate is inline).

## Phase 2 — always-emit for ui-local dev; retire the env var

1. Session intent becomes supervisor-owned: dev boot computes `sessionSsr`
   (ui-local stacks → true; `--no-ssr` → false; remote ui → false) and carries it in
   the service descriptor (the existing `ssr` field, `service-descriptor.ts:60`);
   the vestigial `uiSsr` plan port dies.
2. The ui builder's `includeNodeEnv` (`rsbuild-config.ts:126-133`) reads the
   descriptor-provided intent instead of the inherited `BOS_SSR` — the supervisor
   sets the build-env wire explicitly for the ui workspace only. Name it
   `BOS_UI_SSR_BUILD=1` (internal, supervisor-set; never a user-facing flag) and
   sweep the old reads: `every-plugin/src/build/ui/rsbuild-config.ts`,
   `packages/everything-dev/src/services/dev/boot.ts:144-148`,
   `churn.go:20-42` (sets descriptor intent instead of child env), dev-program
   remnants. `DEPLOY`/`NODE_ENV` production forcing stays as-is.
3. `ssrContainerCleanKeep` semantics unchanged; web-only `--no-ssr` sessions keep
   paying no node-env tax.
4. Plan 069 phase-2 barrier respected: the boot compose still spawns after the ui
   builder's generation-ready signal (#1087's constraint is absolute).

**Gates**: dev matrix (`dev:ssr`, `dev:csr`, churn both legs per the 069 acceptance
bar) green; `grep -rn "BOS_SSR" packages host tests` returns only historical
mentions in docs/plans; phase-0's numbers hold (rebuild delta within tolerance).

## Phase 3 — the flip (#472)

1. Dev default: SSR on for ui-local stacks (any backend mix); CSR shell for remote
   ui with a one-line startup notice stating that remote ui renders client-side
   because production does too for unpinned remotes; `--no-ssr` is the hard opt-out;
   `--ssr` remains a compat no-op.
2. Docs/skills: `skills/cli-reference` flags, `skills/dev-workflow` (the
   web-vs-node rebuild caveat, in phase-0's measured form), AGENTS.md dev section,
   README.
3. Churn arbiter both legs is the acceptance test for the flip (069 house rule).

**Gates**: full regression matrix green (`dev:ssr`, `dev:csr`, `start:ssr`,
`start:csr`, backcompat); churn swap test asserts the marker in SSR HTML within
budget; #472 closes.

## Phase 4 — tenant collapse + the silent-skip fix

1. `tenant-runtime.ts:477-480` collapses to pin presence + `binding.allowSsr` as
   pure policy; the three-field strip (`:483-493`) keeps its job as
   pin-removal-as-policy. Re-pin the `allowSsr` matrix
   (`host/tests/integration/tenant-runtime.test.ts:94-107, 335-826`).
2. `loader.ts:421-428` (`loadRouterModule`): no `ssrIntegrity` → no load — the
   request falls to the CSR shell path instead of silently skipping verification.
   Fail-loud stays for present-but-mismatched digests.
3. Book §7 (boot chain) and the #665 bindings-endpoint contract note: bindings carry
   permissions and status, never capability.

**Gates**: host integration suites green; the security-cors and binding-resolver
tests re-pinned; `pnpm run docs:check` green.

## STOP conditions

- The dev:ssr boot compose races sibling builds under phase-2's always-emit (the
  059 phase-2 barrier re-opens) — restore sequential spawn ordering and report;
  #1087's constraint is absolute.
- Phase-0's measured rebuild delta exceeds the tolerance the flip cites — take the
  default back to the operator with the numbers; do not ship a slow default.
- Any regression variant fails on a shell slot in a way that changes churn semantics
  — restore and report before touching the gate again.

## Maintenance notes

- Phase 1 is the safety net: it must land alone and soak before phase 2 touches the
  build side.
- The gate-table test is the contract every later phase asserts against; extend it
  first when a new stack shape appears.
- Bench numbers live in this file (phase 0) — future SSR work re-baselines there.
