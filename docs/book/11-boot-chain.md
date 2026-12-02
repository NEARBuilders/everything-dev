---
title: "11 · The boot chain"
description: How a published runtime comes up — an image that carries nothing, an identity that selects the config, FastKV and the CDN that supply it, a federation boot that assembles the stack in one process, and a tenant resolution that runs per request. Provider-generic by construction.
order: 110
tags:
  - book
---

# 11 · The boot chain

Publishing produces; boot consumes. One sequence — image → identity → config →
bundles → federation → plugins → tenants — turns a published runtime into a serving
process, and it is the same sequence everywhere: a Railway service, `docker run` on a
laptop, the smoke gate. This chapter is provider-generic. Railway appears once, in the
hosting contract at the end, as an instance of the contract — never as the
architecture.

## The chain at a glance

| # | Stage | Input | Output | How it fails |
|---|---|---|---|---|
| 1 | Image | — | Node and the framework dists, nothing else | at build time |
| 2 | Identity | env, or a mounted config | which runtime to boot | fail-loud before any fetch |
| 3 | Config fetch | `bos://<account>/<gateway>` | the runtime config | `StartFetchFailed` · `StartRemoteConfigMissing` |
| 4 | Bundle fetch | the config's pins | verified bytes | bounded retry, then fail-loud |
| 5 | Federation boot | the host slot's URL | `runServer` serving | named stage + URL, deadline-bounded |
| 6 | Plugins | the DAG, api last | the `pluginsClient` map | contained; visible at `/health` |
| 7 | Tenants | each request's hostname | an effective runtime config | per-request, permission-gated |

## 1 · The image carries nothing

The runtime stage of the [universal image](../../Dockerfile) holds three package dists
(`everything-dev`, `every-plugin`, `better-near-auth`) and their node_modules — and
nothing else. The build strips the workspaces, the authored descriptor
(`bos.app.ts`/`bos.dev.ts`), and any staged bundles: no `BOS_BUNDLE_DIR`, no
`BOS_BUNDLE_CACHE_DIR`, no baked config. The point is a pin-divergence bug that once
shipped: when the image staged its own dists, the SSR host rendered its own hashed
filenames while browsers fetched the published CDN pins — 404s and broken hydration.
Exactly one build of the runtime's bytes now exists anywhere: the deploy train's, on
the CDN ([ADR 0020](../adr/0020-child-bundle-storage-r2.md),
[ADR 0021](../adr/0021-universal-runtime-image.md)).

