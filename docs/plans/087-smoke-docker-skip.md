# Plan 087: The smoke gate skips loudly when docker is absent instead of rolling back a good publish

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `docs/plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 4dfe1466..HEAD -- packages/everything-dev/src/services/deploy packages/everything-dev/src/handlers/deploy.ts`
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
- **Issue**: https://github.com/everything-project/everything-dev/issues/1286

## Why this matters

`bos deploy --smoke` on a host without a docker daemon — exactly the shape of
an agent publishing from a Fly machine or sprite — currently publishes its
config, fails the smoke at `docker run`, and then **rolls its own valid publish
back**. Every deploy on that host fails atomically-forever. The deploy plan
already has the vocabulary for this (`action: "skip"` with a reason — the image
leg uses it) but never asks docker whether the *smoke* step can run; `hasDocker`
is consulted only for the root-tier image *build*. This plan makes a missing
daemon a loud skip with a reason, and adds an opt-in strictness flag so CI can
demand that the gate actually ran.

## Current state

- `packages/everything-dev/src/services/deploy/legs.ts` — the post-publish
  legs: deploy-plan resolution, the smoke boot gate, the Railway promote leg.
- `packages/everything-dev/src/services/deploy/smoke.ts` — `runSmoke`; spawns
  `docker run` and returns `{ ok: false, error: "docker run failed: … }` on
  spawn failure (`:275-287`).
- `packages/everything-dev/src/services/deploy/preflight.ts` — `probePackages`
  and the preflight gates (not changed by this plan except where noted in
  scope below — actually not at all; listed for orientation only).

`hasDocker` is computed per-tier and only consulted for the image build
(`legs.ts:427-438`):

```ts
const plan = resolveDeployPlan({
  tier,
  childPin,
  imageRef: resolveImageRef({ repository: input.repository, env: process.env }),
  digestHandover: input.imageDigestInput,
  hasDocker: tier === "root" ? await deps.hasDocker() : false,
  hasDockerfile,
  smokeRequested: input.smoke,
});
```

The smoke branch of `resolveDeployPlan` (`legs.ts:167-186`) plans
`{ action: "boot" }` whenever `smokeRequested` and the image action is
`pinned` / `prebuilt` / `build` — docker availability is never checked for the
smoke step:

```ts
let smoke: SmokeStep | undefined;
if (input.smokeRequested) {
  if (image.action === "pinned" || image.action === "prebuilt") {
    smoke = { action: "boot", image: image.image, ref: imageRefWithDigest(image.image, image.digest) };
  } else if (image.action === "build") {
    smoke = { action: "boot", image: image.image };
  } else {
    smoke = { action: "skip", reason: ... };
  }
}
```

A red boot gate rolls the config back (`legs.ts:587-621`) via
`deps.rollbackToPreviousSnapshot` — the destructive path this plan must stop
reaching for a missing-daemon reason.

Conventions: no code comments in implementation; vitest suites live in
`packages/everything-dev/tests/`.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `pnpm install` | exit 0 |
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Package tests | `pnpm --filter everything-dev test` | all pass |

## Scope

**In scope** (the only files you should modify):
- `packages/everything-dev/src/services/deploy/legs.ts` — plan-level docker
  probe for the smoke step
- `packages/everything-dev/src/handlers/deploy.ts` — the `--require-smoke`
  input threading (CLI flag surface)
