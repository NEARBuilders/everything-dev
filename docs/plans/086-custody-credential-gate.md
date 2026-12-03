# Plan 086: Custody credential endpoints refuse API-key sessions unless the key carries the custody permission

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `docs/plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 4dfe1466..HEAD -- plugins/auth/src plugins/auth/ui`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M (a day-ish)
- **Risk**: MED (touches the login flow — keep the cookie path working)
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `4dfe1466`, 2026-12-03
- **Issue**: https://github.com/everything-project/everything-dev/issues/1285

## Why this matters

`POST /custody/credential` decrypts and returns the custody wallet's spending
credential (the OutLayer `wk_` key — the same credential that pays compute via
payment keys/connectors) behind bare `sessionMiddleware`. The auth instance is
configured with `enableSessionForAPIKeys: true`, which — per the better-auth
api-key plugin docs — makes **any valid API key** mock a session on Better Auth
endpoints (the docs carry a warning that a leaked key can impersonate the
user). The deploy keys handed to CI runners and agent containers are exactly
such API keys, and they are the credentials most exposed in those
environments. Today a `bundles:write`-scoped deploy key can therefore be
exchanged, in one request, for the user's custody spending key. This plan
closes that exchange while keeping `bos login --custody` (which authenticates
with a real browser-claimed session cookie) working unchanged.

## Current state

- `plugins/auth/src/custody.ts` — the custody Better Auth plugin: `/custody/register`
  (`:29-68`) and `/custody/credential` (`:69-103`), both
  `use: [sessionMiddleware]`, both scoped to `ctx.context.session.user.id`.
- `plugins/auth/src/auth-instance.ts:478-490` — the api-key plugin config with
  `enableSessionForAPIKeys: true`, `enableMetadata: true`, `references: "user"`,
  prefix `api_`.
- `plugins/auth/src/services/api-keys.ts:126-169` — `createDeployKey` mints keys
  with `permissions: { bundles: ["write"] }` and `metadata: { account, gateway }`.
- `packages/everything-dev/src/handlers/keys.ts` + `packages/everything-dev/src/services/auth/device-login.ts`
  — the CLI's device flow: it claims a **session cookie** via
  `/device-link/claim`, then calls `/custody/credential` with that cookie
  (`device-login.ts:309-342`). No API key is involved on this path — a
  cookie-scoped gate cannot break it.
- `packages/everything-dev/src/api/auth-middleware.ts:22-25` — how oRPC surfaces
  read `context.apiKey` (reference for the shape of API-key identities in this
  repo; the custody endpoints are Better Auth endpoints, not oRPC, so the gate
  there is different).

The credential endpoint today (`custody.ts:69-101`):

```ts
getCustodyCredential: createAuthEndpoint(
  "/custody/credential",
  { method: "POST", body: registerBody, use: [sessionMiddleware] },
  async (ctx) => {
    const { user } = ctx.context.session;
    ...
    return ctx.json({
      apiKey: await box.open(row.encryptedApiKey),
      walletId: row.walletId,
      nearAccountId: row.nearAccountId,
      ...
    });
  },
),
```

Decision recorded for the gate design (do not deviate): **if the request
carries an API key header, the key must verify with the permission
`{ custody: ["read"] }` via `auth.api.verifyApiKey`; cookie-session requests
pass as today.** No existing key-minting path grants `custody: ["read"]`, so
the effect is: cookies only, unless an operator deliberately mints a
custody-scoped key later (plan 088 builds on exactly that knob). This design
was chosen because it does not depend on distinguishing mock sessions from
cookie sessions by their internal shape — the raw header is the discriminator.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `pnpm install` | exit 0 |
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Auth plugin tests | `cd plugins/auth && pnpm test` | all pass |
| CLI package tests | `pnpm --filter everything-dev test` | all pass |

## Scope

**In scope** (the only files you should modify):
- `plugins/auth/src/custody.ts` — the gate on both endpoints
- `plugins/auth/src/__tests__/` (or the nearest existing auth-plugin test
  location — locate with `grep -r "custody" plugins/auth/src --include="*.test.ts"`
  and follow) — gate tests
- `docs/plans/README.md` — status row only

**Out of scope** (do NOT touch, even though they look related):
- `plugins/auth/src/auth-instance.ts` — do **not** flip
  `enableSessionForAPIKeys`; other surfaces legitimately rely on it (the host
  passes `x-api-key` through `/api/rpc` and MCP)
