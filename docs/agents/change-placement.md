# Change placement — bugs, missing capabilities, and pattern improvements

The runtime map says **who owns what** ([`runtime-map.md`](runtime-map.md)); this says **what to do about it**. The
short version is in [the book](../book/13-contributing.md).

## First rule: sync-owned is a contribution channel, not a fence

This repository is the framework's home. A change to a framework-owned file is made **here, directly**, and ships
from here — a package version for code, the template sync for the files `bos upgrade` reconciles. Inventory:
`FRAMEWORK_OWNED_SYNC_FILES` and `AGENT_SYNC_GLOBS` in `packages/everything-dev/src/services/scaffold/ownership.ts`.

In a generated app the same edit is **interim**: `bos upgrade` reconciles those files from the template, the
template wins, and the local copy is backed up under `.bos/sync-backup/`. A local edit therefore travels with the
issue that makes it permanent — open or comment on the framework issue and link it from the PR
([ADR 0032](../adr/0032-framework-owned-files.md)); an edit with no such counterpart dies at the next upgrade. Never
park framework material in app-owned docs to dodge the sync — every app then re-solves the problem.

## Branching and stacking

- **Default: one branch per ticket, off `main`.** Small PRs, one tracer bullet each.
- **Stack when — and only when — your work builds on unmerged work** (docs referencing artifacts that only exist on
  the base PR, specs for a seam the base PR creates). Branch from the **named** base branch
  (`git switch -c mine feat/runtime-map`) and open the PR against it. Merge order: base first; stacked PRs
  auto-retarget when the base branch is deleted.
- **Never branch from the working tree's current HEAD.** Other sessions share a checkout and move it — pre-flight
  every time: `git status -sb`, `git log --oneline -3` (whose commits exactly?), then `gh pr list` for overlaps.
- **Parallel independent work does not stack — it coordinates.** Scan the open PRs (`gh pr view <n> --json files`)
  for overlap; real overlap gets a conflict comment on the older PR so merge order is agreed, not discovered.

## Bug

1. **Reproduce** it locally.
2. **Classify**: run `bos dev --ui remote --api remote` (or wipe the local override) and see if it still reproduces
   against the published release. Two cheap classifiers first: the runtime map (whose source owns the failing path)
   and the resolved-config comparison in [`how-it-fits.md`](how-it-fits.md) (local override or inherited).
3. **Local** → fix it, add the test at the seam that caught it.
4. **Remote-owned** → the source is fixed where it lives: the owning workspace here; in a generated app, the
   framework repository (`everything-project/everything-dev`). **Search existing issues first**
   (`gh issue list -R everything-project/everything-dev --search "…"`); comment on the matching one with the repro, the
   `release:` pin and the relevant `.bos/logs/` line, filing new only when the search is empty. The fix ships in a
   release and arrives through `bos upgrade`; to keep working meanwhile, ship an interim local fix and open the
   follow-up cleanup ticket.

Done when: the fix is in the owning workspace and its framework issue is applied or parked with a cleanup ticket.

## Clean up at source

Resource cleanup — accumulating logs, stale caches, dead state — is fixed **where it is produced**, with a
`TODO(#<issue>)` at the spot and a tracked issue for the mechanism. Locally, `bos clean` or deleting a stale
`.bos/logs/*.log` is always safe; a local cron, hook, or script that manages the runtime's files is not — that forks
a framework responsibility.

## Missing capability

1. **Search before building** — framework issues, the docs under `docs/book/`, and the skills listed in `AGENTS.md`.
   Someone may have built it.
2. **Build the smallest reference implementation** with a cross-check and tests — a generator plus a verify step
   diffing it against the real engine, as the runtime map does ([`runtime-map.md`](runtime-map.md)).
3. **File or comment on the issue with the reference attached** — ask for the API shape you need, show what works.
4. **Keep the interim local and upgrade-safe** — in a generated app, hook scripts at app-owned keys (not
   template-owned script names), with a cleanup ticket linking the issue.

Done when: the capability ships from this repository (or is parked as linked tech debt) and every app inherits it.

## Pattern improvement

- **App-specific** (a concept only one app has): an ADR in that app's own ledger — here, [`docs/adr/`](../adr/).
- **Framework-wide**: an ADR here plus the PR; a generated app receives it through a release and `bos upgrade`.
  Decision numbers cited across the repository resolve via [`docs/adr/README.md`](../adr/README.md).

Done when: the next agent who hits the same decision finds it already recorded.

## Improving this flow

This file is synced on purpose: if the flow is wrong, edit it here and open the PR — that is the flow working.
