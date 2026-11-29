# Plan 075: Align composed route IDs with authored file route IDs

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving on. Touch only the files listed as in scope. If any STOP condition occurs, stop immediately and report. Do not improvise with hook rewriting, private router patches, or route aliases.
>
> **Drift check (run first)**: `git diff --stat 833afb3d..HEAD -- packages/every-plugin/src/ui/manifest/construct.ts packages/everything-dev/tests/ui/manifest-construct.test.ts packages/everything-dev/tests/ui/composed-route-hooks.test.tsx host/tests/integration/ui-compose-auth-tree.test.ts docs/plans/074-composed-route-id-verdict.md`
> Compare changed files with the excerpts below before proceeding.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: MED
- **Depends on**: [070](./070-composed-route-hook-regression.md) Verdict B and [074](./074-composed-route-id-verdict.md)
- **Category**: bug
- **Planned at**: commit `833afb3d`, 2026-11-29
- **Issue**: https://github.com/NEARBuilders/everything-dev/issues/684

## Why this matters

Composed child routes are assigned mount-prefixed IDs such as
`/__mount_authenticated/profile/$accountId`, while generated route components retain
their authored file IDs such as `/_authenticated/profile/$accountId`. From-bound hooks
perform exact route-ID lookup, so ordinary TanStack route code throws:

```txt
Invariant failed: Could not find an active match from "/_authenticated/profile/$accountId"
```

The fix is to make the composed mount route’s custom ID match the authored mount file ID
segment. TanStack computes child IDs from the parent custom ID, so this aligns the whole
composed subtree with file-route expectations without changing route paths or hooks.

## Current state

### Verdict evidence

Plan 070/074 reproduced the issue using the real composition shim and rendered router.

- Active match IDs:
  ```txt
  ["__root__", "/__mount_authenticated", "/__mount_authenticated/profile/$accountId"]
  ```
- Expected authored route ID:
  ```txt
  /_authenticated/profile/$accountId
  ```
- Router versions: `@tanstack/react-router` `1.170.46`,
  `@tanstack/router-core` `1.171.39`.
- Full evidence: [074](./074-composed-route-id-verdict.md).

### Composition code

`packages/every-plugin/src/ui/manifest/construct.ts:230-238` creates mount routes:

```ts
const route = createRoute({
  id: `__mount_${mountId}`,
  getParentRoute: () => rootRoute,
  ...
});
```

TanStack route ID construction is:

```ts
const customId = options?.id || path;
const id = isRoot
  ? rootRouteId
  : cleanPath((this.parentRoute.id === "__root__" ? "" : this.parentRoute.id) + "/" + (customId ?? ""));
```

Therefore a mount custom ID of `_authenticated` produces mount ID `/_authenticated`.
A child path `profile/$accountId` then produces the authored child ID
`/_authenticated/profile/$accountId`.

### Existing tests

- `packages/everything-dev/tests/ui/manifest-construct.test.ts:285` expects
  `["__mount_public"]`.
- `host/tests/integration/ui-compose-auth-tree.test.ts:88-96` expects
  `__mount_authenticated` and `__mount_public`.
- Plan 070’s regression at
  `packages/everything-dev/tests/ui/composed-route-hooks.test.tsx` currently asserts
  only that match IDs contain `__mount_`; it intentionally fails on the from-bound hooks.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install dependencies | `pnpm install --ignore-scripts --no-frozen-lockfile` then `git restore pnpm-lock.yaml` | dependencies present; lockfile not committed |
| Targeted regression | from `packages/everything-dev`: `../../node_modules/.bin/vitest run tests/ui/composed-route-hooks.test.tsx` | 2 tests pass |
| Composition tests | from `packages/everything-dev`: `../../node_modules/.bin/vitest run tests/ui/manifest-construct.test.tsx tests/ui/mount-guards.test.tsx` | pass |
| Host integration | `pnpm --filter host test` | passes |
| Framework tests | `pnpm run test:framework` | passes |
| Typecheck | `pnpm run typecheck` | exits 0 |
| Lint | `pnpm run lint` | exits 0 |
| Build train | `pnpm run build ui` | exits 0 |

If frozen install fails on the known catalog/lockfile mismatch, use the install command
above, then restore `pnpm-lock.yaml` before committing. `node_modules` is untracked and
disposable.

## Scope

**In scope**:

- Change the composed mount route custom ID.
- Update mount-ID assertions.
- Bring the Plan 070 regression into this branch and update it to assert success and
  authored IDs.
- Update ADR 0008/related docs only if they explicitly name `__mount_*` IDs; do not
  rewrite decision history.
- Update `docs/plans/README.md` only if instructed by your operator; otherwise skip.

**Out of scope**:

- Route paths, mount registry vocabulary, guards, precedence, or nav behavior.
- Hook rewriting, nearest-match fallbacks, `routesById` aliases, router patches.
- Generated type generation beyond what the existing tests/build require.
- Public API redesign.
- Marketplace/dashboard work.

## Git workflow

- Start from the latest default branch (`833afb3d` or its current successor).
- Branch: `fix/composed-route-ids`
- Cherry-pick the Plan 070 test/verdict commits if available:
  ```sh
  git cherry-pick 4a5fe3f3 7b084e40
  ```
  If the objects are unavailable, recreate the two regression tests from Plan 070 and
  the verdict content from [074](./074-composed-route-id-verdict.md). The verdict doc
  must note that this plan changes the composed IDs and turns the failing reproduction
  green.
- Commit style: `fix(compose): align mount route ids with authored route files`
- Do not push unless the operator instructed it.

## Steps

### Step 1: Add the failing regression from Plan 070

