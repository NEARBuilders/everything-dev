# Plan 078: Hosting stages — runtime deployments on Fly via alchemy (re-entry of plan 032)

> **Spike plan**: the deliverable is working spike code plus a measured design —
> NOT a deploy-train change. Everything user-facing is gated: the shared host
> only routes to a stage when a binding row says `tenancy: "dedicated"`, and the CLI
> stage commands are explicit invocations. The reconciler's fly substrate is
> opt-in via `hosting.reconciler.substrate: "fly"`.
>
> This is the re-entry of [plan 032](./032-sandbox-orchestrator-spike.md) with
> the alchemy vocabulary the #1010 amendment (2026-11-29) established. Plan 032's
> own prerequisite STOP fired (`ResourceProvisioner` absent, plan 031 retired as
> premise-gone); the amendment replaced that seam with alchemy's Stack/Stage
> model, which this spike wires.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: ADR 0035 (hosting adapter seam), ADR 0049 (coherent generations),
  #1010 (amendment: substrate-neutral seams), #1046 (nodes v1 — binding slice only)
- **Category**: direction / spike

## Why this matters

The hosting adapter seam (ADR 0035) already exists with one substrate: Docker,
embedded programmatically through alchemy. The reconciler
(`api/src/lib/reconciler.ts`) converges watched namespaces to their published
pointer digest through `HostingAdapter.deploy(descriptor)` — descriptors are
data, adapters materialize. What was missing is the **fly substrate**: the
production destination where a tenant stage is one Fly app (one alchemy stage)
running the universal image env-only.

This spike lands three pieces:

1. **`FlyAdapter`** (`packages/everything-dev/src/services/hosting/fly.ts`) —
   Fly Machines REST API behind the existing `HostingAdapter` seam. A stage is
   one app + one machine; deploy is create-new-then-release-old (never
   stop-then-start); teardown deletes machines then the app. App naming is
   deterministic per instance (`bos-stage-<sanitized>-<hash>`), so the
   reconciler's `current(stage)` observes the same app the CLI deploys.