The image's CMD is one line: `node …/everything-dev/dist/cli.mjs start --no-interactive
--port ${PORT:-3000}` — `bos start`, no arguments, one process. The regression-fixture
image is a different target with staged dists and a baked config; it exists for the
browser suites, never for deployment.

## 2 · Identity resolution

`bos start` decides its config source before touching the network
([`resolveStartConfigSource`](../../packages/everything-dev/src/services/start/source.ts)):

| Source | How | Wins over |
|---|---|---|
| An explicit config | `--config-path`, or a `bos.config.json` mounted at `/app` | everything |
| The registry identity | `BOS_ACCOUNT` + `BOS_GATEWAY` env | the working directory's authored config |
| Nothing | — | `StartConfigMissing`, fail-loud |

An explicit config path is the operator's declared truth: the pointer watch is
disabled for that boot (`BOS_SNAPSHOT_WATCH_INTERVAL_MS=0`), so a live registry cannot
adopt a foreign generation mid-run. Identity-driven boots keep the watch — adopting
published changes is its feature.

The boot then collects the environment the runtime declares: required secrets from
every slot (host, auth, api, plugins), missing ones reported as warnings in the start
summary, and the serving origin — `CORS_ORIGIN`/`BASE_URL` derived from the configured
domain, with a localhost origin in a registry boot treated as a stray dev leftover:
warned and dropped.

## 3 · The config fetch

With an identity, `bos start` fetches `apps/<account>/<gateway>/bos.config.json` from
FastKV — an HTTP GET against the registry wire
([ADR 0040](../adr/0040-registry-wire-cutover.md)), walking the `extends` chain node by
node under a bounded per-attempt deadline. Absent and unreachable are distinct
answers: a 404 is "nothing published here", anything else (network failure, timeout,
a non-404 error response, an unreadable body) is the registry being down —
`RegistryError` kind `unreachable`, never silently read as "no config".

The failure surfaces carry the expected URL:

- transport failure → `StartFetchFailed` — named with the exact FastKV URL,
- nothing published → `StartRemoteConfigMissing` — verify the account, gateway, and
  publish state,
- no source at all → `StartConfigMissing`.

One rung sits under the fail-loud fetch: the **approved boot snapshot**
([ADR 0041](../adr/0041-boot-snapshot.md)). Transport failures fall back to the last
composition this host verified, persisted on disk, digest-rechecked without the
network; a definitive "no config" never consults it, and `BOS_SNAPSHOT_BOOT=never`
disables the rung. The trust story — two-plane boot, adopt, rollback — is
[10 · Verification](10-verification.md)'s. The composition lockfile stamps the boot's
remote pins before anything loads, and a stale lockfile degrades to warnings — CI's
`bos lock --check` owns enforcement, so a stale lockfile must never brick a restart
([ADR 0042](../adr/0042-composition-lockfile.md)).

## 4 · The bundle fetch

Every boot-time byte — manifests, remote entries, module chunks — moves through one
layered fetch policy, installed as a global fetch interceptor:
**staged disk → network → an explicitly opted-in stale-if-error cache**
([`installBundleFetchFromEnv`](../../packages/everything-dev/src/services/resolution/resolver.ts)).
In the CDN-only image the disk tiers are unconfigured, so the policy is network-only
— and the network tier itself is bounded:

- one attempt deadline (30 s default; each call site may tune it),
- 429/5xx statuses and network errors retry on a capped exponential schedule
  (250 ms base, 5 s cap, four attempts) — a cold boot must survive one edge hiccup,
- non-GETs and caller-initiated cancellations never spend the schedule.

The cache half is **never implicit**. A cache that activates itself can serve
pre-reset bundles after a deploy or a rollback — the exact bug the tier existed to
prevent — so `BOS_BUNDLE_CACHE_DIR` is an operator opt-in via `docker run -e`, its
hits marked `x-bundle-cache: stale`. Transient CDN blips are the retry schedule's job;
a real outage fails loud instead of serving last-known-good bytes nobody asked for.

## 5 · The federation boot

The orchestrator loads the host itself the way it loads every remote — through
Module Federation, in-process
([`spawnRemoteHost`](../../packages/everything-dev/src/services/boot/host-module.ts)):

1. **Resolve the pin.** The host slot's `digest` (stamped by the release composition,
   [ADR 0034](../adr/0034-platform-release-manifest.md)) selects the manifest document
   at the pin's immutable coordinates, not the mutable slot root.
2. **Fetch the manifest.** `mf-manifest.json` — the entry contract since the
   fixed-name `remoteEntry.js` retired — under a 10 s deadline and a transient-only
   retry budget; a failed fetch fails loud with the URL and status.
3. **Register and load.** `registerRemote({ name: "host", … })`, then
   `loadRemoteModule("host/Server")` under a 60 s deadline. A shared-singleton skew
   between the host bundle and the image fails here, named, with the two-plane
   identities and the remediation (`bos upgrade && bos deploy`) in the error detail —
   the same disagreement `bos mf check` reports.
4. **Serve.** `runServer(...)` starts the Hono server; readiness is awaited under a
   120 s deadline.

The SSR composition is part of boot, not first request: the host composes the route
tree from every UI remote's manifest before `/health` registers, so "composing" never
reaches a response. A failed composition logs, marks health degraded — and in
production exits, so the deploy rolls back instead of serving a half-tree.

## 6 · Two-phase plugins

Plugins load in DAG order — topological sort over the declared `dependsOn`, with the
api slot implicitly dependent on the other backend slots so it sorts last
([`planAttachments`](../../host/src/services/plugins.ts)):

- **Phase 1** wires the call-only attachments' clients first (they never
  federation-load), then loads every non-api plugin, each receiving the
  `pluginsClient` entries of the plugins it declared. A plugin whose bytes another
  plugin reuses loads once — singleton keys reuse the entry.
- **Phase 2** loads the api plugin with the full `pluginsClient` map. Each entry
  carries `{ client, router }` — a typed client factory plus the raw implemented
  router — so a plugin calls another plugin's routes in process, no HTTP hop, and the
  base API composes every plugin's contract.

Failure is contained, never silent: a failed plugin records a failed client entry in
the map, and the classification (kind, retryable, suggestion) lands in `/health`'s
`failures`. The host keeps serving the plugins that loaded.

## 7 · Per-request tenant resolution

The host boots once from the base runtime; each request resolves its own runtime view
([`resolveRequestRuntime`](../../host/src/services/tenant-runtime.ts)):

- The request's hostname walks the **binding resolver** — the API's
  `/api/tenants/bindings`, cached 30 s, failures held 10 s. The base hostname (and
  localhost) short-circuits to the base runtime; a 404 from the endpoint means "no
  tenants configured", and every non-base hostname serves the base runtime rather than
  a sitewide 500.
- A binding carries **permissions and status, never capability**:
  `allowUiOverrides`, `allowBackendOverrides`, `allowSsr`, and a status
  (`suspended` → 503, `pending_deletion` → 410). Whether SSR is possible at all
  is read from the tenant's effective config — a verified SSR pin — not from
  the binding.
- The tenant's own config is fetched from FastKV (`bos://<tenant>/<gateway>`) and must
  **extend the base runtime** — lineage is verified, not assumed.
