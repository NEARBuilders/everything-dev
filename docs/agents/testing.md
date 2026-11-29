# Testing doctrine — when to test, where, and what the parent covers

Companion to your repo's tests README (commands and prerequisites live there) and
[`change-placement.md`](change-placement.md). This document is the *judgement
layer*: it tells you when to write a test at all, which layer owns it, what to
assume the parent framework already covers, and how to write a regression test
that fits this setup instead of fighting it.

## When to write a test — and when not to

Write a test when it pins a behavior at a seam **you own**:

- contract behavior a type cannot express (permissions, state transitions, error shapes)
- a composed journey only this app's routes/plugins produce
- a claim you generated and must keep honest (see `verify-runtime-map`)

Do **not** write a test when something already pins it:

- the type system (a renamed route, a schema shape, a client signature — the generated artifacts fail typecheck first)
- the parent framework's own suites: composition, mounts, core-wins, hydrate/SSR parity, digest parity — tested in the framework repo, not here (see *Coverage boundary* below)
- a lower seam: an integration test on the router beats five component tests firing the same fetch through jsdom mocks

Deletions-first applies to tests as to comments
([`coding-standards.md`](coding-standards.md)): suites that re-test
mocking scaffolding, or that duplicate coverage available one seam lower, get
deleted when touched, not maintained. *Seen in:* five regression seed helpers
each re-running auth migrations and re-implementing cookie minting — one shared
seed module is the fix, tracked at retro 2026-10-24.

## The layers, fast → slow

| Layer | Where | Owns |
|---|---|---|
| **Unit** — PGLite in-memory, no Docker, no stack | `api/tests/unit`, `plugins/*/src/__tests__`, colocated `ui/src/**/*.test.tsx` | pure logic, service behavior, reducers |
| **Integration** — the real oRPC router in-process, auth context injected via headers, DAO checks mocked | `api/tests/integration` | contract behavior: who may do what to which resource, error shapes, transactions |
| **Regression** — the full composed `bos dev` stack, real browser, real remote auth UI | `tests/regression/browser/specs` | rendered journeys: sessions, SSR/CSR compose, navigation, admin flows |

## When each tier runs

The matrix runs exactly where a decision is made — never everywhere:

| Tier | Where | What runs | Wall time |
|---|---|---|---|
| **T0 local** | lefthook hooks (`lefthook.yml`, installed by `pnpm run prepare`) | pre-commit: Biome on staged files · pre-push: `typecheck` + `lint:effect` | seconds |
| **T1 PR** | `ci.yml` on pull requests | lint/typecheck, path-gated unit suites, ui-only app-load smoke; init scaffold matrix + boot gate (`ui-api` changes); slow stack suites skip | ~5–10 min |
| **T2 gate** | the regression job of the deploy train (`deploy.yml`), before its npm leg, on release legs only | unit + start regression (parallel planes — `tier: release`) | ~15–20 min |
| **T2 nightly** | nightly on the main tip (`backcompat-nightly.yml`) via `regression-full.yml` (`tier: nightly`) | the full matrix: unit + dev + start + backcompat + framework, parallel planes (backcompat mode currently broken at boot — see AGENTS.md) | ~25 min |

