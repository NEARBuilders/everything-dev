# Plan 073: HostSurface, federated capabilities, and runtime product map (design-first)

> **Executor instructions**: This is a design/spike plan, not authorization to implement the whole product. Work through the design and spike steps only. Do not begin the implementation slices until the proposed ADR and capability-export spike verdict are accepted. If a STOP condition fires, report it rather than inventing a second source of truth.
>
> **Drift check (run first)**: `git diff --stat cd7c1a1e..HEAD -- ui/src packages/every-plugin/src/shared-deps-spec.ts packages/everything-dev/src/ui packages/everything-dev/src/services/codegen docs/adr/0010-composition-contracts-kit-and-precedence.md`
> If an in-scope file changed, compare the excerpts below with the live code before proceeding.

## Status

- **Priority**: P1
- **Effort**: M for the design and capability-export spike; implementation is split into separate plans
- **Risk**: MED
- **Depends on**: none for the design; the composed-route-hook regression for #684 is independent but should run before changing route infrastructure
- **Category**: direction
- **Planned at**: commit `cd7c1a1e`, 2026-11-29
- **Supersedes**: the `staticData.appShell` and persistent workspace-mode approach discussed for #555. This plan does not close #684, #346, #685, or #595.

## Why this matters

The current UI asks each mount layout to choose the application chrome, forces public pages into an app-style viewport, and treats every plugin's component copy as a consistency problem. The desired product is different: a small, persistent host surface that makes every runtime inspectable; a blank, responsive canvas for apps and plugins; and a platform site where builders can discover, inspect, extend, deploy, and manage published software.

The design must achieve that without another layout registry, a hand-maintained inspector configuration, a new generic component framework, or a second copy of theme values. Most apps should be able to own their components and routes while opting into platform capabilities that benefit from runtime sharing.

## Current state

### Shell and viewport

- `ui/src/routes/__root.tsx:215` renders the global `h-dvh ... overflow-hidden` frame.
- `ui/src/routes/_public.tsx:26-35` switches signed-in public pages to `AppShell`.
- `ui/src/routes/_authenticated.tsx:16-22` and `ui/src/routes/_admin/_dashboard.tsx:11-17` independently render `AppShell`.
- `ui/src/components/layout/public-shell.tsx:31-38` adds the public nested `overflow-y-auto` container.
- `plugins/docs/ui/src/routes/_public/docs.tsx:35-46` adds a second, docs-specific sidebar.
- `packages/everything-dev/src/ui/router-client.tsx:65-68` enables scroll restoration but registers no `scrollToTopSelectors`.

These choices produce session-dependent chrome, nested scrolling, and narrow signed-in docs layouts. No `staticData.appShell` contract should be added on top of them.

### Existing Module Federation mechanism

`packages/every-plugin/src/shared-deps-spec.ts:99-131` already shares React, TanStack, Lingui, and `everything-dev/ui/auth` / `everything-dev/ui/i18n`. The role logic at `:404-424` is the pattern to reuse:

```ts
const strict = spec.critical !== false && options.strictVersion !== false;
deps[spec.name] = {
  version,
  requiredVersion: strict ? version : false,
  singleton: true,
  strictVersion: strict,
  eager: false,
  shareScope: "default",
  ...(options.role === "consumer" && strict ? { import: false as const } : {}),
};
```

`packages/every-plugin/src/build/ui/rsbuild-config.ts:101-102` passes the resulting map to both web and node MF configurations. `sharedVersionRecord` at `:509-518` records singleton versions for the build/version manifest.

ADR 0010 records an MF share for a design-system kit, but its amendment at `docs/adr/0010-composition-contracts-kit-and-precedence.md:63-70` says that the kit and `remoteComponent` were never built and plugin UIs still ship their own components. This plan narrows that decision: generic components become source-owned by default, while only platform capabilities with a real runtime-consistency requirement become MF exports from the core `ui` root.

### Existing sources of truth