- The CLI command surface that exposes deploy inputs (locate with
  `grep -rn "smoke" packages/everything-dev/src/cli/commands/` — the deploy
  command's option declarations), for the `--require-smoke` flag
- A unit test for `resolveDeployPlan` (extend the existing suite if one exists
  — `grep -rln "resolveDeployPlan" packages/everything-dev/tests/` — else create
  `tests/unit/deploy-plan.test.ts`)
- `docs/plans/README.md` — status row only

**Out of scope** (do NOT touch, even though they look related):
- `smoke.ts` internals — the docker invocation stays; only the *planning* and
  skip semantics change
- The rollback machinery (`rollback-flow.ts`) — untouched; it keeps working for
  genuine red boots
- The Railway leg, image-leg logic, and CI workflows
- `bos publish` (config-only) — it does not run smoke today; do not add it

## Git workflow

- Branch: `plan/087-smoke-docker-skip`
- Conventional commits, e.g. `fix(deploy): skip the smoke gate with a loud reason when docker is unavailable`
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Probe docker once, for all tiers

In `runPostPublishLegs` (`legs.ts:~427`), compute `hasDocker` unconditionally:

```ts
hasDocker: await deps.hasDocker(),
```

This preserves the image-leg behavior exactly (root-tier build still skips with
"docker is not available"; child tiers now also know, which the smoke branch
needs). For a child tier the value previously passed was `false` — the image
branch for children never reads `hasDocker` (children either pin or skip by
`childPin`), so this is behavior-preserving for the image leg. Verify that
claim by reading `resolveDeployPlan`'s image branch before changing
(`legs.ts:134-165`): `hasDocker` is read only in the `tier === "root"` path
(`:159-160`).

**Verify**: `pnpm --filter everything-dev test` → all pass (no behavior change
yet).

### Step 2: Skip the smoke when docker is absent

In `resolveDeployPlan`'s smoke branch, guard the boot actions:

```ts
if (input.smokeRequested) {
  if (!input.hasDocker) {
    smoke = { action: "skip", reason: "docker is not available — boot gate not run" };
  } else if (image.action === "pinned" || image.action === "prebuilt") {
    ...unchanged...
```

Note: for the root tier, when docker is absent the image leg already skips, so
the smoke skip overlaps — that is fine and the reason string stays accurate.
The destructive case this fixes is a child pin / `BOS_IMAGE_DIGEST` handover
(image present, docker absent).

**Verify**: `pnpm --filter everything-dev test` → all pass.

### Step 3: Add `--require-smoke`

Add `requireSmoke?: boolean` to the deploy input (handlers/deploy.ts, following
how `smoke` itself is threaded into `runPostPublishLegs`), exposed as CLI flag
`--require-smoke`. Semantics: when true and the resolved smoke plan is a
`skip`, fail the train **before publish** with
`"smoke gate required (--require-smoke) but it cannot run on this host: <reason>"`
— failing before publish keeps the atomicity promise (nothing published, no
rollback needed). Implementation location: in `runPostPublishLegs`, resolve the
plan before the publish phase? No — the plan is resolved *after* publish today
(`legs.ts:427` runs post-upload). To fail pre-publish, do a cheap pre-flight
check in `handlers/deploy.ts` where `--smoke` is already validated: when
`requireSmoke` is set and `await hasDocker()` is false, abort with the message
above before the train runs. Keep the leg-level skip as the authoritative
behavior; the pre-check is only for the strictness flag's fail-early guarantee.

**Verify**: `pnpm --filter everything-dev test` → all pass; run
`pnpm run bos deploy --help` equivalent (`pnpm run build ui` is NOT needed —
the CLI is `packages/everything-dev`; if a CLI smoke is cheap, run
`node packages/everything-dev/dist/bos.js deploy --help` after
`pnpm --filter everything-dev run build` to see the flag listed).

### Step 4: Tests

In the plan's unit test file:

- child tier + `childPin` + `smokeRequested` + `hasDocker: false` → smoke skip
  with the docker reason, image `pinned` (the regression case).
- same but `hasDocker: true` → smoke `boot`.
- root tier + imageRef + no docker → image skip + smoke skip.
- root tier + imageRef + docker → image `build` + smoke `boot`.

**Verify**: `pnpm --filter everything-dev test` → all pass.

### Step 5: Full gates

**Verify**: `pnpm run typecheck && pnpm run lint` → both exit 0.

## Test plan

Covered in Step 4. The child-pin/no-docker case is the exact scenario from the
finding and must never regress to `boot`.

## STOP conditions

- If `resolveDeployPlan`'s image branch turns out to read `hasDocker` for child
  tiers (contradicting `legs.ts:159-160`), STOP and report — the unconditional
  probe would change image-leg behavior.
- If CI's `deploy.yml` smoke leg relies on a *failure* (not skip) on docker-less
  runners, STOP and report before changing CI expectations. (As of planning it
  does not — GitHub runners have docker.)

## Maintenance note

An agent fleet eventually wants a remote smoke (boot the pinned image on the
platform's own hosting substrate instead of local docker); that is a direction
item, not this plan. Reviewers should reject any change that turns the skip
into a silent pass — the reason string must stay loud in deploy output.
