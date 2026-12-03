# Plan 083: Multi-share-scope trust domains — layered remotes vs the one-scope invariant (design-first spike)

> **Executor instructions**: This is a **design-first spike**: the deliverable is
> a prototype measurement under `docs/plans/prototypes/multi-scope/` plus a
> verdict and an ADR 0007 amendment draft — NOT production adoption. Prototypes
> are TS 5-pinned and exempt from the repo's TS 7 rules. Honor the STOP
> conditions and the verdict rubric. When done, update this plan's status row in
> `docs/plans/README.md`.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW (sandboxed prototype; no production surface touched)
- **Depends on**: none hard; informed by plan 082's upstream ledger
- **Category**: direction (spike)
- **Planned at**: commit `ee5a6731`, 2026-12-02
- **Tracking issue**: https://github.com/everything-project/everything-dev/issues/1235 (plan 082 umbrella; this spike is a sibling, not a phase)

## Why this matters

Upstream 2.9.5 shipped the primitive ADR 0007 assumed impossible: **layered
remotes initialize with their declared share scopes** (mf#5279), preserving
same-version shared modules across scopes (mf#5079). ADR 0007 mandates exactly
ONE MF composition instance per process with one share scope (`"default"`,
singletons negotiate once) — chosen when MF was single-scope in practice, and
re-affirmed on evidence (the import-map rejection, plan 033). The invariant is
now a *choice*, not a constraint. The question this spike answers: **should
trust domains map to separate share scopes?**

Candidate domains: core ui vs tenant ui vs the sandbox tier vs future
capability vendors (the "import cuda" seam — a hardware vendor vends into a
scope, it does not merge into the core's React graph).

What multiple scopes would buy:

- **Fleet-wide strict-singleton coupling relaxes.** Today a tenant remote's
  React version must match the core's exactly or fail the skew guard
  (`SharedSingletonSkewError`); separate scopes let a domain negotiate its own
  copy without weakening the core's guard.
- **A real isolation seam for the sandbox tier** (plan 032's eventual tenant
  isolation story).
- **A vendoring surface**: scoped capability provision instead of merge.

What it costs (and why it must be measured, not assumed):

- **Multiple React copies per page**: bundle weight, and *context tearing* — a
  tenant's context provider is not the core's; core-wins precedence (ADR 0010)
  may break where a tenant override renders inside core layout.
- **Every guard becomes scope-aware**: `bos mf check`
  (`checkUiCompositionCompat`), the skew audit (`ui-compose.ts`), the boot
  identity check — all assume one scope's version table.
- **Boot cost**: negotiation per scope; `initializeSharing` per scope under the
  Semaphore.

## Research questions (the spike answers these)

1. Does mf#5279's layered-remote initialization compose with this repo's
   runtime seams — `registerRemotes` join-in-place, generation retirement
   (`CompositionRuntime`), and share-scope init under `Semaphore(1)`? Or does a
   second scope force a second instance, restoring the multi-instance problems
   ADR 0007 recorded?
2. Does the **browser** runtime accept per-remote `shareScope` in the compose
   payload (`packages/everything-dev/src/ui/hydrate.tsx` registration path), or
   is layered scoping an SSR/node-only story?
3. What do the guards need in order to become scope-aware — mechanical
   (version tables keyed by scope) or structural (negotiation semantics
   change)?
4. **Measure**: boot/negotiation cost and page weight for N=2 and N=3 scopes
   vs the 1-scope baseline, same remotes.
5. Does SSR (dual node containers, `remoteEntry.server.js`) honor declared
   scopes, or does the node runtime plugin collapse them?

## Method

Prototype under `docs/plans/prototypes/multi-scope/` (own `package.json`,
TypeScript 5 pinned, outside the root workspace — the 065 convention): one
prototype host + two remotes; remote B declares a second share scope. Run the
reconciliation loop (register → load → re-register with changed entry →
purge), render remote B inside remote A's tree to expose context tearing, and
record measurements. Then map findings onto the real seams — `instance.ts`,
`hydrate.tsx`, `ui-compose.ts` guards, `shared-deps-spec.ts` — in the verdict
doc. `createUiSharedDeps` already takes a share scope name per entry; the spec
is one `spec.critical` flip away from per-domain tables, so the verdict must
say exactly what a domain-scoped spec would look like.

## Verdict rubric

- **GO** — draft an ADR 0007 amendment (scope = trust domain; guards keyed by
  scope; core scope stays strict) if: layered scopes support dynamic
  registration and SSR; per-scope boot cost < 15% regression; guard changes are
  mechanical; context tearing is containable inside tenant-only subtrees.
- **DEFER** — record the blocker and re-enter condition if: scoping is
  browser-only, or dynamic registration is unsupported → revisit when
  `feat/enhanced-runtime-unification` or the native/ESM runtime stabilizes.
- **NO** — close the question with evidence if: context tearing breaks
  core-wins precedence or hydration in the prototype, or cost is unbounded.

## Out of scope

Production adoption; descriptor schema changes; any plan 082 phase; the
`bos mf check` scope-awareness implementation (that is GO-outcome work, planned
separately after the amendment).

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Prototype build/run | `cd docs/plans/prototypes/multi-scope && pnpm install && pnpm build && pnpm start` | verdict evidence in output |
| Repo gates stay green | `pnpm run typecheck && pnpm run lint` (repo root) | exit 0 |

## Git workflow

- Branch: `feat/proto-multi-scope`
- Commit style: conventional commits, e.g. `feat(prototypes): multi-scope negotiation evidence`
