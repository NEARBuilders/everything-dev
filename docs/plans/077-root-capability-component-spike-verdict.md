# Plan 077: Root capability/component export spike verdict

Executes the verdict step of [Plan 072](./072-root-capability-component-export-spike.md).
Branch: `spike/root-capability-components` at `23785adf` + spike commits. This is a
spike record, not a production-readiness claim.

## What was built

- `packages/everything-dev/src/ui/remote.ts` — `remoteModule`, `remoteComponentLoader`,
  and `remoteComponent`: consume a named expose from the active core provider at
  runtime, via `loadRemote(..., { from: "build" })` with no build-time remote URLs.
  Exported as `everything-dev/ui/remote` (package exports + tsdown entry) with unit
  tests.
- Host change (one semantic line): `clientPayloadOf` no longer excludes the core UI
  from the client compose payload. This is what makes `runtimeConfig.ui.compose.remotes`
  carry the active provider's container entry — without it the provider cannot be
  resolved at runtime at all.
- `plugins/docs/ui/src/routes/_public/docs.components-preview.tsx` — temporary docs
  route consuming `Button`, `Card`, `Input`, `Tabs`, and `Popover` from the root
  `./components` expose through ONE Suspense boundary, provider name read from route
  context (`runtimeConfig.ui?.name`), SSR renders the pending shell (mounted gate),
  semantic tokens only.
- Temporary browser spec verifying the route; unit tests covering module load,
  provider indirection, registration dedupe, payload-absence failure, and missing
  named export.

## The finding that matters

Plugins bundle their **own** Module Federation runtime instance. The core's compose
registration (`registerRemotes` inside the core's hydrate) is invisible to a plugin
bundle — the first loadRemote attempt failed with `#RUNTIME-004 Failed to locate
remote` under `hostName: _everything_dev_docs_plugin`. The helper therefore
self-registers the provider into the caller's instance from the compose payload
(name/alias/entry with manifest-URL preference, registered once per provider), then
loads the expose. Generated facades (ADR 0059) must keep this shape: payload-driven
registration, never build-time remote URLs.

## Verification results

| Check | Result |
|---|---|
| SSR HTML contains the route shell + pending state | pass (asserted against the served document) |
| Hydration | no hydration failures; no duplicate React/router/query errors |
| Coarse module request | exactly one — `__federation_expose_components.bd6c9f235222cf24.js` serves Button, Card, Input, Tabs, and Popover |
| Portal theming | popover content resolves a real themed background (not transparent) |
| Escape/keyboard | Escape closes the popover |
| Dark mode | `theme=dark` flips the document class and restyles the runtime components |
| Unit tests | 6/6 (`tests/unit/ui-remote.test.ts`) |
| `pnpm run typecheck` / `lint` / `build ui` / `build docs` | pass |

Evidence: `docs/plans/assets/077/components-preview.jpeg` (light) and
`components-preview-dark.jpeg` (dark).

![Components preview](./assets/077/components-preview.jpeg)
![Components preview dark](./assets/077/components-preview-dark.jpeg)

## Measurements

| Quantity | Value |
|---|---|
| Consumer source added to the docs plugin | 111 lines (preview route; zero component copies) |
| Helper (shared, in `everything-dev`) | 80 lines + 6 unit-test cases |
| Source-owned baseline for the same five primitives | 350 lines in core (`button` 91, `input` 19, `card` 80, `tabs` 86, `popover` 74); the docs plugin already owns 233 lines of copies (button/card/input/popover) |
| Runtime chunk served by the root export | 76 KB raw / 19.1 KB gzip, fetched ONCE on demand from the provider's origin |
| Docs plugin bundle delta | helper-sized only — the expose chunk ships with the provider, not the plugin |
| Module requests for five components | 1 |

Do not count the docs plugin's existing component copies as deletable savings in any
production plan; this spike measures consumption cost only.

## Provider replacement coverage

- Covered: the provider name flows from runtime context into the helper (no literal
  `"ui"` in consumer code); unit tests prove the request targets the configured
  provider (`tenant-runtime/components` case); the compose payload's entry/manifest
  drives registration.
- Not covered: an actual provider replacement against a disposable child runtime was
  not exercised — recorded as the spike's known gap. The payload indirection is the
  mechanism that replacement would use; a follow-up must run a fixture where the
  active provider is not the platform `ui`.

## What must happen before productizing

1. Prune the generic surface: `ui/src/components/index.ts` currently exports app
   app shell and navigation (`AppShell`, `AppSidebar`, `UserNav`, `PublicShell`,
   `PageHeader`, …) —
   ADR 0059 requires generic-only exports for `ui/components`; split app shell
   components onto
   a separate, non-generic surface.
2. Decide the SSR story for remote components: the spike renders the pending state on
   the server (mounted gate). Server-rendered remote components would ride the SSR
   compose path (imports from source) and are future work.
3. Consider promoting `@module-federation/enhanced/runtime` to a shared singleton so
   per-instance registration becomes unnecessary; until then, `ui/remote`'s
   payload-driven registration is the supported path.
4. Test coverage for the host payload change (compose payload now carries the core
   remote) — covered in this spike's `host/tests/integration/ui-compose.test.ts`
   updates (`CORE_REMOTE` fixture).
5. Generated typed facades (`@/ui`): feasible on top of `remoteComponentLoader`
   without a hand-maintained props mirror only if facades re-export prop types from
   the provider's published types; unresolved, and the spike does not claim it.

   Landed 2026-12-02 (#1249): `bos types gen` emits `src/ui.gen.ts` from the
   provider's emitted declarations (no props mirror); the spike's unresolved
   question is answered for local providers — remote providers skip until the
   provider publishes a type surface (the book's 04-composition chapter names the
   boundary).

## Recommendation

**Revise, then merge the framework deltas; discard the preview route.**

The coarse `ui/components` consumption model is viable: one request, theme-correct
portals, no consumer rewrites on provider change, and honest size accounting. What
should graduate from this spike: the core-in-payload change, the `ui/remote` helper
with its tests, and the pruning of the generic export surface. What should not: the
temporary docs preview route (and its spec), which exists only to prove consumption.

## Maintenance notes

- Temporary routes on this branch are not proposed for production merge.
- Keep Base UI, icons, cva, and utility libraries out of the shared-dependency list.
- Treat the docs plugin's source-owned component copies as ownership, not debt to
  delete on this spike's strength alone.
