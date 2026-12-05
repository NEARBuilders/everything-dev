# Plan 099: Template born-green — children start as themselves, and the starter is guarded against template drift (#1338, #1339, #1334)

> **Executor instructions**: Follow this plan step by step. Verify each step before
> moving on. STOP conditions at the bottom. Update the `docs/plans/README.md` status
> row when done unless your dispatcher maintains the index.
>
> **Drift check (run first)**: `git diff --stat a3d35ae7..HEAD -- ui/src/components/logo.tsx ui/src/components/layout/ packages/everything-dev/src/ui/host-surface.tsx plugins/_template/package.json packages/everything-dev/src/services/scaffold/init.ts packages/everything-dev/tests/integration/init.matrix.test.ts`
> On mismatch with the excerpts below, STOP.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW (branding items carry a product decision — see Step 2 STOP)
- **Depends on**: none (093 makes the born-green gate's types-gen idempotence assertion meaningful — soft ordering)
- **Category**: dx / bug
- **Planned at**: commit `a3d35ae7`, 2026-12-04
- **Issues**: https://github.com/everything-project/everything-dev/issues/1338, https://github.com/everything-project/everything-dev/issues/1339, https://github.com/everything-project/everything-dev/issues/1334

## Why this matters

Every spawned child currently advertises the parent: the header says "everything.dev"
(the Logo component's default), the footer links nearbuilders.org. The plugin
template's dependencies only resolve inside the framework home (`workspace:^`), so
copy-and-rename — the template's own invitation — breaks installs elsewhere. And
framework UI surfaces Link to routes children may not have (`/customize`), breaking
typechecks inside framework source. A launch-ready starter must be **born-green and
born-itself**: fresh `bos init` → typecheck green, header/footer derive from the
child's own runtime config.

## Current state

- **Template provenance**: `bos init` copies `ui/**` from the parent checkout —
  `ui/src` IS the child template surface, filtered by exclusion globs
  (`packages/everything-dev/src/services/scaffold/init.ts:161-180,220-234,343-363`).
  Changes to shared components affect the parent's own site too; that coupling is
  acknowledged per-item below.
- **Branding**: `ui/src/components/logo.tsx:39-45` — `Logo({ appName = "everything.dev", … })`
  (default at :40); the public header renders `<Logo mark={false} size="lg" />`
  without the prop (`ui/src/components/layout/public-header.tsx:41-48`, :47). Footer:
  `ui/src/components/layout/public-shell.tsx:40-77`; the org anchor is
  `ui/src/components/layout/near-branding.tsx:6-11`
  (`<a href="https://nearbuilders.org" target="_blank" …>`). The child-facing name
  accessor exists: `ui/src/app.ts:118-120` `getAppName()` (falls back to account);
  the repo's documented pattern is `useClientValue(() => getAppName(), "app")`
  (AGENTS.md "App Name in UI").
- **Plugin template deps**: `plugins/_template/package.json:40-41` —
  `"everything-dev": "workspace:^", "every-plugin": "workspace:^"` in devDependencies;
  everything else already uses `catalog:`. `normalizeChildManifest`
  (`services/scaffold/sync.ts:268-292`) rewrites `workspace:` → `catalog:` only for
  framework-owned manifest sync writes; `bos init` copies `plugins/<dir>/**`
  verbatim (init.ts:172-176) — so a copied `_template` keeps `workspace:^`.
- **host-surface typed Links**: `packages/everything-dev/src/ui/host-surface.tsx:210-216`
  and :267-274 — `<Link to="/customize" …>` (typed TanStack Links). `/customize`
  ships in default children (`ui/src/routes/_public/customize.tsx` is in no exclusion
  list — `STARTER_PRODUCT_EXCLUSIONS` covers only `$accountId` routes and
  `_authenticated/_dashboard/things/**`), but children of parents that exclude it
  fail typecheck inside framework source. `pluginPath` is retired; the robust form
  for optional surfaces is a plain anchor.
- **npm exports (fixed on this branch, ship with rc.47)**: `./ui/host-surface`
  (`packages/everything-dev/package.json:275-283`) and `./ui/composition-events`
  (:248-256) plus tsdown entries (`tsdown.config.ts:148,163`); guard
  `assertExportsDistTypesExist` (:97-114) fails the build when an exports `types`
  path has no dist file. Not in released rc.46.
- **Born-green**: the rc.46-released template failed typecheck out of the box
  (`_public/skill.tsx` loaderData typed `never`); current main rewrote that page
  (#1305, untagged at plan time) — verify rather than patch the old file.
- **Existing gates**: `tests/helpers/child-fixture.ts:182-240` (`typegenChild` /
  `typecheckChild`) consumed by `tests/integration/init.matrix.test.ts:403,418`.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| UI suite | `pnpm run test` (ui included) or `pnpm --filter ui test` | all pass |
| Init matrix (integration) | `pnpm --filter everything-dev test -- init.matrix` | all pass |

## Scope

**In scope**:
- `ui/src/components/logo.tsx`, `ui/src/components/layout/public-header.tsx`,
  `ui/src/components/layout/public-shell.tsx`, `ui/src/components/layout/near-branding.tsx`
- `packages/everything-dev/src/ui/host-surface.tsx` (the two Links)
- `plugins/_template/package.json`
- `packages/everything-dev/tests/integration/init.matrix.test.ts` (born-green gate extension)
- New guard test: `packages/everything-dev/tests/unit/template-imports-resolve.test.ts`

**Out of scope**:
- `packages/everything-dev/package.json` exports map and `tsdown.config.ts` (already
  fixed on this branch; ships with rc.47 — do not restyle).
- Authored-config schema additions (a config-driven footer field is a bigger design;
  the Step 2 fix removes the hardcode instead).
- `ui/src/routes/**` route content.

## Git workflow

- Branch: `agent/099-template-born-green`
- Conventional commits per step.

## Steps

### Step 1: The header is the child's name

`ui/src/components/logo.tsx`: change the `appName` default to derive from the
runtime config — the component computes
`const resolved = useClientValue(() => getAppName(), undefined)` and falls back to
the current default only when the config yields nothing (`getAppName()` at
`ui/src/app.ts:118-120` falls back to account, so the empty case is rare). Explicit
props keep overriding. Match the documented pattern (`useClientValue` from `@/hooks`).
`public-header.tsx` needs no change once the default derives.

**Verify**: `pnpm --filter ui test` green; manual: parent header still renders
"everything.dev" (its runtime config title), a fixture child config renders the
child title. Snapshot/update any UI tests asserting the literal default.

### Step 2: The footer stops advertising the parent org

Remove the `near-branding.tsx` anchor from `PublicShellFooter` (`public-shell.tsx`):
the footer keeps its in-app links (`/about`, `/docs`, `/skill`). Product decision
embedded here (the plan's recommendation, already validated by the hand-fix in the
spawned child): org branding is parent product surface, not platform surface — a
child that never asked for it must not render it. If the parent wants the org link
back, it belongs in parent-authored customization, not the shared shell.

**Verify**: grep `nearbuilders.org` in `ui/src/components/` → no matches in shared
layout components; `pnpm --filter ui test` green.

### Step 3: The plugin template is portable

`plugins/_template/package.json:40-41`: `workspace:^` → `catalog:` for
`everything-dev` and `every-plugin` (matching every other dep in the file and the
pattern third-party templates already use). Confirm `pnpm install` still resolves
in-repo (catalog entries exist) and that `normalizeChildManifest`'s rewrite remains a
no-op for these entries.

**Verify**: `pnpm install` exit 0; `pnpm run typecheck` exit 0; grep
`workspace:\^` in `plugins/_template/package.json` → no matches.

### Step 4: host-surface stops Linking to optional routes

`packages/everything-dev/src/ui/host-surface.tsx:210-216` and :267-274: replace the
typed `<Link to="/customize">` with plain `<a href="/customize">` (styling
preserved). Rationale: the framework must not type-depend on routes only some
consumers have; `/customize` is default today but exclusion-configurable. Keep
`data-testid` attributes unchanged (regression specs may target them).

**Verify**: `pnpm run typecheck` exit 0; grep `to="/customize"` in
`packages/everything-dev/src/ui/` → no matches; existing host-surface tests green.

### Step 5: Born-green gate

Extend `tests/integration/init.matrix.test.ts` (using `typegenChild`/`typecheckChild`
fixtures): after a fresh init, assert (a) `typecheckChild` passes (born-green
typecheck), (b) a second `bos types gen` run leaves the tree byte-identical
(idempotence — pins #1336-class write gaps), and (c) the ui build leg (or a
stub-presence assertion per 093's authoring pass) succeeds untouched. Name the
assertion set "born-green" in the test description so failures read as product
regressions, not tooling noise.

**Verify**: `pnpm --filter everything-dev test -- init.matrix` green including the
new assertions; deliberately break a stub locally once to see the gate catch it
(in a scratch checkout, not committed).

### Step 6: The template-imports-resolve guard

New `tests/unit/template-imports-resolve.test.ts`: scan the template surface
(`ui/src/**` + `plugins/_template/src/**`) for imports of `everything-dev/<subpath>`
and `every-plugin/<subpath>`; assert every specifier exists in the corresponding
package.json `exports` map. This is the structural guard against a #1334 repeat
(scaffold importing unshipped modules).

**Verify**: the test passes on current main; temporarily fake an import in a scratch
copy to see it fail (do not commit the fake).

## Test plan

- Steps 1/2: existing ui component tests updated as needed.
- Step 5: init-matrix extension as described.
- Step 6: the new guard test.
- Pattern: `tests/integration/init.matrix.test.ts` for fixture usage;
  `packages/every-plugin/tests/unit/core-ui-stubs.test.ts` for content-set asserts.

## Done criteria

- [ ] Header/footer render the child's own identity (tests/manual recorded in PR body)
- [ ] `plugins/_template/package.json` has no `workspace:^` deps
- [ ] No typed Link from framework UI surfaces to child-optional routes
- [ ] Born-green assertions green in the init matrix
- [ ] Template-imports guard green and catching a planted violation (verified locally)
- [ ] `pnpm run typecheck` / `lint` green; README row updated

## STOP conditions

- Step 2's product decision is contested (the maintainer wants the org link
  config-driven rather than removed) — stop; the alternative (an authored
  `branding`/`links` config surface) is a schema + ADR change outside this plan.
- The Logo default cannot derive synchronously in SSR contexts without hydration
  mismatch warnings — report the hydration behavior; the fallback order (prop →
  client value → static default) may need adjusting, not skipping.
- The init-matrix extension slows the suite beyond its current budget — report the
  timing; the born-green set may need to run in the nightly lane instead of per-PR
  (testing doctrine: full regression where decisions are made).

## Maintenance notes

- Reviewers should scrutinize: shared `ui/src` changes affect the parent's live site
  — the parent's runtime config must keep rendering identical branding (verify
  visually before merge).
- The template-imports guard is the enforceable form of "scaffold imports must be
  shipped exports"; extend it if more template surfaces appear (e.g. auth plugin UI
  templates).
- Deferred: a config-driven footer/branding surface (needs schema + ADR 0057/0058
  composition-policy review), noted here so it is not re-derived.
