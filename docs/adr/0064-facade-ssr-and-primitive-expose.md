# 0064 — The facade resolves server-side; the expose ships primitives only

Date: 2026-12-02
Status: Accepted

Amends: [ADR 0059](./0059-host-surface-and-federated-capabilities.md) §4 (the SSR story
spike verdict 077 item 2 left open, and the expose surface line), and the compose
contract ([ADR 0008](./0008-manifest-composition-and-plugin-mounts.md) — the
`ConstructInput` seam). Closes issue #1260.

## Context

The typed `@/ui` facade shipped client-only: `remoteComponent` rendered `null` on the
server and the document carried an empty pending gate for every facade component.
First use serialized gate → hydration → first-render fetch → render. The `./components`
expose carried app-flavored components alongside the shadcn primitives, so a cold
consumer paid for the core's page furniture (Markdown's react-markdown stack,
ConfirmDialog, the error surface) it would never render.

## Decision

### 1. SSR: the facade resolves through the composition's own containers

Server-side facade resolution rides the compose session — not a second loading path:

- The host builds ONE session-bound expose resolver per compose (`ssrExposeResolverOf`)
  and hands it to `constructTree`. Resolution is an integrity-verified expose load
  through `FederationLoader` — the same generation-keyed caches every other expose load
  rides, so a cached module can never serve into a newer generation's render.
- The engine forwards the resolver to every generated routeConfig loader
  (`RouteConfigRef` takes it as an optional argument). Each loader registers it into the
  caller's own bundled `everything-dev/ui/remote` (`registerSsrExposeResolver`) BEFORE
  dynamically importing its route module, so the facade components those modules create
  resolve through the stash at render time.
- The stash is module-level per container graph. Each generation's containers are
  distinct module instances, so the binding is generation-scoped by construction — no
  global registry that a concurrent compose could repoint mid-render, no new shared
  singleton, no AsyncLocalStorage. The resolver crosses containers as a plain function
  argument, and the stash module is deliberately import-free: a routeConfig expose with
  any static import splits into an external chunk that the dev loopback plane would
  otherwise resolve against the plugin's web dev server (see Dev loopback below).
- Client construction omits the resolver; the client path is unchanged (compose-payload
  registration + `loadRemote`). On the server without a session (CSR shell), component
  loads hold the boundary in its fallback and `remoteModule` fails with a named error —
  the previous behavior.

The `render-null-on-server` gate in `remoteComponent` is deleted. The server streams the
resolved component; the client hydrates the same component once the browser expose
lands, and until then React's selective hydration keeps the server HTML visible — no
mismatch, no flash. The `null` fallback only shows where there is no server HTML
(client-side navigations before the expose is cached).

The core ui's node container ships the `./components` expose — resolution happens
against the same built artifacts the browser gets, not a parallel server bundle.

Preload: the SSR document preloads the expose's STATIC dependency chunks
(`assets.js.sync` from the core's browser mf-manifest, attached to the core remote in
the compose payload and emitted by the head links). The manifest's async list is the
app's whole dynamic graph and is never a preload source. Resolution is best-effort —
an absent or unparseable manifest yields no hints, never a compose failure.

Dev loopback: the loopback plane rewrites the SSR container entry's stamped publicPath
to its own loopback directory. Served unmodified, the container fetches expose chunks
from the plugin's web dev server, where a same-named web chunk (routeConfig ships in
both environments) shadows the node bytes and executes `self`-style web chunks in
node.

Discovery: the core's manifest carries the expose surface
(`components: [{ expose, exports }]`), generated from the expose files at manifest
generation — the agent-facing catalog ADR 0059 §4 promised.

### 2. The expose ships shadcn primitives only

`./components` points at `ui/src/components/expose.ts`: everything under `ui/`, nothing
else. App-flavored components (ConfirmDialog, Markdown, stepper, info rows, local-date,
UnderConstruction) and the error surface (RootError, RootNotFound, RouterError,
DocumentFallback) stay source-owned in the core barrel (`index.ts` re-exports the
expose plus the app-flavored files, so the core's own `@/components` surface is
unchanged). A facade consumer that needs an app-flavored component owns its source —
the same choice ADR 0059 makes the default everywhere else.

The scaffold prune protects the expose file: a child runtime acts as its own provider,
and `bos mf check` gates the capability against the expose, so pruning it would break
the child's own facade contract.

## Load semantics (review finding, same PR)

Consumer facades address sources by composition key; the runtime registers
containers by MF container name, and the two differ (`deployments` vs
`deployments-ui`). `remoteModule` therefore resolves the compose payload by
key (or name) and loads by container name — `loadRemote` never sees the key.
Facades re-export only package specifiers (a workspace-alias `@/...` bare
re-export would resolve against the consumer's tree), and the generated
tsconfig mapping is `/$*` — a bare `/*` would shadow absolute-style imports.

## Retired: config-driven profile sections

`auth.profile.sections` (a config array of `{ remote, expose, namedExport }` rendered
into the auth profile page through a hand-rolled `remoteComponent`) is retired in the
same lane. It was the only config-driven, code-free component-injection surface —
stringly typed, client-only, and carrying the loadRemote key-vs-container-name hazard
class. Its supported successors: claim the route (core-over-plugin precedence) or
consume a source's `ui-exports` through the reverse facade. Authored configs carrying
the block fail config resolution loud. If config-driven slot injection re-emerges as a
real need, rebuild it as a generated per-source registry over `/$key/ui` facades —
typed and SSR-true — not as a return to stringly remotes.

## Consequences

- Facade components render in the SSR document; the docs search input and settings tabs
  land in the server HTML.
- First-use cost on a cold consumer drops to the primitives' chunk set; the
  react-markdown stack leaves the expose graph entirely.
- Plugin exposes resolve server-side too (the resolver maps any composed source key) —
  the auth profile section remotes get the same SSR treatment for free.
- Mixed-generation renders stay impossible: resolution goes through the session the
  tree was built from, not a global.
- A rebuild of every ui workspace is required (the generated routeConfig shape changed);
  mixed old-plugin/new-host compositions fail at generation skew, loudly, as always.

## Alternatives rejected

- **Imports from source inside the SSR container**: build-time coupling between plugin
  bundles and the core's source; breaks provider replacement entirely.
- **A global resolver registry keyed by provider name**: a concurrent compose of a new
  generation repoints it mid-render — mixed generations mix React copies (the exact
  crash class ADR 0049 eliminated).
- **A React context + `everything-dev/ui/remote` as a new shared singleton**: correct
  generation scoping, but it widens the strict-singleton trust surface and forces a
  fleet rebuild for a seam one function argument provides for free.
- **A second `./app-components` expose**: keeps app-flavored components facade-loadable,
  but nothing promises they stay coherent at runtime (they are page furniture, not
  capabilities) — source ownership is the honest contract for them.
- **Preloading the manifest's async chunk list**: that list is the app's whole dynamic
  graph (~9.6 MB in this build), not the expose's dependencies.
