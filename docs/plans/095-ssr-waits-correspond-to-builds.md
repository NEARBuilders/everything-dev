# Plan 095: SSR waits correspond to builds — per-source intent, no orphan waits (#1345, #1350)

> **Executor instructions**: Follow this plan step by step. Run every verification
> command and confirm the expected result before moving on. The reproduction step is
> load-bearing: if the bug does not reproduce on current main, STOP and report.
> Update the `docs/plans/README.md` status row when done unless your dispatcher
> maintains the index.
>
> **Drift check (run first)**: `git diff --stat a3d35ae7..HEAD -- packages/everything-dev/src/services/dev/boot.ts packages/everything-dev/src/services/dev/service-descriptor.ts packages/every-plugin/src/build/ui/rsbuild-config.ts host/src/services/federation/containers.ts host/src/services/ui-compose.ts`
> On mismatch with the excerpts below, STOP.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: none (094's SSR probe reports against this plan's semantics — land this first)
- **Category**: bug / dx
- **Planned at**: commit `a3d35ae7`, 2026-12-04
- **Issues**: https://github.com/everything-project/everything-dev/issues/1345, https://github.com/everything-project/everything-dev/issues/1350

## Why this matters

A fresh child whose core UI is the base's remote and which adds one local folder-form
plugin UI hangs for 120 seconds on first `bos dev` and dies with `Failed to start:
server did not become ready within 120 seconds` — because the host waits for the
plugin's SSR container that the supervisor never asked to build. This is the *default*
child shape (extend the base, add a plugin with UI), so it is a launch-blocking
failure mode.

The deep fix is an invariant, not a flag tweak: **every SSR wait must correspond to a
server build that was requested; every build request must produce a wait.** This is
ADR 0063's own rule ("present-and-verified → serve; absent → the documented
fallback") applied to the dev loopback plane: today the wait side ignores the intent
the build side obeys.

## Current state

- **ADR 0063 (Accepted, `docs/adr/0063-ssr-composition-pin.md`, "Decision" §3-4)**:
  "Whether the node env builds is a build concern wired by session intent — not a
  serving gate. The dev supervisor computes the intent per session … and carries it
  in the service descriptor; the builder reads the supervisor-set wire, never an
  ambient env var." Serving is gated by pin presence only.
- **Intent computation keys only on the core-ui slot.**
  `packages/everything-dev/src/services/dev/boot.ts:132-133`:
  ```ts
  export const sessionSsrIntent = (uiSource, requested) => uiSource === "local" && requested !== false;
  ```
  computed at `boot.ts:174` from the resolved **core-ui** source. Result flows to
  plugin descriptors as env: `services/dev/service-descriptor.ts:306-308` (folder
  form), `:338` (auth mirror), `:361` (standalone plugin ui):
  `BOS_UI_SSR_BUILD: ssr ? "1" : "0"`.
- **The builder obeys the wire.** `packages/every-plugin/src/build/ui/rsbuild-config.ts:134-138`:
  ```ts
  const includeNodeEnv =
    process.env.BOS_UI_SSR_BUILD === "1" || process.env.DEPLOY === "true" ||
    process.env.NODE_ENV !== "development";
  ```
  Remote core ui ⇒ `ssr=false` ⇒ plugin node env never builds ⇒ no SSR container.
- **The host ignores the wire when waiting.**
  `host/src/services/federation/containers.ts:91-151` `waitForLocalContainer` polls
  `entryUrls(entry, env).ssr` and prints `⏳ waiting for ${entry.name} to compile
  (SSR container not ready)…` (:122) with a 120s budget (:14,
  `LOCAL_CONTAINER_READY_TIMEOUT_MS`). The wait is driven by the compose plane's
  entry expectations, not by the descriptor's `BOS_UI_SSR_BUILD`.
- **Compose-side SSR availability**: `host/src/services/ui-compose.ts:99-110` —
  `config.ui.ssrUrl` (pin) OR `config.ui.source === "local" && BOS_DEV_SSR_INTENT === "1"`
  (stamped from the session flag at `service-descriptor.ts:215`). Plugin sources are
  waited on individually in `ui-compose.ts:686-733`; a source whose container can't
  load is dropped with a warning (:704/:717/:766) or parks up to 120s
  (containers.ts:127-142).
