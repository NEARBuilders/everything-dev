---
title: Formal verification pilot
description: TLA+ models of three concurrency-critical subsystems, checked with everystate - results, findings, and how to re-run them.
order: 99
tags:
  - plans
---

# Formal verification pilot

Three subsystems whose correctness rests on concurrency claims that until now
lived only in prose and tests, modeled in TLA+ and exhaustively checked with
[everystate](https://github.com/mattzcarey/everystate) (a TLC-compatible model
checker, no Java needed):

| Spec | Models | Verdict |
|---|---|---|
| [PgliteLock.tla](PgliteLock.tla) | the cross-process PGlite data-dir lock | **finding** - the shipped design admits a double-hold |
| [PortBlocks.tla](PortBlocks.tla) | dev-session port block allocation | **holds** - all ADR 0012 claims check |
| [ReleaseTrain.tla](ReleaseTrain.tla) | the single release/deploy train | **holds** - all claims check; the naive merge design violates liveness |

Everything here is in-repo only (not published to `/docs`).

## Re-running

```sh
npx everystate -config PgliteLock.cfg PgliteLock.tla -workers auto          # the shipped lock design
npx everystate -config PgliteLockNaive.cfg PgliteLock.tla -workers auto     # the rm+re-create anti-pattern
npx everystate -config PgliteLockFixed.cfg PgliteLock.tla -workers auto     # the fix direction
npx everystate PortBlocks.tla -workers auto
npx everystate -config ReleaseTrain.cfg ReleaseTrain.tla -workers auto      # the real train
npx everystate -config ReleaseTrainNaive.cfg ReleaseTrain.tla -workers auto # the swallowed-merge train
```

Exit status 0 is a pass; 12 a safety violation; "Temporal properties were
violated" a liveness violation. `-json` gives a machine-readable result with the
counterexample trace. Specs are small: the longest run (PgliteLockFixed) touches
3.4M distinct states in seconds.

## Results

| Run | Result | States |
|---|---|---|
| PgliteLock (`Mode = "rename"`, shipped) | `NoTwoLiveHolders` **violated**, depth 9 | 4,558 distinct |
| PgliteLock (`Mode = "naive"`, rm + re-create) | `NoTwoLiveHolders` **violated**, depth 9 | 3,457 distinct |
| PgliteLock (`Mode = "fixed"`, atomic check + rename) | **pass** | 3,370,544 distinct, depth 29 |
| PortBlocks | **pass** (5 invariants + liveness) | 114,256 distinct, depth 27 |
| ReleaseTrain (hand merge) | **pass** (7 invariants + liveness) | 205 distinct, depth 24 |
| ReleaseTrain (swallowed merge event) | `NoStrandedRelease` **violated** (liveness) | 126 distinct, depth 23 |

## Finding: the PGlite lock's steal has a reachable double-hold

[lockfile.ts](../../packages/everything-dev/src/db/lockfile.ts) guards the
invariant that motivated issue #787: two live PGlite instances on one data dir
silently corrupt committed data, so at most one live process may hold the dir.
The model finds a reachable interleaving where two live processes hold the same
dir:

1. p2 calls `takeDataDirLock`, its exclusive create loses (EEXIST), and
   `readHolder` returns p1's record - stale, p1 is dead.
2. p2 is descheduled across the `await` boundary between the read and the
   rename. During the stall: p1 releases and stops holding, p3 takes the dir
   and legitimately creates its own live lock record.
3. p2 resumes. The staleness check ran against its old read, so it proceeds to
   `stealStaleLock` - and the rename is **by path**: it moves whatever sits at
   the lock path now, which is p3's *live* record.
4. The vacated slot is empty. Another process (a fresh `takeDataDirLock`, or
   drizzle-kit taking the same lock) wins the exclusive create and opens
   PGlite while p3 still holds it. Two live holders.
5. p2's token verification then catches the bungle and tries to restore via
   `link` - but the slot is taken, so the restore gives up. The damage is done.

The token check and the restore are exactly the PR 1088 review hardening; this
race is the hole one step earlier - staleness is judged from a read that is no
longer current at rename time, and the rename vacates the slot before the
mistake is discovered.

**Reachability is honest but narrow.** The window spans p2's
readHolder-to-rename gap (one `await` boundary - unbounded under
descheduling, and this codebase has measured 18-33s stalls under load) plus p2's
rename-to-restore window (a few `await`s). It needs three contenders plus a
stale lock, which is precisely the situation `drizzle-kit` against a busy dev
dir creates. The lock is marked dev-grade; the KEEP comments show the adjacent
rm-plus-recreate race was already caught and fixed (PR 1088). This is the
remaining hole in the same family: the invariant the lock exists to enforce is
enforced by timing, not by the algorithm.

