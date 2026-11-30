# Plan 076: HostSurface spike verdict

Executes the verdict step of [Plan 071](./071-host-surface-document-flow-runtime-control-spike.md).
Branch: `spike/host-surface` at `23785adf` + spike commits. This is a spike record,
not a production-readiness claim.

## What was built

- `ui/src/components/layout/host-surface.tsx` — the single document-level chrome
  owner: `min-h-svh` flex column, `safe-area-inset`, no `overflow-hidden`, no nested
  document scroller, renders children + one `RuntimeControl`.
- `ui/src/components/layout/runtime-control.tsx` — persistent 44px (`size-11`)
  top-right trigger (`data-testid="runtime-control"`, accessible label
  "Inspect runtime"), `Popover` on desktop / bottom `Sheet` on mobile via
  `useMediaQuery` (no user-agent sniffing). Content is public and read-only only:
  runtime title, account, gateway id, current pathname, composed source names from
  `runtimeConfig.ui?.compose?.manifests`. A component test asserts serving digests
  and other non-public config never render.
- `ui/src/styles.css` — new `host-control-position` utility (safe-area-aware top/right
  insets); `html { scroll-padding-top }` for anchor landings; removed
  `sticky-offset-public`.
- Route rewiring: `__root.tsx` renders `HostSurface` in `GlobalChrome`;
  `_authenticated.tsx` returns a bare `<Outlet />`; `_public.tsx` always renders
  `PublicShell` and `isFocusedPublicPath` is deleted; `_admin/_dashboard.tsx` keeps
  `AppShell` as the sanctioned temporary local dashboard shell.
- Scroll restoration: app-owned `router.tsx` sets
  `scrollToTopSelectors: ["window", "[data-scroll-restoration-id='app-shell-main']"]`;
  the admin dashboard's inner scroller carries `data-scroll-restoration-id`.
- No `staticData.appShell`, no workspace-mode state, no path classification, no new
  dependencies, no comments in implementation.

## Verification results

| Check | Result |
|---|---|
| `pnpm --filter ui test` | 21 files, 98 tests pass |
| `pnpm run typecheck` | pass (all workspaces) |
| `pnpm run lint` | pass (pre-existing warnings only; comment budget holds) |
| `pnpm run build ui` | pass |
| Browser: `host-surface.spec.ts` | 13/13 pass |
| Browser: `app-load.spec.ts` (smoke) | 3/3 pass |
| Browser: `docs-plugin.spec.ts` | 11/12 pass — the failing search test is a stale assertion on `main` itself, fixed test-only in PR #1092 |
| Browser: `error-boundary.spec.ts`, `logout.spec.ts` | pass after deliberate re-pointing away from AppShell-only journeys |

Updated existing specs deliberately: `error-boundary` navigates directly to `/things`
under an injected 500 (no sidebar click), `logout` lands on `/`, and
`seeded.ts` verifies authentication on `/admin` (the retained AppShell route).
`docs-plugin` needed no change on this branch (its stale count assertion is #1092's
test-only fix).

## Route evidence (exact assertions from `host-surface.spec.ts`)

- `/`, `/about`, `/docs` each render exactly one `[data-host-surface]`, one
  `runtime-control`, one `public-header`, and zero `[data-slot="sidebar"]` elements.
- Signed-in `/docs`: one `docs.sidebar`, zero global sidebar chrome, zero
  `app-shell-main`, still exactly one runtime control — the docs plugin keeps its own
  contextual sidebar/TOC and does not gain an app sidebar.
- No horizontal overflow at 390/768/1024/1280px (`scrollWidth - clientWidth ≤ 1`).
- The control opens by click and keyboard, closes on Escape, and returns focus to the
  trigger (both Popover and Sheet paths).
- Forward navigation resets `window.scrollY` to 0; back restores it (>400px kept).
- Deep-linked heading anchors settle between 64px and 200px from the viewport top —
  below the sticky header, without any fixed-frame offset math.

## Screenshots

Committed as evidence under `docs/plans/assets/076/`:

![Public desktop](./assets/076/public-desktop.jpeg)
![Mobile control sheet](./assets/076/mobile-control-sheet.jpeg)
![Signed-in docs](./assets/076/signed-in-docs.jpeg)

## Interaction with #1090 (pre-existing `main` breakage)

While verifying, a pre-existing `main` failure was isolated and recorded in
[#1090](https://github.com/NEARBuilders/everything-dev/issues/1090): on fresh stacks,
signed-in journeys lose the shell and `POST /api/rpc/auth/listOrganizations` drops at
the connection level while sibling auth RPCs return 200. It reproduces on `main` with
#1072's change reverted — the composed route-ID merge is exonerated. The working
hypothesis is the `_public` session-resolved shell flip (`PublicShell` ↔ `AppShell`)
aborting in-flight queries; this spike removes that flip entirely, and the
shell-dependent journeys (`error-boundary`, `logout`) pass here while failing on
`main`. #1090 keeps the root-cause hunt open for AppShell routes that remain on
`main` (admin dashboard, and every signed-in route until local layouts land).

The `org-switcher.spec.ts` journeys have no home on this spike: their subject is the
AppSidebar, which now renders only on the temporary admin dashboard. They stay
green-on-`main`-only until the orgs local layout lands (below).

## Accessibility findings

- Trigger: 44px hit target, `aria-label="Inspect runtime"`, keyboard reachable, focus
  returns to the trigger after Popover and Sheet close.
- Mobile Sheet carries sr-only title/description so the dialog has an accessible name.
- Panel is a definition list (`dl`/`dt`/`dd`) — label/value pairs read coherently.
- Not yet verified: real screen-reader pass, reduced-motion, dark mode on real devices.

## Recommendation

**Revise, then merge — the contract is proven; production waits on local layouts.**

The ADR 0059 surface holds against real routes: one persistent surface, normal
document flow, one runtime control everywhere, no shell state machine, scroll
restoration working. What blocks production merge is not the contract but the
following-up work:

1. **Local layouts for signed-in surfaces** — `_authenticated` routes currently render
   bare content. Before production merge, `/settings`, `/orgs/*`, and remaining
   signed-in pages need explicit route-local layouts (ADR 0059's intent), and
   `_admin/_dashboard` decides whether AppShell stays or gets the same treatment.
2. **Re-home `org-switcher.spec.ts`** onto whichever layout carries the AppSidebar
   after (1).
3. **#1090 root cause** for AppShell routes that remain.
4. **Real-device verification** — iPhone/Android Safari or Chrome at 390px, keyboard
   Tab/Shift+Tab/Enter/Escape, reduced motion, dark mode. This spike ran headless
   Chromium only; it does not claim device readiness.

## Maintenance notes

- `RuntimeControl` must stay aligned with the later capability/API projection (ADR
  0059); it currently reads only `runtimeConfig.ui?.compose?.manifests`.
- Keep system control styles (`host-control-position`) separate from app-owned
  component themes.
- Do not label the spike production-ready until (1)–(4) above close.
