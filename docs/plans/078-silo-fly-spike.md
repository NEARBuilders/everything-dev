# Plan 078: Silo fly spike — tenant stages on Fly Machines (re-entry of plan 032)

> **Spike plan**: the deliverable is working spike code plus a measured design —
> NOT a deploy-train change. Everything user-facing is gated: the shared host
> only routes to a silo when a binding row says `hostMode: "silo"`, and the CLI
> silo commands are explicit invocations. The reconciler's fly substrate is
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
production destination where a tenant silo is one Fly app (one alchemy stage)
running the universal image env-only.

This spike lands three pieces:

1. **`FlyAdapter`** (`packages/everything-dev/src/services/hosting/fly.ts`) —
   Fly Machines REST API behind the existing `HostingAdapter` seam. A silo is
   one app + one machine; deploy is create-new-then-release-old (never
   stop-then-start); teardown deletes machines then the app. App naming is
   deterministic per instance (`bos-silo-<sanitized>-<hash>`), so the
   reconciler's `current(instance)` observes the same app the CLI spawns.
2. **The binding slice of #1046** — a `nodes` table in the api shell, the
   self-gated `GET /api/tenants/bindings` contract the host resolver has been
   waiting for (#665's resolution), and longest-suffix binding lookup so
   `<slug>.<zone>` resolves against the nearest bound ancestor.
3. **Silo routing** — `hostMode: "silo"` bindings hand the request to the
   tenant's own instance through the substrate: `fly-replay` when the host runs
   on Fly, a 302 to the silo's public URL otherwise. The host never proxies
   request bodies (the #1010 amendment kills plan 032's wholesale proxy).

The silo env contract follows the amendment's §4: a silo boots env-only from the
image with its own identity (`BOS_ACCOUNT`/`BOS_GATEWAY`), its own
`BETTER_AUTH_SECRET` (generated per silo — never the zone's), and no platform
credentials. `bindingEnv({ secretName, url })` stays the env handoff shape.

## What is deliberately NOT here (yet)

- **No alchemy Fly provider package.** The catalog pins `alchemy` 2.0.0-beta.85
  with `@alchemy.run/docker`; no fly provider ships in that pin. The adapter
  speaks the Machines REST API directly, shaped so a `@alchemy.run/fly` provider
  is a later wiring change behind the same seam.
- **No Neon per-tenant branches.** The spike assumes no external DB: the
  universal image runs PGlite in its own data dir (ADR 0038/0044 — one directory,
  one instance, and a silo is exactly one instance). A Neon branch is the natural
  next alchemy resource for durable silos; see the follow-ups.
- **No TLS automation.** Silos answer on `*.fly.dev`. The zone wildcard cert
  (`fly certs add *.zone`) is a morning-setup item, not code.
- **No spawn UI, no organization-role gate on spawn** — the `nodes` create route
  carries session auth only; role/ownership hardening is #1120's surface (and
  #1120 is a security hole that should land before any UI ships secrets through
  it).
- **No hot-swap drain measurement on fly yet** — the coherent-generation
  mechanics (ADR 0049) answer the lifecycle questions once at the seam; this
  spike's blue/green machine replacement is the smallest honest version of it.

## The code

| Piece | File |
| --- | --- |
| Fly API client (Machines REST + GraphQL app fallback) | `packages/everything-dev/src/services/hosting/fly-client.ts` |
| Fly adapter + SiloTeardown | `packages/everything-dev/src/services/hosting/fly.ts` |
| Teardown on the seam | `packages/everything-dev/src/services/hosting/adapter.ts` |
| Docker teardown | `packages/everything-dev/src/services/hosting/docker.ts` (`dockerSiloTeardownLayer`, `dockerHostingLayers`) |
| Substrate selection (api reconciler) | `api/src/index.ts` (`hosting.reconciler.substrate` + `FLY_API_TOKEN` secret) |
| Substrate selection (CLI) | `packages/everything-dev/src/handlers/silo.ts` (per-command layer construction) |
| CLI commands | `bos silo spawn/status/stop/destroy` |
| Nodes table + migration | `api/src/db/schema.ts`, `api/src/db/migrations/0002_*` |
| Bindings contract + nodes routes | `api/src/contract.ts`, `api/src/index.ts` |
| Longest-suffix lookup | `host/src/services/binding-resolver.ts` |
| Silo routing | `host/src/services/silo-routing.ts`, wired in `tenant-runtime.ts`, `ssr-render.ts`, `static-proxy.ts` |
| Internal token (self-gate) | `BOS_TENANTS_TOKEN` env, sent by the resolver, required by the route when set |

## Morning runbook

> **Docker-substrate smoke verified end-to-end** (2026-12-01): spawn →
> health-gated URL → idempotent converge (0.63s) → stop → destroy, against the
> local universal image (`bos-regression-ssr:*`). The universal image listens
> on **PORT=4100** — the adapters' default port is 4100 for exactly that
> reason; pass `--image <ref>` for anything else.

Setup (things only a human can do):

```sh
# 1. A Fly API token with machine-scope (fly tokens machines or the dashboard),
#    the org slug you want silos in, and a public universal image.
export FLY_API_TOKEN="..."
export FLY_ORG="your-org-slug"
# image: the platform train pushes ghcr.io/<repo>:latest — or any digest pin.
```

Run:

```sh
pnpm install                # worktree needs its own node_modules
pnpm run setup              # toolchain self-heal + hooks (idempotent)

# Spawn a silo (fly substrate). This creates the Fly app + machine, boots the
# universal image env-only, and health-gates https://<app>.fly.dev/health.
bos silo spawn test-silo \
  --account silo-test.near --gateway silo-zone.example \
  --image ghcr.io/<repo>:latest \
  --substrate fly --org "$FLY_ORG"

# Observe / stop / release.
bos silo status test-silo --substrate fly
bos silo stop test-silo --substrate fly
bos silo destroy test-silo --substrate fly

# Docker substrate needs nothing but a local docker daemon:
bos silo spawn local-silo --account silo-test.near --gateway silo-zone.example \
  --image ghcr.io/<repo>:latest --substrate docker
```

Reconciler mode (silos converge from published pointers instead of CLI args):
set in `bos.app.ts`'s api section (or wherever the api plugin's variables are
authored): `hosting.reconciler = { substrate: "fly", fly: { org: "…" }, watch:
[{ account, gateway }] }`, plus the `FLY_API_TOKEN` secret.

Route a node end-to-end (the piece to eyeball in the morning):

1. Create the binding row: `POST /api/nodes` with
   `{ hostname: "app.silo-zone.example", zone: "silo-zone.example",
   tenantAccountId: "silo-test.near", gateway: "silo-zone.example",
   hostMode: "silo", siloApp: "bos-silo-test-silo-<hash>", siloUrl: "https://bos-silo-test-silo-<hash>.fly.dev" }`
   (session or API key required).
2. Boot the host with `BOS_SILO_ROUTING=redirect` (local default) and open
   `http://app.silo-zone.example:<ui-port>` — expect a 302 to the silo URL.
3. On a fly-hosted zone host, `BOS_SILO_ROUTING=replay` (the default when
   `FLY_APP_NAME` is set) returns `fly-replay: app=…` and the edge replays —
   requires the zone wildcard cert on the host app and both apps in one org.

Measurements to record here (spike exit):

- [x] Cold start (docker substrate, image local, universal image): **5.7s**
      `bos silo spawn` → `/health` 200 — alchemy apply + container boot +
      health-gate. On Fly expect the registry pull to dominate (unmeasured
      until credentials exist).
- [x] Converge no-op (same descriptor incl. secret): **0.63s**, container not
      recreated, URL stable — the alchemy plan diff took the no-op path.
- [x] Blue/green image change (fly adapter): unit-tested — new machine healthy
      before the old is released (live measurement pending fly credentials).
- [x] Stop/start and drift notice on `/health` (`pendingRestart`): docker stop
      parks the container; `silo spawn` reconverges and restarts it.
- [ ] Replay latency vs direct (when the host runs on fly)

## Expected friction points (bridging bugs to expect in the morning)

1. **Machines API path drift.** `POST /v1/apps` (app create) may 404 on the live
   API — the client falls back to GraphQL `appCreate` automatically, so watch
   for both requests in the first spawn. If the machines API's app create is
   gone entirely, the GraphQL path carries it.
2. **`fly-replay` acceptance.** The target app must be in the same org as the
   host app; restrict with `fly-replay-src` later. Body-size limit is ~1 MB —
   uploads go direct to storage (amendment §2).
3. **`BETTER_AUTH_SECRET` delivery.** `bos silo spawn` generates and prints one
   per silo; for converging spawns store it in the secrets vault first
   (`bos secrets set --account … --gateway … --name BETTER_AUTH_SECRET`) — the
   reconciler delivers vault rows via `withSecrets`; a vault-less redeploy
   generates a fresh secret and invalidates silo sessions.
4. **Schema generation.** `drizzle.config.ts` resolves `everything-dev/db` from
   dist — run `pnpm --filter everything-dev build` before `db:generate` in a
   fresh checkout.
5. **The `*.fly.dev` cert** for a fresh app is issued lazily by the edge; the
   first health poll may hit a provisioning interstitial.
6. **RESOLVED in the smoke: the port contract.** The universal image sets
   `PORT=4100` (its default), so both adapters default to internal port 4100.
   A spawn against a non-universal image (e.g. nginx) needs the adapter's
   `containerPort`/`internalPort` override.

## Done criteria

- [x] Fly adapter passes its unit tests against a fake Machines API (deploy
      idempotency, blue/green replacement, teardown, restart semantics)
- [x] Binding resolver longest-suffix + silo fields tested; tenant-runtime
      short-circuits silo bindings without loading tenant server config
- [x] `bos silo spawn/status/stop/destroy` wired end-to-end (docker + fly)
- [x] No default-path behavior change: routing only for `hostMode: "silo"`
      rows; reconciler fly substrate only behind `substrate: "fly"`
- [ ] Measured numbers recorded (morning run)
- [ ] README row updated to DONE with the verdict

## Follow-ups (not this spike)

- **#1046 decisions 2 (sessions/handoff) and the ADR** — the node-scoped
  session model (dynamic base URL, one-time token, OAuth 2.1 for silos) is the
  next big surface and deserves its own daylight.
- **#1120** — secrets route ownership; the deployment UI rides on it.
- **Neon per-tenant branches** as an alchemy resource for durable silos.
- **Zone wildcard certs + DNS adapters** (amendment §3) when custom zone
  domains arrive.
- **Fleet console (fly-hosting 10)** — silo health/drift surfacing.
- **`@alchemy.run/fly` provider adoption** when the catalog pins a version that
  ships it; until then the REST client is the substrate coupling.
