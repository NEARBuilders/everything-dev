# 080 — The tenant loop: one prompt → init → compose → change → deploy → share

Written 2026-12-01 against commit `ced9f7df`. Extends plan
[068](./068-spawn-app-loop.md)'s spawn loop from "spawn a child" to the full
tenant lifecycle, driven by one pasted prompt: a fresh local workspace, composed
deliberately, changed, published, deployed, and shared — with the composition
policy (ADR [0057](../adr/0057-plugin-composition-policy.md),
[0058](../adr/0058-capability-onboarding.md)) as the hardened core.

## Why this matters

The operator north star (2026-12-01): **copy-paste a prompt; the system inits a
local tenant workspace, makes the change, publishes, deploys, and shares.** This
is target-state's lifecycle ([target-state/README.md](./target-state/README.md),
steps 1–5 of the loop) concentrated into one agent-run flow. The spawn loop (068)
proved the first leg and produced the composition policy as its main framework
fix; this plan is the umbrella that turns the remaining legs into sprint-sized,
issue-tracked work — every follow-up sprint feeds a named leg instead of being
disconnected hardening.

## The loop

```
prompt → init → compose (declare-to-get) → add-back (capabilities)
       → change (authored surface) → verify (born-healthy gates)
       → publish/deploy (custody) → share (one FastKV record)
```

Each turn of the loop feeds its frictions back into the framework, same rules as
068: authored-surface fixes stay in the child; everything else becomes an issue
or PR here.

## The one-prompt contract

A prompt must carry:

- **the idea** — what the tenant is
- **the parent runtime** — default `bos://dev.everything.near/everything.dev`
- **identity** — NEAR account + domain, or custody-derived
- **the level** — `simple` (public shell) or `advanced`
- **capabilities to add back** — auth, i18n, docs, ai, …

The system guarantees:

- **declared composition only** — the child composes exactly what it declares
  (ADR 0057); nothing leaks in from the parent
- **agent-drivable commands** — every choice is a flag, deltas are
  machine-parsable, capabilities ship intent skills (ADR 0058)
- **no human-held keys** — custody publish; the funding handoff is the one
  human step (accepted for now)
- **born-healthy gates** — typecheck, boot, render check green before publish
- **one share artifact** — the published config is a FastKV record; the
  spreadability tree extends downward forever

## Leg status (2026-12-01)

| Leg | State | Work |
|---|---|---|
| **init** | solid (068's contract) | #1021 declared maps + spawn composition print; `--link-framework` (068 rows 3/6); `bos ui prune` (row 5); ui readiness budget (row 13) |
| **compose** | policy accepted; enforcement landing | the composition sprint #1019–#1026: #1019/#1025 running; #1020+#1022 the merge+migration pair; #1021/#1023; #1024; #1026 the consumer receipt |
| **add-back** | missing → ADR 0058 is the design | #1023 `bos plugin add/remove` extends resolution + delta; #1024 capability recipes + intent skills |
| **change** | exists (authored surface) | — |
| **verify** | gates exist; baseline red | 068 row 11: 16 pre-existing suite failures — a green baseline is a prerequisite for trusting the gates in an unattended flow |
| **deploy** | train solid; custody is explicit-only | the preflight auto-resolve chain is `--private-key → authored publish.auth → local key → session`; custody requires hand-writing `publish.auth: "custody"` (verified in `packages/everything-dev/src/services/deploy/preflight.ts`, 2026-12-01). The target-state graduation backlog (custody-first login default, scoped publish delegates) is unbuilt |
| **share** | exists (FastKV record) | #1025 repository-scoped content makes shared docs the tenant's own |

## Out of scope

- **The sandbox tier** ([plan 032](./032-sandbox-orchestrator-spike.md)) —
  re-enters when a tenant actually needs its own instances; the loop rides the
  shared-host and own-domain tiers that exist today. Its prerequisite
  (`ResourceProvisioner`) is retired; do not pull it forward for this plan.
- **Economy automation** (sponsored first publishes, funding flows) — funding
  stays a manual handoff; the deploy failure path already carries the exact cost
  and the dashboard link (`wallet_underfunded` 402).

## Friction ledger

Filled as loop turns run; each row becomes a child fix or a framework
issue/PR (same disposition rules as 068).

| # | Friction | Disposition |
|---|---|---|
| 1 | *open — first end-to-end turn runs after the composition sprint lands* | |

## Verification

- Per-issue: the composition sprint's acceptance criteria (#1019–#1026), each
  verified in its own PR.
- End to end (the plan's done criteria): one prompt spawns a fresh tenant that
  declares nothing → deploys → the runtime map shows `ui` only → the prompt adds
  auth via `bos plugin add` / the capability recipe → redeploy → `/login`
  reachable and the map shows auth with `origin: "declared"`. Record measured
  numbers and every friction hit in the ledger above.

## References

- [068 — the spawn loop](./068-spawn-app-loop.md) (the first leg's loop and ledger)
- [ADR 0057 — plugin composition policy](../adr/0057-plugin-composition-policy.md)
- [ADR 0058 — capability onboarding](../adr/0058-capability-onboarding.md)
- [The target state](./target-state/README.md) (the lifecycle loop, the default path, the graduation backlog)
- [Self-deployed production](../self-deploy.md) (the custody publish path)
