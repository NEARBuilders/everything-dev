# How it all fits — the everything.dev runtime, drawn

For the human wondering how the authored config, the framework and the deployed
runtime connect. This repository is the framework's home — `packages/` holds the
framework, `host/`, `ui/`, `api/` and `plugins/` the platform's own app — and a
generated app (`bos init`) extends the published platform. Companions:
[`runtime-map.md`](runtime-map.md) is the **operational** view (local vs remote,
who owns each path), [`GLOSSARY.md`](../../GLOSSARY.md) the vocabulary, and
[the book](../book/README.md) the prose. `/teach` can build its lessons from this file.

## The chain: authored → published → resolved → served

```mermaid
flowchart LR
  A["bos.app.ts<br/>(authored descriptor)"] -->|"bos deploy"| B["FastKV registry<br/>bos://&lt;account&gt;/&lt;gateway&gt;"]
  B -->|"resolve at boot<br/>(through extends)"| C["Host process<br/>(universal image)"]
  C -->|"Module Federation"| D["Published bundles on the CDN<br/>(ui · auth-ui · plugin workspaces)"]
  C -->|"development"| E["Local workspaces in-process<br/>host · ui · api · auth · plugins/"]
```

`bos deploy` publishes the authored file to the registry under a NEAR account; the
host resolves it at boot and serves what the chain says is published
([01 · The model](../book/01-the-model.md)). This repository is the **root** of the
chain: its `bos.app.ts` declares no `extends` and is itself the published platform,
`bos://dev.everything.near/everything.dev`, that a generated app extends.

## The verification spine

```mermaid
flowchart LR
  T["NEAR tx<br/>(the registry write<br/>is chain-signed)"] -->|"pins + key record<br/>on-chain"| C["Config<br/>bos://&lt;account&gt;/&lt;gateway&gt;"]
  C -->|"names the immutable<br/>release record"| R["versions/&lt;release&gt;.json"]
  C -->|"each slot pins<br/>manifest + SRI"| M["Slot manifest<br/>versions/&lt;hash&gt;.json<br/>(signed — attributed)"]
  M -->|"content-addressed dir<br/>+ every file's SRI"| D["Version dir versions/&lt;dirId&gt;/<br/>Files, as the manifest records"]
```

Every hop is an attestation checked on its own — nothing is trusted transitively.
`bos verify` walks the spine (`--depth` `pointer`, `entries` or `files`); the same
chain walker gates the host's adopt path and the smoke gate; the engine underneath
returns a `Verified<T>` value, so unverified bytes cannot flow into composition.
[10 · Verification](../book/10-verification.md) and
[ADR 0046](../adr/0046-verification-spine.md) have the detail.

## Composition: mounts, core-wins, declined claims

```mermaid
flowchart TD
  M["Mounts — the only cross-source parents<br/>_public (no gate) · _authenticated (session) · _admin (admin)"]
  M --> P["Core ui routes<br/>ui/src/routes/*"]
  M --> Q["Plugin ui routes<br/>(auth: /login · /onboard · /settings/*)"]
  P -->|"same path claimed → core wins"| W["winner composes,<br/>loser is declined with a log line"]
  Q -->|"plugin-vs-plugin collision → throws"| X["config error,<br/>never a silent winner"]
```

A mount is a gate plus a pathless layout position (a root-level `_`-prefixed route
file). A plugin source that fails to load is dropped, so its paths 404 — and the
same composed paths are typed: `bos types gen` widens the core route tree with
them, so `<Link to="/settings">` is ordinary TanStack Router, valid while the
owning plugin is composed.
[04 · Composition](../book/04-composition.md) has the rest.

## Typed by generation, never hand-maintained

```mermaid
flowchart LR
  T["bos types gen"] --> R["resolved config<br/>+ typed contract clients"]
  T --> M["manifest.gen.json<br/>per local ui source"]
  M --> G["codegen/runtime-map.ts"]
  G --> O["runtime-map.json<br/>+ runtime-map.gen.ts (REMOTE_ROUTES)"]
  O -.-> V["tests/unit/runtime-map.test.ts<br/>engine parity"]
```

