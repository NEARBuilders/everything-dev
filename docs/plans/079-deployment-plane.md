# Plan 079: The deployment plane — `plugins/deployments` (the hosting concept, designed out)

> **Design-first plan**: the bounded context, the ports, and the freshness rule
> for moving the hosting surface out of the api shell into a plugin. Stacks on
> #1206. Effect-idiomatic, DDD-layered, alchemy as the substrate.

## Status

- **Priority**: P1
- **Effort**: M
- **Category**: architecture (api-shell slimming + the hosting plane)
- **Depends on**: #1206 (the hosting substrate + console), ADR 0035 (accepted),
  ADR 0061 (trust model), ADR 0062 (tenancy model)

## The bounded context

The api shell grew a second product inside it: the **deployment plane** — stages,
their domains, their deployments, the reconciliation loop, and the vault that
feeds them. That is a feature with its own lifecycle, its own substrate
coupling, and its own vocabulary. It becomes a plugin. The api shell returns
to slim (ping/health/composition + the platform tables it owns).

**Name: `plugins/deployments`.** The plugin owns the deployment lifecycle —
the console page, the stage orchestration routes, the substrate seam.
Alternatives considered and rejected: `fleet` (evocative but metaphor-y),
`hosting` (captures vault + auth-adjacent concerns it doesn't own), `tenants`
(identity is the account layer, not this plane), `stages` (the stage is the
substrate-side noun; the plugin's surface is deployments).

## Shipped (this PR, stacked on #1206)

- `plugins/deployments` — stateless orchestration plugin: contract
  (`deploy`/`status`/`destroy`), `StageOrchestrator` over the
  `everything-dev/hosting` seam (docker | fly by variables), no database.
- The api shell's `hosting.stages.deploy/status/destroy` routes keep their
  guards and ledger but delegate the substrate work to the plugin through
  the injected `pluginsClient` (`plugins.deployments.client()`), in-process.
- The **`/deploys` console moved out of the core ui** into the plugin ui
  (`plugins/deployments/ui`): route `/deploys` (auth-gated via the framework
  `requireSession`), its query factories, and the vendored kit subset
  (badge/button/dialog/input/label/skeleton + the page shells) following the
  docs-plugin ui pattern. The core sidebar entry is gone — the plugin nav
  declaration (`staticData.nav`) supplies the sidebar item. Data-plane reads
  (`hosting.listDeploys`, `nodes.*`, `secrets.*`) still hit the api shell's
  routes through the shared composed client; only substrate orchestration is
  plugin-owned.
- Scaffold coherence: `_authenticated/deploys.tsx` dropped from the starter
  exclusions (the route no longer exists; children never composed it).

## The model (DDD, one noun per layer)

```
Tenant            identity — a NEAR account, linked to a login (ADR 0062)
Namespace         (account, gateway) — the unit of ownership (ADR 0061)
NodeBinding       hostname → tenant namespace, tenancy, status, verification
StageDeployment   stage → namespace, image pin, domain, url, actor, status
Stage (runtime)   the materialized deployment — owned by the SUBSTRATE,
                  never by a table (the substrate is the truth; the ledger
                  is a projection)
Secret            (namespace, name) → sealed value — stays with the api
                  shell's vault (the reconciler consumes it in-process)
```

## Freshness rule (no database in the plugin)

**Verified against the composition code** (2026-12-01): every plugin owns its
own database — its own `DatabaseTag` and URL from its own secrets (ADR 0033/0044,
one PGlite per data dir). The injected `effect/context` carries the plugin's OWN
services; `PluginsClient` reaches other *plugins*; the api shell is the
composition root and is not reachable as a service. A plugin therefore **cannot
yield the api shell's `DatabaseTag`** — an earlier draft of this plan assumed it
could; struck.

The corrected rule: the plugin has **no database at all**. Durable state stays in
the api shell's data plane (shipped in #1206, migrations untouched); the plugin is
the orchestration plane and holds nothing durable:

| State | Lives in | Deployments plugin access |
|---|---|---|
| Node bindings (domains, verification) | api shell `nodes` table | stays in the api shell (the guards + ledger are data-plane); the plugin receives fully-composed descriptors |
| Deployment ledger (actor, status) | api shell `stage_deployments` table | stays in the api shell (route writes it around the delegation) |
| Vault secrets | api shell vault — the reconciler consumes values in-process; unsealed values never cross an ownership boundary | not accessed by the plugin: stage-generated secrets are `Alchemy.Random` + `Fly.Secret` (secrets-as-resources); operator secrets ride the reconciler path |
| Stage inventory | **the substrate itself** (fly apps/machines, docker containers) — fresh per query | the adapter |

Consequence: the plugin boots with **zero migrations and zero durable state**,
is stateless across restarts, and can be swapped/removed without data loss.
The api shell keeps its migrations exactly as shipped in #1206.

**Composition direction (settled by implementation):** the api→plugin direction
is the only one needed. The api route composes the identity env (namespace
guards, vault values, provisioned databases, image pin) and hands the plugin a
complete `RuntimeDescriptor`; the plugin answers with a URL. The
plan's earlier loopback-token idea (`BOS_TENANTS_TOKEN`) is unnecessary —
in-process `pluginsClient` composition already carries the call, and keeping
the guards + ledger in the api routes means the trust model (ADR 0061) is
unchanged.

## The ports (Effect services, one per dependency direction)

```
StageConfig            variables: substrate (docker|fly|railway), region
StageOrchestrator      the HostingAdapter seam, renamed into the plugin's
                       vocabulary (everything-dev/hosting)
```

The remaining ports from the earlier draft (BindingStore, DeploymentLedger,
DomainVerifier, NamespaceGuard, PointerReader) stay in the api shell — they
are the data plane (ADR 0061's trust model reads them in-process), and the
shipped composition showed the plugin doesn't need them. All are
`Context.Service` tags with Layer adapters; routes are `.effect` generators
yielding ports. No `as any`, no substrate types outside
`everything-dev/hosting`.

## Substrate swap + plugin swap

- **Substrate**: the plugin's variables select docker | fly | railway —
  Railway is one more adapter in `everything-dev/hosting` implementing the
  same seam; the plugin never learns which.
- **Plugin swap**: the console mounts at `/deploys` via the plugin ui; the
  api shell's guarded routes delegate. Removing the plugin fails the stage
  routes loud ("not composed") and drops the console — the api shell doesn't
  care.

## What stays in the api shell

- ping/health/testError, the platform DB seam + migrations (nodes,
  stage_deployments, runtime_secrets live there), `tenants.bindings`
  (the routing plane's feed the host resolver fetches — path stability for
  the BindingResolver), `secrets.*` (the vault + rotation), the guarded
  `hosting.stages.*` + `hosting.rollback` routes (guards, ledger, write-back —
  now delegating substrate work), `hosting.listDeploys`.

## Scope

1. ~~Scaffold `plugins/deployments` (no db dir — freshness).~~ Shipped.
2. ~~Move substrate orchestration behind the seam; api routes delegate.~~ Shipped.
3. ~~The api shell keeps `tenants.bindings`, `secrets.*`, `hosting.listDeploys`
   and the guarded routes.~~ Shipped (guards + ledger unchanged).
4. ~~Console: move `/deploys` into the plugin ui; query factories follow the
   composed client; browser spec paths hold (route path unchanged).~~ Shipped.
5. Contract + generated types regenerate; deeper api-slimming (removing the
   stage routes entirely) deferred — the guarded routes are the trust
   boundary and the ledger owner for now.

## Non-goals

- Moving the vault, the reconciler loop, or the host routing feed's storage.
- The wildcard + fly-replay end state (root-on-Fly migration).
- Org/team role refinement (the guard's floor stands).
- Children composing the deployments plugin (a starter-config decision, later).

## Done criteria

- [x] `plugins/deployments` green: typecheck (server + ui), the plugin build,
      the api route tests passing through the composed runtime (docker
      substrate, real container).
- [x] The `/deploys` console serves from the plugin ui with identical
      testids (browser spec paths unchanged).
- [x] The core ui sheds the console route, its query factories, and the
      sidebar entry (plugin nav supplies it).
- [ ] The reconciler loop runs from the plugin; drift surfaces unchanged.
      (Deferred — the loop stays in the api shell this PR; it consumes vault
      values in-process.)
- [ ] CI green on the stacked PR.