Cherry-pick or recreate the two tests:

1. `/_authenticated/profile/$accountId` + from-bound `useLoaderData`.
2. `/_authenticated/profile/$accountId` + from-bound `useParams`.

They must use the real `constructTree` shim, a real rendered `RouterProvider`, and
separate components so each hook has direct evidence.

**Verify**:

```sh
cd packages/everything-dev
../../node_modules/.bin/vitest run tests/ui/composed-route-hooks.test.tsx
```

Expected before the fix: both tests fail with the invariant.

### Step 2: Align the mount custom ID

In `packages/every-plugin/src/ui/manifest/construct.ts`, change the mount creation from:

```ts
id: `__mount_${mountId}`,
```

to:

```ts
id: `_${mountId}`,
```

Do not change route paths, guards, or mount registry IDs.

**Verify**:

```sh
pnpm --filter every-plugin test -- ui/manifest
```

If the pnpm `--` forwarding issue occurs, run the equivalent Vitest binary directly:

```sh
cd packages/every-plugin
../../node_modules/.bin/vitest run tests/unit/manifest-construct.test.ts tests/unit/construct-precedence.test.ts
```

### Step 3: Update existing mount-ID assertions

Update explicit assertions:

- `packages/everything-dev/tests/ui/manifest-construct.test.ts`: `__mount_public` →
  `/_public`.
- `host/tests/integration/ui-compose-auth-tree.test.ts`: `__mount_authenticated` →
  `/_authenticated`, `__mount_public` → `/_public`, and the child lookup similarly.
- Any other exact assertion found by running the suites. Do not replace semantic checks
  with broad `toContain` assertions.

**Verify**:

```sh
pnpm --filter everything-dev test
pnpm --filter host test
```

### Step 4: Strengthen the Plan 070 regression

Update both regression tests to assert the authored route-ID chain:

```ts
expect(router.state.matches.map((match) => match.routeId)).toEqual([
  "__root__",
  "/_authenticated",
  "/_authenticated/profile/$accountId",
]);
```

Remove the temporary catch/log behavior if it is no longer needed. Keep the assertions
that the rendered node carries loader and param data.

**Verify**:

```sh
cd packages/everything-dev
../../node_modules/.bin/vitest run tests/ui/composed-route-hooks.test.tsx
```

Expected: both tests pass.

### Step 5: Run the full verification matrix

Run:

```sh
pnpm run test:framework
pnpm run typecheck
pnpm run lint
pnpm run build ui
git diff --check
```

Also run host integration specifically:

```sh
pnpm --filter host test
```

If `pnpm --filter <workspace> test -- <path>` forwards `--` incorrectly on the installed
pnpm version, invoke the workspace Vitest binary directly; record that as a command
deviation, not a code change.

### Step 6: Check generated/runtime inventories

Run:

```sh
pnpm run typecheck
```

Then inspect any tracked/generated files that changed unexpectedly. Generated files are
normally gitignored. If a committed generated artifact changes solely because of mount
IDs, include it and explain it in NOTES. If runtime-map generation emits mount IDs,
update its fixtures/tests only where they assert the old mounted IDs.

**Verify**: no unrelated generated artifacts or lockfile changes are committed.

### Step 7: Update docs only where the old ID is contractual

Search:

```sh
grep -R "__mount_" docs packages host --exclude-dir=node_modules
```

Update only exact composed-ID assertions/examples. Keep historical ADR amendments intact.
If ADR 0008 explicitly specifies `__mount_*` as public contract, add a dated amendment
stating that mount route IDs now use the authored `_<mount>` custom-ID segment to preserve
authored child route IDs; cite #684 and this plan. If only tests use it, no ADR amendment
is needed.

**Verify**: remaining `__mount_` references are historical or intentionally unchanged.

## Test plan

- The two Plan 070 from-bound hook regressions must pass.
- Existing mount construction tests assert `/_public`.
- Host integrated auth-tree composition asserts `/_public` and `/_authenticated`.
- Full framework suites pass.
- Host integration passes.
- Typecheck and lint pass.
- UI build passes.
- Optional real dev-stack check: visit a docs page using `Route.useLoaderData()` and a
  dynamic child route, then confirm no console invariant and successful hydration.

## Done criteria

- [ ] `construct.ts` uses `id: \`_${mountId}\``.
- [ ] From-bound `useLoaderData` and `useParams` regressions pass.
- [ ] Active match IDs equal the authored chain shown above.
- [ ] Existing mount-ID assertions are updated.
- [ ] No hook rewriting, router patch, route alias, or nearest-match workaround exists.
- [ ] Framework, host, typecheck, lint, UI build, and diff checks pass.
- [ ] No lockfile change is committed.
- [ ] The Plan 070 verdict branch’s failing tests are superseded by this passing guard.

## STOP conditions

- Changing the mount ID breaks route precedence, path matching, or hydration in a way
  not addressable by test assertions.
- The child authored ID still differs from the active match ID after the mount ID change.
- Generated route IDs require changes to TanStack internals or private router state.
- The fix requires changing the mount registry vocabulary or route paths.
- Committed generated artifacts change broadly beyond mount-ID assertions.
- CI reveals a public contract that requires route-ID aliases rather than this alignment.

## Maintenance notes

- Authored mount file IDs are now the composed mount custom IDs. Any change to TanStack
  route-ID construction must extend the Plan 070 regression.
- Do not introduce another mount namespace; that recreates #684.
- Runtime maps or docs that expose route IDs should use the aligned IDs going forward.
- If another consumer depends on `__mount_*`, migrate it explicitly rather than
  retaining a second ID scheme.
