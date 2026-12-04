# 0059 — A persistent HostSurface, root capability exports, and source-owned components

Date: 2026-11-29
Status: Accepted
Amends: ADR 0010
Supersedes: the root-shell/workspace-mode proposal in issue #555

## Context

A persistent system surface gives apps a reliable account/inspection/model boundary without imposing a dashboard layout. The useful legacy BOS pattern is that the current route links to its source; the legacy fixed-height navigation is not worth copying. Everything.dev already has manifests, runtime maps, version endpoints, and registry records that can provide a better inspector without new hand-maintained metadata.

The host owns the route graph, and the core UI already provides shared modules. The missing pieces are a minimal always-present surface, a small set of root MF capability exports, and a CSS ownership contract that lets source-owned components participate without duplicating theme values.

## Decision

### 1. One persistent HostSurface; no route shell state machine

The platform-owned core UI renders one `HostSurface` for every route:

```tsx
<HostSurface>
  <Outlet />
  <RuntimeControl />
</HostSurface>
```

- The document root uses normal flow. It must not impose `h-dvh`, `overflow-hidden`, a sidebar, or a nested page scroller.
- `AppShell` and `PublicShell` stop being competing global shells. Existing headers, sidebars, and page containers may be reused by individual routes.
- Authentication changes available actions and route guards. It does not change the host surface.
- `staticData.appShell`, workspace-mode persistence, path-classification lists, and route-ID-based layout selection are rejected.
- `staticData.nav` remains the only navigation declaration needed.
- Public, authenticated, admin, docs, and custom plugin routes all render inside the same surface. Local layouts remain ordinary TanStack pathless/pathful layouts.

**Enforcement boundary**: "host-owned" means platform-owned core UI plus a deploy contract, not plugin-owned UI. A tenant may theme the surface but must preserve the runtime control and base accessibility contract. SSR smoke must assert the surface/control markers. Server-host injection of a second fallback inspector is deliberately deferred unless a runtime is found that can bypass the core UI contract.

### 2. A minimal responsive blank canvas

The host provides only:

1. The base reset and semantic token values.
2. Safe-area, focus, reduced-motion, and 44px-control defaults.
3. Shared platform capabilities and Sonner/overlay behavior.
4. The persistent runtime control and its open/closed state.
5. Optional page/container components; apps are not required to use them.

The host does not provide a generic Stack/Split/Grid layout library, a fixed application sidebar, or a global content maximum width. A route that needs a full-height editor or dashboard may opt into `h-dvh` locally. Public documents retain normal document scrolling.

### 3. RuntimeControl is persistent, contextual, and inferred

A 44px top-right control opens a desktop popover or mobile sheet. It contains the existing account/theme/language actions plus:

- Runtime identity and lineage
- Current page and its owning source when unambiguous
- Composed plugins, routes, backends, content sources, and shadowed claims
- Release, deployment digest, and verification links
- Source availability and repository links
- Links to the corresponding discovery/detail page and owner dashboard

Only the open/closed state is new UI state. Current context comes from router matches, runtime config, and generated composition data. If ownership is ambiguous or the map is unavailable, the control says so; it never guesses.

No secret values or permission-only deployment data appear in the public view. Management actions link to the dashboard rather than duplicating its logic.

### 4. Root MF capability exports; source-owned components by default

Do not introduce `everything-dev/ui/kit`. Generic components such as Button, Input, Dialog, and Card remain source-owned by each app or plugin. This preserves shadcn's open-code customization model and avoids turning every small component into a versioned platform API. A plugin may copy the reference implementation, generate a variant, or build something custom as long as it follows the token, accessibility, and behavior contract.

MF is reserved for **platform capabilities whose implementation must remain coherent at runtime**. New capabilities are exposed directly from the core `ui` root—not a new framework subpath—for example `ui/runtime-control` and `ui/navigation`. The existing `everything-dev/ui/auth` and `/i18n` modules illustrate provider semantics and remain framework machinery; they are not a generic design-system distribution model. Consumers use generated `remoteComponent`/typed facades so the active core UI provider can be replaced through `extends` without build-time remote URLs.

- The capability manifest is generated from the core UI's actual exposes and types. `bos types gen` materializes consumer declarations; nobody hand-maintains a parallel catalog.
- Coarse capabilities may be loaded once through a direct MF export. Do not add asynchronous component boundaries to every Button/Input by default.
- An optional `ui/components` export from the same core root may provide the common component set for plugins that prioritize less code over owning every component. It is a coarse opt-in module with generated typed facades, not a new framework namespace or an eager dependency for apps that do not use it. A remote module request is shared/cached, so using several components does not mean several handwritten wrappers or remote setups.
- `bos mf check` verifies that a core UI override still provides every capability required by its composed consumers. Missing capabilities fail loudly rather than silently rendering per-plugin fallbacks.
- If a future hot path genuinely needs a shared small component, evaluate a narrowly scoped MF share from the core `ui` root as an exception. Do not create a generic `/kit` namespace or share Base UI, icons, and utility dependencies wholesale. The optional coarse `ui/components` export is the preferred code-reduction path before introducing any per-component share.
- Creative control should usually mean owning routes, content, and components within the core UI provider, not replacing the entire `ui`. A full core UI replacement becomes the provider and must satisfy the capability contract.

**Types and discovery**: capability exports include generated types, documentation, and examples in the published UI manifest. This is the agent-facing capability catalog: agents can choose between source-owned components and a root-exported capability based on real availability and compatibility.

**Authoring surface**: `bos types gen` emits `src/ui.gen.ts`, and scaffolded UI tsconfigs map `@/ui` to that generated module. The facades handle remote loading, typing, SSR, and provider errors; routes never call `loadRemote` or manage remote URLs themselves.

Example target route import:

```tsx
import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/ui";

export const Route = createFileRoute("/_public/example")({
  loader: async ({ context }) => ({
    runtimeName: context.runtimeConfig?.runtime?.title ?? "Untitled runtime",
  }),
  component: ExamplePage,
});

function ExamplePage() {
  const { runtimeName } = Route.useLoaderData();
  const [name, setName] = useState("");
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-6">
      <Card>
        <CardHeader>
          <CardTitle>Extend {runtimeName}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="example-name">Runtime name</Label>
            <Input id="example-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="my-app" />
          </div>
          <div className="flex justify-end gap-2">
            <Popover>
              <PopoverTrigger render={<Button variant="outline" />}>Preview composition</PopoverTrigger>
              <PopoverContent className="text-sm text-muted-foreground">
                The generated facade resolves the active core UI provider.
              </PopoverContent>
            </Popover>
            <Button variant="secondary" onClick={() => setName("")}>Reset</Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
```

A source-owned variant changes only the component import to `@/components`; the route, props, refs, polymorphic `render` targets, and SSR behavior stay the same. The implementation spike must prove that generated facades preserve those properties rather than introducing manual wrappers at every call site.

**Behavior and styling contract**: public parts expose stable `data-slot` names, semantic state/ARIA attributes, and CSS-variable hooks. Behavior tests cover keyboard, focus, selection, announcements, and SSR output separately from visual tests. Base UI/shadcn and UI SDK are both valid implementation choices; UI SDK's behavior-first model and testing kit are especially relevant for bespoke controls.

**Agent-readable runtime**: the human RuntimeControl and the public detail pages expose the same composition/action projection through the existing REST/oRPC/MCP surfaces. Declare available actions and their permission requirements; sensitive operations remain server-authorized and confirmable. A UI SDK agent bridge or WebMCP integration is optional until one real agent journey proves its value.

**Customization**: apps own their generic component source and may replace any capability facade locally. A core UI override must still provide required capability exports and versions. Source ownership remains available through `bos import`; shared capabilities and owned-source components are different choices, not competing sources of truth.

**Code-size boundary**: root capability exports remove host/auth/navigation/inspector boilerplate from plugin UIs. The optional `ui/components` export can also remove common component implementations for consumers that choose it. Source-owned components do not reduce lines by themselves; they reduce coordination and maximize ownership. The root UI gets smaller by deleting shell state machines, duplicate shells, and hand-maintained catalogs/types—not by removing product pages.

**Recorded ownership boundaries**: where a surface could plausibly live in the core ui or a plugin, the boundary is recorded here rather than left to drift. API-key create/reveal/delete UI is owned by the auth plugin—its settings and organization routes share the plugin's source-owned dialogs, and the core `ui` carries no api-key surface (#1214). When a page serves exactly one route, it lives in the route file, not under `components/`.

**Provider selection through `bos.app.ts`**: the existing `ui` slot selects the active component/capability provider. A child that omits `ui` inherits its parent's provider naturally. A child that declares `ui: UI({ path: "ui" })` becomes the provider for its own routes and composed plugins; `@/ui` resolves that active provider without consumer changes. The replacement must satisfy the required capability contract, and `bos mf check`/generated types expose any incompatibility. Partial component customization stays in app-owned source or imports parent source with `bos import`; it does not recursively consume its own `@/ui` facade. Theme values live in the selected UI workspace rather than in a new per-component config registry.

### 5. CSS has one runtime source of truth and one generated build mapping

- Runtime token **values** live only in the host/core UI theme. Source-owned components and plugin DOM inherit them.
- A build-time Tailwind **name-to-variable mapping** is generated from that same token source and consumed by UI workspaces. It contains no duplicated light/dark values.
- Each source-owned component build emits its own component CSS using those tokens. Only platform capability styles are owned by the core UI stylesheet.
- Plugin builds generate only their own feature/component utilities. Plugin CSS is scoped to feature roots and may not reset global elements or override the runtime control.
- Existing CSS layer ordering remains responsible for plugin utilities sorting after host utilities.

### 6. Discovery and management are projections of existing records

The platform site does not maintain a separate catalog of apps, plugins, sources, deployments, or inspector metadata. It renders registry records, published manifests, and generated composition data. New discovery output is derived at publish time, not entered by hand.

## Consequences

- The double-sidebar/session-layout class is removed without adding navigation state.
- Platform capabilities remain coherent while apps own their generic component implementations.
- A tenant token theme reaches source-owned components without duplicating runtime values.
- The runtime control, public detail pages, dashboard, and agent tools use the same composition/action model.
- The deploy/smoke contract gains a small surface assertion; `bos mf check` gains required capability-export checks.
- CSS build tooling must generate the token mapping and capability declarations without introducing a second manually maintained source.

Additionally: `staticData.appShell`, persistent workspace mode, path-based shell classification, and route-ID shell matching are rejected.

## Alternatives rejected

- **A persistent workspace-mode reducer**: unnecessary implicit state and SSR-sensitive behavior.
- **A generic `everything-dev/ui/kit` namespace**: turns ordinary components into a broad versioned API and works against source ownership.
- **Sharing every generic component through MF**: adds negotiation and async-boundary costs without guaranteeing a better fit than the token/behavior contract.
- **A shared npm-only kit**: still ships runtime copies and requires coordinated plugin rebuilds.
- **An npm package with no MF share for platform capabilities**: does not satisfy tenant provider/reskin semantics.
- **Sharing every UI dependency**: expands version negotiation without adding value.
- **A new layout-slot registry**: repeats the route graph in a second configuration language.
- **Duplicating inspector/catalog metadata**: guarantees drift from the composed and deployed truth.
- **Copying the legacy fixed-height layout**: only its active-route-to-source inspection pattern is retained.
