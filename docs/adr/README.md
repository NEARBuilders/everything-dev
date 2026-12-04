# Architecture Decision Records

ADRs record Architecturally Significant Decisions that are hard to reverse.
Format: context → decision → consequences, one file per decision.

This is the **decision ledger**: it records how the platform came to be. For
the platform as it is, read [the book](../book/) — short chapters by concept, each
citing the records it rests on. [The documentation map](../README.md) explains how
the layers fit ([0055](./0055-the-book.md)). A record is never rewritten; a new or
amended one obligates a check of the chapters that cite it.

## Index

One row per record; the status column restates the record's own `Status` line.

| ADR | Title | Status |
|---|---|---|
| [0001](./0001-fastkv-registry-namespace-signer.md) | FastKV registry namespaces are self-authenticating (namespace=signer) | Accepted |
| [0002](./0002-plugin-build-composition.md) | One standard rspack build composition for plugins | Accepted |
| [0003](./0003-every-plugin-cli-package-contract.md) | `every-plugin` CLI is the plugin package contract | Accepted (amended 2026-09-26) |
| [0004](./0004-dev-serve-entry-resolution.md) | Dev serve resolves source — no dist fallback | Accepted |
| [0005](./0005-app-ts-authored-descriptor.md) | The authored descriptor (`app.ts`, now `bos.app.ts`) — phase 1 operative | Accepted (phase 1) |
| [0006](./0006-client-factories-phantom-typed.md) | Client factories live in `everything-dev/ui/api` + `ui/auth` — phantom-typed, endpoint-keyed | Accepted |
| [0007](./0007-runtime-composition-ssr.md) | Runtime composition is the SSR model | Accepted (amended 2026-09-22, 2026-11-28, 2026-12-01) |
| [0008](./0008-manifest-composition.md) | Manifest composition — host owns the route graph, mounts are gates | Accepted |
| [0009](./0009-regression-prod-mode-fixture.md) | Regression stacks run production mode | Accepted (amended 2026-11-28) |
| [0010](./0010-composition-contracts-kit-and-precedence.md) | Composition contracts kit and precedence | Accepted (parts decided, not implemented — see amendment) |
| [0011](./0011-image-native-artifacts.md) | Image-native artifacts — the image is the deployment | Accepted — superseded by [0020](./0020-child-bundle-storage-r2.md) and [0021](./0021-universal-runtime-image.md) |
| [0012](./0012-ports-as-scoped-resources.md) | Ports as scoped resources — one Effect Scope per dev session | Accepted (amended) |
| [0013](./0013-passkeys-bound-to-gateway-origin.md) | Passkey ceremonies bound to the gateway origin | Accepted (amended 2026-11-28) |
| [0014](./0014-single-ceremony-passkey-sign-up.md) | Single-ceremony passkey sign-up | Accepted |
| [0015](./0015-platform-bundle-storage-orpc-file-transport.md) | Platform bundle storage — file transport as oRPC contract concern | Partially superseded; child half reinstated by [0020](./0020-child-bundle-storage-r2.md) |
| [0016](./0016-unified-log-pipeline.md) | Unified log pipeline — stream broadcast with levels | Accepted |
| [0017](./0017-session-gas-keys.md) | Session gas keys primary, relayer fallback | Accepted (amended 2026-10-01 — connector decision reversed) |
| [0018](./0018-session-single-owner.md) | One owner for the session read path (`everything-dev/ui/auth` singleton) | Accepted |
| [0019](./0019-migration-serialization-advisory-lock.md) | Migrations serialize on a journal-scoped Postgres advisory transaction lock | Accepted (per-workspace journals in [0045](./0045-per-workspace-migration-journals.md)) |
| [0020](./0020-child-bundle-storage-r2.md) | Child bundle storage — R2-backed CDN distribution for all namespaces | Accepted |
| [0021](./0021-universal-runtime-image.md) | Universal runtime image — one image, identity-selected tiers | Accepted |
| [0022](./0022-two-roots-app-and-workspace.md) | Two roots — the self-contained app root and the workspace frame | Accepted |
| [0023](./0023-ui-stubs-generated-not-synced.md) | UI bootstrap stubs are generated, not synced | Accepted |
| [0024](./0024-composition-stays-manifest-based.md) | Composition stays manifest-based; route chunks load lazily | Accepted |
| [0025](./0025-auth-identity-value-classes.md) | Auth identity values derive from the runtime config | Accepted |
| [0026](./0026-pnpm-workspace-node-runtime-v2.md) | pnpm workspace, node runtime — one toolchain for parent and children (v2) | Accepted |
| [0027](./0027-apps-decomposition-every-app.md) | The `/apps` decomposition — verifiable apps, a runtime composer, and the `every-app` seam | Accepted (direction, phased — not built) |
| [0028](./0028-config-declared-permissions.md) | Config-declared organization permissions | Accepted |
| [0030](./0030-published-source-archives.md) | Published source archives — bos:// byte-sourcing for `bos import` | Accepted |
| [0031](./0031-package-shape.md) | Package shape — contract → handlers → services, CLI as presentation | Accepted |
| [0032](./0032-framework-owned-files.md) | Framework-owned files — inventory, marker, and the upstream-change protocol | Accepted |
| [0033](./0033-database-seam.md) | The database seam — `databaseLayer`, and the db/context ownership exit | Accepted |
| [0034](./0034-platform-release-manifest.md) | The platform release manifest — one pin, everything derived | Accepted |
| [0035](./0035-deploy-console-hosting-adapter.md) | The deploy console — thin hosting adapter, substrate-independent state | Proposed (partial — console, rollback and in-instance reconciler shipped; only a Docker hosting adapter exists) |
| [0036](./0036-three-pin-planes.md) | The three pin planes — cross-plane verification as the security model | Accepted |
| [0037](./0037-sonner-shared-singleton.md) | Sonner is a shared singleton across federation remotes | Accepted |
| [0038](./0038-pglite-only-local-db.md) | PGlite-only local databases — no compose, no port fights | Accepted (per-identity dirs in [0044](./0044-per-identity-pglite-data-dirs.md)) |
| [0039](./0039-cross-app-wallet-claim.md) | Cross-app wallet claim | Accepted (decision only — not implemented) |
| [0040](./0040-registry-wire-cutover.md) | The registry wire cutover — thin tag + immutable records, slot→remote vocabulary | Accepted |
| [0041](./0041-boot-snapshot.md) | The approved boot snapshot — restarts never resolve | Accepted |
| [0042](./0042-composition-lockfile.md) | The composition lockfile — one frozen composition, everything derived | Accepted (amended 2026-11-28) |
| [0043](./0043-two-plane-boot.md) | The two-plane boot — the control plane produces, the application runtime consumes | Accepted |
| [0044](./0044-per-identity-pglite-data-dirs.md) | Per-identity PGlite data dirs — concurrent embedded instances corrupt | Accepted |
| [0045](./0045-per-workspace-migration-journals.md) | Per-workspace migration journals — journal identity follows workspace identity | Accepted |
| [0046](./0046-verification-spine.md) | The verification spine — one Verifier engine, one chain walker, `Verified<T>` | Accepted |
| [0047](./0047-one-committed-artifact.md) | One committed artifact — `bos.lock.json` absorbs the sync baseline | Accepted |
| [0048](./0048-the-boot-seam.md) | The boot seam — one supervision core, policy as data | Accepted |
| [0049](./0049-generation-scoped-ssr-composition.md) | Generation-scoped SSR composition — the generation is the unit of coherence | Accepted (amended 2026-11-28, 2026-11-29, 2026-12-01) |
| [0050](./0050-renderer-agnostic-ui-readiness.md) | UI renderer-agnostic readiness — Standard Schema contracts, logic seams, no renderer abstraction | Accepted |
| [0051](./0051-dev-plugin-adopt.md) | Dev plugin adopt — rebuilt backend generations load without a restart in dev | Accepted |
| [0053](./0053-docs-content-sources.md) | Docs content sources and the mount-qualified slug scheme | Accepted |
| [0054](./0054-content-collections-framework-primitive.md) | Content collections as a framework primitive | Accepted |
| [0055](./0055-the-book.md) | The book — a narrative manual layered over the decision ledger | Accepted (amended 2026-11-28) |
| [0056](./0056-manifest-attribution.md) | Manifest attribution — the deploy train signs version manifests; the key record lives in the on-chain config | Accepted |
| [0057](./0057-plugin-composition-policy.md) | Plugin composition policy — placement-as-taxonomy: app-level auth flows, the declared plugins map never inherits, surgical `null` omission | Accepted |
| [0058](./0058-capability-onboarding.md) | Capability onboarding — compose by command (`bos plugin add/remove`), capability recipes, agent ergonomics | Accepted |
| [0059](./0059-host-surface-and-federated-capabilities.md) | A persistent HostSurface, root capability exports, and source-owned components | Accepted |
| [0060](./0060-standard-schema-contracts.md) | Contract layer is Standard Schema native — forward contracts authored as Standard Schema, existing Zod untouched | Accepted |
| [0061](./0061-secrets-trust-model.md) | The secrets trust model — the namespace is the unit of ownership (keys carry mint-time scope; sessions manage the own namespace) | Accepted |
| [0062](./0062-nodes-and-stages-tenancy-model.md) | Nodes and stages — the tenancy model: binding rows, tenancy, derived/proven domains, per-stage data | Accepted |
| [0063](./0063-ssr-composition-pin.md) | SSR is a composition pin — one verified-entry rule for dev, prod, base, and tenant | Accepted |
| [0064](./0064-nears-role-authority-attestation.md) | NEAR's role — the authority and attestation layer (attestation, authority, settlement; not storage, compute, or a user graph) | Accepted |
| [0065](./0065-facade-ssr-and-primitive-expose.md) | The `@/ui` facade renders server-side; the components expose ships primitives only (ADR 0059 §4 amendment) | Accepted |
| [0066](./0066-registry-discovery-index.md) | The registry discovery index family — `index/<account>/<gateway>.json` written in the publish batch; index-first discovery with a zero-entry legacy fallback | Accepted |
| [0067](./0067-route-composition-formal-verification.md) | Route composition's merge rules are formally verified — the model checker is the safety net for the precedence migration | Accepted |

## Gaps and renumberings

- **0029** was added on a side branch that never merged; **0052** was skipped when
  0053–0054 landed. Treat both as taken.
- 0015–0018 were renumbered on 2026-09-26 from numbers accidentally reused by
  parallel efforts.
- Manifest attribution was the second record to take the number 0046; it was
  renumbered to 0056 on 2026-11-28 ([0055](./0055-the-book.md), amendment).
- Route composition's formal verification was the second record to take the
  number 0066; it was renumbered to 0067 on 2026-12-03.

## Number assignment discipline

- Take the next free number (`ls docs/adr | sort | grep -v README | tail -1`, then
  +1 — next free is **0068**). Never reuse a number, even for a rejected ADR.
- Every record starts with a title line, a `Date:` line and a `Status:` line of its
  own (the docs reader parses it for the status badge): *Accepted*, *Proposed*,
  *Superseded* or *Deferred*.
- Superseded ADRs stay in place; their `Status` line says what superseded them and
  links the replacement — they are history, not garbage.
- Amendments append a dated `## Amendment` section and update the Status line.
- A new or amended ADR obligates a check of the book chapters that cite it:
  `rg "<number>" docs/book`.
