# Plan 094: `bos dev` preflight — every knowable problem reported once, before the first spawn (#1344, #1337 pt 3)

> **Executor instructions**: Follow this plan step by step. Run every verification
> command and confirm the expected result before moving on. STOP conditions at the
> bottom. Update the `docs/plans/README.md` status row when done unless your
> dispatcher maintains the index.
>
> **Drift check (run first)**: `git diff --stat a3d35ae7..HEAD -- packages/everything-dev/src/services/dev/boot.ts packages/everything-dev/src/infra/preflight.ts packages/everything-dev/src/infra/staleness.ts packages/everything-dev/src/infra/ports.ts packages/everything-dev/src/infra/planner.ts packages/everything-dev/src/services/deploy/preflight.ts`
> On mismatch with the excerpts below, STOP.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW-MED
- **Depends on**: 095 (the SSR-intent probe in Step 4 reports the post-095 semantics; land 095 first or defer that one probe)
- **Category**: dx / bug
- **Planned at**: commit `a3d35ae7`, 2026-12-04
- **Issue**: https://github.com/everything-project/everything-dev/issues/1344 (ports: #1337 comment 3)

## Why this matters

Dogfooding: `bos dev` failed ten times in a row; each attempt cost minutes and
reported exactly one missing piece (`ERR_MODULE_NOT_FOUND: better-near-auth`, missing
`drizzle-orm`, a plugin workspace without a `dev` script, missing `tsx`,
`SharedDependencyResolutionError` one singleton per attempt, `RspackResolver
NotFound: tailwindcss`, missing `BETTER_AUTH_SECRET`/`AUTH_DATABASE_URL`). Every one
was knowable before the first process started. A preflight that prints one list with
fixes turns a 30-minute fail loop into a 5-second diagnostic — this is the single
highest-leverage DX item for launch.

Separately, port allocation still trusts the PID registry for unpinned ports, so an
orphaned listener from a dead session crashes the host with `EADDRINUSE` instead of
moving with a notice.

## Current state

- **The aggregation point already exists.**
  `packages/everything-dev/src/services/dev/boot.ts:353-373`:
  ```ts
  const preflightFailures = [
    ...(yield* preflightLocalInfra(plan.envGenerated, mergedEnv)),
    ...pgliteOpenerCollisions(authSlotDbOpeners(...)),
  ];
  const stalenessReport = yield* Effect.tryPromise(() => checkEnvironmentStaleness(session.root))...
  const preflightMessages = [
    ...preflightFailures.map((f) => f.error),
    ...stalenessReport.findings.filter(isBlockingStaleness).map(formatStalenessFinding),
  ];
  if (preflightMessages.length > 0) return yield* new DevPreflightFailed({ messages: preflightMessages });
  ```
  `DevPreflightFailed { messages: string[] }` (boot.ts:58-60) maps to a single CLI
  failure via `services/dev/flow.ts:43-44` and `cli/commands/dev.ts:71-75`. New
  probes append to `preflightMessages` — no new error path needed.
- **Probe conventions.** `packages/everything-dev/src/infra/preflight.ts:204-261`
  (`preflightLocalInfra`) and `packages/everything-dev/src/infra/staleness.ts`
  (5 probes, each returning findings carrying a `remediation` string;
  `formatStalenessFinding` at :254-266 renders `… — fix: <cmd>`;
  `isBlockingStaleness` :250-252 decides blocking vs warning). Match these shapes.