`pnpm run setup` bootstraps a fresh checkout to T0-green in one command — install,
prepare (self-healing toolchain + hooks), generated types, and a fast verify —
and is a fast no-op when the checkout already is (#958).

The gate proves the production artifact (start); the published-chain
contract (backcompat) rides the nightly tier. The dev and framework planes pin the `bos dev`
machinery (source-mode dev server, process death) — app-code changes cannot
break them, and the start plane's full suite already covers their user
journeys — so they canary nightly instead of gating every publish.

The slow suites (HTTP stacks, sharded browser matrix, process-death framework
regression) live in `ci.yml` as `workflow_dispatch`-only jobs for triage, and
run for real only in T2. Consequence to accept: a journey broken by a UI PR
surfaces at the nightly (~24h bound) or at the release gate — whichever comes
first — not on the PR itself.

Choose the lowest layer that pins the behavior. Escalate when the failure you
are preventing only materializes one layer up (cookie handling, hydration,
loading states, module loading are things jsdom cannot even reproduce).

## Test shape — which layer asserts what

A renderer swap deletes exactly one test layer; prefer the two that survive it
([ADR 0050](../adr/0050-renderer-agnostic-ui-readiness.md)):

| Layer | Survives a renderer swap? | Why |
|---|---|---|
| Node tests of pure logic (`*.logic.ts`, `lib/queries/*.test.ts`) | ✅ | no renderer in the test at all |
| Behavioral browser specs (`data-testid` journeys) | ✅ | any DOM host renders the same testids |
| jsdom component tests (`*.test.tsx`, `@testing-library/*`) | ❌ | bound to React rendering specifics |

Default new assertions to the bottom or top layer; a mid-layer jsdom test needs
a stated React-specific reason (hook wiring, portal behavior). Extract the logic
first: state transitions and derived computations belong in renderer-free
modules with zero React imports (ADR 0050 §3) — that is what makes the bottom
layer possible. Don't mass-delete existing `*.test.tsx` files; migrate them
opportunistically as their features are touched.

## Test value rules — property tests run on recorded seeds

Property-based tests (`fast-check`) never rely on a random seed in CI: every
`fc.assert` call in a CI-run path passes a pinned `seed` constant, so a given
commit always tests the same cases (`merge-properties.test.ts` is the model —
a random seed per run flaked clean `main` on #948 by drawing a conflict case).
Any counterexample a seed uncovers becomes a pinned deterministic regression
test in the same file: it must survive every later run, not hide behind a seed
bump. Exploratory random-seed runs are a deliberate local action, never the CI
default; an intentional exception carries a `fc-random: allow` comment on the
call site. The `property-seed-pin.test.ts` drift guard fails any CI-run
`fc.assert` without a `seed` option (see that file for the exact rule).

## What to assume the parent covers — and what to cover here

### The born-healthy contract (init scaffold)

Every gate that `bos init` claims for a newborn child lives in one ordered
sequence, and the scaffold matrix (`packages/everything-dev/tests/integration/init.matrix.test.ts`,
`init.boot.test.ts`) is its only enforcer. The contract, in order:

1. `bos init` exits 0 — snapshot, `bos.app.ts`, `bos.dev.ts`, `.env` exist; no stray lockfiles
2. `pnpm install` exits 0; nothing awaiting pnpm approval
3. `bos types gen` exits 0; generated types non-stub
4. `pnpm run typecheck` exits 0 per workspace
5. `bos build` exits 0, zero warnings (allowlist empty; entries need owner + issue)
6. `bos dev` boots: ui + api answer 200; boot log free of known failure classes
7. Browser: scaffolded routes render + hydrate, zero console errors, rendered anchors resolve
8. `bos upgrade --check` is well-formed (exit 0/1, resolved semver)

The fixture (`tests/helpers/child-fixture.ts`) drives the **real**
`InitFlowService` — structure comes from the type graph (state tokens:
`Scaffolded → Installed → Typed`), lanes are `Effect.gen` compositions, and the
report array is data vitest asserts. When changing what init delivers, the
matrix is the contract: update the expected rows there, not a per-file copy.

**Assume covered upstream** (framework suite in `NEARBuilders/everything-dev`,
tagged with your `platform:` pin; published npm packages carry no tests — don't
look in `node_modules`):

- the composition engine itself: `constructTree` precedence, core-wins,
  peer-collision throws, mount registry, gates, nav assembly
- SSR/client construction parity, digest computation, compose-payload schema
  checks, degrade-to-core-only semantics
- the framework's client machinery: session refresh, MF loader retry chains
- **the verification spine** ([ADR 0046](../adr/0046-verification-spine.md),
  `GLOSSARY.md` — "verification spine"): each suite pins one layer, so
  verification regressions have an address —

| Spine layer | Suite (`packages/everything-dev/tests/unit`) | What it pins |
|---|---|---|
| bytes ↔ digest | `verify-engine.test.ts` | the `Verifier` engine: SRI fetches, `Verified<T>` branding, the digest cache, the tagged errors |
| config → manifest → files | `verify-chain.test.ts` | the walker's three depths and per-leg reporting (`pointer`/`entries`/`files`) |
| config → manifest → files | `manifest-signature.test.ts` | attribution: signing, unregistered keys, rotation, tampered documents, every-depth failure |
| composition identities | `digest-identity.test.ts` | pointer vs deployment digests and their documented relation |
| served bytes in the MF pipeline | `federation-integrity.test.ts` | the #642 gate: the loader verifies every registered byte at fetch time |
| identity wiring | `boot-snapshot-schema.test.ts` · `composition-lockfile-schema.test.ts` | the stored-state planes recomputing `pointerDigest` |

Prove claims about *your* composition state without re-testing the engine:
`pnpm run verify:runtime-map` diff-checks the generated map against the real
`constructTree` — that is the cheap regression for "who owns what" questions.

**Cover here:**

- your plugin contracts and permission edges (`api/tests/integration`, plugin units)
- your composed journeys (regression specs): sign-in → org → team → proposals →
  onboarding code redemption — the flows unique to this app's config and screens
- your generated artifacts staying honest (`verify-runtime-map`,
  `gen-runtime-map` unit tests as the model)

Upstream **everything-dev#593** proposes an every-plugin *test* slot with
layered consumer regression — the framework-side home for the parent/child
boundary above; until it lands, this document is the contract.

## Fit with the regression setup

- **Every invocation pays the whole stack boot** — `reuseExistingServer: true`,
  5-minute webServer budget, `BOS_NO_WATCH=1`. One journey per spec that needs
  the stack is fine; five separate one-test spec files are five stack boots.
  Batch journeys by theme.
- **The cache is real**: `global-setup` seeds users/orgs once and writes
  cookies to `.bos/regression/*.json`. Specs `injectCookies` — reuse the
  cached session; mint a new state only when the fixtures don't cover it, and
  route the seeding through the shared HTTP helpers
  (`tests/regression/lib/http-seed.mjs` and the bootstrap-admin API key is
  the supported path — the stack database is in-process pglite, so direct DB
  writes are impossible).
- **Serial by design**: `workers: 1`, `fullyParallel: false`, `retries: 1` —
  specs share ports and the seeded cookie cache. Don't write a spec that
  assumes a clean global state another spec might have breathed on; seed
  fixtures for per-spec state.
- **The stall watchdog** fails after ~120 s of zero test progress: a spec that
  can hang waits explicitly (bounded `waitFor`, assertions with timeout), it
  doesn't spin silently.

## Writing a good regression test

1. Name it for the journey ("owner sees whether visitors see each event"), not
   the component.
2. Assert through the UI — rendered text, role selectors, real navigation. Never
   reach into internals the user journey doesn't produce.
3. Seed only what differs from the fixtures; lean on the cached session
   otherwise.
4. Keep it tolerant in styling/locale (class names and translations change),
   strict in data (ids, counts, membership, error states).
5. If it exercises a remote-owned screen (`/login`, `/settings/*`), it is still
   a valid journey test here — assert the outcome, not the auth plugin's
   internals.
6. Run it in isolation once (`--grep`) and once in the batch; both green is the
   completion criterion — the serial runner is where shared-state surprises
   show up.
