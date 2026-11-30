# Plan 072: Root capability/component export and generated facade spike

> **Executor instructions**: This is a disposable MF spike on a dedicated branch. Use the existing core `ui` `./components` expose; do **not** create `everything-dev/ui/kit`. The goal is to prove that a plugin can consume the active core UI provider with good ergonomics and that a provider replacement changes the implementation without consumer rewrites. Do not merge temporary preview routes into production.
>
> **Drift check (run first)**: `git diff --stat cd7c1a1e..HEAD -- packages/every-plugin/src/build/ui/factory.ts ui/src/components/index.ts packages/everything-dev/src/ui packages/everything-dev/package.json plugins/docs/ui pnpm-workspace.yaml`
> Compare changed files with the excerpts below before proceeding.

## Status

- **Priority**: P1
- **Effort**: L
- **Risk**: MED
- **Depends on**: [069](./069-promote-adr-0059-host-surface-and-capabilities.md) ADR promotion; should run after or beside [071](./071-host-surface-document-flow-runtime-control-spike.md)
- **Category**: spike
- **Planned at**: commit `cd7c1a1e`, 2026-11-29

## Why this matters

ADR 0059 keeps generic components source-owned but allows one coarse, optional root export, `ui/components`, for plugins that prioritize less code. The core UI already exposes a component barrel, but no consumer uses it through the composed runtime. The platform must prove facade ergonomics, SSR/CSR parity, theme inheritance, module-request behavior, and provider replacement before productizing generated types.

## Current state

- `packages/every-plugin/src/build/ui/factory.ts:58-61` already exposes the core web barrel:
  ```ts
  export const CORE_UI_WEB_EXPOSES: Record<string, string> = {
    "./Hydrate": "./src/hydrate.gen.tsx",
    "./components": "./src/components/index.ts",
  };
  ```
- `ui/src/components/index.ts:46-92` exports generic primitives, including `Button`, `Card`, `Dialog`, `Field`, `Input`, `Label`, `Popover`, `Skeleton`, and `Tabs`. It also exports app-specific chrome such as `AppShell`, `AppSidebar`, `UserNav`, and `PublicShell`; the spike must not treat those as generic component exports.
- `packages/everything-dev/src/ui/hydrate.tsx:153-209` already uses `registerRemotes`/`loadRemote` for plugin route configs; no root capability loader exists.
- `packages/every-plugin/src/shared-deps-spec.ts:99-131` shares React, router, query, Lingui, auth, i18n, and Sonner.
- ADR 0010’s `remoteComponent` design is not implemented. No generic `/kit` namespace exists, and none should be created.
- The docs UI has its own component copies and its own token mapping (`plugins/docs/ui/src/styles.css:9-84`).

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install/toolchain | `pnpm run setup` | healthy checkout |
| Typecheck | `pnpm run typecheck` | exits 0 |
| Lint | `pnpm run lint` | exits 0 |
| Build train | `pnpm run build ui` and `pnpm run build docs` | both exit 0 |
| Dev stack | `pnpm run dev` | UI/API/docs serve |
| UI tests | `pnpm --filter ui test` | pass |
| Docs tests | `pnpm --filter docs test` | pass |
| Browser smoke | `pnpm run test:regression:browser:smoke` | passes |

## Scope

**In scope**:

- Add a small runtime helper for consuming a named expose from the active core UI provider.
- Add a temporary docs preview route that consumes `Button`, `Card`, `Input`, `Popover`, and `Dialog` from root `./components`.
- Verify SSR/CSR, theme variables, portal behavior, module-request count, and provider-name indirection.
- Record a spike verdict and measured bundle/request numbers.

**Out of scope**:

- `everything-dev/ui/kit`.
- Per-component shared-singleton entries for every primitive.
- Sharing Base UI, icons, cva, or utility dependencies as new singletons.
- Generated production capability manifests, `bos types gen` integration, or `bos mf check` enforcement.
- Exporting app-specific `AppShell`, `AppSidebar`, `UserNav`, `PublicShell`, or other chrome as generic components.
- Product marketplace/dashboard work.

## Git workflow

- Branch: `spike/root-capability-components`
- Commit style: `spike(ui): consume the active root component export`
- Temporary preview routes may exist on this branch only. Do not push/merge without operator acceptance.

## Spike contract

The helper must accept the active provider name from runtime composition rather than hard-code `"ui"`. For the spike, a route may read it from `Route.useRouteContext().runtimeConfig.ui?.name` and pass it to the helper. Production generated facades will remove this from route code later.

The temporary route should consume at least:

- A non-portal component: `Button` or `Input`
- A card/group component: `Card`
- A portal component: `Dialog` or `Popover`
- A controlled or compound component: `Tabs`

The preview must render through one `Suspense` boundary around the coarse module, not one hand-written wrapper per component.

## Steps

### Step 1: Add the minimal remote-module helper

Create `packages/everything-dev/src/ui/remote.ts` with two small functions:

