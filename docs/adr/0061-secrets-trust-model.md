# 0061 — The secrets trust model: the namespace is the unit of ownership

Date: 2026-12-01. Status: accepted (via [#1120](https://github.com/everything-project/everything-dev/issues/1120)).

## Context

The secrets vault (KEK-sealed rows keyed `(account, gateway, name)`) shipped
with an isolation gap the 2026-11-30 multi-tenancy review caught: rows were
namespaced and sealed correctly, but the routes accepted **caller-supplied**
`account`/`gateway` with no ownership or permission check — any signed-in user
or any API key (even a deny-all one) could set/list/remove another runtime's
secrets. The contrast cases existed in-repo: bundle uploads enforce the key's
namespace scope (`apps/upload/src/auth.ts`), and deploy keys are minted
scoped to a namespace (`plugins/auth/src/services/api-keys.ts`).

## Decision

**The namespace — `(account, gateway)` — is the unit of ownership for
namespace-scoped resources (the secrets vault today; the hosting stage
actions too).** Who may act on a namespace:

1. **API-key callers**: the key's mint-time `metadata` must carry
   `{ account, gateway }` equal to the target namespace. A key without scope
   metadata is refused everywhere; a key scoped to one namespace has no power
   over another. This mirrors the bundle-upload check and matches how deploy
   keys are minted (`metadata: { account, gateway }`).
2. **Session callers**: the running runtime's **own** namespace only — the
   identity the host booted with (`BOS_ACCOUNT`/`BOS_GATEWAY`). Every runtime
   serves its own console; a signed-in user of runtime X manages X's secrets,
   never Y's.
3. **Anonymous callers**: refused (unchanged).

The guard lives in the framework's auth-middleware factory
(`requireNamespace({ account, gateway })` in `everything-dev/api`) so any
plugin with a namespace-scoped surface reuses it; it runs **after** an auth
middleware so anonymous callers get `401` and unauthorized-but-authenticated
callers get `403`.

**Surface audit (2026-12-01).** Secrets read/write paths: the vault routes
(guarded), the reconciler's secret injection (in-process, resolved for the
descriptor being converged — not a caller surface), the hosting adapter's
`identityEnv` (values flow one way into machines; never echoed back), and the
`/api/rpc` + MCP exposure (MCP tools inherit the route middlewares — the guard
covers MCP too).

**KEK lifecycle.** The KEK is derived from the platform root secret
(`BETTER_AUTH_SECRET`, HKDF with a runtime-scoped salt). Rotation of the root
secret makes existing rows unreadable ("Re-set it" — the store fails loud);
there is no re-wrap path. Recorded as **direction**: a re-wrap rotation job is
deferred until a runtime actually rotates its root secret; the vault's rows
are re-sealable from their plaintext at set time only.

**Hosting stage actions** (`hosting.stages.deploy/destroy`,
`hosting.rollback`) carry the same guard: deploying or rolling back a
namespace's stage is a write to that namespace's infrastructure. The
stage-deploy route derives the image pin from the namespace's own deploy
history, so a foreign caller cannot pin arbitrary images either.

## Consequences

- The deployment console's namespace field is now permission-relevant: the
  console can manage a namespace only through a session on that runtime or a
  key scoped to it.
- Organization/team permissioning (the future pass) composes here: a session
  caller's org roles refine the own-namespace grant; the guard's session rule
  is the floor, not the ceiling.
- MCP exposure is safe by construction: generated tools ride the routes'
  middlewares.

## Amendment (2026-12-01): the linked-account leg — tenant self-service

The guard grew a third rule for the tenant-facing platform: a signed-in user
also manages namespaces of **NEAR accounts linked to their login** (the
`near.linkedAccounts` context the auth plugin already maintains — the same
ownership primitive deploy keys mint from). The rules per surface:

- **Secrets**: own namespace | linked account | scoped key — a tenant's
  session manages the vault rows their own stage consumes.
- **Nodes**: the operator maps any account onto their **own zone**; a linked
  account maps their own account into any zone; unmapping honors the row's
  zone/account ownership.
- **Stages deploy**: own namespace | linked account | an **active binding on
  this runtime** — the onboarding record is the platform's grant.

The organization/team role refinement narrows these grants; it never widens
them.
