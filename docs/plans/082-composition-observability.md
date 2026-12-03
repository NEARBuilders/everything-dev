# Plan 082: Composition observability — the window, the inspector, `bos compose`, authored `requires`, and the upstream ledger

> **Executor instructions**: This plan is **phased and independently landable** —
> each phase is its own PR; do not batch them (phase 1 lands after phase 0 — it
> renders phase 0's shared component). Phase 0 reshapes the document shell into
> the window (framework ui components + the core ui mount); phases 1–3 add
> surfaces over state that already exists; phase 4 adds one small host route;
> phase 5 is authored surface; the appendix is a contribution ledger, not
> executor work. Honor the STOP conditions. When a phase lands, update this
> plan's status line and the row in `docs/plans/README.md`.

## Status

- **Priority**: P2
- **Effort**: M (phased; phase 0 M, phases 1–4 S, phase 5 S)
- **Risk**: MEDIUM for phase 0 (changes the served document and the ui's root mount) and phase 4 (touches `host/src/routes`); LOW for phases 1–3, 5
- **Depends on**: phase 0 on none hard; phase 1 renders phase 0's shared component (0 before 1). Phase 3 reads the runtime map (exists). Phase 5 amends the descriptor schema (registry + DAG + runtime map must stay in sync — they derive from the same authored config).
- **Category**: implementation + direction
- **Planned at**: commit `9601bbbf`, 2026-12-02
- **Amended**: 2026-12-02 — phase 0 (the window) added; phase 1 renders the shared component; vocabulary purged — no `fabric`, no `negotiation` (the nouns: composition, recomposition, adoption, guard, inspector)
- **Status**: phases 0–5 **landed** (2026-12-02) — the window (`a086f6aa`), the inspector route (`a629f773`), `bos compose` (`7b3aa6ea`), composition events panel (`9f45e8b4`), host SSE (`16ffccf7`), authored requirement edges (`243d8599`)
- **Tracking issue**: https://github.com/everything-project/everything-dev/issues/1235
- **Context**: emerged from the Module Federation modernization review (catalog at `@module-federation/*` 2.9.5, upstream `feat/mf-deployment-sdk` / #5300 merged into `feat/enhanced-runtime-unification` 2026-12-01). The machinery to recompose live is all built; this plan makes it **visible** — a composition that changes under the running host should be watchable.

## Why this matters

The composition changes constantly while the host runs — pointer-watch adoption every 30s, per-request tenant resolution, join-in-place vs generation-retire reconcile, dev adopt swapping serving cells (ADR 0049/0051). None of it is observable as UX: generation events surface only in `/health` fields and logs. Three consequences:

1. Developers cannot answer "what am I composed of *right now*, and why did it change?" without grepping `.bos/logs/`.
2. Guard *failures* (skew guards, boot-identity refusals, pin mismatches) name facts but never replay causality.
3. The platform's best story — the composition is live data — has no demo surface. The `/runtime-map` route is that surface, and as a plugin it dogfoods the mechanism: a federation remote displaying, from inside, the composition it loads from.

The window (phase 0) makes recomposition visible from any page, on any plugin route: the document-level `HostSurface` (plan 076) gains a bevel frame, a thin toolbar, and a status sphere, with the metadata view at `everything-dev/ui/inspect`.

## Current state (inputs each phase consumes)

- **Live host state, already exposed**: `/.well-known/version` (`deploymentDigest`, `bootId`, `pointerDigest`, per-remote digests, `restartRequired`, `pendingRestart`), `/health` (compose state, `devAdopt.generations`). No new backend needed for a read-only inspector.
- **Resolved composition, already generated**: `.bos/generated/runtime-map.json` + `ui/src/lib/runtime-map.gen.ts` (ui sources, backends with pins + contract hashes, mounts, every composed route with owner); `bos.lock.json` (the frozen composition, ADR 0042).
- **History, already durable**: the FastKV ledger is action-indexed — every adopted pointer is a record; nothing aggregates it into a view.
- **Guard verdicts, already named**: `SharedSingletonSkewError` (`host/src/services/ui-compose.ts`), boot identity check (`every-plugin/src/runtime/services/shared-identity.ts`), `checkFederationCompat`/`checkUiCompositionCompat` (`packages/everything-dev/src/services/federation/service.ts`), generation retire/join-in-place (`host/src/services/federation/instance.ts`).
- **The document surface, already owned**: `HostSurface` (plan 076) is the single document-level shell owner, mounted at `ui/src/routes/__root.tsx`; its `RuntimeControl` popover shows public context from build-time-baked `runtime-map.gen.ts` — the window evolves both into platform surface (`everything-dev/ui/host-surface`, `everything-dev/ui/inspect`).
- **Devtools precedent in-repo**: `@tanstack/react-devtools` is in the catalog; the plugin-panel pattern (EventClient → panel) is the documented route for phase 3.

## Scope

**In scope**: the window as framework ui components (`everything-dev/ui/host-surface`, `everything-dev/ui/inspect`) mounted by the core ui's root route; a new `plugins/runtime-map/` (the inspector route over the shared component); a `bos compose` command group in `packages/everything-dev/src/`; one host SSE route; an authored `requires` field in the descriptor schema (validated, DAG-feeding, runtime-map-recorded).

**Out of scope**: any change to composition *semantics* (ADR 0049's generation model, ADR 0007's single-share-scope invariant — see "Adjacent opportunity" for why multi-share-scope is a separate future spike); plugin-to-plugin *type* dependencies (recorded open question in `target-state/README.md`; phase 5 delivers the ordering half only); production hot-swap lifecycle (open question, untouched).

## Phases

### Phase 0 — the window: `everything-dev/ui/host-surface` + `everything-dev/ui/inspect`

Move the document shell into the framework. `HostSurface`
(today `ui/src/components/layout/host-surface.tsx`, the plan-076 single
document-level shell owner) moves to `packages/everything-dev/src/ui/` and is
exported as the `everything-dev/ui/host-surface` runtime subpath; the core ui's
`__root.tsx` keeps the single mount point, importing from the subpath. The
window:

- **Bevel frame** — a fixed inset ring, pointer-events-none, safe-area-aware;
  document scrolling stays exactly plan 076's model (no nested scrollers; the
  toolbar is `sticky top-0`; semantic tokens only)
- **Toolbar** — thin, carries the sphere
- **Sphere** (the evolved `RuntimeControl`) — top-right status light + menu.
  States from `/.well-known/version` (green = digest parity, amber =
  `pendingRestart`, red = `restartRequired` or skew); fetched on open, optional
  cheap poll (the endpoint is 30s-cached server-side). Menu item: **Inspect**
- **Inspector** (`everything-dev/ui/inspect`) — a full-viewport overlay the
  frame renders above everything: a view swap, not a navigation — the router is
  untouched, Esc/sphere returns to the exact route and scroll. Tabs over the
  build-time map (sources, backends, routes + owners, mounts, declined claims,
  lockfile drift), the live endpoints (`/health`, `/.well-known/version`), and
  raw views (manifest JSON, the public client config). The redaction rule
  carries over from `RuntimeControl`: non-public config never renders

The floating magnifier popover is retired — its public-context rows become the
inspector's Summary tab. Constraints: **no host changes** (the window is framework
ui plus the core ui's mount; plugin routes need nothing — they render inside the
same tree, so the frame wraps them automatically); the overlay depends only on
the framework component, never on a plugin remote (no framework→plugin
coupling).

**Verify**: ui component tests + browser specs repointed and green
(`host-surface.spec.ts`; the `runtime-control` testid lineage becomes
`host-surface.sphere` / `inspect.*`); the sphere transitions green → amber/red
when a backend pin moves; inspect opens over a plugin route and returns to the
exact route + scroll on Esc; `pnpm run typecheck` + `pnpm run lint` green.

### Phase 1 — `plugins/runtime-map/`: the inspector route (read-only, poll-based)

Scaffold a plugin via `plugins/_template`. It owns one route (`/runtime-map`,
mounted `_authenticated`) that renders the shared phase-0 component
(`everything-dev/ui/inspect`) as the shareable, bookmarkable full-page variant —
the plugin stays thin: query options in its own queries module, the route, and
`data-testid`s per the regression convention (`runtime-map.generation`,
`runtime-map.remote-row.<key>`); no duplicated rendering code. The data, from
`/.well-known/version` + `/health` polled every 5s:

- serving generation id + bootId + pointer/digest parity (serving vs pinned)
- one row per remote: position, source (local/published/call-only), pin digest, entry age, integrity state
- dev sessions: adopt generations timeline (from `devAdopt.generations`)
- `restartRequired` / `pendingRestart` banners when backend pins moved

No host changes.

**Verify**: `bos dev` boots with the plugin registered; the route renders live rows; toggling a plugin's pin in `bos.app.ts` flips the row's digest within one poll; typecheck + plugin suite green.

### Phase 2 — `bos compose` command group

In `packages/everything-dev/src/handlers/` (beside `upgrade.ts#mfCheck`), three subcommands over existing state:

- `bos compose status` — resolved composition (lockfile) vs served reality (`/.well-known/version` of the target runtime): per-slot drift, parity or named difference.
- `bos compose log` — adopted-pointer history from the FastKV ledger, newest first, each entry with its config diff summary. This is the adoption ledger made readable.
- `bos compose explain <remote|route>` — render the decision trace for one slot: which pin names it, which guard last evaluated it, join-in-place vs generation-retire, and for failures *why* (skew guard verdict, identity mismatch, integrity result). Source the trace from the same named errors the guards throw — do not invent a parallel explanation layer.

**Verify**: each subcommand against a live `bos dev` session and a published runtime; `pnpm run test:framework` covers parsing/formatting; the explain path has unit tests per guard verdict.

### Phase 3 — live events (TanStack Devtools panel)

Replace polling with push: the inspector subscribes to composition events via the EventClient pattern. Devtools-panel shape: a panel listing generation events (join, retire, adopt, skew-refusal) as they happen. The browser side already re-registers remotes from the compose payload (`packages/everything-dev/src/ui/hydrate.tsx`) — emit from that seam and from the dev adopt, not from a new instrumentation layer.

**Verify**: panel renders events during a `bos dev` rebuild cycle (mtime-buster entry change → generation retire → last-good → fresh compose); no events lost on HMR.

### Phase 4 — host SSE stream for generation events

One host route (`host/src/routes/`) emitting generation lifecycle events (retire/join/adopt) as server-sent events, fed from `CompositionRuntime` + the snapshot coordinator. Keep it dev-only: no persistence, ring buffer of the last N events. The inspector and the devtools panel consume it; `bos compose log` stays ledger-backed (chain of record) — the SSE stream is the live complement, not a second history.

**Verify**: `pnpm --filter host test` for the route; event order matches `devAdopt.generations` ordering in a scripted rebuild.

### Phase 5 — authored requirement edges (`dependsOn`) in the descriptor

Add `plugins.<id>.requires: string[]` to the descriptor schema:

- **Validation**: every named key must exist in the *resolved* composition's declared plugin set — unknown key fails loud at resolve time (same posture as an unresolvable remote manifest failing `bos types gen`).
- **DAG**: explicit edges take precedence over the implicit "everything feeds api" edges where both exist; cycle detection stays where it is (`buildDependencyDAG`).
- **Runtime map**: record the declared requirement + its satisfier per plugin; a declared-but-shadowed requirement (satisfier dropped by composition policy, ADR 0057) is a named `declined claim`, consistent with the map's existing vocabulary.
- **Types**: this does NOT solve cross-plugin *type* dependencies (the published manifest stays the only type channel — open question). Record that boundary in the schema docs.

**Verify**: descriptor schema tests; DAG unit tests (explicit edge wins, cycle still detected); runtime-map parity test updated; a fixture plugin declaring `requires` boots in `bos dev`.

## Adjacent opportunity (direction note, NOT this plan)

Upstream 2.9.5 shipped **layered remotes initializing with their declared share scopes** (#5279) and same-version shared preservation across scopes (#5079). ADR 0007's one-instance/one-share-scope invariant was chosen when MF was single-scope in practice; per-trust-domain share scopes (core vs tenant vs sandbox tier) are now expressible upstream. That is a real composition primitive — but it amends a load-bearing ADR, so it graduates into its own spike + ADR amendment or never happens. Spun out as [plan 083](./083-multi-share-scope-trust-domains.md). Do not smuggle it into any phase here.

## Upstream ledger (appendix — maintain, don't execute)

Issues to file against `module-federation/core`, and items to track. Rationale: the repo's KEEP-guarded workarounds are pre-written issue reports; filing them upstream is the cheapest way to delete code here.

1. **Make `remoteHandler.removeRemote` public** — mf#4180/#4379/#4824 closed unmerged; **#5029 open** ("resolve remote runtime instance identity explicitly during removal", targets main). We carry a private-API delegation in two places (`host/src/services/federation/instance.ts`, `packages/every-plugin/src/runtime/services/module-federation.service.ts`) with the exact same justification comment. **Filed upstream as [mf#5345](https://github.com/module-federation/core/issues/5345)** (evict API, with production evidence). Action: subscribe to #5029 + #5345; when the API lands, bump + delete both delegations.
2. **Honest in-place container swap** — initialized containers are cached globally (`CurrentGlobal[entryGlobalName]` + `globalLoading[entry]`) and reused per remote name regardless of re-registration; the only honest swap today is retiring the whole instance (ADR 0049 exists because of this). Propose: `instance.evictRemote(name)` that clears the global registry entry, the loading promise, and the module cache atomically. Evidence: our generation-retirement, the mtime-buster dev entries, `purgeRemoteEntryCache` (mf#5006 insurance — auto-evict since 2.9.1 helped; the entry-level global state remains).
3. **`initializeSharing` concurrency contract** — we serialize it behind a Semaphore(1) because upstream documented no concurrency safety; #5312 added a concurrency test for it (good sign). **Filed upstream as [mf#5346](https://github.com/module-federation/core/issues/5346)** (document the guarantee, or make it idempotent, or bless serialization — referencing #5254's still-loading-singleton race). Ask for the contract so the semaphore can go.
4. **Track `feat/enhanced-runtime-unification` + #5300 (deployment snapshot & discovery helpers)** — merged 2026-12-01 by 2heal1, not in any stable release. Concept mapping when it stabilizes: their `snapshotId` ↔ our generation/fingerprint; their `expectedSnapshotId`/`SNAPSHOT_EXPIRED` ↔ our generation-retire trigger; their discovery handler ↔ our runtime map. Their manifest recursion at publish time overlaps our version-manifest composition — the candidate upstream contribution is our signed attribution + SRI pin layer (ADR 0056/0036), which upstream's snapshot does not have. Re-evaluate adoption at the next stable minor after the unification branch merges.

## Verification

Per phase as listed. Repo-wide gates after each phase: `pnpm run typecheck`, `pnpm run lint`. Window-touching (phase 0) additionally the ui suites (`pnpm --filter ui test`) and the repointed browser specs; host-touching (phase 4) additionally `pnpm --filter host test`; framework-touching (phases 2, 5) additionally `pnpm run test:framework` and the build train (`pnpm run build`) before CLI smoke.

## Git workflow

- Branch per phase: `feat/host-window`, `feat/runtime-map-inspector`, `feat/bos-compose`, `feat/runtime-map-events-panel`, `feat/runtime-map-sse`, `feat/authored-requires`
- Conventional commits; the phases merge independently.
