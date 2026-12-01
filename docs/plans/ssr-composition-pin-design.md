# SSR as a composition pin — design: collapse the four-plane SSR gate into pin presence

> **Status**: RATIFIED by the operator (2026-12-01, in-thread: "I like the SSR plan") —
> successor implementation plan [078](./078-ssr-composition-pin-implementation.md).
> The simple #472 flag-flip is superseded by this design; #472 is the plan's
> phase-3 consumer. Written against commit `48b18831`; seam-survey file:line
> references verified at that commit.

## Why this matters (re-verified 2026-12-01)

Everything in the composition travels as a pinned, SRI-verified artifact with one
uniform contract: present-and-verified → serve; absent → the documented fallback. SSR
is the one capability that does not. Its "may I render?" answer is scattered across
four planes with four different semantics, and the dev/prod split is the accretion of
history, not design:

| Plane | Signal today | Semantics today |
|---|---|---|
| Authored config | `ssr: false` default (`contract.ts:30`) | an intent flag, read once at dev boot |
| Dev env | `BOS_SSR=1` (`boot.ts:144-148`) | a side-channel env var inherited by the host |
| Dev gate | `ui.source === "local" && BOS_SSR === "1"` (`ui-compose.ts:101-104`) | a **locality heuristic** standing in for "does an SSR entry exist?" |
| Prod | binding `allowSsr` + `ui.ssrUrl/ssrIntegrity` pins (`tenant-runtime.ts:477-480`) | artifact presence, verified — but expressed as a three-field AND |

The consequence: "why did this page SSR?" has a different answer in dev than in prod;
the #472 default-flip question ("full-local only, or whenever ui is local?") is only
hard because the gate asks the wrong question (where does the source live) instead of
the right one (does a verified SSR entry exist). Production already answers the right
question for tenants — absent pins strip SSR and the tenant renders client-side on the
same composed host (book 11 §7). The redesign makes dev obey the same rule.

The measured record supports the direction: production's own fallback (CSR shell for
unpinned remotes) means CSR-for-remote-ui in dev **is** parity, not a compromise. The
parity win lives entirely on the ui-local side, where a local container exists.

## The decision

**The host SSRs a ui source if and only if the active composition materializes a
verified SSR entry for it; otherwise the request renders the CSR shell.** One rule,
everywhere — dev, prod, base, tenant. Concretely:

1. **The SSR entry is a pin, not a mode.** The version manifest's existing
   `ssr: { entry, integrity }` block (`version-manifest.ts:49-54`, produced at
   `:63-72`, consumed at resolution `runtime.ts:468-485`, walked by
   `verifyChain({ depth: "entries" })` at `chain.ts:194-196`, folded into
   `deploymentDigest` at `digest.ts:141`) is the artifact of record. Pin present and
   SRI-verified → SSR. Pin absent → CSR shell. Verification failure → the existing
   loud 500 (`ssr-render.ts:209-214`) — never a silent wrong-tree render, and never
   the `loadRouterModule` quiet-skip (`loader.ts:421-428` verifies only when
   `ssrIntegrity` is present — the one load path where a missing pin degrades
   silently; that clause dies: no integrity, no load).

