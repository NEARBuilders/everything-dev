---
title: "04 · Composition"
description: How independently deployed UIs and plugins become one app — remotes, mounts, route manifests, precedence, shared singletons, typed clients, and content.
order: 40
tags:
  - book
---

# 04 · Composition

Composition is how separately built and separately deployed pieces become one app at
boot. The pieces never import each other at build time and never see each other's
objects at runtime; they exchange **data** — manifests and contracts — and the host
does the assembling.

## Remotes

A **remote** is a named position in the composition — `app.ui`, `app.api`,
`app.auth`, `plugins.<id>`, `plugins.<id>.ui` — and, loosely, the workspace whose
bytes fill it. In production every remote pins an immutable version manifest
(`{ production, pin }`); the config's SRI on that manifest is what makes a swap
atomic. A remote can be:

- **local** — a workspace in this repository (`local:` path);
- **published** — another runtime's remote, inherited through `extends`;
- **call-only** — a `proxy` endpoint plus a contract locator, consumed as a typed
  client without loading any bundle.

## UI composition

A plugin's entire authoring surface is **ordinary TanStack route files**. There is no
hand-written tree and no manifest to maintain. The build derives three artifacts from
the files:

| Artifact | What it is | Used by |
|---|---|---|
| `routeTree.gen.ts` | The plugin's own route tree | Local dev and typecheck — stock TanStack DX |
| `manifest.gen.json` | Pure data: route ids, paths, nesting, mount, file refs | The host, when it builds the tree |
| `routeConfig.gen.ts` | An import map of real functions — loaders, guards, heads, components | The host, once at boot |

**The host owns the route graph.** It constructs its *own* route objects from every
remote's manifest, through public router APIs, and parents them into one tree. No
route object ever crosses a bundle boundary, so no plugin can break the tree by
being built against a different router version. ([ADR 0008](../adr/0008-manifest-composition.md))

### Mounts are gates

A mount is a pathless layout position declared by a root-level `_`-prefixed route
file. It carries a gate and nothing else — no layout, no product shape:

| Mount | Gate | Routes |
|---|---|---|
| `_public` | None | Landing, login, docs, any plugin's public pages |
| `_authenticated` | Session | Dashboards, settings |
| `_admin` | Admin role | Platform administration |

Guards are ordinary `beforeLoad`s supplied by the composing framework, so the
composition engine itself knows nothing about auth — and a plugin cannot ship a route
that escapes its mount's gate, because it never constructs the route.

### HostSurface and platform capabilities

Mounts are gates; they do not choose the host surface. The platform-owned core UI
renders one persistent **`HostSurface`** for every route — public, authenticated,
admin, docs, and plugin pages all live inside the same document-level surface,
framed by the window: a hairline frame, a thin toolbar, and the status sphere
that opens the runtime inspector. The document root stays in
normal flow: no imposed full-height sidebar, no nested page scroller. Public pages
scroll as documents; a fixed-height dashboard or editor layout is a local opt-in
taken by the route that needs it, never a global decision. Authentication changes
guards and available actions, not the host surface.

Capabilities whose implementation must stay coherent at runtime are exposed as
**coarse root exports** from the core `ui` — runtime control, navigation, auth, i18n,
and an optional `ui/components` module — consumed through generated typed facades
rather than manual remote loading. Generic components (Button, Input, Dialog, Card)
remain **source-owned** by each app or plugin, following the shared token,
accessibility, and behavior contract instead of a mandatory shared kit. The `ui` slot
in `bos.app.ts` selects the active provider: omit it to inherit the parent's, declare
a local UI to replace it — a replacement must satisfy the required capability
exports, and `bos mf check` fails loudly when it does not.
([ADR 0059](../adr/0059-host-surface-and-federated-capabilities.md))

### Lazy by construction

Each route splits into eager **meta** — search validation, guards, head, nav — and a
lazy **component**. The server loads meta once per composed generation; the browser
downloads a component only when its route matches. First paint does not pay for every
plugin's pages. ([ADR 0024](../adr/0024-composition-stays-manifest-based.md))

The sidebar is route-aware too: a nav entry declared through `staticData.nav` appears
only when a route that owns it is actually composed.

### When things disagree

| Situation | Outcome |
|---|---|
| The core UI and a plugin claim the same path | The core UI wins; the plugin's claim is shadowed and logged |
| Two plugins claim the same path | A loud config error naming both — never a silent winner |
| A published plugin remote fails to load | That source is dropped with a warning; the healthy subset is served |
| A local source or the core UI fails to load | The composition fails loudly — never a silently degraded app |

