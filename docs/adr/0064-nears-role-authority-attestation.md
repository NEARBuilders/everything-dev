# 0064 — NEAR's role: the authority and attestation layer

Date: 2026-12-03. Status: Accepted.

## Context

The platform says "on NEAR" everywhere and nowhere records what NEAR *does*.
README bullets name NEAR SIWN as sign-in plumbing; the UI badge says "Built on
NEAR"; nothing tells a designer or an agent builder which properties of NEAR
the architecture actually consumes. That vagueness has a cost: publish-surface
designs (custody wallets, agent fleets, relays, gas keys) keep re-litigating
"why is this on-chain?" because the answer was never written down.

Three prior records carry pieces of it — [0001](./0001-fastkv-registry-namespace-signer.md)
(namespace = signer), [0017](./0017-session-gas-keys.md) (protocol-enforced
spend caps), [0061](./0061-secrets-trust-model.md) (the namespace is the unit
of ownership). This record names the whole.

## Decision

NEAR is the platform's **authority and attestation layer**. It plays three
formal roles and nothing else:

1. **Attestation.** Every registry write carries the signer's signature and
   every read returns the provenance — `predecessor_id`, block height,
   timestamp, tx hash (0001). The chain attests *who wrote what, when*. The
   platform's own digest discipline — SRI pins, immutable version records, the
   verification spine ([0046](./0046-verification-spine.md), the three pin
   planes [0036](./0036-three-pin-planes.md)) — verifies *what the bytes are*,
   anchored to that attestation. NEAR is the root of trust; verification runs
   on top.
2. **Authority.** Accounts are namespaces; keys are scoped authorities. A
   publish surface is always a key-scope question: an FCAK restricted to
   `__fastdata_kv` with an allowance, a NEP-611 gas key bounded by its prepaid
   balance, a NEP-366 delegate, or a TEE-held custody credential. Authority is
   scoped at mint time; blast radius is one namespace.
3. **Settlement.** Spend is protocol-bounded, not policy-bounded: a gas key can
   only burn its own balance, an allowance caps an FCAK, a custody wallet
   spends its own prepaid gas. "Fund the agent once" works because the chain
   enforces the bound.

Everything else people attach to "on NEAR" is an **application** of those
three, not a separate use: SIWN and passkeys mint sessions (identity glue at
the door), custody wallets are machine identities built from authority +
settlement, agent connection (scoped keys, MCP surfaces, NEAR Intents) is
authority delegated to software.

Equally binding — what NEAR is **not** used for:

- **Not storage.** FastKV is the index and the pointer plane; bundle bytes
  live on the CDN ([0020](./0020-child-bundle-storage-r2.md)), logic lives in
  the universal image ([0021](./0021-universal-runtime-image.md)).
- **Not compute.** The chain never executes app logic; registry writes are
  action-indexed, not execution-verified (0001 addendum).
- **Not a user graph.** Cross-app "same human" correlation is explicitly out
  of scope ([0039](./0039-cross-app-wallet-claim.md)).

## Consequences

- Design rule for every future publish surface: state the key scope first.
  If the design needs a new authority shape, it is a new key type or a new
  credential — never a platform-side ACL (the chain has none; 0001).
- Agent fleets inherit the safety argument for free: a compromised agent
  damages its own namespace, up to its own prepaid balance, and nothing else.
- SIWN stays session plumbing. Prose that reads "built on NEAR" as a value
  statement should instead name the role in play — attestation, authority, or
  settlement.
- Vocabulary: [GLOSSARY](../../GLOSSARY.md) entries **Authority** and
  **Namespace** carry the terms; the book's model chapter states the three
  roles.

## Direction: the attestation chain's next link

This record's verification chain — chain attestation anchored to the platform's
digest discipline — has a prospective extension one link further: hardware
attestation of the **serving process**. The confidential verified-serving tier
(the universal image in a Dstack CVM, its config-hash binding reported in
runtime data) extends the chain to `hardware signature → compose-hash ↔ image
digest ↔ config hash ↔ FastKV entry ↔ SRI pins ↔ browser bytes`. Recorded as
direction, not decision: [#490](https://github.com/everything-project/everything-dev/issues/490)
(writes the tier's own ADR — take the next free number at write time) and
[#491](https://github.com/everything-project/everything-dev/issues/491) (the
end-to-end spike) are the gated path to that record.