- The effective config is the base with the permitted overrides applied — the tenant
  UI, and the UI of plugins that already exist. Anything the tenant overrides is
  verified by SRI against the pins recorded in the tenant config before it is served,
  blocking by default.
- SSR follows the one composition rule: the tenant renders server-side when its
  effective config carries a verified SSR pin and the binding allows SSR.
  `allowSsr: false` strips the SSR pins from the tenant's view — pin-removal-as-policy —
  so the tenant renders client-side, on the same composed host. A config with an ssr URL
  but no integrity digest is not a pin; it renders CSR like an absent one.
  ([ADR 0063](../adr/0063-ssr-composition-pin.md))

## The hosting-provider contract

The boot chain above runs on a plain contract. Any host that can:

- **run the image** — one container, one process, `docker run` is the entire
  substrate surface,
- **pass identity env** — `BOS_ACCOUNT`/`BOS_GATEWAY` (or mount a `bos.config.json`),
- **pass secrets as env** — the runtime declares what it needs; the operator supplies
  them,
- **expose one TCP port** — `PORT` (default 3000); databases and CDN bytes are
  outbound connections, not inbound services,
- **probe `/health`** — the image's own `HEALTHCHECK` uses Node's fetch, no curl; the
  endpoint answers `ready` or `degraded` with per-slot detail, and 503 only when the
  SSR composition failed,

… boots the platform identically. Nothing about Railway is load-bearing: the deploy
train repoints a Railway service to the pushed digest and redeploys it, which is one
adapter speaking one provider's vocabulary — the seam the hosting adapter abstracts as
`deploy / current / restart / stop` in platform terms
([ADR 0035](../adr/0035-deploy-console-hosting-adapter.md)). A Docker adapter exists;
adapters for other substrates are new wiring, not new architecture. The same contract
is what lets the smoke gate boot the pinned image against the just-published config
before promoting — and what makes a self-deploy on your own account the same
procedure at smaller scale.

## Check it

- `bos start` — the chain locally, the same code path (identity or `--config-path`).
- `curl :3000/health` — readiness, per-slot state, adopt ledger, snapshot provenance.
- `curl :3000/.well-known/version` — the deployment digest and per-remote digests.
- `bos mf check` — every composed remote's shared singletons agree with the image.

## Further reading

- [Self-deployed production](../self-deploy.md) — the contract, step by step, on your own account.
- [The publish-to-user deploy flow](../agents/deploy-flow.md) — what a publish changes while instances run.
- [ADR 0021](../adr/0021-universal-runtime-image.md) — the universal image and its tier auto-detection.
- [ADR 0040](../adr/0040-registry-wire-cutover.md) and [ADR 0001](../adr/0001-fastkv-registry-namespace-signer.md) — the registry wire and its namespace.
- [ADR 0042](../adr/0042-composition-lockfile.md) — the pins the boot stamps.
- [ADR 0063](../adr/0063-ssr-composition-pin.md) — SSR as a composition pin.
- [ADR 0035](../adr/0035-deploy-console-hosting-adapter.md) — the hosting adapter seam.
- Next: [12 · Tenancy and direction](12-tenancy-and-direction.md).
