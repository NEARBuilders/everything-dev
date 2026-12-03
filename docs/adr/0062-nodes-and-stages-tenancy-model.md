# 0062 — Nodes and stages: the tenancy model

Date: 2026-12-01. Status: accepted (implements the decision ticket [#1046](https://github.com/everything-project/everything-dev/issues/1046), the hosting amendment on [#1010](https://github.com/everything-project/everything-dev/issues/1010), and the deployment work of plan [078](../plans/078-silo-fly-spike.md)).

## Context

#1046 asked for depth-1 self-serve nodes on the shared host and called for one
ADR recording the decisions. The substrate work (the hosting adapter, plan
078) landed the surrounding machinery first; this record consolidates what
shipped.

## Decisions

1. **A node is a binding row plus a published config.** The `nodes` table in
   the api shell is the framework-owned binding contract; the host resolves
   `<slug>.<zone>` against it by **longest suffix** (the nearest bound
   ancestor), self-gated via `GET /api/tenants/bindings` (`BOS_TENANTS_TOKEN`
   when set). The gateway is the zone — there is no gateway walk.
2. **Tenancy is the binding's field, not a code path.** `tenancy: "shared"`
   (pooled: browser code only, served by the zone's shared host) and
   `tenancy: "dedicated"` (the tenant's own stage). A dedicated binding
   short-circuits before any tenant server config loads on the shared host.
3. **Everything running is a stage.** The platform's own app, a dedicated
   tenant, a future preview — each deployment is one **stage** of the runtime
   stack, materialized by the HostingAdapter (ADR 0035) through alchemy:
   Docker in dev/CI, Fly in production (blue/green, 2 vCPU / 2 GB floor —
   the universal image OOMs smaller). One alchemy state ledger; the alchemy
   CLI and the platform CLI are two surfaces over it.
4. **The domain is derived, then proven when external.** A tenant spawned
   under a zone auto-assigns `<account-first-label>.<zone>`
   (efiz.near → efiz.everything.dev). A hostname outside the runtime's own
   zone (`BOS_GATEWAY`) is a BYO domain: the binding is created `pending`
   with a verification token; the tenant publishes it as a TXT record at
   `_bos-verify.<hostname>`; `nodes/verify` resolves TXT and flips it
   `active`; the stage deploy refuses external domains without an active
   mapping. Own-zone hostnames are operator-controlled and auto-active.
5. **TLS is a resource, not an edge.** A stage's `BASE_URL` is the
   declaration: the stack publishes the DNS record (Cloudflare DNS adapter —
   zone inferred from the hostname) and declares the Fly ACME certificate.
   Unset → `*.fly.dev`. The zone wildcard (`*.zone` via ACME DNS-01) is the
   node-pattern end state, with `fly-replay` routing once the zone host runs
   on Fly — until then tenants route DNS-direct (per-tenant record + cert).
6. **Data is a per-stage choice.** PGlite in-machine (throwaway, zero
   external dependencies) or the stage's own Neon project — two
   copy-on-write branches (Api/Auth) feeding the two-database contract;
   boot migrations apply the schema against them. Project-per-stage keeps
   destroy-leaves-no-residue; a shared parent project with per-tenant forks
   is the scale-up.

## Trust

The namespace is the unit of ownership (ADR 0061): sessions manage the
running runtime's own namespace; API keys manage their mint-time scope. The
console's map/deploy/destroy actions and the secrets surface all carry the
guard; organization/team roles refine it without rework. Sessions also manage
the namespaces of their linked NEAR accounts, and — since the custody deploy
loop (#1251) — the custody wallets the auth plugin registers for them: the
session context carries `near.custodyAccounts`, and the guard's
linked-account leg admits those machine identities, so a browser-only tenant
can map a domain and deploy a stage under its custody account without ever
holding a key.

## Consequences

- The reconciler converges watched runtimes' stages to their published
  pointers; the console's deploy is the same adapter on demand.
- Cross-surface ledger sharing holds while both surfaces run from the same
  repo root; the production shared state store (Postgres-backed) is the
  follow-up that makes ledgers global.
- KEK rotation is a re-wrap job (ADR 0061, direction) — the vault's rows
  re-seal against a proven previous root secret.