```ts
export async function remoteModule<T>(providerName: string, expose: string): Promise<T>
export function remoteComponent<TProps>(
  providerName: string,
  expose: string,
  namedExport: string,
): React.LazyExoticComponent<React.ComponentType<TProps>>
```

Use the existing `@module-federation/enhanced/runtime` import style from `packages/everything-dev/src/ui/hydrate.tsx`. Do not call `registerRemotes`; the active core provider is already initialized by the host/client bootstrap. Return a clear named error when the module or named export is absent.

Export it from `packages/everything-dev/package.json` as `./ui/remote` and add the entry to `packages/everything-dev/tsdown.config.ts`.

**Verify**: `pnpm run typecheck` exits 0.

### Step 2: Add a temporary docs preview route

Create `plugins/docs/ui/src/routes/_public/components-preview.tsx` on the spike branch. It should:

1. Read the active provider name from router/runtime context.
2. Load the coarse `./components` module once.
3. Render a Button, Card, Input, Popover or Dialog, and Tabs.
4. Wrap the remote module in one `Suspense` boundary with an accessible pending state.
5. Use semantic token classes only; no raw palette colors or arbitrary values.

**Verify**: `pnpm run typecheck` and `pnpm run lint` exit 0.

### Step 3: Verify browser behavior

Start `pnpm run dev` and visit the preview route. Check:

- SSR HTML contains the route shell and no hydration mismatch.
- CSR hydrates without React duplicate-instance errors.
- The remote component request for `./components` occurs once, even when several components are rendered.
- Dialog/Popover portal content inherits the current theme variables.
- Focus is trapped/restored correctly and Escape closes the portal.
- Dark mode changes the preview.

Capture browser network entries and DOM/console evidence.

**Verify**: zero console errors; one `./components` module request; portals inherit theme variables.

### Step 4: Measure source-owned versus root-exported code

Create a temporary local copy of the same five components in the docs UI, or use the existing docs copies as the source-owned baseline. Record:

- Plugin source lines when using `@/ui` versus source-owned components.
- Generated facade/helper lines versus handwritten wrappers.
- Docs plugin bundle delta.
- Remote module request count.
- First contentful paint/SSR stream timing, if available.

Do not count deleted app-specific chrome as generic-component savings.

**Verify**: the verdict contains the measured table; estimates without measurement are insufficient.

### Step 5: Exercise provider-name indirection

Run one fixture where the active provider name is deliberately not the literal `"ui"` and the consumer reads it from runtime context. Confirm the request targets the configured provider.

For full provider replacement, use a disposable child/runtime fixture only if cheap. If not, record that limitation explicitly; do not fake it with a renamed module.

**Verify**: no consumer code hard-codes the provider name.

### Step 6: Record the spike verdict

Create `docs/plans/077-root-capability-component-spike-verdict.md` with:

- Pass/fail for SSR, CSR, hydration, portals, keyboard/focus, dark mode, and one-request sharing.
- Bundle/source-line/request measurements.
- Exact provider replacement coverage and remaining gaps.
- Whether coarse `ui/components` is viable and which exports must be removed from the generic surface.
- Whether generated typed facades are feasible without a manual type mirror.
- A merge/revise/discard recommendation and follow-up plan outline.

**Verify**: the verdict states a clear recommendation and identifies any unresolved capability-manifest work.

## Test plan

- Unit tests for the remote helper’s successful module, missing module, missing named export, and provider-name indirection.
- Docs/UI typecheck and lint.
- Dev-stack browser verification of the preview route.
- Browser smoke to ensure existing docs journeys remain green.
- Real mobile hardware check for portal focus, safe areas, dark mode, and touch behavior.

## Done criteria

- [ ] No `everything-dev/ui/kit` namespace is introduced.
- [ ] The existing core `./components` expose is consumed through the active provider name.
- [ ] SSR/CSR parity works without duplicate React/router/query modules.
- [ ] Portal components inherit theme variables and pass keyboard/focus checks.
- [ ] One coarse module request serves multiple components.
- [ ] Source-owned versus root-exported code size is measured.
- [ ] A written verdict recommends merge, revision, or discard.
- [ ] Temporary routes are not proposed for production merge.

## STOP conditions

- The implementation requires a generic `/kit`, per-primitive singleton sharing, or eager loading of all core components.
- The plugin cannot resolve the active core provider without build-time remote URLs.
- SSR cannot load the coarse module without duplicating React or router internals.
- Portal content cannot inherit the tenant/provider theme through documented CSS scoping.
- Generated typed facades require a hand-maintained props mirror or circular UI/package build.
- App-specific chrome is proposed as a generic component export.

## Maintenance notes

- Remove app-specific chrome from the eventual generic export surface or split it into a separate capability.
- Generated `@/ui` facades should consume this helper, not expose `loadRemote` to route authors.
- Keep Base UI, icons, cva, and utility libraries out of the shared-dependency list unless a later spike proves a specific need.
- Treat intentional source copies as ownership; do not delete them solely because a shared option exists.