- **(a) Framework packages.** The deploy train already names the set:
  `FRAMEWORK_PACKAGE_NAMES = ["better-near-auth", "every-plugin", "everything-dev"]`
  at `packages/everything-dev/src/services/deploy/preflight.ts:80` — but nothing
  probes local resolvability. The `drizzle-orm` failure comes from
  `packages/everything-dev/src/db/run-migrations.ts:5` importing it (a dependency of
  the framework's dist, resolved from the app root).
- **(b) Plugin workspaces.** Dev spawns `pnpm run dev` per local plugin
  (`services/dev/session.ts:511` `args: descriptor.args ?? ["run", "dev"]`;
  `services/dev/service-descriptor.ts:304-305`); `tsx` is required by
  `packages/every-plugin/bin/every-plugin.mjs:27,46`. Neither the scripts nor tsx are
  probed.
- **(c) Secrets.** Resolved slots carry declared secret **names**
  (`service-descriptor.ts:59,213,248,266,303` from `runtimeConfig.<slot>.secrets`).
  `*_DATABASE_URL` names fall back to `API_DATABASE_URL`
  (`host/src/services/plugins.ts:199-215`; the name-agreement guard is
  `packages/everything-dev/src/db/bindings.ts:107-119`). Missing non-DB secrets are
  currently only post-spawn warnings (`packages/everything-dev/src/runtime/errors.ts`
  via `host/src/services/plugins.ts:652`). No pre-spawn env check exists.
- **(d) Shared singletons.** `packages/every-plugin/src/shared-deps-spec.ts` —
  `UI_SHARED_DEPS` (:99-131), `resolveSharedVersion` (:248-273) takes a
  `workspaceRoot` option (:170-174), `createUiSharedDeps({ workspaceRoot })`
  (:404-425) resolves the whole UI singleton set from a given workspace root and
  throws `SharedDependencyResolutionError` whose message already lists every searched
  path (:33-54). Per-workspace pre-spawn checking is mechanically supported today.
- **(e) SSR intent.** See plan 095 — `sessionSsrIntent` keys only on the core-ui
  slot; the probe here reports a **non-blocking notice** when local plugin UIs exist
  and SSR intent is off, so developers aren't surprised by CSR-only plugin routes.
- **Ports.** Kernel probe `probePortBindable` exists (`packages/everything-dev/src/infra/ports.ts:54-85`)
  but binds `"127.0.0.1"` only (:70). Pinned entries are kernel-verified each
  iteration and fail loud when occupied (ports.ts:195-208). **Unpinned** entries:
  registry claims are treated as authoritative conflicts and move the base **without
  kernel verification** (ports.ts:210-217 `claimConflicts`); the kernel probe runs
  only when no registry claim exists (:218-236). Move-with-notice rendering is
  `planner.ts:159-177` using `ownerOfPort` (`infra/port-ownership.ts:29-63`, lsof).

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Framework suites | `pnpm run test:framework` | all pass |
| Dev-session unit tests | `pnpm --filter everything-dev test -- dev-session processes preflight` | all pass |

## Scope

**In scope**:
- `packages/everything-dev/src/services/dev/preflight-probes.ts` (create)
- `packages/everything-dev/src/services/dev/boot.ts` (wire probes into `preflightMessages`)
- `packages/everything-dev/src/services/deploy/preflight.ts` (export the package list; do not change deploy behavior)
- `packages/everything-dev/src/infra/ports.ts` + `packages/everything-dev/src/infra/planner.ts` (kernel-trust fix)
- Tests: new `packages/everything-dev/tests/unit/dev-preflight-probes.test.ts`, `packages/everything-dev/tests/unit/port-allocation-kernel.test.ts`

**Out of scope**:
- Any change to spawn/readiness logic (`services/dev/session.ts`), restart policy, or
  the seed phase.
- Pinned-port failure semantics (already correct: fail loud).
- Deploy-train preflight behavior — only the shared constant moves.
- SSR build/wait semantics — plan 095.

## Git workflow

- Branch: `agent/094-dev-preflight`
- Conventional commits per step, e.g. `feat(dev): preflight probes — framework packages, plugin scripts, secrets, shared singletons (#1344)`.

## Steps

### Step 1: Single-source the framework-required package list

Move `FRAMEWORK_PACKAGE_NAMES` from `services/deploy/preflight.ts` to a shared
module (suggest `packages/everything-dev/src/services/framework-packages.ts`);
deploy/preflight imports it. Add `drizzle-orm`-class entries if and only if they are
imported by framework dist code that runs from the app root — derive the list from
the framework packages' runtime `dependencies`, not by hand (read each framework
package.json's `dependencies`, which pnpm guarantees resolvable from the app root
when installed).

**Verify**: `pnpm run typecheck` exit 0; `pnpm --filter everything-dev test -- preflight` green (deploy preflight tests unchanged in behavior).

### Step 2: The probe module

Create `services/dev/preflight-probes.ts` with four blocking probes, each returning
`{ error: string; remediation: string }[]`, matching the staleness-probe convention:

1. `probeFrameworkPackages(root)`: for each framework package,
   `require.resolve(<name>, { paths: [root] })`; on failure, remediation
   `pnpm add -D <name>` (or `pnpm install` when the lockfile expects it).
2. `probePluginWorkspaces(plugins)`: for each local plugin workspace —
   `package.json` exists, has `dev` and `build` scripts, and `tsx` resolves from the
   workspace (`require.resolve("tsx", { paths: [pluginDir] })`). Remediation per
   missing piece (init the plugin from `plugins/_template`, add the script, `pnpm add -D tsx`).
3. `probeDeclaredSecrets(slots, mergedEnv)`: for each slot's declared secret names —
   set in `mergedEnv`, OR name ends with `_DATABASE_URL` and `API_DATABASE_URL` is
   set (the documented fallback). Remediation: add `<NAME>` to `.env` (never print
   values — names only).