- **Generated ui set ordering** (#1350): dev boot generates artifacts pre-spawn
  (`boot.ts:413-419` → `uiManifestTargets` includes plugins with local ui +
  `src/routes` → `manifest.gen.json` + `routeConfig.gen.ts` via
  `packages/every-plugin/src/ui/manifest/generator.ts:69-101`); the plugin dev child
  re-generates during watch (`packages/every-plugin/src/dev/serve.ts:185-221`,
  `build/ui/manifest-plugin.ts:32-56`). The reporter saw `routeConfig.gen.ts` missing
  until a manual `bos types gen` — the ordering/completeness needs verification, not
  assumption (Step 1c).
- **Known discrepancy to resolve (Step 1b)**: the #1345 reporter says adding `--ssr`
  fixed the hang, but with remote core ui `sessionSsrIntent` is false regardless of
  `--ssr` (`--ssr` is a documented compat no-op, `packages/everything-dev/src/contract.ts:30-35`).
  Either the repro differs from the report, or another path (e.g. `isSsrAvailable`
  via a parent ssr pin in `config.ui.ssrUrl`) explains it. Establish the truth before
  changing anything.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Host tests | `pnpm --filter host test` | all pass (NODE_ENV=production pinned by the workspace script) |
| Framework suites | `pnpm run test:framework` | all pass |

## Scope

**In scope**:
- `packages/everything-dev/src/services/dev/boot.ts` (intent computation)
- `packages/everything-dev/src/services/dev/service-descriptor.ts` (per-source wire)
- `host/src/services/federation/containers.ts` + `host/src/services/ui-compose.ts` (wait gating)
- `packages/every-plugin/src/build/ui/rsbuild-config.ts` (only if the wire shape changes)
- Tests: `packages/everything-dev/tests/unit/` (descriptor/intent), `host/src/services/__tests__/` or the host test tree location for containers/ui-compose (follow existing host test placement)

**Out of scope**:
- Production serving gates and tenant `allowSsr` (ADR 0063 tenant collapse is done).
- The local-dist server (`host/src/services/local-dist-server.ts`).
- Core-ui SSR behavior for ui-local stacks (works today; do not perturb).
- `--ssr` / `--no-ssr` CLI contract (compat no-op status stays).

## Git workflow

- Branch: `agent/095-ssr-waits-correspond-to-builds`
- Conventional commits per step.

## Steps

### Step 1: Reproduce and pin the mechanism (do not skip)

1. Build the #1345 repro: fresh `bos init` child extending the base, one local
   plugin (`plugins/counter`) with a folder-form UI (`ui/src/routes`, no own
   package.json), **no local `ui/` or `api/`**. Run `bos dev --no-interactive
   --log-level info`. Confirm the 120s hang and the `waiting for … (SSR container
   not ready)` line.
2. Explain the reporter's `--ssr` observation: re-run with `--ssr` and with
   `--no-ssr`, and log `sessionSsrIntent`'s inputs and the descriptor's
   `BOS_UI_SSR_BUILD` values. Record in the branch's PR/notes which env combination
   produces the hang. If `--ssr` truly changes the outcome, find the code path that
   makes it so (suspect: a parent-chain ssr pin making `isSsrAvailable` true, or
   `requested` feeding something beyond `sessionSsrIntent`).
3. Verify the #1350 ordering claim: delete plugin gen files, run `bos dev`, and
   observe whether `routeConfig.gen.ts` exists before the host begins waiting. Record
   the actual ordering.

**Verify**: written reproduction notes in the branch (commit a `NOTES.md` under the
branch only if your dispatcher wants it; otherwise record in the PR body) + the hang
reproduced on current main.

### Step 2: Compute intent per source, not per core-ui slot

Rework the intent computation in `boot.ts` so the session computes one compose-plane
answer (`ssrEnabled`) and per-source build decisions:

- `ssrEnabled`: the resolved composition carries an SSR pin for the serving ui
  (`config.ui.ssrUrl` per `isSsrAvailable`) OR the session was started with SSR
  requested and the core ui is local (today's ui-local default, ADR 0063 §4).
- A local plugin ui source builds its node env when `ssrEnabled` is true and the
  source is capable (`src/routes` present) — regardless of where the core ui lives.
  Concretely: `BOS_UI_SSR_BUILD` per plugin descriptor derives from `ssrEnabled &&
  pluginHasLocalUi`, not from the core-ui slot's locality.
- Keep `--no-ssr` as the opt-out that forces `ssrEnabled=false` for every source.
- Keep `sessionSsrIntent` exported (tests may import it) or migrate its consumers;
  do not leave two competing intent functions.

**Verify**: `pnpm run typecheck` exit 0; unit tests asserting descriptor env per
matrix: (remote core ui, plugin ui, pin present) → `BOS_UI_SSR_BUILD=1`;
(remote core ui, plugin ui, no pin, no flag) → `0` **and no host wait** (Step 3);
(local core ui) → unchanged from today.

### Step 3: Gate the wait on the build request

In `host/src/services/ui-compose.ts` / `containers.ts`: a source enters the
"wait for SSR container" path only when its descriptor carried `BOS_UI_SSR_BUILD=1`
(surface this on the compose entry — the host already reads descriptors when
synthesizing dev entries; add an `ssrBuildRequested` boolean alongside the entry).
Sources with `ssrBuildRequested=false` skip the wait entirely and take ADR 0063's
documented absent-pin fallback (CSR shell), optionally logging one line:
`<name> has no SSR build (intent off) — serving CSR`. The 120s budget now applies
only to sources that were asked to build.

**Verify**: host unit test — compose with a local plugin source marked
`ssrBuildRequested=false` resolves immediately (no 120s path, no timeout error);
with `=1` and no dist yet → enters the wait path. Follow the existing host test
placement/conventions (`pnpm --filter host test`).

### Step 4: Close the #1350 ordering gap

If Step 1c confirmed gen files can be missing when the wait starts: ensure the dev
boot's artifact step (`boot.ts:413-419`) emits the complete plugin set
(`manifest.gen.json`, `routeConfig.gen.ts`, scratch routeTree) for every plugin
authoring target **before** the host unit spawns, and make `waitForLocalContainer`'s
ready condition treat "manifest exists but routeConfig absent" as not-ready-but-building
(today it only probes `remoteEntry.server.js`, containers.ts:113). If 1c found the
ordering already correct on main, close #1350 as verified-current with a regression
test pinning the ordering instead of a code change.

**Verify**: integration assertion (extend the dev-session tests): after boot artifact
step, every local plugin ui target has the full generated set on disk.

## Test plan

- Descriptor matrix tests (Step 2) and host wait-gating tests (Step 3) as above.
- Repro-shaped integration test if the hermetic harness allows remote-ui composition;
  otherwise pin the unit-level invariant and note the manual repro in the PR body.
- Pattern: `packages/everything-dev/tests/unit/dev-session-processes.test.ts`;
  host tests follow `pnpm --filter host test` conventions.

## Done criteria

- [ ] The #1345 repro either boots clean (CSR fallback, no hang) or server-renders —
      never a 120s orphan wait; recorded in the PR body with the fixed output
- [ ] Invariant test: wait ⟺ `ssrBuildRequested` (host unit test)
- [ ] ui-local stacks unchanged (existing host/dev suites green)
- [ ] `pnpm run typecheck`, `pnpm run lint`, `pnpm --filter host test`,
      `pnpm run test:framework` all green
- [ ] README status row updated

## STOP conditions

- The repro does not hang on current main (the bug may have been fixed incidentally
  — verify and report; do not land speculative changes).
- Gating the wait on `ssrBuildRequested` turns out to break the
  last-good-generation path (`waitOrLastGood`, ui-compose.ts:557-588) — report the
  interaction; that path serves mid-rebuild generations and must keep working.
- The compose plane cannot know `BOS_UI_SSR_BUILD` at entry-synthesis time (the
  descriptor isn't available where entries are built) — report the wiring gap you
  found; do not thread ambient env vars (ADR 0063 explicitly retires that).

## Maintenance notes

- Reviewers should scrutinize: `sessionSsrIntent`'s ui-local default must survive —
  ADR 0063 §4 measured the cost and chose SSR-on for ui-local stacks; this plan only
  extends intent to plugin sources and gates the wait.
- 094's SSR notice probe consumes this plan's semantics; if 094 landed first with
  the transitional notice, simplify it in this PR.
- If a future mode adds "SSR for remote-core-ui children by default", it changes
  `ssrEnabled`'s definition in exactly one place after this plan — that
  centralization is the point.
