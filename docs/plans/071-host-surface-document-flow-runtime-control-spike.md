# Plan 071: HostSurface, normal document flow, and RuntimeControl spike

> **Executor instructions**: This is a disposable implementation spike on a dedicated branch. Do not merge it as a finished product redesign. Its job is to prove the ADR 0059 surface contract against real routes, mobile behavior, scroll restoration, and existing tests. If a structural blocker appears, stop and write a verdict document instead of patching the old shell model back together.
>
> **Drift check (run first)**: `git diff --stat cd7c1a1e..HEAD -- ui/src/routes ui/src/components/layout ui/src/styles.css plugins/docs/ui/src/routes tests/regression/browser/specs`
> Compare changed files with the excerpts below before proceeding.

## Status

- **Priority**: P1
- **Effort**: L
- **Risk**: MED
- **Depends on**: [069](./069-promote-adr-0059-host-surface-and-capabilities.md) ADR promotion; [070](./070-composed-route-hook-regression.md) route-hook verdict; [075](./075-align-composed-route-ids.md) composed-ID fix
- **Category**: tech-debt
- **Planned at**: commit `cd7c1a1e`, 2026-11-29
- **Issue**: https://github.com/NEARBuilders/everything-dev/issues/555

## Why this matters

The current session-dependent shell produces double sidebars, remounts, nested document scrolling, and incorrect sticky offsets. This spike proves the replacement contract: one persistent host surface, normal document flow, no shell state machine, and a persistent runtime control. It is deliberately narrow; it does not ship the discovery/remix product or replace every local dashboard layout.

## Current state

- `ui/src/routes/__root.tsx:200-225` renders `GlobalChrome` with `h-dvh ... overflow-hidden`.
- `ui/src/routes/_public.tsx:19-45` chooses `AppShell` for signed-in users and `PublicShell` otherwise, with `FOCUSED_PREFIXES` path classification.
- `ui/src/routes/_authenticated.tsx:10-23` renders `AppShell` except `/onboarding/`.
- `ui/src/routes/_admin/_dashboard.tsx:8-18` renders another `AppShell`.
- `ui/src/components/layout/app-shell.tsx:19-28` prevents literal nesting through `InsideAppShell`.
- `ui/src/components/layout/public-shell.tsx:31-38` creates the public nested `overflow-y-auto` scroller.
- `plugins/docs/ui/src/routes/_public/docs.tsx:35-46` owns the docs sidebar inside whatever outer shell is active.
- `packages/everything-dev/src/ui/router-client.tsx:65-68` enables scroll restoration without `scrollToTopSelectors`.
- Root UI already has `Popover`, `Sheet`, `Button`, `useMediaQuery`, and the `safe-area-inset` utility.
- The runtime control does not exist.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| UI tests | `pnpm --filter ui test` | all pass or explicitly updated spike expectations pass |
| Typecheck | `pnpm run typecheck` | exits 0 |
| Lint | `pnpm run lint` | exits 0 |
| UI build | `pnpm run build ui` | exits 0 |
| Browser smoke | `pnpm run test:regression:browser:smoke` | passes |
| Docs browser suite | `pnpm run test:regression:browser:dev:ssr -- tests/regression/browser/specs/docs-plugin.spec.ts` | passes |

## Scope

**In scope**:

- Add `ui/src/components/layout/host-surface.tsx` and `runtime-control.tsx`.
- Change `__root.tsx`, `_public.tsx`, `_authenticated.tsx`, and `_admin/_dashboard.tsx` to remove global shell decisions.
- Add a host-control position utility to `ui/src/styles.css`.
- Register the host/main scroll container for TanStack scroll restoration.
- Add/update browser and component tests for exactly one runtime control and normal document flow.
- Keep docs' own contextual sidebar and TOC; do not redesign their typography/content in this spike.

**Out of scope**:

- Full runtime inspector data, API/MCP projection, source links, or permissioned actions.
- Public Apps/Plugins/runtime-detail pages.
- Root capability/component facades; use current local imports.
- A generic `/kit`, `staticData.appShell`, workspace-mode reducer, or cookie persistence.
- Production deploy/publish.

## Git workflow

- Branch: `spike/host-surface`
- Commit style: `spike(ui): one host surface and runtime control`
- This branch may be discarded after the verdict. Do not push/merge unless the operator accepts the spike.

## Implementation contract

### HostSurface

Create `HostSurface` as the only document-level chrome owner:

```tsx
export function HostSurface({ children }: { children: ReactNode }) {
  return (
    <div
      className="safe-area-inset flex min-h-svh w-full flex-col bg-background text-foreground"
      data-host-surface=""
    >
      {children}
      <RuntimeControl />
    </div>
  );
}
```

Rules:

- `min-h-svh`, not `h-dvh`.
- No `overflow-hidden`, fixed-height main scroll container, sidebar, header, footer, or nested document scroller.
- It renders `<Outlet />` content supplied by the root route.
- The public/auth/admin/docs distinction is not visible here.

### RuntimeControl

Create a minimal persistent control:

- 44px (`size-11`) top-right button, accessible label **Inspect runtime**, `data-testid="runtime-control"`.
- Desktop uses the existing `Popover`; mobile uses the existing `Sheet`.
- Choose mobile/desktop with the existing `useMediaQuery`, not user-agent sniffing.
- The control owns only open/closed state.
- Show only current, public context for the spike: runtime title/account/gateway, current pathname, and composed source count/name list from `runtimeConfig.ui?.compose?.manifests`.
- Do not show secret names, deploy internals, or permissioned actions.
- Close on outside interaction/Escape and return focus to the trigger.
- Mobile sheet honors safe-area bottom padding.
- The trigger class uses a new host-control position utility; do not hard-code viewport insets in TSX.