- The device-login flow, the CLI, `.bos/session.json` handling
- The custody DB schema, sealing (`sealed-box.ts`), OutLayer client
- Better Auth's api-key plugin internals

## Git workflow

- Branch: `plan/086-custody-credential-gate`
- Conventional commits, e.g. `fix(auth): custody endpoints require the custody permission for API-key callers`
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Characterize today's behavior with a test

Write a failing-first test: a request to `/custody/credential` with a valid
`x-api-key` header (key owned by a user with a registered custody wallet,
permissions `{"bundles": ["write"]}`) currently returns 200 with the decrypted
`apiKey`. Follow the auth plugin's existing test setup pattern for building an
auth instance against an in-memory DB (locate with
`grep -rn "enableSessionForAPIKeys\|authInstance" plugins/auth/src --include="*.test.ts"`;
if the plugin has no endpoint tests today, create the smallest harness that
boots the auth instance and calls the endpoint through `auth.handler`).

**Verify**: the test fails today (200 + key returned) — that is the
characterization. Commit it as a skipped/known-failing test only if your
runner makes that cleaner; it must be green by Step 3.

### Step 2: Implement the gate

In `plugins/auth/src/custody.ts`, in both `registerCustodyWallet` and
`getCustodyCredential`, before any DB/OutLayer work:

1. Read the API key from the request headers using the api-key plugin's
   configured header (default `x-api-key`; read it from the same source the
   plugin itself uses — `ctx.request`/`ctx.headers` per how other Better Auth
   plugin code in this repo accesses headers; grep `apiKeyHeaders` for the
   configured value).
2. If a key header is present, call
   `auth.api.verifyApiKey({ body: { key, permissions: { custody: ["read"] } } })`
   (available inside the plugin via the context the same way `db` is obtained —
   follow how `custody.ts` currently obtains `db`; the verify method is reached
   through the auth instance or the plugin context, whichever the installed
   version exposes). If `valid` is false or the permission check fails, throw
   `new APIError("FORBIDDEN", { message: "API keys need the custody:read permission for this endpoint" })`.
3. If no key header is present, do nothing (cookie sessions proceed as today).

`verifyApiKey` with a `permissions` argument checks the key's stored
permissions — a `bundles:write` deploy key fails it; a future deliberately
minted custody key passes. Keep the exact permission string
`{ custody: ["read"] }` — plan 088's issuance design mints keys with it.

**Verify**: `pnpm run typecheck` → exit 0.

### Step 3: Turn the characterization test

Extend the Step 1 test set:

- API key without custody permission → 403, and **no** OutLayer/DB credential
  work happened (assert via mocks/spies).
- API key with `permissions: { custody: ["read"] }` → 200 (mint one directly
  in the test DB for this case).
- Cookie session (no key header) → 200, unchanged behavior.

**Verify**: `cd plugins/auth && pnpm test` → all pass.

### Step 4: Verify the CLI login path is untouched

The device flow claims a session cookie and calls `/custody/credential` with
it (`device-login.ts:309-342`); it never sends an API key on this call. Run the
CLI package suite to confirm nothing regressed:

**Verify**: `pnpm --filter everything-dev test` → all pass.

### Step 5: Full gates

**Verify**: `pnpm run typecheck && pnpm run lint` → both exit 0.

## Test plan

Covered in Steps 1, 3, 4. The durable pin is the three-case matrix: cookie
(allowed), key without permission (refused), key with permission (allowed).

## STOP conditions

- If `auth.api.verifyApiKey` is not reachable from inside the plugin context in
  the installed better-auth version, STOP and report the actual available API
  surface — do not reimplement key verification by hashing against the DB.
- If the device-login path turns out to send an API key header on the
  credential fetch (contradicting `device-login.ts:309-342`), STOP and report;
  the gate as designed would break `bos login --custody`.
- If existing tests depend on API-key access to these endpoints, STOP and list
  them — the maintainer must decide whether they migrate to custody-scoped keys.

## Maintenance note

Operator follow-ups outside this repo change: (1) rotate any deploy keys that
have run in shared CI *if* they were ever presented to these endpoints — the
exposure is one request; (2) re-register a custody wallet (`bos login
--custody`) if its key is suspected exfiltrated — the wallet row is keyed per
(user, network) and re-registration returns the existing wallet, so rotation
happens on OutLayer's side via its dashboard. Plan 088 (headless custody) will
mint `custody: ["read"]` keys deliberately; keep the permission string stable.
