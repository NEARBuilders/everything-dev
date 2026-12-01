---- MODULE Registry ----
(***************************************************************************)
(* The shared pid registry (~/.cache/everything-dev/pids.json) as a         *)
(* read-modify-write file between concurrent dev sessions.                  *)
(*                                                                          *)
(* Source of truth: packages/everything-dev/src/services/processes/         *)
(* registry.ts (ADR 0012, amendment 2026-11-28).                            *)
(*                                                                          *)
(* Every mutation (register, updateChildPids, unregister) is a read of the  *)
(* whole file, a computation on the snapshot, and a write of the result.    *)
(* The invariant that matters is RegistrationSurvives: once a session has   *)
(* registered and not unregistered, its entry stays in the file — a lost    *)
(* entry is an orphaned process no tool can find and kill.                  *)
(*                                                                          *)
(* CONSTANT Mode switches how the critical section is executed:             *)
(*   "naive" - read and commit are separate steps; the commit publishes     *)
(*             the session's stale snapshot, dropping entries that landed   *)
(*             between its read and its write                               *)
(*   "flock" - the read-modify-write is one atomic step (an exclusive       *)
(*             flock held across the section serializes writers)            *)
(*                                                                          *)
(* Two sessions suffice: the lost update is a three-step interleave.        *)
(***************************************************************************)
EXTENDS Naturals

CONSTANT Mode

Sessions == {"s1", "s2"}

VARIABLES file, view, state

vars == << file, view, state >>

------------------------------------------------------------------------------

TypeOK ==
  /\ file  \subseteq Sessions
  /\ view  \in [Sessions -> SUBSET Sessions]
  /\ state \in [Sessions -> {"idle", "read", "registered"}]

(* The corruption invariant: a session's registration is never dropped by  *)
(* anyone else's write.                                                    *)
RegistrationSurvives ==
  \A p \in Sessions : state[p] = "registered" => p \in file

------------------------------------------------------------------------------

Init ==
  /\ file  = {}
  /\ view  = [p \in Sessions |-> {}]
  /\ state = [p \in Sessions |-> "idle"]

------------------------------------------------------------------------------

(* The naive critical section, split at exactly the await boundaries the   *)
(* TypeScript code has: readRegistry() resolves, the snapshot is filtered  *)
(* and extended, writeRegistry() publishes the whole computed file.        *)
NaiveRead(p) ==
  /\ Mode = "naive"
  /\ state[p] = "idle"
  /\ state' = [state EXCEPT ![p] = "read"]
  /\ view'  = [view  EXCEPT ![p] = file]
  /\ UNCHANGED file

NaiveCommit(p) ==
  /\ Mode = "naive"
  /\ state[p] = "read"
  /\ state' = [state EXCEPT ![p] = "registered"]
  /\ file'  = view[p] \union {p}
  /\ UNCHANGED view

(* The flock critical section: the exclusive lock is held across the read, *)
(* the compute, and the write, so the section is atomic to every other     *)
(* writer.                                                                 *)
FlockRegister(p) ==
  /\ Mode = "flock"
  /\ state[p] = "idle"
  /\ state' = [state EXCEPT ![p] = "registered"]
  /\ file'  = file \union {p}
  /\ UNCHANGED view

Next ==
  \/ \E p \in Sessions :
       IF Mode = "naive"
         THEN NaiveRead(p) \/ NaiveCommit(p)
         ELSE FlockRegister(p)

Spec == Init /\ [][Next]_vars

=============================================================================