4. `probeSharedSingletons(uiWorkspaces)`: for each workspace that builds a UI
   (local core ui, local plugin ui with `src/routes`), call
   `createUiSharedDeps({ workspaceRoot })` inside try/catch; on
   `SharedDependencyResolutionError`, surface its message (it already lists searched
   paths) plus remediation `pnpm install` in that workspace. Import from
   `every-plugin/shared-deps-spec` — check the package exports map for the right
   subpath first; if the spec module is not exported, export it (one-line exports-map
   addition in `packages/every-plugin/package.json`, in scope).

**Verify**: new unit tests with fixture dirs (broken workspace: no dev script; env
map missing a declared secret; workspace without react installed) → each probe
returns the right error + remediation; healthy fixture → zero findings.

### Step 3: Wire into the boot gate

In `boot.ts`, run the four probes inside the existing preflight section (before
`DevPreflightFailed` is thrown), append their findings to `preflightMessages`, and
keep the aggregate single-failure rendering. Probes run after env sync
(`plan.envGenerated`, `mergedEnv` in scope at boot.ts:353) so secret checks see the
ephemeral `BETTER_AUTH_SECRET`.

**Verify**: `pnpm --filter everything-dev test -- dev-session` green; hermetic boot
test (if one exists — `tests/unit/dev-session-processes.test.ts` is the pattern)
still passes.

### Step 4: SSR-intent notice (non-blocking)

If plan 095 has landed, probe the post-095 invariant and warn only on genuine
mismatches. If 095 has **not** landed, emit a non-blocking notice when local plugin
UIs exist and `sessionSsrIntent` is false: `"local plugin UI routes will render
client-side (SSR intent off) — pass --ssr to build server bundles"`. This probe never
blocks boot.

**Verify**: unit test asserts notice emitted / withheld per intent flag.

### Step 5: Kernel-trusted port allocation

In `infra/ports.ts`:

1. Widen `probePortBindable` to dual-stack: attempt `::1` first, then `127.0.0.1`
   (a listener on either stack can break a later bind); a port is bindable only when
   the probe succeeds on the stack the spawn will use — probe both and report which
   stack failed.
2. In the unpinned path (:210-236), kernel-verify **every** candidate before
   accepting it: a registry claim whose port the kernel reports free is a stale claim
   → drop it and note the reconciliation (same as the pinned path does at :202); a
   port the kernel reports occupied is a conflict → treat it like today's
   `claimConflicts` (move the base), and `ownerOfPort` names the holder in the
   existing move notice (`planner.ts:159-177`).

Pinned-port semantics unchanged: occupied → fail loud naming the holder.

**Verify**: new `tests/unit/port-allocation-kernel.test.ts`: (a) bind a real socket
on a port, clear the registry, allocate → allocator moves off it and the notice names
the holder; (b) stale registry claim on a free port → claim dropped, port used;
(c) dual-stack probe sees a `::1`-bound listener. Model after existing planner/ports
tests (`tests/unit/` — search `acquireBlockPort` consumers).

## Test plan

- `dev-preflight-probes.test.ts`: per-probe happy/broken fixtures; aggregate order
  stable; secret names never appear as values.
- `port-allocation-kernel.test.ts`: as in Step 5.
- Pattern: `packages/everything-dev/tests/unit/api-contract-gen.test.ts` for fixture
  style; `packages/everything-dev/tests/unit/dev-session-processes.test.ts` for
  boot-adjacent hermeticity.

## Done criteria

- [ ] A fixture app missing one framework package, one plugin script, one secret, and
      one singleton fails `bos dev` preflight in **one** run listing all four with
      fixes (test-asserted at the probe-aggregate level)
- [ ] A healthy fixture passes preflight silently
- [ ] Unpinned allocation never returns a kernel-occupied port; stale registry claims
      are reconciled (test-asserted)
- [ ] `pnpm run typecheck` / `pnpm run lint` / `pnpm run test:framework` all green
- [ ] No files outside the in-scope list modified; README status row updated

## STOP conditions

- `createUiSharedDeps` is not importable from a package subpath and exporting it
  requires touching its module's public API shape — stop and propose.
- Probes cannot run before `plan` exists (ordering conflict in `devBootstrap`) —
  report the ordering you found; do not reorder boot phases unilaterally.
- The dual-stack probe breaks any existing test that binds single-stack sockets —
  report the conflicting test rather than weakening the probe.

## Maintenance notes

- Reviewers should scrutinize: probe latency (all probes are local file/require
  operations; `createUiSharedDeps` per workspace is the expensive one — acceptable at
  <1s; if slower, cache per workspace mtime).
- Future: fold `checkEnvironmentStaleness`'s two blocking probes into the same probe
  module so there is one preflight vocabulary — deliberately not in this plan (it
  works today; consolidation without need is churn).
- The framework-package list is derived from package.json `dependencies` on purpose:
  when the framework gains a runtime dep, the probe follows automatically.
