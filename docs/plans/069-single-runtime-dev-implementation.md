# Plan 069: Single-runtime dev implementation — shells (phase 1) → host paths (phase 2)

> **Executor instructions**: This plan implements the ratified design in
> [single-runtime-dev-design.md](./single-runtime-dev-design.md) — read it
> first; it carries the measured baseline, the consumer/fate table, the
> spawn-ordering constraint (#1087), and the acceptance bar. Design-first
> decisions are settled; do not re-litigate the target shape.

## Status

- **Priority**: P1
- **Effort**: L (two phases, independently flippable)
- **Risk**: MED (phase 1) / HIGH (phase 2 — URL plumbing)
- **Depends on**: #1086 merged (the api/auth live-swap + the reverted spawn
  legs — the phase-2 barrier is load-bearing), #1087 (the compose-gate
  design context)
- **Category**: dx / perf / architecture
- **Planned at**: 2026-11-29 (design ratified the same day)
- **Issue**: https://github.com/NEARBuilders/everything-dev/issues/643 (design),
  this plan is its successor implementation

## Phase 1 — shells

1. **The shell server** — one reusable implementation (`every-plugin` or
   `everything-dev`-owned): static dist serving + `/health` (the probe shape
   the supervisor already uses), directly spawnable (`node shell.mjs --dir
   … --port …`), no plugin runtime, no DB, no initialize.
2. **Descriptor flag** — a per-slot `dev: { mode: "shell" }` (default off).
   The supervisor spawns the shell directly (no pnpm/bin/tsx chain) and the
   workspace's builders (`rspack build --watch`, rsbuild) as sibling units
   re-parented onto the supervisor.
3. **Per-slot flip** — one plugin first; then api/auth; then default-on for
   local slots. Each flip runs the full dev matrix (dev:ssr, dev:csr, churn
   both legs).
4. **Retire the double-init** — for shell slots, `serve.ts`'s self-load and
   sibling loading do not run (the host surface is the only plugin runtime).
5. **Gates** — the design doc's acceptance bar: process count ≤ 26, zero
   serve-side initialize, suites green, ADR 0012 observable.

## Phase 2 — host paths

1. **The host serves backend dists** at host paths (the SSR loopback plane,
   generalized): `remoteEntry.js` + static assets per backend slot.
2. **URL plumbing rework** — slot resolution, UI-compose wiring, and the
   config port semantics for backend slots move to host paths (UI/HMR rsbuild
   ports stay browser-reachable — unchanged, they are the product).
3. **Backend port machinery retires in dev** — the ADR 0012 block shrinks to
   the host + UI ports; the direct-to-plugin curl surface moves to the host.
4. **Re-scope the neighbors** — #351 (lease broker) closes obsolete or
   re-scopes to shared builders; #349's convergence goal lands.
5. **Gates** — process count ≤ 16, dev topology equals production topology,
   suites green, and the #1087 compose-gate design rides the new topology.

## STOP conditions

- A wild consumer of per-plugin serve URLs is found without a named
  replacement (sweep first — it is the plan's first step).
- The folder-form UI handshake cannot be preserved under shells (keep that
  slot on the current chain via the descriptor opt-out and report).
- The dev:ssr suite fails on a shell slot (the barrier semantics were
  changed — restore and report; #1087's constraint is absolute).

## Maintenance notes

- Phase 2 changes URL shapes downstream code may hard-code — the sweep grep
  is step zero of the phase, repeated until clean.
- The churn arbiter (both legs) is the acceptance test for every flip:
  rebuild under the new delivery must still adopt live.
