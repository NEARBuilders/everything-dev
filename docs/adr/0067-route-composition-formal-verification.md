# 0067 — Route composition's merge rules are formally verified — the model checker is the safety net for the precedence migration

Date: 2026-12-03
Status: Accepted

Depends on: [ADR 0008](./0008-manifest-composition.md) (manifest composition —
the engine the model verifies), [ADR 0010](./0010-composition-contracts-kit-and-precedence.md)
(the precedence rule this spike's findings gate), [ADR 0024](./0024-composition-stays-manifest-based.md).
Feeds: the plugin-path endgame (#346) and the spike verdict it was blocked on
(#345, closed 2026-10-25 with the runtime map shipped).

## Context

`constructTree`
(`packages/every-plugin/src/ui/manifest/construct.ts`) resolves competing
route claims — core-wins, `mount-not-declared`, `parent-declined` cascades,
peer collisions — and `composeRuntimeMap`
(`packages/everything-dev/src/services/codegen/runtime-map.ts`) re-implements
the same rules as a static model, kept honest by a fixture parity test
(`packages/everything-dev/tests/unit/runtime-map.test.ts`). Two unproven
implementations agreeing on hand-picked fixtures is weak assurance for #346's
endgame, which bakes the composed route set into compile-time types: once
`to="/settings"` type-checks natively, a merge-rule regression is a
type-system lie, not just a runtime bug. The peer-collision throws
(`construct.ts:212`, `:383`) are also slated to become ADR 0010's single
precedence rule, and changing merge semantics without checking the new rule
against the invariants is guesswork.

A TLA+ model checker can enumerate every bounded plugin composition and every
admissible claim-processing order, and check the promises directly: one owner
per path, nothing silently dropped, cascades complete, core wins, and the
outcome independent of processing order (the determinism ADR 0010's
hydration-parity argument relies on). This spike ran
[everystate](https://github.com/mattzcarey/everystate) (a TLC-conformant TLA+
checker, no Java) against a model of exactly those rules.

## The model

`docs/plans/prototypes/route-graph-formal/RouteGraph.tla` — ~470 lines. One
decision function `Decide()` implements the rules; both the machine (claims
decided in any order satisfying the engine's constraints — two-phase passes,
core-first, subpages waiting on their parent) and a canonical reference (the
engine's key-sorted order) call it, so "engine == static model" is a theorem
about ordering, not two hand-written copies. Invariants: `TypeOK`,
`OwnershipUnique`, `MountClosure`, `DeclinedDisjoint`, `TerminalTotality`,
`TerminalCascadeComplete`, `CoreWinsPreserved`, `CoreNeverDeclined`,
`NoSilentStall`, `DeterministicWithoutPluginSort`. Each maps to a
`construct.ts` line range, documented in the module header.

Bounds: 3 sources (core + 2 plugins), 1 mount, 2 path segments, one nesting
level, ≤ 1 mount declaration / page / subpage per source — 5,832 compositions,
32,387 reachable states per run, ~2s. Out of scope, orthogonal to claim
precedence: loader-skips, mount-registry vocabulary/versioning, guard wiring,
nav/digest assembly.

Run it (exit 0 = every reachable state checked, nothing found):

```sh
cd docs/plans/prototypes/route-graph-formal
npx everystate RouteGraph.tla                          # current semantics
npx everystate -config RouteGraphPrecedence.cfg RouteGraph.tla
npx everystate -config RouteGraphNoCoreFirst.cfg RouteGraph.tla
npx everystate -config RouteGraphNoCoreFirstPrecedence.cfg RouteGraph.tla
```

## Findings

1. **The current semantics verify clean.** Throw-on-peer-collision with the
   core-first ordering satisfies every invariant over the whole bounded space
   — not just the parity test's fixtures. The rules the typegen will bake into
   types are sound at these bounds.
2. **ADR 0010's first-wins peer precedence is order-dependent.** With
   `PeerMode = "first-wins"`, `DeterministicWithoutPluginSort` fails: two peer
   plugins claiming the same mount compose different owners depending on
   processing order. Consequence for the migration: the resolved-config order
   must be *normative* — composition must process plugins strictly in that
   order (as `construct.ts:137`'s sort already does) and the rule must say so,
   or server and client can disagree on who won. "The child's choices win" is
   only well-defined relative to an order the engine actually enforces.
3. **The core-first sort is load-bearing (verified by mutation).** With
   `CoreFirst = FALSE`, `CoreWinsPreserved` fails with the exact ADR 0010
   gap-1 story: a plugin's `/home` composes first, the core's claim arrives at
   a taken path, and in throw semantics the whole composition fails — the
   tenant 500s the site. The sort is not a convenience; it is what makes
   "local wins" true.
4. **The checker distinguishes all three semantics** (current / precedence /
   no-ordering) by which invariant fails — it is a usable regression net for
   the merge rules, not a formality.

## Decision

1. **Keep the spec and configurations in the repository** at
   `docs/plans/prototypes/route-graph-formal/`, with the run commands above.
   Whoever next touches `constructTree` or `composeRuntimeMap` re-runs the
   four configurations; a new invariant violation is a finding to resolve
   before the change lands. The model was last confirmed against the engine at
   this ADR's commit.
2. **ADR 0010's precedence migration (#346's prerequisite) lands only with the
   model re-run green** under the new semantics — meaning: extend
   `Decide()`/`PeerMode` in the spec first, check it, then port the verdict to
   `constructTree` and `composeRuntimeMap`, keeping the fixture parity test as
   the second net.
3. **The parity test's meaning upgrades.** The runtime map's parity test stays,
   but its assurance claim is now "two implementations agree, and the rules
   they share are model-checked", not "two unproven implementations agree".
4. **everystate is the tool of record** for state-machine questions in the
   composition layer (as a formal model already did once for the PGlite
   lockfile, issue #1180). Not every change needs a model; merge-rule and
   protocol changes do.

## Consequences

- `#346` proceeds on the #345 verdict (full typegen regeneration) with this
  model as its safety argument: generated types are faithful because
  composition is verified total, deterministic, and loud on decline.
- **The widening's limits — the #345 verdict's must-document list, recorded here:**
  - **The union freezes at generation time.** Runtime tenant overrides
    (`plugins.<id>.ui`) sit outside it; the `as string` widening stays the
    single documented escape there, advisory only.
  - **Cadence:** a plugin route change lands in the types on the next
    generation (`bos types gen`, `bos dev`, or the train's build → typegen
    order); a stale widening after core route edits self-heals the same way.
  - **TanStack-upgrade fragility:** the widening is downstream surgery on the
    stock generator's output — interface-name and anchor-line matching
    (e.g. `"\n  id:\n"`) — not a generator fork. A TanStack Router release
    that reshapes `routeTree.gen.ts` breaks the anchors; the widening fails
    loud at generation (strict throws, dev warns) instead of silently
    shrinking, and the fix is updating the anchors in
    `route-tree-composed.ts`.
  - **Search schemas** are not in manifests (#345): the fabricated nodes
    carry a loose record schema until schemas ride the manifests.
- The precedence migration has a named prerequisite: pin the normative plugin
  order in the ADR text and the code before replacing the throws, then
  re-verify (finding 2). A first-wins world also adds a fourth decline cause
  ("precedence") that `DeclinedClaim`/runtime-map schema must carry.
- The model's bounds are recorded above; a composition feature outside them
  (multi-mount sources, deeper nesting, loader-skips interacting with
  precedence) means extending the model first, not assuming the result holds.
- The spec is a model, not the code: the mapping table in the module header is
  the contract with `construct.ts`'s line numbers, and that table is part of
  what a `constructTree` change must revisit.
