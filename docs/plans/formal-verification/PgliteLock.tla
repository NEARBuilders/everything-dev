---- MODULE PgliteLock ----
(***************************************************************************)
(* The cross-process PGlite data-dir lock.                                  *)
(*                                                                          *)
(* Source of truth: packages/everything-dev/src/db/lockfile.ts              *)
(* (ADR 0044, issue #787, the PR 1088 review notes).                        *)
(*                                                                          *)
(* The invariant that matters is NoTwoLiveHolders: two live PGlite          *)
(* instances on one data dir silently corrupt committed data, so at every   *)
(* point at most one live process may hold the dir open. Every other        *)
(* behavior of the lock (loud refusals, stale steals, restore-on-race)      *)
(* exists to serve that invariant.                                          *)
(*                                                                          *)
(* Modeled faithfully:                                                      *)
(*   - exclusive create (`open(wx)`) decides the initial contention         *)
(*   - a foreign-live holder (same boot, different pid, pid alive) refuses  *)
(*     loudly — the contender never opens PGlite                            *)
(*   - the stale path: read holder -> rename to a temp path -> re-read and  *)
(*     verify token -> restore via link when the slot is empty -> refuse    *)
(*   - process death leaves the lock file behind; restart may reuse a pid   *)
(*   - a release only removes a lock file carrying its own token            *)
(*                                                                          *)
(* Abstractions (documented, conservative for the invariant):               *)
(*   - boot ids are collapsed; a previous-boot holder reads as stale        *)
(*     (lockfile.ts treats boot-differing holders as stale)                 *)
(*   - torn lock files (a holder dying mid-write) are left out; the real    *)
(*     code refuses to steal them, which is a refusal dead end              *)
(*   - live processes never share a pid (the OS invariant); a restart may  *)
(*     only reuse a dead process's pid, so pid-reuse races are modeled     *)
(*     exactly as the OS can produce them                                  *)
(*   - a process that gives up cannot retry (`gaveUp`), mirroring the throw *)
(*                                                                          *)
(* CONSTANT Mode switches the stale-steal mechanism:                        *)
(*   "naive" - the anti-pattern the KEEP comment warns about: rm + re-create *)
(*   "rename"   - the real design: rename by path, verify the temp copy     *)
(*               against what was read, restore if the slot is empty        *)
(*   "fixed"    - the fix direction: staleness checked against the CURRENT  *)
(*               path content atomically with the rename (what              *)
(*               renameat2(RENAME_EXCHANGE) or flock provides); the verify  *)
(*               re-checks the swapped-out record itself                    *)
(***************************************************************************)
EXTENDS Naturals

CONSTANT Mode

StealMode == {"naive", "rename", "fixed"}

Procs == {"p1", "p2", "p3"}
Pids  == {1, 2, 3}

(* Every file state is a record with a `kind` tag, so all comparisons stay *)
(* structural (TLC cannot compare strings with records, and DOMAIN is not  *)
(* defined on strings).                                                    *)
Token(p, g) == [who |-> p, gen |-> g]
NullTok == [who |-> "none", gen |-> 99]

Absent == [kind |-> "absent", pid |-> 0,     token |-> NullTok]
NoneM  == [kind |-> "none",   pid |-> 0,     token |-> NullTok, by |-> "nobody"]

IsLock(f)  == f.kind = "lock"
IsAbsent(f) == f.kind = "absent"
IsNoneM(f) == f.kind = "none"

VARIABLES alive, pid, gen, holding, expected, stoleOne, wonSteal, gaveUp, file, moved

vars == << alive, pid, gen, holding, expected, stoleOne, wonSteal, gaveUp, file, moved >>

------------------------------------------------------------------------------

TypeOK ==
  /\ alive    \in [Procs -> BOOLEAN]
  /\ pid      \in [Procs -> Pids]
  /\ gen      \in [Procs -> {0, 1}]
  /\ holding  \in [Procs -> BOOLEAN]
  /\ stoleOne \in [Procs -> BOOLEAN]
  /\ wonSteal \in [Procs -> BOOLEAN]
  /\ gaveUp   \in [Procs -> BOOLEAN]
  /\ \A p \in Procs : IsNoneM(expected[p]) \/ IsLock(expected[p])
  /\ IsAbsent(file)  \/ IsLock(file)
  /\ IsNoneM(moved)  \/ moved.kind = "moved"

(* pidIsAlive: the OS-level check cannot tell which process generation a   *)
(* pid belongs to, so any live process with that pid reads as "alive".     *)
PidAlive(x) == \E p \in Procs : alive[p] /\ pid[p] = x

(* isForeignLiveHolder: same boot, a pid that is not ours and is alive.    *)
ForeignLive(p, r) == r.pid # pid[p] /\ PidAlive(r.pid)

(* Stale == not foreign-live: safe to consider stealing. Covers the three  *)
(* stale shapes of the real check: pid dead, pid is ours (reuse), and the  *)
(* collapsed boot-differs case.                                            *)
Stale(p, r) == ~ForeignLive(p, r)

------------------------------------------------------------------------------

Init ==
  /\ alive    = [p \in Procs |-> TRUE]
  /\ pid      = [p1 |-> 1, p2 |-> 2, p3 |-> 3]
  /\ gen      = [p \in Procs |-> 0]
  /\ holding  = [p \in Procs |-> FALSE]
  /\ expected = [p \in Procs |-> NoneM]
  /\ stoleOne = [p \in Procs |-> FALSE]
  /\ wonSteal = [p \in Procs |-> FALSE]
  /\ gaveUp   = [p \in Procs |-> FALSE]
  /\ file     = Absent
  /\ moved    = NoneM

------------------------------------------------------------------------------

(* takeDataDirLock, first attempt: the exclusive create won the free slot. *)
(* Only reachable when the process has not read a holder record: either it *)
(* just started, or its `holder === undefined` read observed the path      *)
(* absent (the vanished-file retry). A process mid-steal cannot take this  *)
(* path — the real code has no retry-create once a holder was read.        *)
Create(p) ==
  /\ alive[p] /\ ~holding[p] /\ ~gaveUp[p]
  /\ IsNoneM(expected[p])
  /\ IsAbsent(file)
  /\ file'    = [kind |-> "lock", pid |-> pid[p], token |-> Token(p, gen[p])]
  /\ holding' = [holding EXCEPT ![p] = TRUE]
  /\ UNCHANGED << alive, pid, gen, expected, stoleOne, wonSteal, gaveUp, moved >>

(* readHolder: read whatever holder record sits at the path now. *)
ReadHolder(p) ==
  /\ alive[p] /\ ~holding[p]
  /\ ~stoleOne[p] /\ ~wonSteal[p] /\ ~gaveUp[p]
  /\ IsLock(file)
  /\ expected' = [expected EXCEPT ![p] = file]
  /\ UNCHANGED << alive, pid, gen, holding, stoleOne, wonSteal, gaveUp, file, moved >>

(* readHolder on an absent path returns undefined; the caller retries the  *)
(* exclusive create (and refuses loudly if that loses).                    *)
ReadAbsent(p) ==
  /\ alive[p] /\ ~holding[p]
  /\ ~stoleOne[p] /\ ~wonSteal[p] /\ ~gaveUp[p]
  /\ IsAbsent(file)
  /\ expected' = [expected EXCEPT ![p] = NoneM]
  /\ UNCHANGED << alive, pid, gen, holding, stoleOne, wonSteal, gaveUp, file, moved >>

(* The stale-steal entry. The "rename"/"fixed" modes both rename BY PATH:  *)
(* whatever sits at the path at rename time moves to the temp name. They   *)
(* differ in which record the staleness check consults:                    *)
(*   "rename" - the record we read earlier (lockfile.ts today): if a live  *)
(*              holder's record was written after our read, we still       *)
(*              rename it away, and repair afterwards                      *)
(*   "fixed"  - the record at the path NOW, checked atomically with the    *)
(*              rename, so a live holder's record is never moved           *)
(* An empty path is ENOENT -> "lost" -> refuse loudly.                     *)
StealRename(p) ==
  /\ alive[p] /\ ~holding[p]
  /\ ~stoleOne[p] /\ ~wonSteal[p] /\ ~gaveUp[p]
  /\ IF Mode = "fixed"
       THEN /\ ~IsAbsent(file)
            /\ Stale(p, file)
       ELSE /\ IsLock(expected[p])
            /\ Stale(p, expected[p])
  /\ IF ~IsAbsent(file)
       THEN ( /\ file'      = Absent
              /\ moved'     = [kind |-> "moved", by |-> p, pid |-> file.pid, token |-> file.token]
              /\ stoleOne'  = [stoleOne EXCEPT ![p] = TRUE]
              /\ UNCHANGED gaveUp )
       ELSE ( /\ UNCHANGED file
              /\ UNCHANGED moved
              /\ gaveUp'    = [gaveUp EXCEPT ![p] = TRUE]
              /\ UNCHANGED stoleOne )
  /\ UNCHANGED << alive, pid, gen, holding, expected, wonSteal >>

(* stealStaleLock's verification: inspect the temp copy we moved away.     *)
(* The "rename" mode compares tokens against what we read earlier (did a   *)
(* live holder's record race in?); the "fixed" mode only re-checks         *)
(* staleness of the swapped-out record itself. Anything unexpected ->      *)
(* restore via link when the slot is still empty, then refuse loudly.      *)
(* The restore never overwrites a new holder's lock.                       *)
StealVerify(p) ==
  /\ alive[p] /\ stoleOne[p]
  /\ IF \/ /\ Mode # "fixed"
           /\ moved.token = expected[p].token
           /\ Stale(p, moved)
       \/ /\ Mode = "fixed"
          /\ Stale(p, moved)
       THEN ( /\ moved'    = NoneM
              /\ wonSteal' = [wonSteal EXCEPT ![p] = TRUE]
              /\ stoleOne' = [stoleOne EXCEPT ![p] = FALSE]
              /\ UNCHANGED << file, gaveUp >> )
       ELSE ( /\ moved' = NoneM
              /\ IF IsAbsent(file)
                   THEN file' = [kind |-> "lock", pid |-> moved.pid, token |-> moved.token]
                   ELSE UNCHANGED file
              /\ gaveUp'   = [gaveUp EXCEPT ![p] = TRUE]
              /\ stoleOne' = [stoleOne EXCEPT ![p] = FALSE]
              /\ UNCHANGED wonSteal )
  /\ UNCHANGED << alive, pid, gen, holding, expected >>

(* "stolen" && createLockFileExclusive: re-take the vacated slot. Losing   *)
(* it (a contender created in between) is the loud throw.                  *)
StealCreate(p) ==
  /\ alive[p] /\ wonSteal[p]
  /\ IF IsAbsent(file)
       THEN ( /\ file'    = [kind |-> "lock", pid |-> pid[p], token |-> Token(p, gen[p])]
              /\ holding' = [holding EXCEPT ![p] = TRUE]
              /\ UNCHANGED gaveUp )
       ELSE ( /\ gaveUp' = [gaveUp EXCEPT ![p] = TRUE]
              /\ UNCHANGED << holding, file >> )
  /\ wonSteal' = [wonSteal EXCEPT ![p] = FALSE]
  /\ UNCHANGED << alive, pid, gen, expected, stoleOne, moved >>

(* The anti-pattern the KEEP comment warns about (PR 1088 review): a steal *)
(* that is "rm + re-create". rm -f removes whatever sits at the path NOW — *)
(* including a live holder's record written after our stale read — and the *)
(* unconditional re-create then races everyone for the free slot.          *)
NaiveRemove(p) ==
  /\ Mode = "naive"
  /\ alive[p] /\ ~holding[p] /\ ~gaveUp[p]
  /\ IsLock(expected[p]) /\ Stale(p, expected[p])
  /\ ~IsAbsent(file)
  /\ file' = Absent
  /\ UNCHANGED << alive, pid, gen, holding, expected, stoleOne, wonSteal, gaveUp, moved >>

(* releaseDataDirLock: the handle always stops holding PGlite (the DB is   *)
(* closing either way); the file is removed only when it still carries our *)
(* own token. A newer holder's record is left alone. A later take by the   *)
(* same process is a fresh call — it reads the holder record anew.         *)
Release(p) ==
  /\ holding[p]
  /\ holding' = [holding EXCEPT ![p] = FALSE]
  /\ expected' = [expected EXCEPT ![p] = NoneM]
  /\ IF IsLock(file) /\ file.token = Token(p, gen[p])
       THEN file' = Absent
       ELSE UNCHANGED file
  /\ UNCHANGED << alive, pid, gen, stoleOne, wonSteal, gaveUp, moved >>

(* A crash leaves the lock file behind — that is what makes stale locks    *)
(* exist. Holding PGlite dies with the process.                           *)
Die(p) ==
  /\ alive[p]
  /\ alive'   = [alive EXCEPT ![p] = FALSE]
  /\ holding' = [holding EXCEPT ![p] = FALSE]
  /\ UNCHANGED << pid, gen, expected, stoleOne, wonSteal, gaveUp, file, moved >>

(* A new session on the machine slot: fresh token (gen bumps), possibly a  *)
(* reused pid — but only a pid no LIVE process holds: the OS guarantees    *)
(* unique pids among live processes. The stale lock left behind now names  *)
(* a dead generation.                                                      *)
Restart(p) ==
  \E newPid \in Pids :
    /\ ~alive[p] /\ gen[p] < 1
    /\ \A q \in Procs : (q # p /\ alive[q]) => pid[q] # newPid
    /\ alive'     = [alive EXCEPT ![p] = TRUE]
    /\ pid'       = [pid EXCEPT ![p] = newPid]
    /\ gen'       = [gen EXCEPT ![p] = gen[p] + 1]
    /\ holding'   = [holding EXCEPT ![p] = FALSE]
    /\ expected'  = [expected EXCEPT ![p] = NoneM]
    /\ stoleOne'  = [stoleOne EXCEPT ![p] = FALSE]
    /\ wonSteal'  = [wonSteal EXCEPT ![p] = FALSE]
    /\ gaveUp'    = [gaveUp EXCEPT ![p] = FALSE]
    /\ UNCHANGED << file, moved >>

------------------------------------------------------------------------------

Take(p) ==
  \/ Create(p)
  \/ ReadHolder(p)
  \/ ReadAbsent(p)
  \/ IF Mode = "naive"
       THEN NaiveRemove(p)
       ELSE StealRename(p) \/ StealVerify(p) \/ StealCreate(p)

Next ==
  \/ \E p \in Procs : Take(p)
  \/ \E p \in Procs : Release(p) \/ Die(p) \/ Restart(p)

Spec == Init /\ [][Next]_vars

------------------------------------------------------------------------------

(* The corruption invariant of issue #787: never two live PGlite instances *)
(* on the same data dir.                                                   *)
NoTwoLiveHolders ==
  \A p, q \in Procs : p # q => ~(holding[p] /\ holding[q])

(* The steal protocol moves at most one record at a time; whoever claims   *)
(* to be mid-steal is the mover recorded on the moved file, and the temp   *)
(* copy persists on disk even after its mover dies.                        *)
StealBookkeeping ==
  /\ \A p \in Procs : stoleOne[p] => moved.by = p
  /\ \A p, q \in Procs : p # q => ~(stoleOne[p] /\ stoleOne[q])

=============================================================================
