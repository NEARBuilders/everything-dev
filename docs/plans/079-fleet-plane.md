# Plan 079: The fleet plane — `plugins/fleet` (the hosting concept, designed out)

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

The api shell grew a second product inside it: the **fleet plane** — stages,
their domains, their deployments, the reconciliation loop, and the vault that
feeds them. That is a feature with its own lifecycle, its own substrate
coupling, and its own vocabulary. It becomes a plugin. The api shell returns
to slim (ping/health/composition + the platform tables it owns).

**Name: `plugins/fleet`.** The fleet is the set of runtime stages this runtime
operates — the word the tickets already use (fly-hosting 10's "fleet console",
drift on the fleet list). Alternatives considered and rejected: `hosting`
(captures vault + auth-adjacent concerns it doesn't own), `tenants` (identity
is the account layer, not this plane), `provisioner` (a port inside, not the
context).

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

| State | Lives in | Fleet plugin access |
|---|---|---|
| Node bindings (domains, verification) | api shell `nodes` table | loopback to the api's contract routes, authenticated by the shared internal token (`BOS_TENANTS_TOKEN` — the established self-gate pattern) |
| Deployment ledger (actor, status) | api shell `stage_deployments` table | loopback, same auth |
| Vault secrets | api shell vault — the reconciler consumes values in-process; unsealed values never cross an ownership boundary | not accessed by the fleet plugin: stage-generated secrets are `Alchemy.Random` + `Fly.Secret` (secrets-as-resources); operator secrets ride the reconciler path |
| Stage inventory | **the substrate itself** (fly apps/machines, docker containers) — fresh per query | the adapter |

Consequence: the plugin boots with **zero migrations and zero durable state**,
is stateless across restarts, and can be swapped/removed without data loss.
The api shell keeps its migrations exactly as shipped in #1206.

## The ports (Effect services, one per dependency direction)

```
FleetConfig            variables: substrate (docker|fly|railway), region,
                       data (pglite|neon), neonOrgId, watch list, poll interval
StageProvisioner       the HostingAdapter seam, unchanged (everything-dev/hosting)
BindingStore           read/write node bindings (adapter over the injected
                       DatabaseTag today; a published-config source later)
DeploymentLedger       record/list stage deployments (actor attribution)
DomainVerifier         TXT resolution for BYO proof
NamespaceGuard         requireNamespace / linked-account rules (ADR 0061)
PointerReader          the namespace's latest published image pin (deploy history)
```

All ports are `Context.Service` tags with Layer adapters — routes are
`.effect` generators yielding ports; the reconciler is a scoped fiber over
`StageProvisioner` + `PointerReader`. No `as any`, no substrate types outside
`everything-dev/hosting`.

## Substrate swap + plugin swap

- **Substrate**: the fleet plugin's variables select docker | fly | railway —
  Railway is one more adapter in `everything-dev/hosting` implementing the
  same seam; the plugin never learns which.
- **Plugin swap**: the fleet plane's routes mount under the host's gate like
  any plugin; the console's queries follow the generated client types.
  Removing the plugin removes the plane — the api shell doesn't care.

## What stays in the api shell

- ping/health/testError, the platform DB seam + migrations (nodes,
  stage_deployments, runtime_secrets live there — the plugin reads through
  the injected context), `tenants.bindings` (the routing plane's feed the
  host resolver fetches — path stability for the BindingResolver),
  `secrets.*` (the vault + rotation — the reconciler consumes the store
  in-process; moving it would split the reconciler from its data).

## Scope

1. Scaffold `plugins/fleet` from `_template` (no db dir — freshness).
2. Move: `hosting.stages` deploy/status/destroy/list, `hosting.rollback`,
   `hosting.reconcilerStatus` + the reconciler loop, the substrate layer
   wiring. Ports + implementations per the model above.
3. The api shell keeps `tenants.bindings`, `secrets.*`, `hosting.listDeploys`;
   exposes `DatabaseTag`/`SecretsStore`/`DeployHistoryService` to the plugin
   via the injected effect context (verify the composition direction during
   implementation — the every-plugin docs' "calling other plugins
   in-process" pattern).
4. Mount: the plugin mounts at `/fleet` (routes `/fleet/stages/*`,
   `/fleet/nodes/*`); the console's query factories re-point; the CLI's
   `stage list` rpc path follows; the browser spec paths follow.
5. Contract + generated types regenerate; the api shell's hosting/nodes
   routes delete.

## Non-goals

- Moving the vault or the host routing feed's storage.
- The wildcard + fly-replay end state (root-on-Fly migration).
- Org/team role refinement (the guard's floor stands).

## Done criteria

- [ ] `plugins/fleet` green: unit tests for the ports' adapters, route tests
      through the composed runtime, the browser spec re-pointed and green.
- [ ] The api shell slims: no hosting/adapter imports outside the composition.
- [ ] The reconciler loop runs from the plugin; drift surfaces unchanged.
- [ ] CI green on the stacked PR.
