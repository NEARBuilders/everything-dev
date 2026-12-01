---- MODULE PortBlocks ----
(***************************************************************************)
(* Dev-session port block allocation (ADR 0012, as amended 2026-09-26 and   *)
(* 2026-11-28).                                                             *)
(*                                                                          *)
(* Source of truth: docs/adr/0012-ports-as-scoped-resources.md and the      *)
(* planner it describes (packages/everything-dev/src/infra/planner.ts,      *)
(* the Effect-native PortAllocator).                                        *)
(*                                                                          *)
(* The block layout is derived from one base: host N, api N+1, auth N+2,    *)
(* ui N+3 (the plugin tail N+10 and up is elided here - it rides in the     *)
(* block and does not change any invariant). A block is validated and       *)
(* acquired atomically.                                                     *)
(*                                                                          *)
(* What the model checks against the ADR's claims:                          *)
(*   - DisjointBlocks: two concurrent sessions never share a port           *)
(*   - PinnedIsExact: an explicitly pinned port either yields exactly that  *)
(*     base or fails loudly - it never silently moves (decision 4, amended: *)
(*     a listener is the authority; claims alone never wedge a pinned port) *)
(*   - DriftIsAnnounced: a session that lands off the preferred base has a  *)
(*     drift notice - the move is announced, never silent (decision 4)      *)
(*   - IdleHasNoLease, TypeOK                                               *)
(*   - EventuallyResolves (liveness, WF on Allocate): an allocating session *)
(*     is never wedged - exhaustion fails loudly instead                    *)
(*                                                                          *)
(* Abstractions:                                                            *)
(*   - the persisted preference is out of scope: no action writes drift     *)
(*     into it, so "drift is never persisted" is structural here            *)
(*   - the registry is one claim per session; a claim whose session is not  *)
(*     running is stale, and only real listeners (foreign or a live         *)
(*     sibling) block allocation                                            *)
(*   - two sessions suffice for pairwise block overlap                      *)
(*   - foreign listeners live in the default block only - that is where     *)
(*     drift happens; blocks {0,4,8} of 4 ports each                        *)
(***************************************************************************)
EXTENDS Naturals

Sessions == {"s1", "s2"}
Bases    == {0, 4, 8}
Default  == 0
NoneBase == 0 - 1
FPorts   == {0, 1, 2, 3}

Block(b) == {b, b + 1, b + 2, b + 3}

Overlap(b1, b2) == Block(b1) \intersect Block(b2) # {}

VARIABLES state, lease, pinned, claims, foreign, announced

vars == << state, lease, pinned, claims, foreign, announced >>

------------------------------------------------------------------------------

TypeOK ==
  /\ state     \in [Sessions -> {"idle", "allocating", "running", "failed"}]
  /\ lease     \in [Sessions -> Bases \union {NoneBase}]
  /\ pinned    \in [Sessions -> Bases \union {NoneBase}]
  /\ claims    \in [Sessions -> Bases \union {NoneBase}]
  /\ foreign   \subseteq FPorts
  /\ announced \in [Sessions -> BOOLEAN]

(* A real listener on block b, from session s's point of view: a foreign   *)
(* process holding one of the block's ports, or a live sibling's block.    *)
(* Stale registry claims are not real listeners - that is the 2026-09-26   *)
(* amendment's "claims alone never wedge a pinned port".                   *)
RealOccupied(b, s) ==
  \/ \E p \in Block(b) : p \in foreign
  \/ \E t \in Sessions : /\ t # s
                         /\ state[t] = "running"
                         /\ Overlap(lease[t], b)

(* Registry entries whose session is gone. They persist in the shared pid  *)
(* registry until startup adoption prunes them.                           *)
StaleClaimant(t) == state[t] # "running"

(* A block is free for session s when no real listener holds any of it.    *)
Free(s, b) == ~RealOccupied(b, s)

------------------------------------------------------------------------------

Init ==
  /\ state     = [s \in Sessions |-> "idle"]
  /\ lease     = [s \in Sessions |-> NoneBase]
  /\ pinned    = [s \in Sessions |-> NoneBase]
  /\ claims    = [s \in Sessions |-> NoneBase]
  /\ foreign   = {}
  /\ announced = [s \in Sessions |-> FALSE]

------------------------------------------------------------------------------

(* A session starts: with an explicitly pinned base, or unpinned (the      *)
(* preferred base is then the candidate order's head).                     *)
Begin(s) ==
  \E pin \in Bases \union {NoneBase} :
    /\ state[s] = "idle"
    /\ state'  = [state EXCEPT ![s] = "allocating"]
    /\ pinned' = [pinned EXCEPT ![s] = pin]
    /\ UNCHANGED << lease, claims, foreign, announced >>

(* The single atomic allocation step: validate the whole block, then take  *)
(* it - never a half-shifted layout. Pinned sessions that find a real      *)
(* listener on their block fail loudly instead of moving. Unpinned         *)
(* sessions take the first free candidate in ascending order and announce  *)
(* the move when it is not the preferred base; exhaustion fails loudly.    *)
Allocate(s) ==
  /\ state[s] = "allocating"
  /\ IF pinned[s] # NoneBase
       THEN /\ IF ~RealOccupied(pinned[s], s)
                 THEN ( /\ lease'  = [lease EXCEPT ![s] = pinned[s]]
                        /\ state'  = [state EXCEPT ![s] = "running"]
                        /\ claims' = [t \in Sessions |-> IF /\ t # s
                                                            /\ StaleClaimant(t)
                                                            /\ claims[t] # NoneBase
                                                            /\ Overlap(claims[t], pinned[s])
                                                         THEN NoneBase
                                                         ELSE claims[t]]
                        /\ UNCHANGED announced )
                 ELSE ( /\ state' = [state EXCEPT ![s] = "failed"]
                        /\ UNCHANGED << lease, claims, announced >> )
       ELSE /\ IF \E b \in Bases : Free(s, b)
                 THEN ( /\ \E b \in Bases :
                          /\ Free(s, b)
                          /\ \A c \in Bases : c < b => ~Free(s, c)
                          /\ lease'     = [lease EXCEPT ![s] = b]
                          /\ state'     = [state EXCEPT ![s] = "running"]
                          /\ claims'    = [claims EXCEPT ![s] = b]
                          /\ announced' = [announced EXCEPT ![s] = announced[s] \/ b # Default] )
                 ELSE ( /\ state' = [state EXCEPT ![s] = "failed"]
                        /\ UNCHANGED << lease, claims, announced >> )
  /\ UNCHANGED << pinned, foreign >>

(* A crash frees the OS ports but the registry claim persists as stale -   *)
(* exactly what the pid registry records for a dead session.               *)
Die(s) ==
  /\ state[s] = "running"
  /\ state' = [state EXCEPT ![s] = "idle"]
  /\ lease' = [lease EXCEPT ![s] = NoneBase]
  /\ UNCHANGED << pinned, claims, foreign, announced >>

(* A verified release: escalating kill done, port bindable, entry          *)
(* unregistered.                                                          *)
Stop(s) ==
  /\ state[s] = "running"
  /\ state'  = [state EXCEPT ![s] = "idle"]
  /\ lease'  = [lease EXCEPT ![s] = NoneBase]
  /\ claims' = [claims EXCEPT ![s] = NoneBase]
  /\ UNCHANGED << pinned, foreign, announced >>

ForeignTakes(p) ==
  /\ p \in FPorts
  /\ p \notin foreign
  /\ foreign' = foreign \union {p}
  /\ UNCHANGED << state, lease, pinned, claims, announced >>

ForeignFrees(p) ==
  /\ p \in foreign
  /\ foreign' = foreign \ {p}
  /\ UNCHANGED << state, lease, pinned, claims, announced >>

------------------------------------------------------------------------------

Next ==
  \/ \E s \in Sessions : Begin(s) \/ Allocate(s) \/ Die(s) \/ Stop(s)
  \/ \E p \in FPorts : ForeignTakes(p) \/ ForeignFrees(p)

(* Weak fairness on allocation: a session that stays allocating eventually *)
(* resolves. The action is total on allocating states - exhaustion fails   *)
(* loudly - so nothing can wedge it, which is the amendment's claim.       *)
(* (WF_vars spelled inline; TLC takes no action parameters in temporal     *)
(* operator definitions.)                                                  *)
Spec ==
  /\ Init /\ [][Next]_vars
  /\ \A s \in Sessions :
       ( []<>( <<Allocate(s)>>_vars ) \/ <>[]( ~ENABLED <<Allocate(s)>>_vars ) )

------------------------------------------------------------------------------

(* Two live sessions never share a port. *)
IdleHasNoLease   == \A s \in Sessions : state[s] = "idle" => lease[s] = NoneBase

(* Two live sessions never share a port. *)
DisjointBlocks   ==
  \A s, t \in Sessions :
    (s # t /\ state[s] = "running" /\ state[t] = "running") => ~Overlap(lease[s], lease[t])

(* An explicit pin either yields exactly that base or a loud failure -    *)
(* never a silent move.                                                   *)
PinnedIsExact    ==
  \A s \in Sessions :
    (state[s] = "running" /\ pinned[s] # NoneBase) => lease[s] = pinned[s]

(* A session off the preferred base was announced - drift is never silent.*)
DriftIsAnnounced ==
  \A s \in Sessions :
    (state[s] = "running" /\ pinned[s] = NoneBase /\ lease[s] # Default) => announced[s]

(* Every allocating session eventually resolves (running or loud failure).*)
EventuallyResolves ==
  \A s \in Sessions : [](state[s] = "allocating" => <>(state[s] \in {"running", "failed"}))

=============================================================================