**Local over plugin is override by design.** An app replaces a plugin's page by
defining the same path in its own UI — the whole tenant-customization model in one
rule. ([ADR 0010](../adr/0010-composition-contracts-kit-and-precedence.md))

## Shared singletons

Every UI remote negotiates one copy of each shared dependency with the page:

| List | Members |
|---|---|
| UI remotes | `react`, `react-dom`, `@tanstack/react-router`, `@tanstack/react-query`, `@lingui/*`, `everything-dev/ui/auth`, `everything-dev/ui/i18n` — strict; `sonner` — tolerant |
| Backend remotes | `every-plugin`, `effect`, `@orpc/*` — strict; `zod` — tolerant |

Two copies of React crash with "Invalid hook call"; two copies of the session
module disagree into redirect loops. **Critical** entries are exact-version
singletons with no bundled fallback — a mismatch fails loudly
(`SharedSingletonSkewError`, and `bos mf check` before that). **Tolerant** entries
keep a fallback so old and new remotes can coexist during a rollout.
([ADR 0018](../adr/0018-session-single-owner.md),
[ADR 0037](../adr/0037-sonner-shared-singleton.md))

Version alignment across the fleet is a property of the release, not of any one
bundle: a pinned app composes one co-versioned byte set (see
[09 · Publishing](09-publishing.md)).

## Typed clients

UI code calls the API through framework factories that are **phantom-typed** — the
contract is a type parameter, never a runtime value, because every client-facing
contract is generated:

```ts
import { createPluginApiClient } from "everything-dev/ui/api";

export const createDocsClient = (config) =>
  createPluginApiClient<DocsContract>("docs", config);
```

Routes consume the shared client from the router context (`useApiClient()`), so SSR
and hydration use one seam. ([ADR 0006](../adr/0006-client-factories-phantom-typed.md))

## Content

Any workspace can publish documents the way it publishes code. A workspace with a
`velite.config.ts` compiles its collections during its own build; the output rides
the dist as a content artifact, is uploaded and pinned like any other file, and a
consuming plugin can be pointed at it through a `sources` variable. A plugin that
adds a `docs/` folder gets a docs lane: its pages mount under
`plugins/<name>/…`, and the plugin's own pages shadow an app page at the same slug.
([ADR 0053](../adr/0053-docs-content-sources.md),
[ADR 0054](../adr/0054-content-collections-framework-primitive.md))

## Decided, not yet built

[ADR 0010](../adr/0010-composition-contracts-kit-and-precedence.md) records
cross-source contracts that are not implemented yet — and
[ADR 0059](../adr/0059-host-surface-and-federated-capabilities.md) narrowed the
broadest of them: the generic design-system kit as a module shared from the core UI
is no longer the direction. Generic components stay **source-owned** by each app or
plugin under the shared token/accessibility/behavior contract; Module Federation is
reserved for platform capabilities (runtime control, navigation, auth, i18n, an
optional coarse `ui/components` export). What remains unbuilt today: each plugin UI
still ships its own copies of the components it uses (the `@/ui` facade and the
`./components` expose are live — `bos types gen` emits the typed facade for local
consumer UI workspaces, and migrating the existing copies is rollout work), the
published type surface that would let a REMOTE core-ui provider type its consumers
(today only a local provider emits the facade; remote providers skip with a note),
and the `bos routes` composition inspector.

## Check it

- `.bos/generated/runtime-map.json` — every route with its owner and mount, every shadowed claim.
- `bos types gen` — regenerates the map and the typed cross-plugin route paths.
- `bos mf check` — every composed remote against the shared singletons it must satisfy.

## Further reading

- ADRs [0008](../adr/0008-manifest-composition.md) and [0024](../adr/0024-composition-stays-manifest-based.md) — the manifest model; [0010](../adr/0010-composition-contracts-kit-and-precedence.md) — precedence and cross-source contracts; [0049](../adr/0049-generation-scoped-ssr-composition.md) — how SSR composition stays coherent.
- The [`everything-dev#ui-integration`](../../packages/everything-dev/skills/ui-integration/SKILL.md) skill — routes, the API client, SSR hydration, the sidebar.
- [The runtime map](../agents/runtime-map.md) — reading the composition inventory.
- Next: [05 · Plugins](05-plugins.md).