**The fix direction is proven by the third config.** `Mode = "fixed"` models
staleness checked against the *current* path content atomically with the rename
- the semantics `renameat2(RENAME_EXCHANGE)` gives on Linux, or that `flock`
gives everywhere: with flock there is no steal protocol at all (the kernel
releases a dead process's lock and answers liveness authoritatively), so the
entire class of races disappears. The fixed model checks 3.37M distinct states,
depth 29, and `NoTwoLiveHolders` holds. Recommended: replace the hand-rolled
steal with `flock` on the lock file (local dirs only, per ADR 0044; no NFS in
play), or at minimum document the timing assumption in the KEEP comment
alongside the existing ones.

The naive config (`Mode = "naive"` - what the KEEP comment says the PR 1088
review rejected, rm + re-create) violates the same invariant with a wider
trace: the unconditional `rm -f` destroys a live holder's record outright.

## Port blocks: ADR 0012's claims check

The model gives the allocator two concurrent sessions, foreign listeners, a
shared pid registry whose claims outlive their sessions, crash/verified-stop
asymmetry, and the amendment's rules (claims alone never wedge a pinned port;
the listener is the authority). It proves:

- `DisjointBlocks` - two live sessions never share a port
- `PinnedIsExact` - an explicit pin yields exactly that base or fails loudly,
  never a silent move (the pre-ADR planner's sticky silent drift is what this
  rules out)
- `DriftIsAnnounced` - a session that lands off the preferred base was
  announced
- `EventuallyResolves` - under weak fairness, allocation always resolves;
  exhaustion fails loudly because the action is total (nothing wedges)

## Release train: the design checks; the swallowed merge strands

The model walks the train legs (owed, regression, npm, image, FastKV publish,
smoke, Railway pin) with queued triggers, idempotent re-dispatch, and the
rollback path. It proves `SmokeBeforePromote`, `RolledBackAfterRedSmoke` (the
new-config/old-image window never survives the run), `NpmBeforeBundle` (bundles
never ship ahead of npm), `NpmLegNeedsGreen`, `SmokeGateConsistent`, and
`VersionTagOnlyAfterNpm`.

The liveness claim encodes the Nov-03 incident: with `AllowSilentMerge = TRUE`
(a version-PR merge whose own push event is swallowed by GitHub's event
recursion guard), `NoStrandedRelease` is violated - the release parks with
neither a publish nor a surfaced failure, until an unrelated push heals it.
With the real policy (a human merge always triggers the train), the property
holds: every merged release either publishes or surfaces a red regression.
`RedispatchTrain` deliberately carries no fairness - recovery is a human act,
so the model cannot silently rescue a design by assuming an automatic
restorer.

## everystate quirks for future spec authors

Learned the hard way here, worth knowing before writing the next spec:

- No prefix minus: `NoneBase == -1` fails with "Unknown operator: `-.'"; write
  `0 - 1`.
- No `WF_vars(A)` / `SF_vars(A)` syntax, and no action parameters in temporal
  operator definitions - spell fairness inline per action:
  `[]<>( <<A>>_vars ) \/ <>[]( ~ENABLED <<A>>_vars )`.
- A `PROPERTY` of the form `A => <>B` is evaluated with the antecedent at the
  initial state only - vacuously true unless A holds at init. Wrap it: `[](A
  => <>B)`.
- Liveness counterexamples must be real cycles: a pure stuttering loop is not
  reported. Give the environment an always-enabled toggle (see `ToggleNoise`)
  so "the repo stays quiet" is a cycle, not a stutter.
- Action parameters in EXCEPT (`[f EXCEPT ![x] \in S]`) are not supported.
- Every branch of every action must fully specify all primed variables; TLC
  fails the run otherwise ("not completely specified").
- State sets must be homogeneous: represent file states as tagged records
  (`[kind |-> ...]`), never strings-and-records unions; TLC cannot compare
  across them.
- Two live processes must never share a pid (the OS guarantees it) - model
  pid reuse as restart-picks-a-dead-pid, or the checker "finds" impossible
  races (it did, and cost a model iteration).

## Scope notes

Modeled away, deliberately: boot ids and torn lock files in the lock spec
(refusal dead ends); the plugin tail of the port block (rides in the same
block); prerelease/pre.json semantics in the train spec (versioning detail,
not a shipping-safety one); the in-process double-open policy of the lock
(same-process registry, separate mechanism); bounded read-to-rename gaps (the
model assumes unbounded await delays - the conservative direction).

If a fourth protocol needs checking, follow this directory's pattern: one
module per subsystem, a `.cfg` per design variant, the source-of-truth and
every abstraction documented in the module header, and the results recorded
here.
