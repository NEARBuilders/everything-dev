---
"everything-dev": minor
---

Silo fly spike (plan 078, re-entry of plan 032 with the #1010 amendment's alchemy vocabulary):

- **Fly hosting substrate** — `everything-dev/hosting/fly` implements the
  `HostingAdapter` seam over the Fly Machines REST API: one silo is one Fly app
  running the universal image env-only, deploy is blue/green (create the new
  machine, health-gate, then release the old), and teardown releases machines
  and the app through the new `SiloTeardown` service (docker: container remove;
  fly: machines + app delete). The api reconciler selects the substrate via
  `hosting.reconciler.substrate` ("docker" | "fly") with the `FLY_API_TOKEN`
  secret; the CLI builds the substrate per command.
- **`bos silo spawn/status/stop/destroy`** — spawn a tenant silo explicitly:
  `bos silo spawn <instance> --account <acct> --gateway <gw> --image <ref> --substrate fly`.
  Spawns generate a per-silo `BETTER_AUTH_SECRET` when none is supplied (printed
  once); the reconciler path delivers vault rows via `withSecrets` as before.
- **Node bindings contract (#1046 slice)** — a `nodes` table in the api shell,
  the self-gated `GET /api/tenants/bindings` the host resolver consumes (gated
  by `BOS_TENANTS_TOKEN` when set), and `POST /api/nodes` + `/api/nodes/remove`
  (session/API-key gated; role and ownership hardening is #1120's surface).
- **Host: longest-suffix binding lookup** — `<slug>.<zone>` hostnames resolve
  against the nearest bound ancestor suffix (depth-1 nodes on a shared host),
  and bindings may carry `hostMode: "silo"` with `siloApp`/`siloUrl`.
- **Host: silo routing** — silo bindings hand the request to the tenant's own
  instance through the substrate (`fly-replay` when the host runs on Fly, a 302
  to the silo URL otherwise; `BOS_SILO_ROUTING` overrides, default auto). The
  host never proxies request bodies. Pooled tenants still contribute browser
  code only — a silo binding short-circuits before any tenant server config is
  loaded on the shared host.