### Root wiring

`__root.tsx` keeps providers, head/scripts, toaster, and progress bar, but replaces the fixed global frame with `HostSurface`. `_public` always renders `PublicShell` for now and no longer switches to `AppShell` by session. `_authenticated` returns `<Outlet />`; `_admin/_dashboard` may retain `AppShell` as a temporary local dashboard shell during the spike. Docs continues to own its sidebar and TOC.

Remove or stop using `isFocusedPublicPath` in this spike. If login/onboard needs a focused variant later, introduce explicit route-local layout in a separate plan; do not reintroduce path-classified shell state.

### Scroll restoration

Give the public scroll container and future main content areas a stable selector or `data-scroll-restoration-id`, and configure `scrollToTopSelectors` in the app-owned router policy where supported. Verify forward navigation resets and back navigation restores.

## Steps

### Step 1: Add position/accessibility utilities

In `ui/src/styles.css`, add a semantic utility near the existing sticky utilities:

```css
@utility host-control-position {
  top: max(0.75rem, env(safe-area-inset-top, 0px));
  right: max(0.75rem, env(safe-area-inset-right, 0px));
}
```

**Verify**: `pnpm run lint` exits 0.

### Step 2: Add RuntimeControl

Create `ui/src/components/layout/runtime-control.tsx`. Use the existing `Button`, `Popover`, `Sheet`, and `useMediaQuery`. Do not add dependencies. Keep all content public and read-only.

**Verify**: `pnpm --filter ui test` passes; typecheck has no `any`-only context access.

### Step 3: Add HostSurface

Create `ui/src/components/layout/host-surface.tsx`. Render it from `GlobalChrome` in `ui/src/routes/__root.tsx` in place of the fixed frame.

**Verify**: `pnpm run build ui` exits 0.

### Step 4: Remove global shell decisions

Change `_public.tsx`, `_authenticated.tsx`, and `_admin/_dashboard.tsx` per the contract. Keep `AppShell` implementation code if the temporary dashboard still uses it; do not delete local components in this spike.

**Verify**: `grep -R "staticData.appShell\\|workspaceMode\\|isFocusedPublicPath" ui/src` returns no matches.

### Step 5: Add browser/component verification

Add a browser spec, for example `tests/regression/browser/specs/host-surface.spec.ts`:

- Public `/`, `/about`, and `/docs` each show exactly one `[data-testid="runtime-control"]`.
- Signed-in docs fixture shows one docs sidebar and zero app sidebar/global `AppShell` chrome.
- No horizontal overflow at 390px, 768px, 1024px, and 1280px.
- RuntimeControl opens on click, is keyboard reachable, closes on Escape, and restores focus.
- Deep-link heading scroll leaves the destination visible below the header offset.

Update affected existing specs deliberately. Do not weaken data assertions merely to make old shell assumptions pass.

**Verify**: the docs browser suite and smoke suite pass.

### Step 6: Record the spike verdict

Create `docs/plans/076-host-surface-spike-verdict.md` with:

- Actual desktop/mobile screenshots or exact DOM/geometry assertions.
- One-header/one-runtime-control counts by route.
- Scroll reset/restore results.
- Docs reader width at signed-in and anonymous states.
- Accessibility findings.
- A merge/revise/discard recommendation.
- A list of follow-up local layouts required before production merge (dashboard, settings, orgs, admin, etc.).

**Verify**: the verdict names a clear recommendation; it does not claim production readiness without mobile/device verification.

## Test plan

- Component test: RuntimeControl renders one trigger, opens/closes, and does not render secret data.
- Browser specs: one HostSurface/runtime control per route; docs sidebar behavior; no horizontal overflow; normal document scroll.
- Existing suites: docs plugin, SSR compose, auth journeys, and smoke.
- Manual: iPhone/Android Safari or Chrome at 390px; keyboard Tab/Shift+Tab/Enter/Escape; reduced motion; dark mode.

## Done criteria

- [ ] Spike branch implements `HostSurface` and persistent `RuntimeControl`.
- [ ] No `staticData.appShell`, workspace-mode state, path shell classification, or global fixed viewport remains.
- [ ] Public/auth/admin/docs routes each render exactly one runtime control.
- [ ] Docs has one contextual sidebar; signed-in docs does not gain a global app sidebar.
- [ ] Targeted typecheck, lint, build, docs browser suite, and smoke pass.
- [ ] A written spike verdict recommends merge, revision, or discard.
- [ ] Production merge is not claimed without real-device verification and local-layout follow-up.

## STOP conditions

- Avoiding session-dependent shells requires reintroducing path classification or persistent mode.
- Removing the global `AppShell` breaks auth/settings/dashboard journeys in a way that cannot be isolated on the spike branch.
- RuntimeControl needs permissioned deployment data to be useful; that belongs to the later capability/API plan.
- Scroll restoration cannot preserve back/forward without private router internals.
- The spike starts expanding into marketplace, docs editorial redesign, or full inspector APIs.

## Maintenance notes

- `RuntimeControl` and later public detail pages must share one composition projection.
- Local layouts are expected follow-up work; do not label the spike production-ready.
- Keep system control styles separate from app-owned component themes.
- Run the mobile checks on real hardware; desktop emulation is not sufficient.