Nothing here is edited by hand. The map is a static model of the composition
engine, kept honest by a framework test that runs the real `constructTree` and
asserts the full-path sets match (`packages/everything-dev/tests/unit/runtime-map.test.ts`).
`bos types gen` is the strict gate: an unresolvable remote manifest fails the run
rather than shrinking the map.

## Read the runtime's own state

`.bos/` is the runtime's ledger — local-only ([ADR 0047](../adr/0047-one-committed-artifact.md)). When a doc and the state disagree, believe the state and fix the doc.

| Surface | What it teaches |
|---|---|
| `.bos/generated/runtime-map.json` + `ui/src/lib/runtime-map.gen.ts` | what composed, from where, who owns each path — the lookups are in [`runtime-map.md`](runtime-map.md) |
| `.bos/bos.resolved-config.json` | what resolution produced. A pinned slot's `digest.manifest` names its versioned manifest relative to its `production` base; a deployment reports what it serves at `/.well-known/version` (`deploymentDigest`, `pointerDigest`, per-remote `remotes`) |
| `.bos/logs/dev-latest-<pid>.log` + dated `dev-<timestamp>-<pid>.log` | everything every service printed; `bos logs` reads the latest — the truth of last resort when a boot differs from its config |
| `.bos/manifest.json` | the cached release manifest (`source`, `resolvedAt`, `manifest`), the offline stand-in for a live fetch; the old `platform-manifest.json` location is not read |
| `.bos/deploy-state.json` | the previous deploy's pin per workspace — what a redeploy may skip uploading, not what production serves |
| `.bos/sync-backup/<timestamp>/` and `bos.lock.json` (generated apps) | copies of template-owned files an upgrade's sync is about to overwrite (newest 10 kept); the lockfile holds the frozen composition plus the `template` sync baseline — the platform root has neither |
| `.bos/regression/*.json` | seeded sessions (`cookies.json`, `seed.json`, …) — why regression specs start signed in |

**Clean up at source.** Every dev boot prunes `.bos/logs/`: anything older than a
week goes, then all but the newest 20 prunable files; a file modified within the
last 24h is never touched. `bos clean` (`--dry-run` previews) removes the
regenerable set — logs, `regression/`, `generated/`, `sync-backup/`, the manifest
cache, the resolved config — and never touches `db`, `session.json` (login
credentials: `bos logout`), `infra-state.json` or `deploy-state.json`.

## Where source actually lives

| Want to change… | In the platform repository | In a generated app |
|---|---|---|
| A screen the core UI owns | `ui/src/routes/` — the core wins claims | its own `ui/src/routes/`: claiming the same path overrides the inherited page |
| An auth screen (`/login`, `/onboard`, `/settings/*`) | `plugins/auth/ui/src/routes/` | inherited through `extends`; arrives with a `bos upgrade` |
| API behaviour | `api/src/contract.ts` + `api/src/index.ts`, or the owning plugin under `plugins/` | its own api and plugins are editable; platform behaviour arrives with a `bos upgrade` |
| Framework internals (CLI, resolution, composition, typegen) | `packages/everything-dev/src/`, `packages/every-plugin/src/`, `packages/better-near-auth/` | never edited there — it arrives as a released package when the app moves its `release:` with `bos upgrade` |
| These agent docs, the skills | `docs/agents/`, `.agents/skills/` — the source, synced to apps by `AGENT_SYNC_GLOBS` | local edits are kept until an upgrade moves the framework version; make a change permanent in the platform repository |
| How the framework works (to read, not change) | `packages/every-plugin/src/ui/manifest/construct.ts` (composition engine), `packages/everything-dev/src/services/codegen/` (typegen, the runtime-map generator), `packages/everything-dev/src/services/scaffold/ownership.ts` (framework-owned inventory) | the same modules, resolved from the packages' built output |

Decisions: [`docs/adr/README.md`](../adr/README.md). Open plans: [`docs/plans/README.md`](../plans/README.md).
