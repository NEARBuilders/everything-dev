# Plan 088: Headless custody — env-var credential ingestion (build) + machine-mintable issuance (design spike)

> **Executor instructions**: This plan has two phases. **Phase 1 is a build** —
> follow it step by step. **Phase 2 is a design spike** — its deliverable is a
> design document, not production code; do not implement it. Run every
> verification command. If anything in the "STOP conditions" section occurs,
> stop and report. When done, update the status row for this plan in
> `docs/plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 4dfe1466..HEAD -- packages/everything-dev/src/services/deploy/preflight.ts packages/everything-dev/src/services/auth packages/everything-dev/src/handlers/keys.ts`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M (phase 1), L-coarse for phase 2's eventual build (not in this plan)
- **Risk**: LOW (phase 1 is additive), MED (phase 2 design touches identity minting)
- **Depends on**: docs/plans/086-custody-credential-gate.md (the `custody: ["read"]`
  permission this plan's phase 2 mints deliberately must exist first)
- **Category**: direction (phase 1: dx; phase 2: design spike)
- **Planned at**: commit `4dfe1466`, 2026-12-03
- **Issue**: https://github.com/everything-project/everything-dev/issues/1287

## Why this matters

Custody publishing is the platform's machine identity: TEE-held keys, the
wallet's account *is* the deploy's namespace, idempotent submits, balance-gated
preflight. It is headless everywhere **except its entry points**: the wallet is
registered only through an interactive browser approval
(`bos login --custody`), and the resulting credential reaches a container only
by copying a 0600 plaintext `.bos/session.json` into it. An agent that boots on
Fly cannot bootstrap itself. Phase 1 removes the session-file-only constraint
(the smallest change that makes "fund once → publish from a container" real);
phase 2 designs the issuance path for fleet-scale so a fresh container can mint
its own machine identity under a sponsor's authority.

## Current state

- `packages/everything-dev/src/services/deploy/preflight.ts:348-370` — the
  custody signing guard; reads the wallet **only** from the session file:

```ts
if (mode === "custody") {
  const wallet = sessionFile?.custodyWallet;
  if (!wallet) {
    return fail(
      'the authored config sets publish.auth = "custody", but no custody wallet is stored in ' +
        ".bos/. Run `bos login --custody` first.",
    );
  }
  if (wallet.network !== network) { return fail(`The custody wallet was registered on ${wallet.network}, ...`); }
  if (wallet.nearAccountId !== account) {
    return fail(`publish.auth = "custody" publishes under the custody wallet's account, ...`);
  }
  pendingSigning = { mode: "custody", custodyWallet: wallet };
}
```

- `packages/everything-dev/src/services/auth/session.ts:32-39` — the record
  shape the guard consumes:

```ts
export interface CustodyWalletRecord {
  apiKey: string;        // the OutLayer wk_ credential
  walletId: string;
  nearAccountId: string;
  network: "mainnet" | "testnet";
  handoffUrl: string | null;
  registeredAt: string;
}
```

- `packages/everything-dev/src/services/auth/custody-signer.ts` — the submit
  path; takes the record, probes balance (`:47-80`), submits via the OutLayer
  coordinator with an idempotency key (`:104-134`). Env-driven precedent in the
  same preflight: `BOS_STORAGE_API_KEY` (uploads) and `NEAR_PRIVATE_KEY`
  (direct-key publishing) are already accepted from the environment.
- `packages/everything-dev/src/handlers/keys.ts:77-118` — the interactive
  custody registration (device flow + browser approval) that writes
  `custodyWallet` into the session file (`:147-162`).
- Trust context: `docs/adr/0001-fastkv-registry-namespace-signer.md` (namespace
  = signer; a custody key damages only its own namespace),
  `docs/adr/0061-secrets-trust-model.md` (the namespace is the unit of
  ownership), and the custody section of the root `AGENTS.md` ("custody
  publish", machine-identity rule: the authored config's `account` must equal
  `custodyWallet.nearAccountId`).

Conventions: no code comments in implementation; env var names in this repo
follow `BOS_*` for CLI surfaces (see `.env.example`).

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `pnpm install` | exit 0 |
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Package tests | `pnpm --filter everything-dev test` | all pass |

## Scope

**In scope**:
- `packages/everything-dev/src/services/deploy/preflight.ts` — env-var wallet
  construction in the custody guard
- `.env.example` — document the new variables
- `docs/self-deploy.md` and the custody section of the root `AGENTS.md` — one
  paragraph each pointing at the env path
- `packages/everything-dev/tests/` — guard tests (extend the nearest preflight
  suite; locate with `grep -rln "publish.auth" packages/everything-dev/tests/`)
- `docs/plans/088-custody-machine-issuance-design.md` (create) — phase 2
  deliverable
- `docs/plans/README.md` — status row only

**Out of scope** (do NOT touch, even though they look related):
- `custody-signer.ts` — the submit path already accepts the record; it does not
  care where the record came from
- The device-login flow, the auth plugin's custody endpoints (plan 086 owns
  those), OutLayer client
- `session.ts` persistence — no new storage format; the session file stays the
  interactive path's store
- Phase 2 implementation of any kind — no new auth-plugin endpoints, no key
  minting in this plan

## Git workflow

- Branch: `plan/088-headless-custody`
- Conventional commits, e.g. `feat(deploy): custody publishing accepts env-provided wallet credentials`
- Do NOT push or open a PR unless the operator instructed it.

## Phase 1 — env ingestion (build)

### Step 1: Build a wallet record from the environment

In `preflight.ts`'s custody guard, when `sessionFile?.custodyWallet` is absent,
attempt env construction before failing:

- `BOS_CUSTODY_API_KEY` — the `wk_` credential (required)
- `BOS_CUSTODY_ACCOUNT` — the wallet's NEAR account id (required)
- `BOS_CUSTODY_NETWORK` — `mainnet` | `testnet` (optional; default: the
  publish network already resolved in the guard)
- `BOS_CUSTODY_WALLET_ID` (optional; only carried for display)

If `BOS_CUSTODY_API_KEY` and `BOS_CUSTODY_ACCOUNT` are both present,
construct the `CustodyWalletRecord` (`handoffUrl: null`, `registeredAt: ""`) and
run the **exact same validations** as the session-file path (network match,
machine identity `wallet.nearAccountId === account`). Failure messages must
name the env path so an operator can tell which source failed. If either
required var is missing/unset, fall through to the existing
"Run `bos login --custody` first" failure — but if only one of the two is set,
fail loud naming the missing one (a half-provided credential is a typo, not an
absence). Precedence: session file wins over env (document this in
`.env.example`).

**Verify**: `pnpm --filter everything-dev test` → existing preflight tests pass.

### Step 2: Tests

Cover in the preflight test suite:

- env-only custody publish passes the guard (valid account/network)
- machine-identity mismatch with env wallet → same failure as the session path
- network mismatch → same failure
- only `BOS_CUSTODY_API_KEY` set → loud failure naming `BOS_CUSTODY_ACCOUNT`
- session file wins over env (record from the file is used)

**Verify**: `pnpm --filter everything-dev test` → all pass.

### Step 3: Document

`.env.example`: add the four variables with one-line comments (secrets section,
beside `NEAR_PRIVATE_KEY`). Add a short "Headless custody" paragraph to
`docs/self-deploy.md` and one sentence to the AGENTS.md custody section:
fund the wallet on OutLayer's dashboard, set the three env vars in the
container's secret store, set the authored config's `account` to the wallet's
account.

**Verify**: `pnpm run docs:check` → exit 0 (if the repo gates docs; else skip).

### Step 4: Full gates

**Verify**: `pnpm run typecheck && pnpm run lint` → both exit 0.

## Phase 2 — machine-mintable issuance (design spike, no code)

Write `docs/plans/088-custody-machine-issuance-design.md` answering:

1. **Who authenticates the mint?** A sponsor (human session) delegates custody
   registration to an agent. Candidate shape: a platform endpoint authenticated
   by an API key with `{ custody: ["issue"] }` permission (the permission
   vocabulary plan 086 introduced with `custody: ["read"]`), called by the
   sponsor's automation, returning the wallet record for one specific network —
   never a browser trip.
2. **Uniqueness & recovery.** `custody_wallet` is unique per `(userId, network)`
   (`plugins/auth/src/db/schema.ts:433-449`); design how N agents under one
   sponsor map to wallets — one wallet per sponsor-account per network (status
   quo shape) vs per-agent wallets (new table or metadata). State the trust
   consequences of each (per-agent blast radius vs OutLayer wallet sprawl).
3. **Revocation & rotation.** What happens when an agent container is
   compromised: revoke the sponsor's issued key (auth plugin's existing
   `deleteApiKey`), what happens to the wallet (OutLayer-side; likely nothing
   local — document the residual risk and the OutLayer dashboard path).
4. **Delivery.** The mint response travels to the container via the operator's
   secret store; the design must not introduce a platform-side secret delivery
   channel in v1.
5. **Funding policy hook.** Where a sponsor's top-up policy would attach
   (minimum balance, refill threshold) — design-only; the rails live in
   OutLayer/ADR 0017, and ADR 0017's per-user funding caps are the in-repo
   precedent for server-enforced spend limits.
6. **ADR draft.** Append a draft ADR (next free number — check
   `ls docs/adr | sort | grep -v README | tail -1`) capturing the decided shape
   for maintainer review. Do not commit the ADR as Accepted; leave `Status:
   Proposed`.

**STOP**: if answering (2) requires OutLayer API surface this repo's
`OutlayerClient` does not expose (per `packages/everything-dev/src/services/auth/outlayer.ts`
and the custody plugin's client), record the gap in the design doc instead of
proposing local workarounds — wallet issuance is upstream's primitive.

## Test plan

Phase 1: Step 2's five cases. Phase 2: none (document deliverable).

## STOP conditions

- If the guard refactor would change failure messages that other tests pin
  verbatim, update those tests in the same commit — but if a message is
  asserted by a test outside `packages/everything-dev`, STOP and list it.
- Phase 2: any temptation to implement — STOP; the deliverable is the document.

## Maintenance note

Phase 1's env vars become the phase-2 delivery target: the mint flow's output
is exactly these four values. Keep names stable. When plan 083's trust-domain
work or agent-scoped keys land, revisit whether `BOS_CUSTODY_API_KEY` should
instead be a scoped platform key exchanged at boot (the design doc's §1).
