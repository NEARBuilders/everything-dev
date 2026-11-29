# 073 — Composed route ID verdict: #684 reproduces at the current router versions

Written 2026-11-29. This is the verdict record for plan 070 ("Regression-test composed
route hooks and settle #684") against issue
[#684](https://github.com/NEARBuilders/everything-dev/issues/684). The regression test
reproduces the reported failure, so no composition change was made and no fix is claimed
here — the architecture verdict is deliberately left to the operator.

## Verdict: B — the regression fails

A child route composed under a mount throws the reported invariant when its component
calls a from-bound hook with the authored (file-based) route ID. The failure is
reproduced with the real `constructTree` composition shim and a real rendered router;
see `packages/everything-dev/tests/ui/composed-route-hooks.test.tsx` on branch
`test/composed-route-hooks-684` (the test is preserved failing, by design of plan 070).

## The exact hook error

```
Error: Invariant failed: Could not find an active match from "/_authenticated/profile/$accountId"
    at useMatch (node_modules/@tanstack/react-router/dist/esm/useMatch.js:42:52)
    at useLoaderData (node_modules/@tanstack/react-router/dist/esm/useLoaderData.js:15:9)
    at ProfilePage (packages/everything-dev/tests/ui/composed-route-hooks.test.tsx:22:16)
```

`useLoaderData({ from: ... })` throws; `useParams({ from: ... })` resolves through the
same `useMatch` path and would throw identically.

## Active match route IDs

`router.state.matches.map((match) => match.routeId)` at the moment of failure:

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
  `routeConfig` modules produce.
- The test renders `RouterProvider` with `createRouter` +
  `createMemoryHistory({ initialEntries: ["/profile/user-1"] })` under React 19 `act`
  (jsdom). The router actually loads: the mount guard runs, the profile loader runs, and
  the active match chain above is the loaded match state.

## What was deliberately not done

Per plan 070's Verdict B contract: `constructTree`, routeConfig generation, generated
types, the router catalog, and all composition code are unchanged. No nearest-match hook
rewriting, route-ID aliasing, or generated-hook patching was attempted. The failing test
is preserved on the branch as the current-version guard for #684.

## Reproduction

```sh
cd packages/everything-dev
../../node_modules/.bin/vitest run tests/ui/composed-route-hooks.test.tsx
```

Expected: 1 failing test with the invariant above and the active match IDs logged as
`composed-route-hooks active match ids: [...]`.