2. **Dev local ui materializes the same pin through the loopback plane.**
   `localUiRemoteEntry` (`containers.ts:31-85`) already synthesizes a `RemoteEntry`
   with `ssrUrl` + mtime containerVersion ("the SAME remote-loading flow as
   production", `:35`) — it stays, renamed in concept to what it is: the dev pin.
   The mtime buster remains the generation-swap trigger. Dev remote ui consumes the
   deployed pin from the remote's manifest, identically to prod.

3. **The gate reads pins, nothing else.** `isSsrAvailable`
   (`ui-compose.ts:101-104`, re-exported `ssr-render.ts:84`, called per-request
   `:177` and at boot `program.ts:102`) is deleted. The env var behind it retires:
   `BOS_SSR` disappears from `boot.ts`, the churn harness's child env
   (`churn.go:20-42`), and `rsbuild-config.ts:126-133`'s includeNodeEnv ternary.

4. **Whether the node env builds is a build concern wired by session intent — not a
   serving gate.** The service descriptor already carries `ssr`
   (`service-descriptor.ts:60`); the vestigial `uiSsr` plan port dies with it.
   Dev intent defaults **on for ui-local stacks** (any backend mix — the container is
   local whenever ui is), **off for remote ui** (prod's own fallback makes CSR the
   parity behavior there), with `--no-ssr` as the hard opt-out that both skips the
   node-env build and forces the CSR shell. `--ssr` remains as a compat no-op.
   The build side already cooperates: `ssrContainerCleanKeep`
   (`rsbuild-config.ts:74-88`) preserves an existing `dist/ssr` across web-only
   rebuilds, so web-only iteration pays no node-env tax.

5. **Tenant `allowSsr` becomes pure policy.** Capability collapses to pin presence in
   the effective config — the existing strip (`tenant-runtime.ts:483-493`) already
   *is* pin-removal-as-policy and keeps doing that job; the compound condition
   (`:477-480`) collapses to `pin present && binding.allowSsr`, and the
   `Boolean(ui.ssrIntegrity)` clause vanishes because pins carry integrity by
   construction. The bindings endpoint itself is still unbuilt (#665); its future
   contract shrinks accordingly: bindings carry permissions and status, never
   capability.

## What does NOT change

The machinery this design sits on is all landed and stays: generation-scoped sessions
and the last-good recovery floor (ADR 0049, #940), the loopback dist server, digest
parity (`ui-compose.ts:657-662`), variant caching keyed `digest::fingerprint`
(`:502-531`), snapshot-watch's `ui-ssr` drift target (`snapshot-watch.ts:238-246`),
the boot health gate that exits 1 so deploys roll back (`program.ts:219-234`), and the
whole #469/#471 regression net (`tests/regression/http/{swap,bench}_test.go`, the
Playwright `dev:ssr / dev:csr / start:ssr / start:csr` variants).

## Phased shape (for the successor implementation plan)

- **Phase 0 — measure.** Always-node-env dev build cost via `TestSSRBench` against the
  ADR 0049 baseline (5.4s rebuild / 75s staleness era). The recorded #472 caveat
  ("each keystroke rebuilds web + node envs") is the number that decides how hard
  phase 3's default flips. No code.
- **Phase 1 — pin-presence gate, behavior-neutral.** The host gate reads materialized
  pins; `BOS_SSR` still flows the builder intent. Every stack shape renders exactly
  as today. The gate table (acceptance bar) is pinned by tests here.
- **Phase 2 — always-emit for ui-local dev.** Descriptor intent drives
  `includeNodeEnv`; `BOS_SSR` retires; `--no-ssr` lands as the opt-out (the CLI
  parser already accepts `--no-` flags). Phase 0's numbers set the default.
- **Phase 3 — the flip (#472).** Dev default on for ui-local stacks; remote ui stays
  CSR (parity with prod's unpinned fallback); docs/skills updates
  (`skills/cli-reference`, `skills/dev-workflow`, AGENTS.md, README).
- **Phase 4 — tenant collapse.** The compound condition simplifies; the
  `allowSsr` true/false matrix in `host/tests/integration/tenant-runtime.test.ts`
  re-pins; the #665 endpoint contract note lands in the book.

## Migration and compatibility

Children deployed by framework versions whose version manifests lack the `ssr` block
resolve to CSR — exactly today's fallback for missing pins; nothing breaks, nothing
redeploys. The authored config schema needs no change (the pins already exist in
`types.ts:539-541`/:639-641/:150-151). Old `--ssr` invocations keep working (compat
no-op). The one silent-degrade path (`loadRouterModule`'s skip-when-absent) tightens
to fail-loud-or-CSR, which is a behavior improvement, not a break: any stack that
relied on it was rendering unverifiable bytes.

## Acceptance bar

- `isSsrAvailable` is gone; no `BOS_SSR` reads anywhere outside the retired plumbing.
- A stack-shape table test pins the gate's answers: dev full-local (SSR), dev
  ui-local + remote backend (SSR), dev remote ui with pinned container (SSR), dev
  remote ui without (CSR), prod tenant policy-allowed (SSR), policy-denied (CSR),
  container missing (CSR), digest mismatch (loud 500).
- `loadRouterModule` never loads without verification.
- All four Playwright SSR variants plus the Go churn-swap suite green; bench numbers
  recorded against the ADR 0049 baseline with no regression outside the phase-0
  tolerance.
- #472 closes with the flip; `skills/dev-workflow` documents `--no-ssr` and the
  web-vs-node rebuild caveat in its final, measured form.
