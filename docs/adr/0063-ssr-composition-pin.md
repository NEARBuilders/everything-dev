# 0063 — SSR is a composition pin — one verified-entry rule for dev, prod, base, and tenant

Date: 2026-12-01
Status: Accepted

Supersedes: nothing. Amends the serving context [0007](./0007-runtime-composition-ssr.md)
(runtime composition is the SSR model) and [0049](./0049-generation-scoped-ssr-composition.md)
(the generation is the unit of coherence) built — the compose machinery stays; only the
gate that decides whether a render SSRs changes. Ratified design and implementation
plans (`docs/plans/ssr-composition-pin-design.md`, `docs/plans/078-ssr-composition-pin-implementation.md`)
are retired from the queue — retrieve them from git history
(`git show 5f8548ae:docs/plans/ssr-composition-pin-design.md`). Phases 0–3
via #1204/#1211/#1221/#1226, phases 4–5 via the tenant-collapse PR (#1227).

## Context

Everything else in the composition travels as a pinned, SRI-verified artifact with one
uniform contract — present-and-verified → serve; absent → the documented fallback. SSR was
the one capability that did not. Its "may I render?" answer was scattered across four
planes with four different semantics: an authored `ssr: false` flag read once at dev boot,
a side-channel `BOS_SSR=1` env var inherited by the host, a dev gate that answered the
wrong question (`ui.source === "local"` — a locality heuristic standing in for "does an
SSR entry exist?"), and a production tenant gate expressed as a three-field AND
(`allowSsr` + `ssrUrl` + `ssrIntegrity`). The consequence: "why did this page SSR?" had a
different answer in dev than in prod, and issue #472's default-flip question was only hard
because the gate asked where the source lives instead of whether a verified SSR entry
exists. Production already answered the right question for tenants — absent pins strip SSR
and the tenant renders client-side on the same composed host.

## Decision

**The host SSRs a ui source if and only if the active composition materializes a verified
SSR entry for it; otherwise the request renders the CSR shell.** One rule, everywhere —
dev, prod, base, tenant.

1. **The SSR entry is a pin, not a mode.** The version manifest's `ssr: { entry, integrity }`
   block is the artifact of record, consumed at resolution and verified by the loader
   before every load. A pin is URL **and** digest. Survey finding (phase 4): the two pin
   planes that produce SSR entries pair the fields by construction — the deploy train
   emits the manifest's `ssr` block only with both fields, and the tenant draft flow
   enforces the pair in its schema — but a hand-authored config can carry an ssr URL with
   no digest, because the authored schema declares the fields independently and resolution
   maps them independently. The tenant gate therefore reads
   `(ssrEntryUrl || ssrUrl) && ssrIntegrity` as pin-ness: an unverified URL is not a pin.

2. **Dev local ui materializes the same pin through the loopback plane.** The dev
   container entry is synthesized over a loopback dist server with the container's mtime
   as the freshness buster — the same remote-loading flow as production, without a digest
   (local bytes, hot reload). The mtime buster remains the generation-swap trigger
   ([0049](./0049-generation-scoped-ssr-composition.md)).

3. **Whether the node env builds is a build concern wired by session intent — not a
   serving gate.** The dev supervisor computes the intent per session (ui-local stacks →
   SSR build; `--no-ssr` → opt-out; remote ui → CSR shell) and carries it in the service
   descriptor; the builder reads the supervisor-set wire, never an ambient env var. The
   four-plane scatter collapses to two: supervisor-owned intent (build) + pin presence
   (serve). `BOS_SSR` is retired; `--ssr` remains a compat no-op.

4. **The dev default is SSR for ui-local stacks.** Measured cost (2026-12-01, Apple M5):
   +0.59s median per-keystroke rebuild ssr-vs-csr, max paired +0.81s — inside the <1s
   acceptance bar, because a sub-second tax on a 2–3s rebuild is below
   iteration-perception, and a dev session booted with `NODE_ENV` unset already paid the
   node-env build before the flip. Remote ui sessions keep the CSR shell with a startup
   notice — production renders unpinned remotes client-side too, so CSR-for-remote-ui is
   parity, not a compromise.

5. **Tenant `allowSsr` is pure policy; capability travels with the artifact.** A tenant
   renders SSR when its effective config carries a verified SSR pin **and** the binding
   allows SSR. The policy denial keeps its mechanism: the strip deletes the SSR fields
   from the tenant's view — pin-removal-as-policy — so the tenant falls to the CSR shell
   on the same composed host. The bindings endpoint itself is still unbuilt (#665); its
   future contract shrinks accordingly: bindings carry permissions and status, never
   capability.

6. **The loader never loads an unverified SSR entry.** The one load path where a missing
   pin degraded quietly — `loadRouterModule` verifying only when a digest happened to be
   present — is deleted: a remote source with no digest is refused by name and the request
   takes the documented fallback instead of rendering unverifiable bytes. Present-but-
   mismatched digests keep failing loud (the 500). Dev loopback containers are exempt by
   construction (the local entry carries no digest; refusing it would break the rebuild
   loop). Any production stack that relied on the quiet skip was rendering unverifiable
   bytes — tightening it is a behavior improvement, not a break.

## Consequences

- Children deployed by framework versions whose version manifests lack the `ssr` block
  resolve to CSR — exactly the fallback that already existed; nothing breaks, nothing
  redeploys. The authored config schema is unchanged (the pins already exist in it).
- "Why did this page SSR?" has one answer at every plane: a verified pin was present and
  (for tenants) policy allowed. Everything else is the CSR shell, a loud refusal, or a
  loud 500 — there is no silent path left. Amendment (#1259, 2026-12-02): the loud-500
  is the CORE scope only — a plugin ui slot whose compose fails (manifest, SSR entry,
  container, or route config) degrades that slot's routes with a loud warning while the
  rest of the tree keeps rendering, extending ADR 0024 §5's per-source isolation to
  local plugin sources and mirroring the backend plane's per-plugin degrade contract.
- The dev loop gains a node-env build on every keystroke for ui-local sessions; the
  measured tax is recorded above and plan 078 phase 0 owns the re-baseline numbers.
  `--no-ssr` restores the web-only build for operators who want it.
- The #665 bindings endpoint, when built, must not grow a capability field: SSR
  capability is read from the effective config's pin, and the binding answers only
  whether policy permits it.
