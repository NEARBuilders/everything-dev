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

## Phase 0 — measure (no code) — DONE 2026-12-01

1. ✅ Ran `TestSSRBench` for the dev variants; raw JSON in
   `.scratch/ssr-first-paint/` (gitignored) — numbers below.
2. ✅ Measured the always-node-env dev delta (`dev:ssr` vs `dev:csr` churn) — below.
3. ✅ Committed into Phase 3 (the flip's tolerance) — below.

**Gates**: numbers committed; the flip's default decision (phase 3) cites them.

### Measured — 2026-12-01, macOS 27.0, Apple M5 (arm64), node 26.13.1, pnpm 12.16.1, go 1.27.4, commit `28cc92f4`

**Bench, dev:ssr** (`BOS_SSR_BENCH=1 pnpm run test:regression:http:bench:dev`,
full HTTP suite green, 78.3s): boot readiness 70.6s (harness `Ready after`) /
48.3s (session `boot-metrics.json` `totalToReadyMs`; build phase 16.7s from a
fresh worktree). TTFB p50 22.9ms p95 77.5ms; Server-Timing compose p50 17.2ms
p95 49.8ms; render p50 3.3ms p95 9.6ms; total p50 23.0ms (25 samples after 3
warmup, suite-warmed stack). ADR 0049's baseline (TTFB p50 7.0ms, compose p50
5.1ms) was recorded on different hardware — machine-relative context, not a
regression claim.

**Churn delta** (the churn harness's rebuild is a dev-shape ui build; paired
alternating builds, steady state, same machine minute, 3 pairs, ui workspace):

- ssr-shape (`BOS_SSR=1 BOS_DEV_SERVER=1`, node env builds): median 3.07s
  (spread 2.79–3.87s)
- web-only (`NODE_ENV=development`, no `BOS_SSR`): median 2.26s (2.20–3.81s)
- **paired median delta +0.59s per keystroke (max +0.81s)**

Stack-live legs bracket the trajectory (same churn command against a serving
stack): the ssr leg's five rebuilds ran 1.93–3.28s (median 2.05s, hot cache;
each marker rendered in SSR HTML 1.0–4.3s after the rebuild), the csr leg's
five ran 8.14–17.19s (median 13.69s — first-builds-after-a-`ui/dist` wipe;
the web-only counterpart's first build was 9.16s). Cache trajectory, not
mode, dominates those legs.

**Code finding the numbers rest on**: `includeNodeEnv`
(`rsbuild-config.ts:130-134`) is true whenever `NODE_ENV !== "development"` —
a dev session booted from a shell without `NODE_ENV` builds the node env for
csr sessions too. The always-node-env tax precedes the flip; `NODE_ENV` in the
operator's shell, not `BOS_SSR`, decides the csr build shape today.

**Unmeasured, and why**:

- *Boot readiness delta* — not cleanly paired. The csr leg's boot skipped the
  ui build via the staleness ledger (build phase 681ms vs the ssr leg's 16.7s
  fresh-worktree build), so the two boot numbers (36.8s session / 44.1s
  external vs 48.3s / 70.6s) are not shape-paired; and a repeat ssr boot hit a
  host readiness-deadline failure (a plugin adopted in a retry loop until the
  host's deadline), so re-running for a paired boot was abandoned. Boot pairing
  stays open for phase 2's always-emit work.
- *Go-side `dev:csr` bench* — does not exist: `regtest.ScriptName()` maps every
  dev `REGRESSION_MODE` to `regression:dev:ssr`, so a `dev:csr` Go bench boots
  the SSR stack (csr coverage is Playwright-only). A csr-labeled baseline JSON
  from that attempt was discarded. csr TTFB instead from an out-of-harness
  probe, same semantics: p50 5.9ms p95 38.5ms (25 samples, just-booted csr
  stack, `SSR_HTML_COUNT=0`).
- *`ready.elapsedMs` in the bench JSON* — always 0: `regtest.RecordReady` is
  never called; readiness above came from the harness log line. (Harness gap
  recorded, not fixed — phase 0 is no-code.)
- *`start:ssr` / `start:csr` benches* — not run (docker available; phase 0's
  question is the dev delta, the image-boot legs stay for the next
  re-baseline).

## Phase 1 — the pin-presence gate (behavior-neutral) — DONE 2026-12-01 (#1211)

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

## Phase 2 — always-emit for ui-local dev; retire the env var — DONE 2026-12-01 (#1221)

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

## Phase 3 — the flip (#472) — DONE 2026-12-01 (#1226)

1. Dev default: SSR on for ui-local stacks (any backend mix); CSR shell for remote
   ui with a one-line startup notice stating that remote ui renders client-side
   because production does too for unpinned remotes; `--no-ssr` is the hard opt-out;
   `--ssr` remains a compat no-op.
2. Docs/skills: `skills/cli-reference` flags, `skills/dev-workflow` (the
   web-vs-node rebuild caveat, in phase-0's measured form), AGENTS.md dev section,
   README.
3. Churn arbiter both legs is the acceptance test for the flip (069 house rule).

**Flip tolerance (phase 0, measured 2026-12-01 on Apple M5 / macOS 27)**: measured
delta +0.59s median per-keystroke rebuild ssr-vs-csr (max paired +0.81s; a
cache-cold first rebuild pays ~+4.5s that amortizes within a few rebuilds).
Acceptance bar: median per-keystroke delta < 1s — it clears with margin, because a
sub-second tax on a 2–3s rebuild is below iteration-perception, and the default
session already pays the node-env cost today whenever `NODE_ENV` is unset (csr
sessions included), so the flip adds the serving capability at roughly zero
marginal cost. Phase 2's gate re-runs the paired churn and takes the default back
to the operator if the median delta exceeds 1s.

**Gates**: full regression matrix green (`dev:ssr`, `dev:csr`, `start:ssr`,
`start:csr`, backcompat); churn swap test asserts the marker in SSR HTML within
budget; #472 closes.

## Phase 4 — tenant collapse + the silent-skip fix — DONE 2026-12-01 (tenant-collapse PR)

1. `tenant-runtime.ts:477-480` collapses to pin presence + `binding.allowSsr` as
   pure policy; the three-field strip (`:483-493`) keeps its job as
   pin-removal-as-policy. Re-pin the `allowSsr` matrix
   (`host/tests/integration/tenant-runtime.test.ts:94-107, 335-826`).
   **Survey verdict (the design's crux):** the version-manifest and tenant-draft
   planes pair ssr coordinates by construction, but a hand-authored config can
   carry an ssr URL with no digest — the authored schema declares the fields
   independently and resolution maps them independently
   (`resolution/runtime.ts:293-294`). So pin-ness keeps the digest:
   `hasSsrPin = (ssrEntryUrl || ssrUrl) && ssrIntegrity` — pin = URL + digest,
   the design's "verified pin", not URL-presence.
2. `loader.ts:421-428` (`loadRouterModule`): no `ssrIntegrity` → no load — the
   request falls to the CSR shell path instead of silently skipping verification.
   Fail-loud stays for present-but-mismatched digests. Dev loopback containers
   (the local entry) stay exempt — they carry no digest by construction.
3. Book §7 (boot chain) and the #665 bindings-endpoint contract note: bindings carry
   permissions and status, never capability. Records:
   [ADR 0061](../adr/0061-ssr-composition-pin.md).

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
