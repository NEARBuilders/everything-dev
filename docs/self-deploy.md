---
title: Self-deployed production
description: Ship your own app on the platform — scaffold a child of the base runtime, log in, deploy, and run the universal image.
order: 12
---

# Self-deployed production

Your app is an **own-domain child** ([01 · The model](book/01-the-model.md)). It `extends` the published base runtime, publishes a config under your own NEAR account, and runs on the platform's universal image. You never build an image. The base is `bos://dev.everything.near/everything.dev` — the `account` and `domain` of this repository's [bos.app.ts](../bos.app.ts).

## 1. Scaffold

```bash
bos init your-app.example \
  --extends dev.everything.near/everything.dev \
  --account your-account.near \
  --overrides ui \
  --no-interactive
```

`init` writes your `bos.app.ts`, then runs `pnpm install --ignore-scripts` and `bos types gen` unless you pass `--no-install`. `--overrides` names the sections you own locally (`ui`, `api`, `host`, `plugins`); the rest is inherited.

## 2. Edit `bos.app.ts`

```ts
import { App, UI } from "everything-dev/descriptor";

export default App({
  name: "your-app",
  extends: "bos://dev.everything.near/everything.dev",
  account: "your-account.near",
  domain: "your-app.example",
  release: "<framework-version>",
  ui: UI({ path: "ui" }),
});
```

`domain` is both the registry key and the public ingress. `release:` is the framework version you track: `init` stamps it from the resolved release manifest, and leaving it out means the latest release through `extends`. The retired `platform` key is refused by `bos deploy`. Every field: [03 · Configuration](book/03-configuration.md).

## 3. Log in

Run `bos login`: one browser trip, by default to the base runtime's site (`--site <url>` overrides). Approve with the wallet for your `account`. `.bos/session.json` (gitignored, mode `0600`) then holds a **deploy key** — an API key scoped to `bundles:write` for your account and domain — and a **gasless publish key**, whose public half the approval page adds to your account while the private half never leaves the session file. `bos deploy` signs the config write with the publish key and the platform relayer submits it.

Approve with a different wallet, or none, and the publish key is not installed: sign with a key (step 6) or use custody instead. `bos login --custody` registers an OutLayer custody wallet. Publish with it by setting `publish: { auth: "custody" }` and making `account` the wallet's account — preflight fails on a mismatch, and checks the wallet's gas balance before any build.

## 4. Deploy

```bash
bos deploy --dry-run   # resolve and validate; writes nothing
bos deploy --smoke     # full deploy, then boot-gate the image before Railway
```

Preflight (config, signing, upload credentials) fails before any build. The train then builds and uploads your local workspaces, publishes `bos://<account>/<domain>` to FastKV and confirms it by read-back, and runs the image, smoke, and Railway legs. `--no-build` publishes the config only.

A child never builds an image: its image leg derives `ghcr.io/everything-project/everything-dev:v<version>` from the release manifest and resolves the digest. The Railway leg needs `RAILWAY_TOKEN` or `RAILWAY_API_TOKEN` plus a service (`ci.railway.service`, or `--service`). It skips a UI-only change unless you pass `--force-railway`, because the running host adopts that change without a restart.

Signing mode resolves in this order (`preflightPublish` in `packages/everything-dev/src/services/deploy/preflight.ts`): `--private-key`; then `publish.auth` in `bos.app.ts`; then a local key (`NEAR_PRIVATE_KEY` or `~/.near-credentials/`), when one exists; otherwise the login session — only if it was created for your config's `account`.

## 5. Run the universal image

Deploy `ghcr.io/everything-project/everything-dev` as an image-backed service; nothing builds on Railway. Connect the source once; `bos deploy` then redeploys it. Three tags matter to you: `v<version>`, which your `release:` resolves to; `:rc`, the prerelease train; and `:latest`, the last stable release.

```bash
railway service source connect --image ghcr.io/everything-project/everything-dev:v<version> --service <service> --json
```

Set these on the instance:

- `BOS_ACCOUNT` — your `account`
- `BOS_GATEWAY` — your `domain`
- `BETTER_AUTH_SECRET` — `openssl rand -base64 32`

Also set `API_DATABASE_URL` and `AUTH_DATABASE_URL` to `postgres://` URLs for durable data. The image listens on `PORT` (default `3000`) and health-checks `/health`. At boot the host reads `BOS_ACCOUNT` and `BOS_GATEWAY`, fetches your config from FastKV, and loads its remotes from bundles on the CDN. Bundle bytes always come from the network; the only disk cache is the federation loader's last-known-good fallback for integrity failures.

The host rate-limits each client to 2000 requests per 15 minutes, and to 60 for non-exempt `/api/` mutations. `/api/rpc` and `/api/mcp` sit in their own bucket keyed on the API key when the request carries one (hashed — the raw key never enters the store), falling back to the client IP: 600 per 15 minutes, tunable with `RATE_LIMIT_AGENT_MAX`. Tune the rest with `RATE_LIMIT_MAX`, `RATE_LIMIT_MUTATION_MAX`, and `RATE_LIMIT_WINDOW_MS`.

## 6. CI (headless)

The scaffolded `deploy.yml` calls this repository's `consumer-deploy.yml` with `secrets: inherit`. Set:

- `NEAR_PRIVATE_KEY` — a publish key: a function-call key scoped to `__fastdata_kv`, minted by `bos login --key` (it needs the `near` CLI and a terminal) into `~/.near-credentials/<network>/<account>.json`.
- `BOS_STORAGE_API_KEY` — the deploy key; `bos login --key` prints it once as `BOS_STORAGE_API_KEY=…`.
- `RAILWAY_TOKEN` — optional project token; the Railway leg skips without a token. A workspace-scoped `RAILWAY_API_TOKEN` plus the `RAILWAY_PROJECT_ID` and `RAILWAY_ENVIRONMENT_ID` variables also repoints the service to the pinned image.

## Check it

- `bos deploy` prints the `live config:` URL — the FastKV read of `bos://<account>/<domain>` — and a `Pointer digest:`.
- `curl https://<your-domain>/.well-known/version` — its `pointerDigest` equals the deploy's.
- `curl https://<your-domain>/health` — `"status":"ready"`.
- `bos verify` — hashes every pinned bundle file against the bytes being served.
