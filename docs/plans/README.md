# Implementation Plans

Executor plans for work in this repository. This index is the queue; each plan file is
a self-contained brief. Plans are not published to the docs site — the manual is
[the book](../book/README.md) and the decisions are [the ADR ledger](../adr/README.md).

## Reading a plan

- Every plan names the commit it was written against. Re-verify its premise before
  executing it; a "re-base note" at the top says what the last check found gone.
- Status values are exactly four: `TODO`, `IN PROGRESS`, `BLOCKED` (with a one-line
  reason), `DEFERRED` (with the condition that re-enters it). A finished or abandoned
  plan does not stay in the queue — see [Closing a plan](#closing-a-plan).
- Verification uses the repository's own gates: `pnpm run typecheck`, `pnpm run lint`,
  the suites each plan names (`pnpm run test:framework` for the framework packages),
  `pnpm --filter host test` for host-touching work, and the build train
  (`pnpm run build <target>`) after touching `packages/every-plugin` or
  `packages/everything-dev`, before integration tests or CLI smoke. Regression suites
  run on in-memory PGlite through `.env.test`; there is no database to start.

## Queue

Execute in this order unless a plan's dependencies say otherwise.

| Plan | Title | Priority | Depends on | Status |
|---|---|---|---|---|
| [067](./067-init-starter-quality-and-scaffold-regression.md) | `bos init` starter quality — the born-healthy matrix driving the real init flow | P1 | 016 | IN PROGRESS (phases 3–5 open) |
| [068](./068-spawn-app-loop.md) | The spawn loop — reusable `bos init` spawn skill + prompt, exercised by the ejlbraem.com portfolio consumer (067 Phase 5) | P2 | 067 (Phase 5) | IN PROGRESS (spawn loop merged #1018; composition policy → ADR 0057/0058; tickets #1019–#1026 open; framework frictions ledgered in 068's rows 1–21) |
| [073](./073-host-surface-and-runtime-product-map.md) | HostSurface, federated capabilities, and runtime product map (design-first) | P1 | — | IN PROGRESS (ADR 0059 accepted via #1057; spikes 071/072 merged — #1093/#1095; mf check capability gate #1197; RuntimeControl reads the runtime map #1190; remaining: product projections + discovery/remix wizard, steps 4–5) |
| [069](./069-promote-adr-0059-host-surface-and-capabilities.md) | Promote ADR 0059 and publish the HostSurface/capability contracts | P1 | 073 | DONE (#1057) |
| [070](./070-composed-route-hook-regression.md) | Regression-test composed route hooks and settle #684 | P1 | — | DONE (verdict [074](./074-composed-route-id-verdict.md); reproduced) |
| [075](./075-align-composed-route-ids.md) | Align composed route IDs with authored file route IDs (#684) | P1 | 070 | DONE (#1072) |
| [071](./071-host-surface-document-flow-runtime-control-spike.md) | HostSurface, normal document flow, and RuntimeControl spike | P1 | 069, 070, 075 | DONE — spike merged (#1093; verdict [076](./076-host-surface-spike-verdict.md)); local layouts #1135; #1090 closed; RuntimeControl reads the runtime map (#1190). Residual: real-device verification → #1250 |
| [072](./072-root-capability-component-export-spike.md) | Root capability/component export and generated facade spike | P1 | 069 | DONE — verdict [077](./077-root-capability-component-spike-verdict.md) executed: helper productized + payload carries the core ui (#1095); preview route discarded; generic-only surface split; mf check gate #1197. Facade residual → #1249 |
| [boot-seam](./boot-seam.md) | The boot seam — stage 5, the remaining deletions | P1 | — | IN PROGRESS (ADR 0048 accepted; stages 1–4 landed) |
| [004](./004-orpc-boundary-typing.md) | oRPC boundary typing — the `as any` chain at the contract edge | P1 | — | TODO |
| [009](./009-error-taxonomy-unification.md) | Error taxonomy and `createRpcHandlerOptions` | P2 | 004 | TODO |
| [013](./013-doctor-staleness-checks.md) | Doctor staleness checks (dist + nested `node_modules`) | P1 | — | DONE — `packages/everything-dev/src/infra/staleness.ts` ships 5 probes (nested-singleton + stale-dist fail dev preflight; stale-cli-binary, tsgo-patch-drift, sibling-session warn); stale-dist reuses the mtime oracle (`mtimeStalenessOracle`/`isWorkspaceDistStale`); `bos status` gains a non-blocking staleness section; `bos typecheck` warns on sibling sessions; +350 amendment probes |
| [014](./014-init-chain-caching.md) | Init extends-chain caching | P3 | — | TODO |
| [016](./016-test-helpers.md) | Shared Effect test helpers + port 0 | P2 | — | TODO |
| [059](./059-dev-boot-timings-parallel-host.md) | Dev boot timings, development-mode plugin builds, parallel host spawn | P1 | — | DONE (2 of 4 legs + tests) — `bos dev` prints the bootstrap phase timings; the session captures per-service spawn→ready (renderer + log pipeline); dev-session tests are hermetic on an ephemeral probe port. REVERTED legs, each ticketed: the concurrent host spawn (the phase-2 barrier is load-bearing for the dev:ssr boot compose — the compose races the siblings' in-memory builds and /health never reaches ready) and the `NODE_ENV=development` spawn default (changes the children's SSR container path; also a proven no-op for bundle mode — see #1077) |
| [060](./060-host-side-dev-reload-watch.md) | Host-side dev reload — the host-mediated `/api/*` remainder | P1 | 059 | CLOSED — done-elsewhere (#942/#968, ADR 0051, issue #641); the boot-frozen `api`/`auth` remainder lives in issue #1032 |
| [062](./062-single-runtime-dev-design.md) | Single-runtime dev (design-first) | P2 | 059, #1032 | DONE — design ratified (staged: shells → host paths), doc at [single-runtime-dev-design.md](./single-runtime-dev-design.md); successor = [069](./069-single-runtime-dev-implementation.md) |
| [069](./069-single-runtime-dev-implementation.md) | Single-runtime dev implementation — shells (phase 1) → host paths (phase 2) | P1 | #1086 merged, #1087 | DONE — phase 1 merged (#1101: `BOS_DEV_SHELL` shells, serve-side initialize 0); phase 2 merged (#1110: `BOS_DEV_HOST_PATHS` host paths, builder units, dev topology = production topology). #1087 carries the concurrent-spawn re-attempt design |
| [066](./066-effect-sql-db-layer-migration.md) | Migrate the DB connection layer to `effect/unstable/sql` — go/no-go spike owed | P3 | — | TODO |
| [065](./065-prototype-redact.md) | TanStack Redact on the CSR default path (spike) | P3 | — | TODO |
| [032](./032-sandbox-orchestrator-spike.md) | Sandbox orchestrator + gateway (spike) | P2 | — | DEFERRED (#922 — re-entered as [078](./078-silo-fly-spike.md) with alchemy vocabulary) |
| [078](./078-silo-fly-spike.md) | Silo fly spike — tenant stages on Fly Machines + the #1046 binding slice | P1 | — | IN PROGRESS (#1206 merged; remaining done-criteria: the measured morning-run numbers + the verdict row) |
| [079](./079-deployment-plane.md) | The deployment plane — `plugins/deployments` (the hosting concept designed out of the api shell) | P1 | #1206 | DONE — shipped via #1222 + #1234; the reconciler-loop migration is deferred (#1244), state store rides #1233, deeper api-slimming deferred |
| [063](./063-prototype-import-map-plane.md) | Import-map browser composition plane (prototype) | P2 | — | DEFERRED (#922 — rides 064's eventual call) |
| [064](./064-prototype-tanstack-start-host.md) | TanStack Start as host (prototype) | P2 | — | DEFERRED (#922 — re-enters when a real host limitation bites) |
| [079](./079-manifest-resolution-v2.md) | Manifest resolution v2 — caret-tolerant pins + per-dep compat windows (#586) | P2 | #585 (landed) | DONE (phases 1–2 via #1199/#1202, 3–4 via PR) — `^`/`~` pins resolve to the highest published, floor-clearing release; `bos upgrade --check` is range-shaped (behind = newer valid target vs installed); ADR 0034 amended (no-ranges invariant superseded), publishing chapter records line-tracking |
| [080](./080-tenant-loop.md) | The tenant loop — one prompt: init → compose → change → deploy → share (extends 068; north star for the composition sprint) | P1 | 068, ADR 0057/0058 | IN PROGRESS (composition sprint #1019–#1026 is the first turn) |
| [081](./081-component-composition-consolidation.md) | Component composition consolidation — complete the `./components` barrel, build the `@/ui` typed facade, migrate plugin UIs off their byte-identical copies | P2 | — | TODO |
| [082](./082-composition-observability.md) | Composition observability — the window (`everything-dev/ui/host-surface`), the inspector (`everything-dev/ui/inspect` + the `/runtime-map` route), `bos compose`, authored `requires`, upstream ledger | P2 | — | phase 0+1 landed; phases 2–5 TODO — tracking #1235 |
| [083](./083-multi-share-scope-trust-domains.md) | Multi-share-scope trust domains — layered remotes (mf#5279) vs the one-scope invariant (design-first spike) | P2 | — | TODO |
| [084](./084-registry-discovery-address.md) | Discovery lists the namespace-wide FastKV address — third-party apps become visible (audit 2026-12-03) · #1283 | P1 | — | DONE — the discovery scan lists one-segment namespace-wide (`network:` explicit on ref-less primitive listings); live probe confirms third-party predecessors |
| [085](./085-relay-guard.md) | ~~The registry relay validates delegates — receiver whitelist, gas and deposit caps (audit 2026-12-03) · #1284~~ SUPERSEDED — the relay now forwards to the auth relayer ([#1284 comment](https://github.com/everything-project/everything-dev/issues/1284)) | P1 | — | SUPERSEDED |
| [086](./086-custody-credential-gate.md) | Custody credential endpoints refuse API-key sessions without the custody permission (audit 2026-12-03) · #1285 | P1 | — | DONE — `/custody/register` + `/custody/credential` verify `x-api-key` requests against `{ custody: ["read"] }` via `dispatchAuthEndpoint`→`verifyApiKey` (cookies unchanged); characterization test proves the old deploy-key exchange returned the key |
| [087](./087-smoke-docker-skip.md) | The smoke gate skips loudly when docker is absent instead of rolling back a good publish (audit 2026-12-03) · #1286 | P1 | — | DONE — smoke plans a loud skip when the docker probe fails for any tier; `--require-smoke` aborts pre-publish so CI can demand the gate |
| [088](./088-headless-custody.md) | Headless custody — env-var credential ingestion (build) + machine-mintable issuance (design spike) · #1287 | P1 | 086 | TODO |
| [089](./089-discovery-index.md) | Index-driven discovery — `index/` key family written in the publish batch, scan as fallback · #1288 | P2 | 084, 090 (recommended) | DONE — `index/` family + train-batch write; plugin index-first with zero-entry fallback, resolve fan-out capped at 8; ADR 0066; mixed window + backfill recorded in the ADR |
| [090](./090-registry-layer-consolidation.md) | Registry-layer consolidation — one ref parser, pointer.ts through keys.ts, misplaced module moves, metadata-key collision · #1289 | P2 | — | DONE — `parseBosRef` delegates to `parseRuntimeRef`; pointer plane derives through `keyPathOf` (golden ≡ tests); `appMetadata`/`meta.json` kind with legacy-key read fallback; module moved to `services/release/`; drizzle vestige dropped. Deferred: the walker merge (one `walkExtendsChain` core) — needs characterization tests of its own |
| [091](./091-alchemy-ai-agent-loop.md) | The agent loop substrate — Alchemy AI as the hosted runtime for the tenant loop (design-first spike; alchemy 2.0.0-beta.88 `@alchemy.run/ai`) | P1 | 080 | IN PROGRESS (legs 1+2 done; **`plugins/agent-loop` landed 2026-12-03** — contract, engine on `effect/ai` 4.1.4 with MCP meta-tools over a per-session scoped key, detached turns, `/agent-loop` console UI, tests green, composed+adopted in dev. Remaining: a real model key for live turns, RQ3 DO substrate when durability demands, verdict) |
| [092](./092-agent-loop-sandbox-workspace.md) | The sandbox workspace — sessions that run `bos init` (provider seam + Docker provider implementation; stacked on 091's PR #1311) | P1 | 091 | IN PROGRESS (implementation landed 2026-12-04 on `feat/agent-loop-sandbox` — provider seam + Docker provider + workspace tools + `sessionDelete` + UI toggle, live-verified to the typed provision failure; remaining: the docker-present unattended init→compose→verify turn (needs a daemon) → verdict) |
| [093](./093-generated-artifacts-tell-the-truth.md) | Generated artifacts tell the truth — authoring-surface stub emission keyed on workspace presence; `bos typecheck` fails loud on zero-checked · #1336 | P1 | — | DONE — merged [#1358](https://github.com/everything-project/everything-dev/pull/1358) (1f5ac8d8; 23 checks green, review passed with no findings; `authoringUiTargets` presence-keyed emission + zero-checked typecheck error) |
| [094](./094-dev-session-preflight.md) | `bos dev` preflight — framework packages, plugin scripts, secrets, shared singletons probed before spawn; kernel-trusted ports · #1344 #1337 | P1 | 095 (SSR probe ordering) | TODO |
| [095](./095-ssr-waits-correspond-to-builds.md) | SSR waits correspond to builds — per-source intent, no orphan 120s waits · #1345 #1350 | P1 | — | IN PROGRESS (PR [#1361](https://github.com/everything-project/everything-dev/pull/1361) — review passed; repro executed: the `--ssr` mystery was rc.46's retired ambient `BOS_SSR` wire; #1350 verified-current with a pinning test. Stacked on it: [#1359](https://github.com/everything-project/everything-dev/pull/1359) 097, [#1362](https://github.com/everything-project/everything-dev/pull/1362) 096, 094, 098 in flight) |
| [096](./096-authored-writes-validate-themselves.md) | Authored writes validate themselves — resolution refuses silent drops; plugin add re-resolves, registers workspace, surfaces secrets as manifest metadata; init stamps `ui.path` · #1333 #1337 | P1 | — | IN PROGRESS (PR [#1362](https://github.com/everything-project/everything-dev/pull/1362) — CI 13/13, review passed; refinement: authored-declared unresolvable entries warn-per-entry and keep the declaration (ADR 0057), hard refusal lives in the plugin-add write gate) |
| [097](./097-release-coherence.md) | Release coherence — one recommendable-release check; status never recommends an uncomposable release; `init --source` refuses skew · #1349 #1332 | P1 | — | IN PROGRESS (PR [#1359](https://github.com/everything-project/everything-dev/pull/1359) — review passed; STOP-1 remedy: behind-gating + 60s memo, zero registry reads when current) |
| [098](./098-browser-loop.md) | The loop closes — dev-plane singleton coherence (#1346) + browser error reports into `bos dev` over the composition-events bus (#1347) | P2 | 095 | IN PROGRESS (PR [#1363](https://github.com/everything-project/everything-dev/pull/1363) — review passed, stacked on #1361; A1 repro flagged unconfirmed-mechanism, B4 headless route check deferred; host-owned head-seam injection covers remote core UIs) |
| [099](./099-template-born-green.md) | Template born-green — child branding from runtime config, portable `_template`, no optional-route Links, born-green + imports-resolve guards · #1338 #1339 #1334 | P1 | — | DONE — merged [#1357](https://github.com/everything-project/everything-dev/pull/1357) (f29e82c3; 23 checks green incl. review fixes: stub-gate path join, orphaned brand assets removed; footer org-link removal is the recorded product decision) |
| [100](./100-depollution-sweep.md) | De-pollution sweep — `release:` vocabulary in strings+skills, finish the `plugin.dev.ts` retirement, docs teach `bos init` + the two shapes + notice decode; #1315 deferred (condition unmet) · #1340 #1351 #1348 | P2 | — | IN PROGRESS (PR [#1360](https://github.com/everything-project/everything-dev/pull/1360) — review passed, grep gates independently verified; #1315 re-entry: when the release carrying #1314 has shipped a full cycle, simplify `LOGIN_PATH_MARKER` to `to="/login"` only) |

Dependency notes:

- **059 before 060 and 062** — 059's timings are the baseline 060 reports against and
  062's acceptance bar is measured with. (059 landed 2026-11-29; the printed
  timings are the measurement surface for 062's before/after.)
- **016 before 067** — 067's fixture consumes the helper convention 016 defines.
- **004 before 009** — both reshape the same contract-edge code.
- **032's provisioner premise is gone** — its own prerequisite STOP fired; the
  re-entry is [078](./078-silo-fly-spike.md), which uses the hosting-adapter
  seam instead.
- **069/070/075 before 071/072** — the spikes implement ADR 0059's contract on top of
  the accepted ADR and the aligned composed route IDs.
- **071 and 072 may run in parallel** — they prove independent halves of ADR 0059;
  neither lands implementation code without its recorded verdict.
- **084 → 086 → 087 are the registry-audit security floor (2026-12-03)** —
  independent of each other; 084 first because nothing scale-related is
  observable until third-party apps are discoverable. 085 (the relay guard) was
  superseded by the auth-relayer forwarding direction on #1284.
- **086 before 088** — 086 introduces the `custody: ["read"]` permission
  vocabulary 088's phase-2 issuance design mints deliberately.
- **090 before 089** — both touch `keys.ts`; the typed-key consolidation lands
  before the new `index/` family so the family is derived, not hand-built.
- **089 depends on 084** — the index listing must target the corrected
  namespace-wide address.
- **091 rides 080** — the spike proves the loop's *substrate* (hosted Alchemy
  AI sessions over the platform's MCP surface), not its contract; the
  one-prompt contract and composition policy are 080's, unchanged. The
  `alchemy` catalog bump (beta.87 → beta.88, Effect `~4.1.7` lockstep) is a
  separate small decision the spike deliberately does not gate.

Launch-readiness plans (2026-12-04, from the rc.46/rc.47 dogfooding cluster
#1332–#1351; execute in numeric order unless a note says otherwise):

- **095 before 094** — 094's SSR-intent probe reports against the invariant 095
  establishes; landing 094 first leaves a probe that must be rewritten.
- **095 before 098** — the #1346 repro rides the same child shape (remote core ui +
  local folder-form plugin UI); without 095 the repro is confounded by the 120s hang.
- **093 before 099's born-green gate** — the gate's types-gen idempotence assertion is
  only meaningful once 093's authoring pass exists; both are safe to develop in
  parallel, merge 093 first.
- **096 reduces one trigger of 093** (a stamped `ui.path` makes ui resolve local), but
  neither depends on the other; 093's authoring pass remains the safety net for
  hand-authored configs after 096.
- **The campaign's rule** (the review lens for every PR in this set): tooling never
  quietly skips, silently drops, or lies — every write re-resolves, every wait
  corresponds to a build, every skip names its reason, every recommendation is
  composable.

## Considered and deferred (launch-readiness audit, 2026-12-04)

Deliberately not planned in the 093–100 campaign; pick up as separate plans/issues:

- **#1353 (upload as a contract plugin)** — design-first: removes the framework's
  last app-inlined special case, but needs an ADR-level composition decision; not a
  launch-gate item.
- **#1119 (published-config write path)** — eliminates the authored-hand-edit drift
  surface; real design work in the FastKV publish plane, deferred past launch.
- **#1035 / #348 (per-unit authored descriptor + api/ folder form)** — natural
  plugin-authoring ergonomics; design work following ADR 0022's two-roots model.
- **#1256 (single-source framework-home identity)** — the release record should stamp
  framework identity; worth doing before the next repo move, not before launch.
- **#1282 (`bos start` semantics + stale-dist guard)** — real but rarer path; the
  staleness probes from plan 013 partially cover it.
- **#1315 (`pluginPath` transitional regex)** — removal condition not yet met
  (#1314's changeset is still pending; no release carries it). Re-entry recorded in
  plan 100.
- **Rejected for this campaign**: regex-parsing plugin source for secret names
  (build metadata via `plugin.manifest.json` is the single source of truth instead);
  relaxing `slot()`'s pathless-entry drop (stamping authoring intent is correct);
  a generated-file ownership registry (one writer per file set today — verified;
  revisit only when a second writer appears).

## Direction

[`target-state/README.md`](./target-state/README.md) holds the longer view: the
primitives inventory, the default path, what is recorded but not built, and the open
questions that used to live in the wayfinder tickets.

## Open residuals

Work that outlived its plan and has no plan file. Pick these up as issues.

- **Proposals plugin suite** — red on `main` (an owner-visibility expectation) and
  skipped by `ci.yml`; decide the visibility rule, then fix the suite or the code.
- **Compat wiring, smoke half** (from the release-manifest work) — the smoke gate does
  not yet check the full platform-manifest compatibility contract.
- **Reusable workflow wrappers** (from the workflow-hardening work) — the child
  templates reference `@main`; move them to versioned refs.
- **Test-audit aggressive cuts** — the judgment-call deletions were left open on
  purpose.
- **Core `ui` tenant override** — plan 026 recorded a user decision (2026-09-18) to
  retire it, but the host still honours `ui` overrides
  (`host/src/services/tenant-runtime.ts`) and [the book](../book/12-tenancy-and-direction.md)
  documents them as supported. Remove the override or strike the decision.

## Recorded here, nowhere else

Decisions that were lifted out of retired plans so they are not lost.

- **Bundle paths stay account-addressed** — `bundles/<account>/<gateway>/<workspace>/`.
  Organization and team live in the credential, never in the path: an org id is
  platform-local, and embedding it breaks cross-platform addressability.
- **A child cold-starts on the parent's storage** — a child initialized through the
  platform publishes to the platform's bucket and loads cross-origin (SRI is
  origin-independent). Standing up its own storage is a migration: the next publish
  rewrites the bundle URLs; no protocol change.
- **Platform-side grants are the interim ACL** — DAO membership checks are the recorded
  end state for tenant ownership.
- **Vitest pool tuning was measured and rejected** — the default forks are already fast
  enough; do not revisit without new numbers.
- **`packages/everything-dev/src/descriptor/resolve.ts`** has no in-repo consumer of
  part of its public surface; it stays until published child repos are checked for
  imports from `everything-dev/descriptor`.
- **Version comparisons import from `packages/everything-dev/src/utils/semver.ts`** —
  the one rc-aware comparator; never hand-roll a semver check.

## Prototype conventions

A plan may create a runnable prototype under `docs/plans/prototypes/<name>/`: one
workspace per bundle, each with its own `package.json` and `tsconfig.json`, TypeScript
5 pinned locally, outside the root pnpm workspace. Prototype trees are exempt from the
repository's TypeScript and lint gates and are never published.

## Closing a plan

When a plan is done, superseded or abandoned:

1. Move every durable decision into an ADR (append a dated section) or a book chapter.
2. Add one row to **Retired** below — the row is the record: what the plan set out to
   do, how it ended, where the decision now lives.
3. Delete the plan file. git keeps the text:
   `git log --diff-filter=D --name-only --oneline -- docs/plans/`, then
   `git show <sha>^:<path>`.

## Retired

Retired on 2026-11-28 unless a row says otherwise. "Lives in" names where the durable
decision is; everything else is history.

| Plans | What they were | Lives in |
|---|---|---|
| `ssr-pin`, 078 | SSR as a composition pin (retired 2026-12-02) — the design (collapse the four-plane SSR gate into pin presence, ratified 2026-12-01) and its implementation (measure → pin gate → always-emit → the flip #472 → tenant collapse); all phases merged (#1204/#1211/#1221/#1226/#1227) | [ADR 0063](../adr/0063-ssr-composition-pin.md); phase-0 re-baseline bench numbers are in the deleted files — `git show 5f8548ae:docs/plans/078-ssr-composition-pin-implementation.md` |
| 001, 002, 015, 021, 023 | buildScoped helper; effect-bridge dedupe; orchestrator characterization; landing the PR train; typed mount contract | `packages/every-plugin/src/effect-helpers.ts`; ADR 0007, 0008, 0048; `packages/everything-dev/tests/unit/dev-session-processes.test.ts` |
| 003, 006, 007, 010, 011, 012, 039, 040, 041, 042 (watcher kill), 061 | SRI fetch hook; stale-surface purge; auth-middleware consolidation; shared-deps unification; CLI help; sync codemod (moot); security hardening; verification and speed; CLI hygiene; watcher kill escalation; `bos verify` | ADR 0036, 0046; `packages/everything-dev/src/api/auth-middleware.ts`, `packages/everything-dev/src/cli/help.ts`; `packages/every-plugin/src/dev/watch-kill.ts`; the package CHANGELOGs |
| 005, 022, 038 | UI cast fixes; framework UI client factories; env and port truth | ADR 0006, 0012; `packages/everything-dev/tests/unit/origin-truth.test.ts` |
| 008, 017, 027, 036, 037, 043 | migrate consolidation; database layer in everything-dev; DB receipt; port leases; dev-session stabilization; image-native artifacts | ADR 0011, 0012, 0019, 0020, 0021, 0033, 0045, 0048 |
| 024, 025, 026, 033, 034 | the manifest-composition rework (auth UI carve-out, landing carve-out, shell into host, prototype, rework) | ADR 0007 (appendix), 0008 (appendix) |
| 028 | the `App()` descriptor | ADR 0005, 0022 |
| 020 | minimal scaffold as the default `bos init` path — shipped in a different shape | `packages/everything-dev/src/services/scaffold/init-flow.ts` |
| 029 | platform CDN for no-account deploys — shipped, then replaced | ADR 0015, 0020 |
| 030, 035, 042 (spreadability) | deploy orchestration page; derived OpenAPI mounts; spreadability primitives — premises gone | the deploy UX shipped as `/deploys` and the `hosting/*` routes (ADR 0035); spreadability's four decisions are above |
| 031 | resource provisioner seam — its docker-era premise is gone | ADR 0038 |
| 044–048 | wallet invitations, workspace synchronization, team access policy (PR #136) | the auth plugin and `ui/src/lib/` |
| 049–052, 056 | workflow hardening (PR #316); the three test audits; regression-suite tuning | `.github/workflows/`; [the testing doctrine](../agents/testing.md) |
| 053 | config-declared permissions | ADR 0028 |
| 054 | the platform release manifest | ADR 0034 |
| 055 | deploy developer experience — reconciler, `bos secrets`, zero-config databases | the CHANGELOG; ADR 0038, 0051 |
| 057, 058 | semver comparator unification; toolchain lockstep guards | `packages/everything-dev/src/utils/semver.ts`; `.github/renovate.json` |
| `beta-v2/`, `wayfinder/` | the v2 platform architecture and its decision map (grafting, `app.ts`, `Context.Tag`, `modules/` keys — all superseded) | ADR 0001, 0005, 0007, 0008, 0017, 0027, 0040; [the book](../book/12-tenancy-and-direction.md); the open questions are in [target state](./target-state/README.md) |
| `v1-current/`, `extensions/`, `infra/`, `notes/`, `offline/` | DB/auth absorption design; browser-executed plugins; TOML infra; an Alchemy evaluation; offline shell and sync queue — unimplemented or stale | ADR 0033, 0038; [target state](./target-state/README.md) |
| `deploy-agents-rebuild/` | deploy consolidation (tickets 01–05, shipped as the single train) and a vendored agents control plane (06–15, paused: hosted-first) | `.github/workflows/deploy.yml`; `plugins/agent-connect`; [target state](./target-state/README.md) |
| `prototypes/` | runnable grafting, tenant-override, manifest-compose and DB-absorption prototypes (TypeScript 5, two without a lockfile, run by no gate) | ADR 0007 (appendix), 0008 (appendix), 0033 |
