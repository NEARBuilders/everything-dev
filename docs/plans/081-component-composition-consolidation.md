# Plan 081: Component composition consolidation — barrel → typed facade → plugin migrations

> **Executor instructions**: This plan executes the code-reduction path ADR 0059 §4
> sanctions and the plugin-UI composition audit (2026-12-02) quantified. The
> source-owned-copies default stays the rule — nothing here makes sharing mandatory;
> it makes the sanctioned opt-in actually usable and then uses it for the four
> shipping plugin UIs. Read [ADR 0059](../adr/0059-host-surface-and-federated-capabilities.md)
> §4, the [ADR 0010](../adr/0010-composition-contracts-kit-and-precedence.md) amendments,
> and the book's 04-composition chapter first; do not re-litigate the
> share-vs-copy policy.

## Status

- **Priority**: P2
- **Effort**: L (five phases; 1–2 unlock, 3–5 migrate)
- **Risk**: MED (phase 2 touches the type-gen + build surfaces) / LOW (phases 1, 3–5 are export and import changes)
- **Depends on**: nothing external — phases 3–5 depend on phases 1–2 internally
- **Category**: ui / architecture
- **Planned at**: 2026-12-02 (commit `5f8548ae`)
- **Issues**: [#1248](https://github.com/everything-project/everything-dev/issues/1248) (barrel), [#1249](https://github.com/everything-project/everything-dev/issues/1249) (facade)

## Why this matters

No plugin UI imports a single component from the core surface. Of 40 component files
sharing a name with a core file, 29 are byte-identical and 11 differ only by import
path (`cn`, `useClientValue`). Page headers, containers, section headers, empty
states, confirm dialogs and `local-date` exist in three copies; `plugins/auth/ui`
alone carries ~33 duplicated core files (23 primitives + layout + shared utilities)
— the repo's second design system, named verbatim in ADR 0010's context. The
mechanism to fix this already exists and is tested — the `./components` federated
expose (`packages/every-plugin/src/build/ui/factory.ts`) and the productized
`remoteModule`/`remoteComponent` helpers (`everything-dev/ui/remote`, #1095) — but
has **zero production consumers**, because the barrel cannot serve the primitives
plugins most often copy (14 of 29 are unexported) and ADR 0059's typed-facade half
(`ui.gen.ts` + `@/ui`) was never built. This plan closes both halves, then spends
them.

## Phase 1 — complete the `./components` export barrel (#1248)

1. Export the missing primitives from `ui/src/components/index.ts`: `spinner`,
   `table`, `select`, `dropdown-menu`, `tooltip`, `checkbox`, `separator`, `item`,
   `input-group`, `sheet`, `sidebar`, `sonner`, `toggle`, `toggle-group` — or record
   a per-exclusion rationale (e.g. `sidebar` may be core-chrome-only).
2. Extend `packages/everything-dev/tests/unit/ui-remote.test.ts` to cover the new
   exports through `remoteModule("ui", "./components")`.

**Gates**: `pnpm run typecheck`; `pnpm run test:framework`; `bos mf check` green;
`pnpm run build ui` through the train. Behavior-neutral — nothing consumes the new
exports yet.

## Phase 2 — the generated typed facade `@/ui` (#1249)

ADR 0059 §4's authoring surface, unbuilt:

1. `bos types gen` emits `src/ui.gen.ts` beside the other generated stubs: a typed
   re-export surface over the `./components` expose, driven by the compose payload's
   core-ui entry (`host/src/services/ui-compose.ts`).
2. Plugin `tsconfig.json` templates (and the scaffolding that writes them) map
   `"@/ui": ["./src/ui.gen.ts"]`.
3. A canary consumer proves the path end to end: one core-duplicated component in one
   plugin UI flips to `@/ui` (candidate: `plugins/ai/ui`'s `button`, the smallest
   surface), with the route otherwise untouched — ADR 0059 §4's own example.

**SSR constraint (from spike verdict 077, item 2)**: SSR for remote components is
recorded future work. Until it lands, components consumed by SSR-rendered plugin
routes either stay local or the facade's node-side resolution is verified in the
same phase — the flip of an SSR-rendered route to a remote component without that
verification is out of scope. Verify with `scripts/verify-ssr.mjs`-shaped runs and
the SSR regression legs.

**Gates**: `pnpm run typecheck` (regenerates types first); `pnpm run lint:effect`;
`pnpm run test:framework`; `pnpm --filter host test` (types-gen touches the host);
the build train for `packages/everything-dev` + `packages/every-plugin`; browser
spec for the canary route.

## Phase 3 — migrate `plugins/auth/ui` off the second design system

The biggest single win: 29 byte-identical copies of core files (23 primitives, 4
layout files, shared utilities).

1. Flip the primitive + layout + shared-utility imports (`page-container`,
   `page-header`, `section-header`, `empty-state`, `confirm-dialog`, `local-date`,
   `info-popover`, `info-row`, `useClientValue`, `cn`) to the shared surface.
2. Keep domain components local: `org/*`, settings sections, `add-email-dialog` —
   domain shape stays source-owned per ADR 0059.
3. Delete the local copies only when no route imports them; visual parity per route
   (browser specs use `data-testid`, so chrome text changes are safe).

**Gates**: `pnpm run typecheck`; the auth plugin's browser specs; `bos mf check`;
SSR document run for an auth-rendered route (phase 2's constraint applies to
`_public/login`).

## Phase 4 — migrate `plugins/deployments/ui` + normalize the divergence points

1. The 12 local copies (6 primitives + the `components/app/*` layout quartet) →
   shared surface; the one-route plugin is the cheapest full validation of phase 3's
   pattern.
2. Normalize the 11 near-identical copies to deletable: plugin libs import `cn` from
   the package (as core does, `ui/src/lib/utils.ts`) and share `useClientValue`
   instead of triplicating it.

**Gates**: as phase 3, scoped to deployments.

## Phase 5 — docs + ai: layout primitives and the Markdown renderer

1. `plugins/docs/ui` and `plugins/ai/ui` adopt `PageContainer`/`PageHeader` (today
   they hand-roll `mx-auto` containers — `plugins/ai/ui/src/routes/_authenticated/chat.tsx`,
   `plugins/docs/ui/src/routes/_public/docs.tsx`).
2. Consolidate the Markdown renderer: `plugins/docs/ui/src/components/docs/markdown-renderer.tsx`
   (267 lines) vs core `ui/src/components/markdown.tsx` (215 lines), same dependency
   stack. The docs variant's real delta is link resolution — move it to a prop or
   context on the core `Markdown` (already barrel-exported) and delete the parallel
   implementation.
3. Their local primitives (docs 6, ai 4) flip to the shared surface; local copies
   deleted.

**Gates**: as phase 3, scoped to docs + ai; docs reader routes keep their browser
spec coverage.

## Out of scope

- Making component sharing mandatory, or policing copies (ADR 0059 keeps
  source-ownership the default; `bos mf check` gates capabilities, not copies).
- Plugin→plugin component sharing (plugin component barrels are not exposed —
  `packages/every-plugin/src/build/ui/generated-config.ts` exposes only
  `./routeConfig`); revisit only if a concrete consumer appears.
- SSR for remote components generally (verdict 077 item 2) — phase 2 carries only
  the verification needed for the routes this plan actually flips.