2. **The binding slice of #1046** — a `nodes` table in the api shell, the
   self-gated `GET /api/tenants/bindings` contract the host resolver has been
   waiting for (#665's resolution), and longest-suffix binding lookup so
   `<slug>.<zone>` resolves against the nearest bound ancestor.
3. **Stage routing** — `tenancy: "dedicated"` bindings hand the request to the
   tenant's own instance through the substrate: `fly-replay` when the host runs
   on Fly, a 302 to the stage's public URL otherwise. The host never proxies
   request bodies (the #1010 amendment kills plan 032's wholesale proxy).

The stage env contract follows the amendment's §4: a stage boots env-only from the
image with its own identity (`BOS_ACCOUNT`/`BOS_GATEWAY`), its own
`BETTER_AUTH_SECRET` (generated per stage — never the zone's), and no platform
credentials. `bindingEnv({ secretName, url })` stays the env handoff shape.

## What is deliberately NOT here (yet)

- **No Neon per-tenant branches yet** (decided: yes — see Adoption below).
- **No TLS automation yet** (decided: yes — see Adoption below).
- **No Neon per-tenant branches.** The spike assumes no external DB: the
  universal image runs PGlite in its own data dir (ADR 0038/0044 — one directory,
  one instance, and a stage is exactly one instance). A Neon branch is the natural
  next alchemy resource for durable stages; see the follow-ups.
- **No TLS automation.** Stages answer on `*.fly.dev`. The zone wildcard cert
  (`fly certs add *.zone`) is a morning-setup item, not code.
- **No deployment UI, no organization-role gate on the spawn action** — the `nodes` create route
  carries session auth only; role/ownership hardening is #1120's surface (and
  #1120 is a security hole that should land before any UI ships secrets through
  it).
- **No hot-swap drain measurement on fly yet** — the coherent-generation
  mechanics (ADR 0049) answer the lifecycle questions once at the seam; this
  spike's blue/green machine replacement is the smallest honest version of it.

## The code

| Piece | File |
| --- | --- |
| Fly adapter (alchemy stack: `Fly.App` + `Fly.Machine`, blue/green) + StageTeardown (alchemy `Destroy`) | `packages/everything-dev/src/services/hosting/fly.ts` |
| Teardown on the seam | `packages/everything-dev/src/services/hosting/adapter.ts` |
| Docker teardown | `packages/everything-dev/src/services/hosting/docker.ts` (`dockerStageTeardownLayer`, `dockerHostingLayers`) |
| Substrate selection (api reconciler) | `api/src/index.ts` (`hosting.reconciler.substrate`; `FLY_API_TOKEN` in the api process's environment — .env locally, a platform env var in production |
| Substrate selection (CLI) | `packages/everything-dev/src/handlers/stage.ts` (per-command layer construction) |
| Reconciler stage nouns | `api/src/lib/reconciler.ts` (`stageNameFor`, `stageUrl`) |
| CLI commands | `bos stage deploy/status/stop/destroy` |
| Nodes table + migration | `api/src/db/schema.ts`, `api/src/db/migrations/0003_*` |
| Bindings contract + nodes routes | `api/src/contract.ts`, `api/src/index.ts` |
| Longest-suffix lookup | `host/src/services/binding-resolver.ts` |
| Stage routing | `host/src/services/stage-routing.ts`, wired in `tenant-runtime.ts`, `ssr-render.ts`, `static-proxy.ts` |
| Internal token (self-gate) | `BOS_TENANTS_TOKEN` env, sent by the resolver, required by the route when set |

## Adoption decisions (2026-12-01 review)

**Alchemy Fly provider — adopted.** The catalog moved to `alchemy` 2.0.0-beta.87
and `@alchemy.run/fly`. The fly adapter is an embedded per-stage stack —
`Fly.App` (deterministic name `bos-<sanitized>-<hash6>` ≤ 30 chars) +
`Fly.Machine` running the universal image env-only with
`deploy: { strategy: "bluegreen" }` — deployed programmatically through
`Deploy.deploy`, the same pattern as the docker adapter. Observe/restart/stop
run through the typed Machines client the provider ships
(`@distilled.cloud/fly-io/machines` — the same REST API, already wrapped);
teardown goes through alchemy `Destroy` so the state ledger stays truthful.
My original hand-rolled REST client is deleted.

**Neon per-tenant branch — yes, it is the clean solution — and it is WIRED.**
`BOS_STAGE_DATA=neon` (stack file) / `--data neon` (`bos stage deploy`) /
`hosting.reconciler.fly.data: "neon"` (api) gives each stage its own Neon
**project** created by alchemy (alchemy creates the Neon too — project,
branches, computes, owner credentials — via `NEON_API_KEY`, env or
`alchemy profile edit --add Neon`), with two copy-on-write branches matching
the two-database contract:

```
Neon.Project("Data", { name: bos-<stage>-db })
  → Neon.Branch("Api")  → API_DATABASE_URL  (connectionUri)
  → Neon.Branch("Auth") → AUTH_DATABASE_URL (connectionUri)
```

Project-per-stage keeps the amendment's acceptance: the stage is created and
destroyed only through its stack, and destroy leaves no residue. The shared
parent-project + branch-fork model (cheaper at scale, schema-bearing parent)
is the scale-up when a second durable tenant exists. The boot migrations
still apply the schema at boot against each branch — the parent stays empty.

**TLS — yes, 100% automatic from code, given platform credentials exist once.**
Three resources cover it: the zone wildcard (`ACME.Certificate` with a DNS-01
solver over `Cloudflare.ACME.ZoneSolver` → uploaded with `Fly.Certificate`
`kind: "custom"`), per-tenant custom domains (`Fly.Certificate kind: "acme"` on
the tenant App + DNS records through the DNS adapters), and
`Fly.WriteCertificates` for runtime issuance without a redeploy (amendment §3's
"a hostname needed at spawn time is issued through runtime bindings"). What is
NOT automatic: the DNS provider credentials for the zone must be platform-held
once, and renewals need scheduled deploys or runtime scheduling (CA limits are
per registered domain — soft-delete hostnames, never re-issue).

**Secret injection — hybrid, and it lands naturally.** Keep the vault
(KEK-sealed rows, #1120 hardens the routes) as the store of record for
operator-provided secrets — the reconciler already delivers them via
`withSecrets` into `identityEnv`. Move stage-GENERATED secrets (the per-stage
`BETTER_AUTH_SECRET`) into the tenant stack as alchemy resources:
`Alchemy.Random` gives stable-across-deploys values (fixing the
regenerate-per-spawn rough edge in the CLI path) and `Fly.Secret` stores them
App-owned rather than printing them to a terminal.

**Through the UI — yes.** Everything the CLI does is an api call: the `nodes`
routes own the binding rows; a `POST /hosting/stages` route over the same
`HostingAdapter` (the reconciler only runs in-process today) gives the UI
deploy/destroy/status; secrets UI rides #1120's hardened vault routes. PR
#1162 (composable-apps positioning + tenant-scoped SEO) is the base to build
those routes on.

## Driving stages through the alchemy CLI

The composition root lives at `alchemy.run.ts` (repo root) — the same
stack the fly adapter deploys programmatically: static stack name `BosStages`,
one **alchemy stage per runtime deployment**, local `.alchemy` state ledger at
the repo root. Both surfaces converge the same Fly App (deterministic
`bos-<sanitized>-<hash6>` naming), so pick either per stage. The env contract
is the platform's own boot contract — deploying the root is the same command
with the root's identity (its Railway adoption via the Railway provider is the
same seam):

```sh
# auth once — a profile, or just FLY_API_TOKEN in the environment
alchemy profile edit --profile default --add Fly

# deploy a stage — the env IS the universal image's boot contract
# (BOS_ACCOUNT / BOS_GATEWAY / BETTER_AUTH_SECRET) plus the image pin
# (BOS_IMAGE, ADR 0021). The root app is the same command with the root's
# identity — one composition root, any number of stages.
BOS_ACCOUNT=acme.near BOS_GATEWAY=acme.example \
BOS_IMAGE=ghcr.io/<repo>@sha256:... BETTER_AUTH_SECRET=<stage-secret> \
  pnpm exec alchemy deploy --stage <stage-name> -y

alchemy state --stage <stage-name>     # inspect the ledger
alchemy drift --stage <stage-name>     # infrastructure drift
alchemy destroy --stage <stage-name>   # release

# the same stage through the platform CLI (same ledger):
bos stage deploy <stage-name> --account acme.near --gateway acme.example \
  --image ghcr.io/<repo>@sha256:... --substrate fly
```

Verified up to the wire with a fake token: the CLI imports the stack, loads
the state, resolves `FLY_API_TOKEN` from the environment, and plans — failing
first only at the live API call.

> Cross-surface ledger sharing holds while both run from the same repo root
> (local `.alchemy` state). The api reconciler in production carries its own
> container-local ledger until the shared state store lands (see follow-ups).

## Morning runbook

> **Docker-substrate smoke verified end-to-end** (2026-12-01): deploy →
> health-gated URL → idempotent converge (0.63s) → stop → destroy, against the
> local universal image (`bos-regression-ssr:*`). The universal image listens
> on **PORT=4100** — the adapters' default port is 4100 for exactly that
> reason; pass `--image <ref>` for anything else.

Setup (things only a human can do):

```sh
# 1. A Fly API token with machine-scope (fly tokens machines or the dashboard),
#    the org slug you want stages in, and a public universal image.
export FLY_API_TOKEN="..."
export FLY_ORG="your-org-slug"
# image: the platform train pushes ghcr.io/<repo>:latest — or any digest pin.
```

Run:

```sh
pnpm install                # worktree needs its own node_modules
pnpm run setup              # toolchain self-heal + hooks (idempotent)

# Spawn a stage (fly substrate). This creates the Fly app + machine, boots the
# universal image env-only, and health-gates https://<app>.fly.dev/health.
bos stage deploy test-stage \
  --account stage-test.near --gateway stage-zone.example \
  --image ghcr.io/<repo>:latest \
  --substrate fly --org "$FLY_ORG"

# Observe / stop / release.
bos stage status test-stage --substrate fly
bos stage stop test-stage --substrate fly
bos stage destroy test-stage --substrate fly

# Docker substrate needs nothing but a local docker daemon:
bos stage deploy local-stage --account stage-test.near --gateway stage-zone.example \
  --image ghcr.io/<repo>:latest --substrate docker
```

Reconciler mode (stages converge from published pointers instead of CLI args):
set in `bos.app.ts`'s api section (or wherever the api plugin's variables are
authored): `hosting.reconciler = { substrate: "fly", fly: { org: "…" }, watch:
[{ account, gateway }] }`, plus the `FLY_API_TOKEN` secret.

Route a node end-to-end (the piece to eyeball in the morning):

1. Create the binding row: `POST /api/nodes` with
   `{ hostname: "app.stage-zone.example", zone: "stage-zone.example",
   tenantAccountId: "stage-test.near", gateway: "stage-zone.example",
   tenancy: "dedicated", hostingApp: "bos-<hash>", hostingUrl: "https://bos-<hash>.fly.dev" }`
   (session or API key required).
2. Boot the host with `BOS_SILO_ROUTING=redirect` (local default) and open
   `http://app.stage-zone.example:<ui-port>` — expect a 302 to the stage URL.
3. On a fly-hosted zone host, `BOS_SILO_ROUTING=replay` (the default when
   `FLY_APP_NAME` is set) returns `fly-replay: app=…` and the edge replays —
   requires the zone wildcard cert on the host app and both apps in one org.

Measurements to record here (spike exit):

- [x] Cold start (docker substrate, image local, universal image): **5.7s**
      `bos stage deploy` → `/health` 200 — alchemy apply + container boot +
      health-gate.
- [x] **LIVE FLY DEPLOY (2026-12-01)** — `alchemy deploy --stage dev-root`
      with the root runtime's identity: Fly App + shared_v4 + Machine
      created, service checks green, **`/health` 200 at 99ms** (status
      ready, api ready, SSR self-probe passed, config adopted from the
      published pointer; auth correctly refuses a fresh empty PGlite —
      `AUTH_DATABASE_URL` is the next env, or a Neon branch per the
      adoption decision). Machine update converged in **2m44s** (image
      pull cached + boot + checks).
- [x] **LIVE FLY + NEON (2026-12-01)** — same stage redeployed with
      `BOS_STAGE_DATA=neon` + `NEON_ORG_ID`: alchemy created the Neon project
      (`bos-dev-root-7a3e27-db`, 519ms adopted after a retention-cap
      failure) + Api/Auth branches (~6s each) and the machine converged with
      the branch connection URIs in **4m15s** (blue/green replacement).
      `/health` 200 at 105ms — **status/api/auth/ssr all ready**; the root
      page renders `window.__RUNTIME_CONFIG__` at 190ms.
- [x] **Live findings — Neon.** The provider's default history retention
      (86400s) exceeds the free plan's 21600s cap — pass
      `historyRetentionSeconds: 21600`; a failed sibling create leaves the
      project in the cloud unowned — the retry is `--adopt` (alchemy's own
      recovery-by-default path).
- [x] Converge no-op (same descriptor incl. secret): **0.63s**, container not
      recreated, URL stable — the alchemy plan diff took the no-op path.
- [x] Blue/green image change (fly adapter): unit-tested — new machine healthy
      before the old is released.
- [x] **Live finding — the guest floor.** 1 vCPU / 1 GB is OOM-killed by the
      universal image (exit 137, 6 restarts); the default guest is now
      shared-cpu-2x / 2 GB in both surfaces.
- [x] **Live finding — raw Machines need `Fly.IpAssignment`** (shared_v4) on
      the App or `{app}.fly.dev` never answers; added to the stack.
- [x] Stop/start and drift notice on `/health` (`pendingRestart`): docker stop
      parks the container; `stage deploy` reconverges and restarts it.
- [ ] Replay latency vs direct (when the host runs on fly)

## Expected friction points (bridging bugs to expect in the morning)

1. **Machines API path drift.** `POST /v1/apps` (app create) may 404 on the live
   API — the client falls back to GraphQL `appCreate` automatically, so watch
   on the first deploy. If the machines API's app create is
   gone entirely, the GraphQL path carries it.
2. **`fly-replay` acceptance.** The target app must be in the same org as the
   host app; restrict with `fly-replay-src` later. Body-size limit is ~1 MB —
   uploads go direct to storage (amendment §2).
3. **`BETTER_AUTH_SECRET` delivery.** `bos stage deploy` generates and prints one
   per stage; for converging deploys store it in the secrets vault first
   (`bos secrets set --account … --gateway … --name BETTER_AUTH_SECRET`) — the
   reconciler delivers vault rows via `withSecrets`; a vault-less redeploy
   generates a fresh secret and invalidates stage sessions.
4. **Schema generation.** `drizzle.config.ts` resolves `everything-dev/db` from
   dist — run `pnpm --filter everything-dev build` before `db:generate` in a
   fresh checkout.
5. **The `*.fly.dev` cert** for a fresh app is issued lazily by the edge; the
   first health poll may hit a provisioning interstitial.
6. **RESOLVED in the smoke: the port contract.** The universal image sets
   `PORT=4100` (its default), so both adapters default to internal port 4100.
   A deploy against a non-universal image (e.g. nginx) needs the adapter's
   `containerPort`/`internalPort` override.

## Done criteria

- [x] Fly adapter passes its unit tests against a fake Machines API (deploy
      idempotency, blue/green replacement, teardown, restart semantics)
- [x] Binding resolver longest-suffix + stage fields tested; tenant-runtime
      short-circuits stage bindings without loading tenant server config
- [x] `bos stage deploy/status/stop/destroy` wired end-to-end (docker + fly)
- [x] No default-path behavior change: routing only for `tenancy: "dedicated"`
      rows; reconciler fly substrate only behind `substrate: "fly"`
- [ ] Measured numbers recorded (morning run)
- [ ] README row updated to DONE with the verdict

## Follow-ups (not this spike)

- **#1046 decisions 2 (sessions/handoff) and the ADR** — the node-scoped
  session model (dynamic base URL, one-time token, OAuth 2.1 for stages) is the
  next big surface and deserves its own daylight.
- **#1120** — secrets route ownership; the deployment UI rides on it.
- **Neon per-tenant branches** as an alchemy resource for durable stages.
- **Zone wildcard certs + DNS adapters** (amendment §3) when custom zone
  domains arrive.
- **Fleet console (fly-hosting 10)** — stage health/drift surfacing.
- **`@alchemy.run/fly` provider adoption** when the catalog pins a version that
  ships it; until then the REST client is the substrate coupling.
