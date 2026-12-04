# Plan 085: The registry relay validates delegate actions — receiver whitelist, gas cap, deposit cap

> **SUPERSEDED (2026-12-03)** — the maintainer narrowed #1284 to a different
> direction: the registry forwards the signed delegate to the auth plugin's
> relayer in-process (`pluginsClient` + a `requires: ["auth"]` edge) instead of
> porting the relayer's checks into a registry-local guard. Whitelist, gas and
> deposit caps, signing, and audit all live in the one relayer implementation.
> See the [narrowed direction on the issue](https://github.com/everything-project/everything-dev/issues/1284).
> Do not execute this plan.

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `docs/plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 4dfe1466..HEAD -- plugins/registry/src`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S (hours)
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `4dfe1466`, 2026-12-03
- **Issue**: https://github.com/everything-project/everything-dev/issues/1284

## Why this matters

NEP-366 relayers pay the fee **and any attached deposits** of the delegate
actions they submit. The registry plugin's two relay routes decode a signed
delegate, check only that `senderId` matches the caller's linked NEAR account,
and submit it. Any signed-in user can therefore sign a delegate from their own
account containing a `Transfer` (or a function call with a large attached
deposit) to any contract, and the registry relayer pays it — a direct fund
drain on `REGISTRY_RELAY_ACCOUNT_ID`. The auth plugin's relayer already solves
this exact problem with three additional checks; this plan ports them. Do this
before any agent-scale open publishing: an unthrottled, unvalidated gasless
write path aimed at thousands of machine accounts is the worst version of this
surface.

Note for the operator: if `REGISTRY_RELAY_PRIVATE_KEY` / `REGISTRY_RELAY_ACCOUNT_ID`
secrets are set anywhere in production today, rotate that relayer key once this
ships — the exposure window had no audit trail (the plugin writes no relay
audit rows; see Maintenance).

## Current state

- `plugins/registry/src/services/registry.ts` — `createRegistryService`; both
  relay implementations live here.
- `plugins/registry/src/index.ts` — the oRPC routes and plugin variables.
- `packages/better-near-auth/src/index.ts:1781-1844` — the auth relayer, the
  in-repo exemplar to port.

The metadata relay sends with no action inspection (`registry.ts:671-695`):

```ts
relayRegistryMetadataWrite: async (signedDelegateActionPayload: string) => {
  if (!config.relayAccountId || !config.relayPrivateKey) {
    throw new Error("Registry relay is not configured on this server.");
  }
  const signedDelegate = decodeSignedDelegateAction(signedDelegateActionPayload);
  const senderId = signedDelegate.signedDelegate.delegateAction.senderId;
  const near = createRelayNear(config.relayAccountId, config.relayPrivateKey, config.relayNetwork);
  const result = await near
    .transaction(config.relayAccountId)
    .signedDelegateAction(signedDelegate)
    .send({ waitUntil: "NONE" });
  ...
```

`kvRelayWrite` (`:833-857`) is identical in shape. The routes add only the
sender check (`index.ts:164-191` and `:215-242`):

```ts
const senderId = registryService.getRegistryRelaySender(input.payload);
if (context.near?.primaryAccountId && senderId !== context.near?.primaryAccountId) {
  throw errors.FORBIDDEN({ message: "Signed delegate payload does not match your linked NEAR account", ... });
```

The guard to port, from the auth relayer (`better-near-auth/src/index.ts:1792-1829`):
receiver whitelist against `relayerConfigForNetwork.whitelistedContracts`; a
gas cap summing `functionCall.gas` across actions against
`maxGasPerTransaction`; a deposit cap summing `functionCall.deposit` plus
`transfer.deposit` against `maxDepositPerTransaction`. Each throws
`APIError("FORBIDDEN"/"BAD_REQUEST")` with a plain message.

The registry publishes target the namespace contract (`dev.everything.near`
mainnet / `dev.allthethings.testnet` testnet — the same `namespace` constant
the service already computes) with gas 10–300 Tgas and deposit 0
(`registry.ts:651-653`, `:666-668`, `:828-830`). Legitimate traffic therefore
always satisfies: receiver = namespace, gas ≤ 300 Tgas, deposit = 0.

Plugin variables are declared in `plugins/registry/src/index.ts`
(`initialize`, `:33-50`) and read through the plugin `config` object passed to
`createRegistryService`. Match how `relayAccountId`/`relayPrivateKey`/
`relayNetwork` are declared there.

Conventions: no code comments in implementation; oRPC errors use the route's
`errors.FORBIDDEN` / `errors.BAD_REQUEST` helpers.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `pnpm install` | exit 0 |
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Plugin tests | `cd plugins/registry && pnpm test` | all pass |

## Scope

**In scope** (the only files you should modify):
- `plugins/registry/src/services/registry.ts` — the shared delegate guard +
  both relay methods calling it
- `plugins/registry/src/index.ts` — three new plugin variables + route error
  mapping if needed
- `plugins/registry/src/contract.ts` — only if a variable's schema must be
  declared there (follow how existing relay variables are declared)
- `plugins/registry/src/__tests__/registry.test.ts` — guard tests
- `docs/plans/README.md` — status row only

**Out of scope** (do NOT touch, even though they look related):
- Rate limits / per-sender quotas (needs the plugin's first persistence — its
  own follow-up plan)
- `packages/better-near-auth/src/index.ts` — the auth relayer is the reference,
  not a change target
- The custody publish path (`packages/everything-dev/src/services/auth/custody-signer.ts`)
  — it does not use this relay
- Any change to the delegate payload format or the prepare routes' unsigned
  payloads

## Git workflow

- Branch: `plan/085-relay-guard`
- Conventional commits, e.g. `fix(registry): validate relayed delegates — receiver whitelist, gas and deposit caps`
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Add the three relay policy variables

In `plugins/registry/src/index.ts`, next to the existing relay variables, add:

- `relayWhitelistedContracts` (string, comma-separated account IDs; default:
  the namespace contract for the configured network)
- `relayMaxGasPerTransaction` (string like `"300 Tgas"`; default `"300 Tgas"`)
- `relayMaxDepositPerTransaction` (string like `"0"`; default `"0"`)

Follow the declaration pattern of `relayAccountId`/`relayPrivateKey` exactly
(variables vs secrets — these three are variables, not secrets). Thread them
through the `config` object into `createRegistryService` the same way.

**Verify**: `pnpm run typecheck` → exit 0.

### Step 2: Write the shared guard

In `plugins/registry/src/services/registry.ts`, add a module-level function
used by both relay methods:

```ts
function assertRelayableDelegate(
  signedDelegate: SignedDelegateAction,
  namespace: string,
  policy: { whitelistedContracts: string[]; maxGas: bigint; maxDeposit: bigint },
): void
```

It throws plain `Error`s (the routes already wrap service throws into
`errors.BAD_REQUEST` / `errors.FORBIDDEN` — keep the existing mapping, but
return `FORBIDDEN` for whitelist violations and `BAD_REQUEST` for cap
violations, mirroring the auth relayer's status codes):

1. `delegateAction.receiverId` must be in `whitelistedContracts`.
2. Sum `functionCall.gas` over actions; must be `<= maxGas`.
3. Sum `functionCall.deposit` + `transfer.deposit` over actions; must be
   `<= maxDeposit`. With the default cap `"0"`, any attached deposit refuses.

Parse the gas/deposit cap strings with the same helper the codebase already
uses for `"10 Tgas"` / `"0 yocto"` literals if one exists; otherwise parse with
`BigInt` after stripping the unit, and normalize both sides to yoctoNEAR /
gas units consistently. Do not invent a new unit grammar.

Call it from `relayRegistryMetadataWrite` and `kvRelayWrite` immediately after
`decodeSignedDelegateAction`, before `createRelayNear`.

**Verify**: `pnpm run typecheck` → exit 0.

### Step 3: Test the guard

In `plugins/registry/src/__tests__/registry.test.ts`, following the file's
existing fake-delegate fixtures:

- A delegate to the namespace with 300 Tgas and deposit 0 → relay submits
  (mock `createRelayNear`'s `send`).
- A delegate to a foreign receiver → throws before any `send` call.
- A delegate with a `Transfer` action carrying any deposit → throws (default
  cap `"0"`).
- A delegate exceeding the gas cap → throws.

**Verify**: `cd plugins/registry && pnpm test` → all pass.

### Step 4: Route error mapping

Confirm the routes map the new throws sensibly: whitelist violations →
`FORBIDDEN`, cap violations → `BAD_REQUEST`, with messages that do not echo
payload internals (repo rule: no raw internal error text to clients). Adjust
the existing catch blocks in `index.ts:164-191` / `:215-242` if they currently
collapse everything to one status.

**Verify**: `cd plugins/registry && pnpm test` → all pass.

### Step 5: Full gates

**Verify**: `pnpm run typecheck && pnpm run lint` → both exit 0.

## Test plan

Covered in Step 3. The tests are the regression pin: each guard clause needs
one accept and one reject case.

## STOP conditions

- If a legitimate consumer depends on relaying actions whose receiver is not
  the namespace contract (e.g. DAO proposals through this relay), STOP and
  report — the whitelist default would break them and the policy needs a
  maintainer decision.
- If the `SignedDelegateAction` type in the installed near-kit version does not
  expose `delegateAction.actions` in the shape the auth relayer narrows on
  (`"functionCall" in a`), STOP and report the actual shape instead of
  improvising a parser.

## Maintenance note

This leaves the relay validated but still unthrottled: rate limits and a
per-sender gas budget need the plugin's first persistence and are a separate
plan. When that lands, reuse these caps as the per-window budget baseline. The
relay still writes no audit row — if the operator wants the
`relayedTransaction`-style ledger the auth relayer keeps, it belongs in the
same follow-up, not here.
