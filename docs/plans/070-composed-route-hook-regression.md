# Plan 070: Regression-test composed route hooks and settle #684

> **Executor instructions**: This plan first establishes the truth for #684. Write the regression test before changing any composition code. If the regression passes, record that verdict and do not “fix” healthy behavior. If it fails, stop and report rather than inventing a workaround such as nearest-match hook rewriting.
>
> **Drift check (run first)**: `git diff --stat 833afb3d..HEAD -- packages/every-plugin/src/ui/manifest/construct.ts packages/everything-dev/src/ui/compose.ts packages/everything-dev/tests/ui packages/everything-dev/package.json pnpm-workspace.yaml`
> Compare changed files with the excerpts below before proceeding.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW for the test; HIGH if the composition fix is attempted without a failing test
- **Depends on**: none; should precede HostSurface/capability route work
- **Category**: tests
- **Planned at**: commit `833afb3d`, 2026-11-29
- **Issue**: https://github.com/NEARBuilders/everything-dev/issues/684

## Why this matters

Issue #684 reports that composed routes are re-keyed under `__mount_*`, so child route components using `Route.useLoaderData()` or `useParams({ from: "/_authenticated/..." })` throw “Could not find an active match”. A blind fix could destabilize composition, hydration parity, generated types, and route precedence. The platform first needs a reproducible regression at the current TanStack/catalog versions. Production evidence is mixed: `/docs` and a dynamic public account page currently render successfully even though active match IDs still include mount segments.

## Current state

- `packages/every-plugin/src/ui/manifest/construct.ts:230-238` constructs mount routes with `id: "__mount_${mountId}"`.
- The same file creates ordinary child routes at `construct.ts:375-381` with `path`, `getParentRoute`, authored options, and component; it does **not** pass an `id`.
- Existing composition tests at `packages/everything-dev/tests/ui/manifest-construct.test.ts:272-291` assert the root child ID is `__mount_public` and mount children are ordered by path.
- `packages/everything-dev/tests/ui/manifest-construct.test.ts` already imports `createRouter` and builds real routers, but does not render a component that invokes a from-bound route hook.
- `packages/everything-dev/tests/ui/use-scroll-to-hash.test.tsx:1-41` is the local pattern for jsdom + React `createRoot` + `act`.
- Current catalog: `@tanstack/react-router` `1.170.46` and `@tanstack/router-core` `1.171.39` (`pnpm-workspace.yaml:54-59`).
- `packages/everything-dev/package.json` has jsdom and React DOM but no `@testing-library/react`; do not add a dependency.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Targeted new test | `pnpm --filter everything-dev test -- tests/ui/composed-route-hooks.test.tsx` | passes after the plan reaches its intended verdict |
| UI package tests | `pnpm --filter everything-dev test` | all pass |
| Framework tests | `pnpm run test:framework` | all pass |
| Typecheck | `pnpm run typecheck` | exits 0 |
| Lint | `pnpm run lint` | exits 0 |

## Scope

**In scope**:

- Create `packages/everything-dev/tests/ui/composed-route-hooks.test.tsx`.
- Optionally create a small test helper in the same file.
- If the issue reproduces, create a separate verdict document under `docs/plans/` and stop; do **not** change `constructTree`.
- Update Plan 070's status row in `docs/plans/README.md`.

**Out of scope**:

- Changing `constructTree`, routeConfig generation, the router package/catalog, runtime map generation, or generated types.
- Introducing nearest-match hook rewriting, codemods, or a route-ID alias hack.
- Changing `HostSurface`, mounts, navigation, or docs.
- Closing #684 from this plan; the operator should review the verdict first.

## Git workflow

- Branch: `test/composed-route-hooks-684`
- Commit style: `test(compose): reproduce composed route hook matching`
- Do not push unless the operator instructed it.

## Steps

### Step 1: Create the regression harness

Create `packages/everything-dev/tests/ui/composed-route-hooks.test.tsx` with:

```tsx
// @vitest-environment jsdom
```

Imports:

- `act` from `react`
- `createRoot`, `type Root` from `react-dom/client`
- `describe`, `expect`, `it`, `vi` from `vitest`
- `createMemoryHistory`, `createRouter`, `Outlet`, `RouterProvider`, `useLoaderData`, `useParams` from `@tanstack/react-router`
- `constructTree` from `../../src/ui/compose`
- `SUPPORTED_MANIFEST_VERSION` from `../../src/ui/manifest/index`

Create a component that reproduces a generated child route's from-bound hook closure:

```tsx
const PROFILE_ROUTE_ID = "/_authenticated/profile/$accountId";

interface ProfileData {
  accountId: string;
}

function ProfilePage() {
  const data = useLoaderData({ from: PROFILE_ROUTE_ID }) as ProfileData;
  const params = useParams({ from: PROFILE_ROUTE_ID }) as { accountId: string };

  return (
    <div data-testid="profile" data-loader-account={data.accountId} data-param-account={params.accountId}>
      {data.accountId}
    </div>
  );
}
```

This mirrors `Route.useLoaderData()` and `Route.useParams()`: generated route methods pass their own route file ID as `from`.