- Route files generate `manifest.gen.json`; the host constructs the route graph. `staticData` already crosses that boundary (`packages/every-plugin/src/ui/manifest/construct.ts:113-119`).
- `staticData.nav` produces the navigation manifest. No separate shell/navigation registry is needed.
- `ui/src/lib/runtime-map.gen.ts` inventories route owners, mounts, backends, and shadowed claims. `docs/agents/runtime-map.md:25-28` records its parity test against the real `constructTree` engine.
- `/.well-known/version` reports deployment and remote digests.
- Workspace version manifests carry shared versions, `gitSha`, and optional published source archives (`docs/adr/0030-published-source-archives.md`).
- Registry summaries already include title, description, repository/homepage, domain, lineage, and readiness (`plugins/registry/src/contract.ts:39-57`).
- `/deploys` reads public per-deploy audit manifests and limits rollback to the runtime's own namespace (`ui/src/routes/_authenticated/deploys.tsx:44-55`).
- `bos init` supports `--overrides`; `bos import` supports pinned published sources, dry runs, conflict reports, and migration reconciliation (`packages/everything-dev/skills/init-upgrade/SKILL.md:253-265`).

### Design-token duplication

`ui/src/styles.css:19-126` defines the light/dark token values. `plugins/docs/ui/src/styles.css:9-84` repeats the complete token mapping and several values. Source-owned components do not require duplicated runtime token values: a generated build mapping can point every workspace at the one host theme.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Dependencies/toolchain | `pnpm run setup` | installs and prepares the toolchain |
| Typecheck | `pnpm run typecheck` | exits 0 |
| Lint | `pnpm run lint` | exits 0 |
| Framework tests | `pnpm run test:framework` | all pass |
| UI tests | `pnpm run test:ui` | all pass |
| Docs links | `pnpm run docs:check` | all links resolve |
| MF compatibility | `pnpm run bos mf check` | no shared-singleton skew |

## Proposed ADR 0059: A persistent host surface and federated platform capabilities

> Draft only. On acceptance, create `docs/adr/0059-host-surface-and-federated-capabilities.md`, add its index row, and check every book chapter that cites ADR 0010 or #555. ADR 0057 and 0058 are taken; this design promotes as ADR 0059.

**Date**: 2026-11-29  
**Status**: Proposed  
**Amends**: ADR 0010 (narrows the design-system kit to optional root capability exports; generic components are source-owned); supersedes the workspace-mode direction in #555.

### Context

A persistent system surface gives apps a reliable account/inspection/model boundary without imposing a dashboard layout. The useful legacy BOS pattern is that the current route links to its source; the legacy fixed-height navigation is not worth copying. Everything.dev already has manifests, runtime maps, version endpoints, and registry records that can provide a better inspector without new hand-maintained metadata.

The host owns the route graph, and the core UI already provides shared modules. The missing pieces are a minimal always-present surface, a small set of root MF capability exports, and a CSS ownership contract that lets source-owned components participate without duplicating theme values.

### Decision

#### 1. One persistent HostSurface; no route shell state machine

The platform-owned core UI renders one `HostSurface` for every route:

```tsx
<HostSurface>
  <Outlet />
  <RuntimeControl />
</HostSurface>
```

- The document root uses normal flow. It must not impose `h-dvh`, `overflow-hidden`, a sidebar, or a nested page scroller.
- `AppShell` and `PublicShell` stop being competing global shells. Existing headers, sidebars, and page containers may be reused by individual routes.
- Authentication changes available actions and route guards. It does not change the outer chrome.
- `staticData.appShell`, workspace-mode persistence, path-classification lists, and route-ID-based layout selection are rejected.
- `staticData.nav` remains the only navigation declaration needed.
- Public, authenticated, admin, docs, and custom plugin routes all render inside the same surface. Local layouts remain ordinary TanStack pathless/pathful layouts.

**Enforcement boundary**: “host-owned” means platform-owned core UI plus a deploy contract, not plugin-owned UI. A tenant may theme the surface but must preserve the runtime control and base accessibility contract. SSR smoke must assert the surface/control markers. Server-host injection of a second fallback inspector is deliberately deferred unless a runtime is found that can bypass the core UI contract.

#### 2. A minimal responsive blank canvas

The host provides only:

