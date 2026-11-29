# 074 — Composed route ID verdict: #684 reproduces at the current router versions

Written 2026-11-29. This is the verdict record for plan 070 ("Regression-test composed
route hooks and settle #684") against issue
[#684](https://github.com/NEARBuilders/everything-dev/issues/684). The regression tests
reproduce the reported failure, so no composition change was made and no fix is claimed
here — the architecture verdict is deliberately left to the operator.

## Verdict: B — the regression fails

A child route composed under a mount throws the reported invariant when its component
calls a from-bound hook with the authored (file-based) route ID. The failure is
reproduced with the real `constructTree` composition shim and a real rendered router;
see `packages/everything-dev/tests/ui/composed-route-hooks.test.tsx` on branch
`test/composed-route-hooks-684` (the tests are preserved failing, by design of plan 070).
Each from-bound hook has its own failing test — one component calling only
`useLoaderData({ from: ... })`, one calling only `useParams({ from: ... })` — so the
stack below is direct evidence for each hook, not inference from a shared component.

## The exact hook errors

`useLoaderData({ from: ... })` throws:

```
Error: Invariant failed: Could not find an active match from "/_authenticated/profile/$accountId"
    at useMatch (node_modules/@tanstack/react-router/dist/esm/useMatch.js:42:52)
    at useLoaderData (node_modules/@tanstack/react-router/dist/esm/useLoaderData.js:15:9)
    at LoaderDataPage (packages/everything-dev/tests/ui/composed-route-hooks.test.tsx:22:16)
```

`useParams({ from: ... })` throws the same invariant through the same `useMatch` path:

```
Error: Invariant failed: Could not find an active match from "/_authenticated/profile/$accountId"
    at useMatch (node_modules/@tanstack/react-router/dist/esm/useMatch.js:42:52)
    at useParams (node_modules/@tanstack/react-router/dist/esm/useParams.js:16:9)
    at ParamsPage (packages/everything-dev/tests/ui/composed-route-hooks.test.tsx:32:18)
```

## Active match route IDs

`router.state.matches.map((match) => match.routeId)` at the moment of failure — identical
for both hooks, logged by each test's failing path as
`composed-route-hooks useLoaderData active match ids` /
`composed-route-hooks useParams active match ids`:

```
["__root__", "/__mount_authenticated", "/__mount_authenticated/profile/$accountId"]
```

## Expected source route ID

The component requests the authored file-based ID:

```
/_authenticated/profile/$accountId
```

The composed tree assigns the child the mount-keyed ID
`/__mount_authenticated/profile/$accountId` instead: `construct.ts` builds mount routes
with `id: "__mount_${mountId}"` and ordinary children with only `path`, so the child's
computed route ID is prefixed by the mount's custom ID
(`parent.id + "/" + customId` in `@tanstack/router-core`'s route init). `useMatch` then
does an exact, keyed store lookup (`router.stores.getMatchStore(routeId)`) with no fuzzy
fallback — no active match carries the requested ID, and the hook throws.

## Versions

- `@tanstack/react-router`: `1.170.46`
- `@tanstack/router-core`: `1.171.39`

Both match the versions pinned in `pnpm-workspace.yaml`'s catalog at the plan's base
commit `833afb3d`.

## Evidence the test exercised the real composition path

- The test imports `constructTree` from `packages/everything-dev/src/ui/compose` — the
  framework's composition shim (which wraps `every-plugin/ui/manifest`'s
  `constructEngineTree` and wires the real auth guards; the test overrides only the
  `authenticated` guard with a stub so no session is required).
- The manifest and route config are the real authoring shapes: a root-level
  `_authenticated` layout declaring the `authenticated` mount, and a child
  `_authenticated/profile/$accountId` with `parentId` and a `routeConfigLoaders` entry
  returning `{ loader, component }` — the same bundle shape the generated
  `routeConfig` modules produce. A shared `renderComposedProfile` helper builds this
  composed tree, creates the memory-history router, and renders `RouterProvider` under
  React 19 `act` (jsdom) for both tests; each test passes its own component
  (`LoaderDataPage` or `ParamsPage`) so the hooks are exercised independently.
- The router actually loads: the mount guard runs, the profile loader runs, and
  the active match chain above is the loaded match state.

## What was deliberately not done

Per plan 070's Verdict B contract: `constructTree`, routeConfig generation, generated
types, the router catalog, and all composition code are unchanged. No nearest-match hook
rewriting, route-ID aliasing, or generated-hook patching was attempted. The failing tests
are preserved on the branch as the current-version guard for #684.

## Reproduction

```sh
cd packages/everything-dev
../../node_modules/.bin/vitest run tests/ui/composed-route-hooks.test.tsx
```

Expected: 2 failing tests with the invariants above — one failing on the
`useLoaderData` stack, one on the `useParams` stack — and each failing path logging the
active match IDs as `composed-route-hooks <hook> active match ids: [...]`.

## Resolution (2026-11-29, plan 075)

This fix was applied on branch `fix/composed-route-ids`: `construct.ts` now builds mount
routes with the authored custom-ID segment, `id: "_${mountId}"` where it was
`id: "__mount_${mountId}"`, so TanStack computes the composed subtree's IDs from the
authored mount file IDs — the active match chain is now
`["__root__", "/_authenticated", "/_authenticated/profile/$accountId"]`, matching the
authored ID the hooks request. The reproduction above now passes: both from-bound hook
tests assert the authored match chain and the rendered loader/param data. The evidence
above is preserved as the historical record of the bug at router
1.170.46 / router-core 1.171.39.