### Step 2: Construct a real composed tree

Define two route records:

```ts
const routes = [
  { id: "_authenticated", type: "layout", mount: "authenticated" },
  {
    id: "_authenticated/profile/$accountId",
    type: "route",
    path: "/profile/$accountId",
    parentId: "_authenticated",
  },
] as const;
```

Build `routeConfigLoaders` for both IDs. The mount loader returns `{}`. The profile route options return:

```ts
{
  loader: ({ params }: { params: { accountId: string } }) =>
    Promise.resolve({ accountId: params.accountId }),
  component: ProfilePage,
}
```

Call the real composition shim:

```ts
const tree = await constructTree({
  name: "hook-regression",
  plugins: [{ key: "ui", mfName: "ui" }],
  resolve: async () => ({
    key: "ui",
    manifest: { name: "ui", manifestVersion: SUPPORTED_MANIFEST_VERSION, routes },
    routeConfig,
  }),
  guards: { authenticated: async () => undefined },
});
```

Create a memory-history router:

```ts
const router = createRouter({
  routeTree: tree.rootRoute as never,
  history: createMemoryHistory({ initialEntries: ["/profile/user-1"] }),
});
```

Render with React 19:

```tsx
await act(async () => {
  root.render(<RouterProvider router={router as never} />);
});
```

Create the DOM container and root in `beforeEach`; unmount in `afterEach` with `await act(async () => root.unmount())`. Set `vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)`.

### Step 3: Assert the exact reported behaviors

Use `vi.waitFor` to avoid timing assumptions:

```ts
await vi.waitFor(() => {
  const node = document.querySelector('[data-testid="profile"]');
  expect(node).not.toBeNull();
  expect(node?.getAttribute("data-loader-account")).toBe("user-1");
  expect(node?.getAttribute("data-param-account")).toBe("user-1");
});
```

Add one additional assertion that records the actual match IDs without deciding the outcome:

```ts
const matchIds = router.state.matches.map((match) => match.routeId);
expect(matchIds).toEqual(expect.arrayContaining([expect.stringContaining("__mount_")]));
```

This makes the composed-ID behavior visible in failures without asserting that file IDs and match IDs must match.

**Verify**:

```sh
pnpm --filter everything-dev test -- tests/ui/composed-route-hooks.test.tsx
```

### Step 4: Record the verdict

Choose exactly one path.

#### Verdict A — regression passes

No production change is warranted at the current versions.

1. Keep the regression test.
2. Run the full suites in “Commands you will need”.
3. Update this plan's status to `DONE` in `docs/plans/README.md`.
4. Do not edit `constructTree`.
5. Report to the operator that #684 should be closed or updated with the passing evidence after human review.

#### Verdict B — regression fails

Stop implementation. Preserve the failing test on the branch. Create `docs/plans/074-composed-route-id-verdict.md` containing:

- The exact hook error.
- The active `router.state.matches` route IDs.
- The expected source route ID.
- The TanStack/router-core versions.
- Evidence that the test used the real `constructTree` shim and real router rendering.

Do **not** modify `constructTree`, routeConfig generation, or generated types. Report back for an architecture verdict.

### Step 5: Guard against accidental workaround

Search the diff:

```sh
git diff --check
git diff -- packages/every-plugin/src packages/everything-dev/src
```

Expected for Verdict A or B: no source changes. If any source change appears, remove it and rerun the test.

## Test plan

- New test: composed authenticated dynamic route renders from-bound `useLoaderData` and `useParams`.
- New assertion: active match chain contains the composed mount segment.
- Existing suites must not change behavior.

Run in order:

```sh
pnpm --filter everything-dev test -- tests/ui/composed-route-hooks.test.tsx
pnpm --filter everything-dev test
pnpm run test:framework
pnpm run typecheck
pnpm run lint
```

## Done criteria

- [ ] `packages/everything-dev/tests/ui/composed-route-hooks.test.tsx` exists.
- [ ] It tests real `constructTree` output with a real rendered router.
- [ ] It exercises both from-bound `useLoaderData` and from-bound `useParams`.
- [ ] Verdict A or B is recorded explicitly.
- [ ] Verdict A leaves source unchanged; Verdict B creates `docs/plans/074-composed-route-id-verdict.md` and leaves source unchanged.
- [ ] Targeted UI tests, UI package tests, framework tests, typecheck, and lint pass.
- [ ] `docs/plans/README.md` reflects the plan status.

## STOP conditions

- The regression passes but the operator expects a forced code change.
- The regression fails and a “fix” appears to require private router internals, rewriting generated hooks, or route-ID aliases.
- The test cannot render without adding a new dependency.
- Current catalog versions differ materially from `1.170.46` / `1.171.39` and the premise needs revalidation.
- Source files under `packages/every-plugin/src` or `packages/everything-dev/src` appear modified.

## Maintenance notes

- Keep this test when composed route IDs change; it is the current-version guard for #684.
- If a future route-id fix is designed, extend this test rather than writing a second reproduction.
- Do not replace from-bound route hooks with nearest-match hooks in product code to make this test pass.