1. The base reset and semantic token values.
2. Safe-area, focus, reduced-motion, and 44px-control defaults.
3. Shared platform capabilities and Sonner/overlay behavior.
4. The persistent runtime control and its open/closed state.
5. Optional page/container components; apps are not required to use them.

The host does not provide a generic Stack/Split/Grid layout library, a fixed application sidebar, or a global content maximum width. A route that needs a full-height editor or dashboard may opt into `h-dvh` locally. Public documents retain normal document scrolling.

#### 3. RuntimeControl is persistent, contextual, and inferred

A 44px top-right control opens a desktop popover or mobile sheet. It contains the existing account/theme/language actions plus:

- Runtime identity and lineage
- Current page and its owning source when unambiguous
- Composed plugins, routes, backends, content sources, and shadowed claims
- Release, deployment digest, and verification links
- Source availability and repository links
- Links to the corresponding discovery/detail page and owner dashboard

Only the open/closed state is new UI state. Current context comes from router matches, runtime config, and generated composition data. If ownership is ambiguous or the map is unavailable, the control says so; it never guesses.

No secret values or permission-only deployment data appear in the public view. Management actions link to the dashboard rather than duplicating its logic.

#### 4. Root MF capability exports; source-owned components by default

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

```tsx
import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, Popover, PopoverContent, PopoverTrigger } from "@/ui";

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

A source-owned variant changes only the component import to `@/components`; the route, props, refs, polymorphic `render` targets, and SSR behavior stay the same. The spike must prove that the generated facades preserve those properties rather than introducing manual wrappers at every call site.

**Behavior and styling contract**: source-owned components use stable `data-slot` names, semantic state/ARIA attributes, and CSS-variable hooks. Behavior tests cover keyboard, focus, selection, announcements, and SSR output separately from visual tests. Base UI/shadcn and UI SDK are both valid implementation choices; UI SDK's behavior-first model and testing kit are especially relevant for bespoke controls.

**Agent-readable runtime**: the human RuntimeControl and the public detail pages expose the same composition/action projection through the existing REST/oRPC/MCP surfaces. Agents can inspect the runtime, read source when published, generate a child config, and request dry-run operations. Sensitive operations remain server-authorized and confirmable. A UI SDK agent bridge or WebMCP integration is optional until one real agent journey proves its value.

**Customization**: apps own their generic component source and may replace any capability facade locally. A core UI override must still provide required capability exports and versions. Source ownership remains available through `bos import`; shared capabilities and owned-source components are different choices, not competing sources of truth.

**Code-size boundary**: root capability exports remove host/auth/navigation/inspector boilerplate from plugin UIs. The optional `ui/components` export can also remove common component implementations for consumers that choose it. Source-owned components do not reduce lines by themselves; they reduce coordination and maximize ownership. The root UI gets smaller by deleting shell state machines, duplicate shells, and hand-maintained catalogs/types—not by removing product pages.

**Provider selection through `bos.app.ts`**: the existing `ui` slot selects the active component/capability provider. A child that omits `ui` inherits its parent's provider naturally. A child that declares `ui: UI({ path: "ui" })` becomes the provider for its own routes and composed plugins; `@/ui` resolves that active provider without consumer changes. The replacement must satisfy the required capability contract, and `bos mf check`/generated types expose any incompatibility. Partial component customization stays in app-owned source or imports parent source with `bos import`; it does not recursively consume its own `@/ui` facade. Theme values live in the selected UI workspace rather than in a new per-component config registry.

#### 5. CSS has one runtime source of truth and one generated build mapping

- Runtime token **values** live only in the host/core UI theme. Source-owned components and plugin DOM inherit them.
- A build-time Tailwind **name-to-variable mapping** is generated from that same token source and consumed by UI workspaces. It contains no duplicated light/dark values.
- Each source-owned component build emits its own component CSS using those tokens. Only platform capability styles are owned by the core UI stylesheet.
- Plugin builds generate only their own feature/component utilities. Plugin CSS is scoped to feature roots and may not reset global elements or override the runtime control.
- Existing CSS layer ordering remains responsible for plugin utilities sorting after host utilities.

#### 6. Discovery and management are projections of existing records

The platform site does not maintain a separate catalog of apps, plugins, sources, deployments, or inspector metadata. It renders registry records, published manifests, and generated composition data. New discovery output is derived at publish time, not entered by hand.

### Consequences

- The double-sidebar/session-chrome class is removed without adding navigation state.
- Platform capabilities remain coherent while apps own their generic component implementations.
- A tenant token theme reaches source-owned components without duplicating runtime values.
- The runtime control, public detail pages, dashboard, and agent tools use the same composition/action model.
- The deploy/smoke contract gains a small surface assertion; `bos mf check` gains required capability-export checks.
- CSS build tooling must generate the token mapping and capability declarations without introducing a second manually maintained source.

### Alternatives rejected

- **A persistent workspace-mode reducer**: unnecessary implicit state and SSR-sensitive behavior.
- **A generic `everything-dev/ui/kit` namespace**: turns ordinary components into a broad versioned API and works against source ownership.
- **Sharing every generic component through MF**: adds negotiation and async-boundary costs without guaranteeing a better fit than the token/behavior contract.
- **A shared npm-only kit**: still ships runtime copies and requires coordinated plugin rebuilds.
- **An npm package with no MF share for platform capabilities**: does not satisfy tenant provider/reskin semantics.
- **Sharing every UI dependency**: expands version negotiation without adding value.
- **A new layout-slot registry**: repeats the route graph in a second configuration language.
- **Duplicating inspector/catalog metadata**: guarantees drift from the composed and deployed truth.
- **Copying the legacy fixed-height layout**: only its active-route-to-source inspection pattern is retained.

## Product map

| Surface | Primary job | Data already available | Work needed |
|---|---|---|---|
| Home | Explain the outcome and start a builder | Book, scaffold command, current runtime composition | Outcome-led copy, quickstart, “This site is a runtime” example |
| Apps | Browse published runtimes | Registry summaries, lineage, readiness, URLs | Search/filter and list/detail projections |
| Plugins | Browse published plugin capabilities | Published plugin/UI manifests, contracts, docs, source metadata | A derived discovery index; do not hand-curate entries |
| Runtime detail | Inspect one runtime and choose an action | Config, manifests, runtime map, version, deploys | One unified projection and action bar |
| Plugin detail | Inspect capabilities and choose Use/Customize | Version/contract hashes, routes/content, source availability | Detail projection and compatibility checks |
| Remix wizard | Generate an honest customization path | `extends`, release, version manifests, `bos init`, `bos import` | Config/command generation and dry-run presentation |
| Dashboard overview | Show owned runtimes and attention needed | Registry and deploy records | Owned-runtime projection and health/drift summary |
| Deployment detail | Investigate one deploy and recover | FastKV audit records, rollback verification | Stage/log/detail views; preserve permission boundaries |
| Composition | Explain route/backend ownership and shadows | Generated runtime map | Reuse the inspector's projection |
| Hosting | Show instance convergence/drift | Reconciler status and hosting adapter | Only as production adapters/reconciler land |
| Docs | Teach by task and preserve the manual/ADR split | Existing docs corpus | Repair the reader IA; do not create a second docs site |

### Action vocabulary

- **Use**: compose a published runtime/plugin remotely; no source copy.
- **Extend**: create a child runtime with `extends` and only the desired local overrides.
- **Customize**: import a workspace’s pinned source with `bos import`, then declare it locally.

The first wizard implementation generates `bos.app.ts` and exact commands, including `--dry-run`. It does not pretend to edit a local filesystem or deploy without credentials. GitHub-assisted repository creation is a later enhancement. If source is unavailable, the UI offers **Use** and explains why **Customize** is unavailable.

## Source-of-truth rules

| Concern | Authoritative source | Derived consumer; never independently maintained |
|---|---|---|
| Routes and guards | Route files + generated manifests | Constructed tree, runtime map, inspector |
| Navigation | `staticData.nav` | Menus, launchers, detail-page navigation |
| Current page | Router matches + runtime map by full path and mount | Runtime control and source links |
| Composition | `bos.app.ts` → resolved config/compose payload | Inspector, public details, composition dashboard |
| UI capabilities | Core UI exposes + generated capability manifest | Typed facades, agent catalog, and composed consumer checks |
| Generic components | App/plugin-owned source, or the optional core `ui/components` export | Generated facades when MF is chosen; no mandatory runtime singleton |
| Theme values | Core UI token CSS | Generated Tailwind mapping and inherited plugin styles |
| Versions/deployments | FastKV manifests and `/.well-known/version` | Runtime detail, inspector, deploy dashboard |
| Source availability | Workspace version manifest `source` and `gitSha` | Use/Customize availability and provenance |
| Discovery | Registry records and published plugin manifests | Apps/plugins catalogs; derived at publish |
| Permissions | Existing session/API-key/role checks | Action visibility; server checks remain authoritative |

## Design/spike steps

### Step 1: Accept or amend the ADR boundary

Review the proposed ADR with product, UI, and composition maintainers. Confirm in particular:

- Normal document flow is the default; fixed-height layouts are local opt-ins.
- Runtime control persistence is enforced by the core UI/deploy contract.
- No workspace mode or `staticData.appShell` will be introduced.
- Server-host fallback injection remains out of scope unless the core UI contract is insufficient.

**Verify**: the accepted decision is recorded verbatim in the new ADR; unresolved objections are listed rather than silently resolved.

### Step 2: Prove root capability exports and source-owned components

Create a disposable prototype that:

1. Exposes one real platform capability, such as `ui/runtime-control` or `ui/navigation`, directly from the core `ui` MF root.
2. Generates its typed facade and capability manifest from the actual expose; consume it from one remote plugin.
3. Builds source-owned Button/Input/Dialog variants in that plugin using the shared token mapping, with no MF share and no bundled platform capability copy.
4. Compares that source path with the optional coarse `ui/components` export: measure generated versus handwritten code, component requests, bundle size, and Suspense/loading behavior.
5. Replaces the core UI provider in a fixture and verifies that a composed consumer fails loudly when a required capability is absent.
6. Generates the Tailwind token mapping without duplicating theme values.
7. Demonstrates that changing the provider's token values changes both source-owned and MF-consumed remote components without rebuilding them.
8. Documents one agent journey that discovers the capability, reads its generated types/docs, and chooses between the root export and source ownership.

**Verify**:

- `pnpm run test:framework` passes, including capability presence/consumer and version-skew tests.
- The source-owned plugin bundle contains its own generic components but no duplicate implementation of the sampled platform capability.
- The optional `ui/components` path shares one remote module request and adds no handwritten integration wrapper.
- SSR and hydration complete with one React, one router, and one active capability provider.
- `pnpm run bos mf check` reports missing or incompatible capability exports when the fixture is deliberately mismatched.
- Generated declarations have no manual mirror and no package-to-private-UI source import.
- Source-owned components satisfy the token, accessibility, and behavior tests without a shared component runtime.

### Step 3: Specify the HostSurface and RuntimeControl contract

Define the small component contract, accessibility behavior, and the composition selector. The selector must have explicit ambiguous/missing-input cases and must not infer ownership from route-ID strings, which composition can rewrite. Publish its structured runtime/action projection through the existing API/MCP surfaces. Spike one bespoke control with UI SDK behaviors if a real custom-control need exists; do not make that spike a prerequisite for adopting the behavior/styling contract.

**Verify**: table tests cover public, authenticated, admin, docs, ambiguous, degraded, and remote-core cases; no test requires `appShell` or navigation-history state. Agent fixtures prove that actions are discoverable but cannot bypass server authorization or confirmation.

### Step 4: Validate the product projections

Prototype read-only views for Apps, Plugins, runtime detail, plugin detail, and remix command generation using existing records. Confirm which plugin fields are genuinely available from published manifests before naming a discovery wire format.

**Verify**:

- Every displayed field traces to a record in the source-of-truth table.
- A missing source archive produces **Use**, not a broken **Customize** action.
- Generated init/import commands are tested against the real CLI parsers, including `--dry-run`.
- Rollback and other mutations remain restricted to the appropriate namespace/role.

### Step 5: Split implementation into bounded plans

After acceptance, create separate executor plans in this order:

1. Composed-route-hook regression (#684), if not already resolved.
2. HostSurface, normal document flow, and RuntimeControl.
3. Root capability exports, the optional coarse `ui/components` export, and generated declarations/token mapping; keep source-owned components as the default and remove only unintentional duplicates.
4. Public discovery and remix command wizard.
5. Deployment detail and remaining dashboard operations as their data/adapters become available.

Do not combine the product dashboard or #346 route-type generation into the shell refactor.

## Test plan for the eventual implementation

- Capability unit tests: required root exposes exist, their manifests/types generate correctly, and consumers fail loudly when they are absent.
- MF integration: direct root capability export, consumer negotiation, SSR/CSR parity, and deliberate provider/version mismatch.
- Source-owned components: token mapping, `data-slot`/state/CSS hooks, keyboard, focus, selection, announcements, and SSR checks.
- Agent projection: discoverable capabilities/composition/actions with server-side authorization and confirmation.
- CSS tests: token values occur only in the canonical theme; generated mapping has no values; platform capability styles are not duplicated per remote.
- Shell browser specs: exactly one runtime control on public/auth/admin/docs routes; no global fixed viewport; local full-height layouts still work.
- Mobile/keyboard: 44px targets, focus restoration, Escape, safe areas, and a mobile sheet; real-device verification remains required.
- Inspector inference: unambiguous owner, ambiguous path, missing map, degraded compose, and no secret data.
- Discovery/remix: source available/unavailable, pinned import, generated config, dry-run conflict output.
- Dashboard: public read versus owner mutation, cross-namespace refusal, rollback verification, and reconciler-disabled state.
- Run `pnpm run typecheck`, `pnpm run lint`, `pnpm run test:ui`, `pnpm run test:framework`, `pnpm run docs:check`, and the focused browser/regression suites.

## Done criteria for this design plan

- [ ] ADR 0059 is accepted, amended, or rejected with explicit reasons.
- [ ] The root capability-export spike has a written pass/fail verdict, and no generic `/kit` or manually synchronized type/component mirror is introduced.
- [ ] The behavior/styling contract and agent-readable runtime projection are accepted.
- [ ] The token mapping spike proves one runtime source of truth.
- [ ] The HostSurface/RuntimeControl contract and enforcement boundary are accepted.
- [ ] Every product-map field has a named authoritative record or is explicitly deferred.
- [ ] The implementation slices have separate plan files and do not include #346 or an unbounded dashboard rewrite.

## STOP conditions

- Capability exports require a hand-maintained public props/catalog mirror or a circular UI/package build.
- A full core UI replacement cannot satisfy its composed consumers without silent fallback copies.
- Source-owned components cannot meet the token/accessibility contract; revisit that contract before introducing a shared component runtime.
- A direct MF capability export forces asynchronous boundaries onto every small primitive; keep exports coarse rather than expanding the model indiscriminately.
- CSS generation requires duplicating light/dark values in each plugin.
- Runtime ownership cannot be inferred reliably from the runtime map; do not substitute route-ID guessing or a second route registry.
- The desired “enforce” means immutable server-host rendering rather than the core UI + smoke contract defined above. That requires a separate host-boundary decision.
- Discovery requires manual catalog entry or data that published manifests do not contain.
- The work starts to depend on #346's full route-type regeneration or on an unbuilt production hosting adapter.

## Maintenance notes

- Keep the platform capability surface small and justified by runtime coherence; do not export every internal component.
- Treat intentional source-owned component copies as ownership, not automatic duplication debt.
- The runtime control, public detail pages, and agent tools should share one composition projection, not duplicate lookup logic.
- Generated capability declarations and token mappings are artifacts: regenerate them, never edit them.
- Review every future singleton/export addition against the actual consistency benefit; do not share code merely because it is installed.
- A new layout primitive needs evidence that Tailwind flex/grid plus the existing optional containers are insufficient.
