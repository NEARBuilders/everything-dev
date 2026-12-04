--------------------------- MODULE RouteGraph ---------------------------
(***************************************************************************)
(* Formal model of the cross-source route-composition rules.               *)
(*                                                                         *)
(* Engine  : constructTree,                                                *)
(*           packages/every-plugin/src/ui/manifest/construct.ts            *)
(*           (mount pass :189-224, route pass :267-437).                   *)
(* Static  : composeRuntimeMap,                                            *)
(*           packages/everything-dev/src/services/codegen/runtime-map.ts   *)
(*           (:213-389) -- today kept honest by a fixture parity test.     *)
(* Target  : ADR 0010 decision 1 -- one precedence rule: the core ui       *)
(*           first, then plugins in resolved-config order; core-over-      *)
(*           plugin declines (recorded), plugin-over-plugin is a loud      *)
(*           error.                                                        *)
(*                                                                         *)
(* Design: ONE decision function Decide() implements the rules.  Both the  *)
(* machine (claims decided in any order satisfying the constraints the     *)
(* engine enforces) and the canonical reference (claims decided in the     *)
(* engine's key-sorted order) call it.  The invariant                      *)
(* DeterministicWithoutPluginSort states that every admissible processing  *)
(* order yields the canonical outcome -- the determinism promise ADR 0010  *)
(* relies on for server/client hydration parity, checked here over the     *)
(* whole bounded space of plugin compositions, not hand-picked fixtures.   *)
(*                                                                         *)
(* The PROMISES (each an INVARIANT in the .cfg files):                     *)
(*   OwnershipUnique            -- at most one composed owner per claimed  *)
(*                                 path coordinate                         *)
(*   MountClosure               -- every composed route hangs under a      *)
(*                                 declared mount                          *)
(*   TerminalTotality           -- when composition finishes normally,     *)
(*                                 every claim composed or declined with a *)
(*                                 cause; nothing silently vanishes        *)
(*   TerminalCascadeComplete    -- a declined parent cascades to its       *)
(*                                 children as "parent-declined"           *)
(*   CoreWinsPreserved          -- no path composes over a core claim      *)
(*   CoreNeverDeclined          -- a core claim is never declined (it      *)
(*                                 composes or the composition fails loud) *)
(*   NoSilentStall              -- some claim is always decidable while    *)
(*                                 work remains                            *)
(*   DeterministicWithoutPluginSort -- outcome == canonical outcome        *)
(*                                                                         *)
(* Mapping to code (decision tag -> construct.ts):                         *)
(*   "declare-mount"        -> mount pass, first declarer (:217-222)       *)
(*   "decline-core-wins"    -> mount :200-215, path :366-381               *)
(*   "fail-peer"            -> mount :212, path :383 (loud error)          *)
(*   "fail-core-mount"      -> :288-306 (core route, mount undeclared --   *)
(*                             a genuine config error keeps the throw)     *)
(*   "decline-mnd"          -> :319-341 (#935: plugin into a mount nobody  *)
(*                             declares -- omit the subtree)               *)
(*   "decline-parent"       -> :343-356 (shadowedIds cascade)              *)
(*   "fail-unresolvable"    -> :432-436 (unresolvable parentage)           *)
(*                                                                         *)
(* MODEL BOUNDS (recorded in the ADR this spec accompanies):               *)
(*   - 3 sources: the core ui + 2 plugins (First, Second)                  *)
(*   - 1 implemented mount, 2 path segments, one nesting level             *)
(*     (mount -> page -> subpage); a source's claims share the mount it    *)
(*     picked as context; a subpage's parent is its source's page          *)
(*   - a source contributes at most one mount declaration, one page, one   *)
(*     subpage                                                             *)
(*   - out of scope, orthogonal to claim precedence: loader-skips          *)
(*     (:150-184), mount-registry vocabulary/versioning (the "dead mount"  *)
(*     throw :195-199), guard wiring (:240-242), nav and digest assembly.  *)
(*                                                                         *)
(* Semantics under test (PeerMode):                                        *)
(*   "throw"      -- the current engine: a peer collision fails the whole  *)
(*                   composition loudly                                    *)
(*   "first-wins" -- the ADR 0010 alternative under evaluation: among      *)
(*                   plugins, the earlier-processed claim wins and the     *)
(*                   later declines with cause "precedence"                *)
(* CoreFirst = FALSE is the deliberate mutation (see the .cfg files): it   *)
(* drops the core-first ordering to demonstrate the checker catches the    *)
(* failure the ordering prevents.                                          *)
(*                                                                         *)
(* TYPE DISCIPLINE: this engine (unlike Java TLC) rejects comparisons      *)
(* between different value kinds, so the state encoding is deliberately    *)
(* type-stable: string sentinels compare only with strings, sources only   *)
(* with sources, coordinates only with coordinates.                        *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS Sources, Core, Mounts, Paths,
          First, Second, MaxClaims, PeerMode, CoreFirst

ASSUME CoreIsSource == Core \in Sources
ASSUME PluginsAreOrderedSources ==
    /\ First \in Sources /\ Second \in Sources
    /\ First # Second
    /\ {First, Second} = Sources \ {Core}
ASSUME PeerModeKnown == PeerMode \in {"throw", "first-wins"}

PluginsOrdered == <<First, Second>>

(***************************************************************************)
(* Claim universe                                                          *)
(*                                                                         *)
(* A claim is a manifest route record.  Mounts are declared by a root      *)
(* layout record; pages claim a path at the mount root; subpages claim a   *)
(* path under the same-source page whose path is `parent` ("mounts are     *)
(* the only cross-source parenting points").  Uniform record fields keep   *)
(* record equality total; "noparent" fills unused fields.                  *)
(***************************************************************************)
MountClaim(s, m)   == [src |-> s, kind |-> "mount", mount |-> m,
                       path |-> "noparent", parent |-> "noparent"]
PageClaim(s, m, p) == [src |-> s, kind |-> "page", mount |-> m,
                       path |-> p, parent |-> "noparent"]
SubClaim(s, q, p)  == [src |-> s, kind |-> "sub", mount |-> "noparent",
                       path |-> p, parent |-> q]

SourceMountClaims(s) == {MountClaim(s, m) : m \in Mounts}
SourcePageClaims(s)  == {PageClaim(s, m, p) : m \in Mounts, p \in Paths}
SourceSubClaims(s) ==
    {c \in {SubClaim(s, q, p) : q \in Paths, p \in Paths} :
         c.parent # c.path}

AllClaimsOf(s) == SourceMountClaims(s) \cup SourcePageClaims(s)
                  \cup SourceSubClaims(s)

AllClaimsSet == UNION {AllClaimsOf(s) : s \in Sources}

(***************************************************************************)
(* A world = an independent bounded choice per source, all picks integers  *)
(* (0 = absent): a mount declaration index, a mount context for its page,  *)
(* a page path index, a subpage path index and parent index.               *)
(***************************************************************************)
RECURSIVE SeqOf(_)
SeqOf(S) ==
    IF S = {} THEN <<>>
    ELSE LET x == CHOOSE e \in S : TRUE
         IN <<x>> \o SeqOf(S \ {x})

MountSeq == SeqOf(Mounts)
PathSeq == SeqOf(Paths)

SourceWorld(s) ==
    { (IF mk > 0 THEN {MountClaim(s, MountSeq[mk])} ELSE {})
          \cup (IF pk > 0 THEN {PageClaim(s, MountSeq[pmk], PathSeq[pk])}
                ELSE {})
          \cup (IF sk > 0 /\ sk # sp
                THEN {SubClaim(s, PathSeq[sp], PathSeq[sk])} ELSE {})
    : mk \in 0..Cardinality(Mounts),
      pmk \in 1..Cardinality(Mounts),
      pk \in 0..Cardinality(Paths),
      sk \in 0..Cardinality(Paths),
      sp \in 1..Cardinality(Paths) }

AllWorlds ==
    { w1 \cup w2 \cup w3 :
        w1 \in SourceWorld(Core),
        w2 \in SourceWorld(First),
        w3 \in SourceWorld(Second) }

(***************************************************************************)
(* State                                                                   *)
(*                                                                         *)
(*   input       the world's claims -- never changes                       *)
(*   pending     claims not yet decided                                    *)
(*   composed    entries [claim |-> c, coords |-> triple-or-"no-coords"]   *)
(*   declined    entries [claim |-> c, cause |-> k, coords |-> triple]     *)
(*   declared    mount |-> "no-owner" | "core" | "plugin" (string-typed)   *)
(*   declaredSrc mount |-> the declaring source (model-value-typed; only   *)
(*               meaningful when declared[m] # "no-owner")                 *)
(*   failed      the loud error; terminal, everything else freezes         *)
(***************************************************************************)
VARIABLES input, pending, composed, mountsComposed, declined, declared, declaredSrc, failed

vars == <<input, pending, composed, mountsComposed, declined, declared, declaredSrc, failed>>

Causes == {"core-wins", "mount-not-declared", "parent-declined", "precedence"}

PageCoordSet == {<<mm, "noparent", pp>> : mm \in Mounts, pp \in Paths}
SubCoordSet  == {c \in {<<mm, qq, pp>> : mm \in Mounts, qq \in Paths,
                        pp \in Paths} : c[2] # c[3]}
MountCoordSet == {<<mm, "mount", "mount">> : mm \in Mounts}

Init ==
    /\ \E w \in {w \in AllWorlds : Cardinality(w) <= MaxClaims} :
        /\ input       = w
        /\ pending     = w
        /\ composed    = {}
        /\ mountsComposed = {}
        /\ declined    = {}
        /\ declared    = [m \in Mounts |-> "no-owner"]
        /\ declaredSrc = [m \in Mounts |-> Core]
        /\ failed      = FALSE

(***************************************************************************)
(* Coordinates: the ownership key of a path claim -- what the engine keys  *)
(* claimedPathsByParent with (the parent route).  A page's parent is the   *)
(* mount route; a subpage's parent is its parent page.  Mount claims own   *)
(* no path coordinate ("no-coords").                                       *)
(***************************************************************************)
ParentInInput(cl) ==
    \E c \in input : /\ c.src = cl.src
                     /\ c.kind = "page"
                     /\ c.path = cl.parent

ParentPageOf(cl) ==
    CHOOSE c \in input : /\ c.src = cl.src
                         /\ c.kind = "page"
                         /\ c.path = cl.parent

CoordsFor(cl) ==
    CASE cl.kind = "page"   -> <<cl.mount, "noparent", cl.path>>
    []  cl.kind = "sub"     -> <<ParentPageOf(cl).mount, cl.parent, cl.path>>
    []  OTHER               -> <<cl.mount, "mount", "mount">>

(***************************************************************************)
(* THE RULES -- one decision function shared by the machine and the        *)
(* canonical reference.  Returns a tag; "wait" means "not decidable yet"   *)
(* (its parent claim has not been decided -- the engine defers instead of  *)
(* deciding, construct.ts:357).                                            *)
(***************************************************************************)
IsPathKind(cl) == cl.kind \in {"page", "sub"}

ClaimantAt(cs, cs_) == CHOOSE e \in cs : e.coords = cs_

PeerPathTag(claimant, cl) ==
    IF claimant.claim.src = Core /\ cl.src # Core
        THEN "decline-core-wins"
        ELSE IF PeerMode = "first-wins"
                /\ claimant.claim.src # Core
                /\ cl.src # Core
             THEN "decline-precedence"
             ELSE "fail-peer"

PathTakenTag(comp, cl) ==
    IF \E e \in comp : e.coords = CoordsFor(cl)
        THEN PeerPathTag(ClaimantAt(comp, CoordsFor(cl)), cl)
        ELSE "compose"

Decide(cl, comp, dcl, mnt) ==
    CASE cl.kind = "mount" ->
        IF mnt[cl.mount] = "no-owner"
            THEN "declare-mount"
            ELSE IF mnt[cl.mount] = "core" /\ cl.src # Core
                    THEN "decline-core-wins"
                    ELSE IF PeerMode = "first-wins"
                            /\ mnt[cl.mount] = "plugin"
                            /\ cl.src # Core
                         THEN "decline-precedence"
                         ELSE "fail-peer"

    []  cl.kind = "page" ->
        IF mnt[cl.mount] = "no-owner"
            THEN IF cl.src = Core
                    THEN "fail-core-mount"
                    ELSE "decline-mnd"
            ELSE PathTakenTag(comp, cl)

    []  cl.kind = "sub" ->
        IF ~ParentInInput(cl)
            THEN "fail-unresolvable"
            ELSE IF \E d \in dcl : d.claim = ParentPageOf(cl)
                    THEN "decline-parent"
                    ELSE IF \E e \in comp : e.claim = ParentPageOf(cl)
                            THEN PathTakenTag(comp, cl)
                            ELSE "wait"

CauseFor(tag) ==
    CASE tag = "decline-core-wins"  -> "core-wins"
    []  tag = "decline-mnd"         -> "mount-not-declared"
    []  tag = "decline-parent"      -> "parent-declined"
    []  OTHER                       -> "precedence"

IsDeclineTag(tag) == tag \in {"decline-core-wins", "decline-mnd",
                              "decline-parent", "decline-precedence"}
IsFailTag(tag)    == tag \in {"fail-peer", "fail-core-mount",
                              "fail-unresolvable"}

(***************************************************************************)
(* The machine.  Order constraints the ENGINE itself enforces, kept here:  *)
(*   CoreFirst  -- core claims decide before any plugin claim              *)
(*                (construct.ts:143-146 sorts the core ui first;           *)
(*                CoreFirst = FALSE is the spike's deliberate mutation)    *)
(*   TwoPhase   -- mount declarations all decide before any path claim     *)
(*                (construct.ts runs two separate passes :189 and :267)    *)
(*   SubWaits   -- a subpage decides only after its parent's fate          *)
(*                (the pending-loop deferral, construct.ts:357)            *)
(* A stuck "fail-unresolvable" fires only when nothing else remains,       *)
(* matching the engine, which throws only when its loop stops progressing  *)
(* (:432-436).                                                             *)
(***************************************************************************)
CoreCleared == ~\E c \in pending : IsPathKind(c) /\ c.src = Core
MountsCleared == ~\E c \in pending : c.kind = "mount"
CoreMountsCleared == ~\E c \in pending : c.kind = "mount" /\ c.src = Core

(***************************************************************************)
(* Engine order: core's claims before any plugin's WITHIN each pass; the   *)
(* mount pass completes before the route pass; a plugin's routes all       *)
(* decide before the next plugin's.  The mutation constant CoreFirst       *)
(* drops the source-priority constraint.                                   *)
(***************************************************************************)
CoreFirstOK(cl) ==
    ~CoreFirst
    \/ cl.src = Core
    \/ IF cl.kind = "mount" THEN CoreMountsCleared
                            ELSE MountsCleared /\ CoreCleared

Next ==
    /\ ~failed
    /\ \E cl \in pending :
        /\ CoreFirstOK(cl)
        /\ IF IsPathKind(cl) THEN MountsCleared ELSE TRUE
        /\ LET tag == Decide(cl, composed, declined, declared)
           IN
            /\ tag # "wait"
            /\ (tag = "fail-unresolvable" =>
                    \A c \in pending \ {cl} : RankOf(c) > RankOf(cl))
            /\ CASE tag = "declare-mount" ->
                    /\ declared'    = [declared EXCEPT
                           ![cl.mount] =
                               IF cl.src = Core THEN "core" ELSE "plugin"]
                    /\ declaredSrc' = [declaredSrc EXCEPT ![cl.mount] = cl.src]
                    /\ mountsComposed' = mountsComposed \cup {[claim |-> cl]}
                    /\ pending'     = pending \ {cl}
                    /\ UNCHANGED <<composed, declined, failed, input>>

               [] tag = "compose" ->
                    /\ composed' = composed
                           \cup {[claim |-> cl, coords |-> CoordsFor(cl)]}
                    /\ pending'  = pending \ {cl}
                    /\ UNCHANGED <<declined, declared, declaredSrc, failed,
                                   input, mountsComposed>>

               [] IsDeclineTag(tag) ->
                    /\ declined' = declined \cup
                           {[claim |-> cl, cause |-> CauseFor(tag),
                             coords |-> CoordsFor(cl)]}
                    /\ pending'  = pending \ {cl}
                    /\ UNCHANGED <<composed, declared, declaredSrc, failed,
                                   input, mountsComposed>>

               [] IsFailTag(tag) ->
                    /\ failed' = TRUE
                    /\ UNCHANGED <<input, pending, composed, mountsComposed,
                                   declined, declared, declaredSrc>>

Spec == Init /\ [][Next]_vars

(***************************************************************************)
(* The canonical reference: the same Decide() applied to the claims in the *)
(* engine's order -- core first, then plugins in PluginsOrdered, mounts    *)
(* before pages before subpages (the two passes plus per-source pending-   *)
(* loop deferral collapse to this rank order).                             *)
(***************************************************************************)
PluginIndex(s) == CHOOSE i \in 1..Len(PluginsOrdered) : PluginsOrdered[i] = s

(***************************************************************************)
(* Rank as one integer: pass-major (mounts=0 before routes=100), then      *)
(* source order (x10), then page before subpage (+1) within a source.      *)
(***************************************************************************)
RankOf(cl) ==
    (IF cl.kind = "mount" THEN 0 ELSE 100)
        + (IF cl.src = Core THEN 0 ELSE PluginIndex(cl.src)) * 10
        + (IF cl.kind = "sub" THEN 1 ELSE 0)

MinRankSet(S) ==
    {c \in S : RankOf(c) = RankOf(CHOOSE x \in S :
                     \A y \in S : RankOf(x) <= RankOf(y))}

RECURSIVE OrderSeqOf(_)
OrderSeqOf(S) ==
    IF S = {} THEN <<>>
    ELSE LET cl == CHOOSE c \in MinRankSet(S) : TRUE
         IN <<cl>> \o OrderSeqOf(S \ {cl})

RECURSIVE CanonState(_)
CanonState(i) ==
    IF i = 0
        THEN <<{}, {}, [m \in Mounts |-> "no-owner"],
               [m \in Mounts |-> Core], {}, FALSE>>
        ELSE CanonStep(CanonState(i - 1), OrderSeqOf(input)[i])

CanonStep(cs, cl) ==
    LET tag == Decide(cl, cs[1], cs[2], cs[3])
    IN IF tag = "wait"
        \* Unreachable: the rank order always decides a parent before its
        \* subpage.  If the model is ever wrong about that, the returned
        \* state stops tracking the claim and DeterministicWithoutPluginSort
        \* fails, pointing here.
        THEN cs
        ELSE CASE tag = "declare-mount" ->
                    <<cs[1], cs[2],
                      [cs[3] EXCEPT ![cl.mount] =
                          IF cl.src = Core THEN "core" ELSE "plugin"],
                      [cs[4] EXCEPT ![cl.mount] = cl.src],
                      cs[5] \cup {[claim |-> cl]}, cs[6]>>
             [] tag = "compose" ->
                    <<cs[1] \cup {[claim |-> cl, coords |-> CoordsFor(cl)]},
                      cs[2], cs[3], cs[4], cs[5], cs[6]>>
             [] IsDeclineTag(tag) ->
                    <<cs[1],
                      cs[2] \cup {[claim |-> cl, cause |-> CauseFor(tag),
                                   coords |-> CoordsFor(cl)]},
                      cs[3], cs[4], cs[5], cs[6]>>
             [] IsFailTag(tag) -> <<cs[1], cs[2], cs[3], cs[4], cs[5], TRUE>>

CanonFinal == CanonState(Cardinality(input))

(***************************************************************************)
(* INVARIANTS                                                              *)
(***************************************************************************)

TypeOK ==
    /\ pending  \subseteq input
    /\ input    \subseteq AllClaimsSet
    /\ \A e \in composed :
          /\ e.claim \in input
          /\ e.claim.kind \in {"page", "sub"}
          /\ e.coords \in (IF e.claim.kind = "page"
                           THEN PageCoordSet ELSE SubCoordSet)
    /\ \A e \in mountsComposed :
          /\ e.claim \in input
          /\ e.claim.kind = "mount"
    /\ \A d \in declined :
          /\ d.claim \in input
          /\ d.cause \in Causes
          /\ IF d.claim.kind = "page" THEN d.coords \in PageCoordSet
             ELSE IF d.claim.kind = "sub" THEN d.coords \in SubCoordSet
             ELSE d.coords \in MountCoordSet
    /\ declared    \in [Mounts -> {"no-owner", "core", "plugin"}]
    /\ declaredSrc \in [Mounts -> Sources]
    /\ failed \in BOOLEAN

ComposedClaims == {e.claim : e \in composed}
                  \cup {e.claim : e \in mountsComposed}

OwnershipUnique ==
    \A e1 \in composed : \A e2 \in composed :
        e1.coords = e2.coords => e1 = e2

MountClosure ==
    \A e \in composed : declared[e.coords[1]] # "no-owner"

DeclinedDisjoint ==
    \A e \in (composed \cup mountsComposed) :
        \A d \in declined : d.claim # e.claim

TerminalTotality ==
    (pending = {} /\ ~failed) =>
        \A c \in input :
            c \in ComposedClaims
            \/ \E d \in declined : d.claim = c

TerminalCascadeComplete ==
    (pending = {} /\ ~failed) =>
        \A s \in {c \in input : c.kind = "sub"} :
            IF ParentInInput(s)
                THEN (\E d \in declined : d.claim = ParentPageOf(s))
                     => (\E d2 \in declined :
                             d2.claim = s /\ d2.cause = "parent-declined")
                ELSE TRUE

(***************************************************************************)
(* Core wins: if the core claimed a path, no plugin's claim composes at    *)
(* that coordinate -- the composed owner there is the core's claim, and    *)
(* the plugin's loss is recorded as a declined claim.  The two conjuncts   *)
(* build coordinates inline so no mount claim's sentinel coordinate is     *)
(* ever compared with a tuple (this engine does not short-circuit /\).     *)
(***************************************************************************)
CoreWinsPreserved ==
    \A e \in composed :
        IF e.claim.src = Core
            THEN TRUE
            ELSE
                /\ ~(\E c \in input :
                        /\ c.src = Core
                        /\ c.kind = "page"
                        /\ <<c.mount, "noparent", c.path>> = e.coords)
                /\ ~(\E c \in input :
                        /\ c.src = Core
                        /\ c.kind = "sub"
                        /\ <<ParentPageOf(c).mount, c.parent, c.path>>
                               = e.coords)

CoreNeverDeclined ==
    \A d \in declined : d.claim.src # Core

DeterministicWithoutPluginSort ==
    IF pending = {} /\ ~failed
        THEN /\ CanonFinal[1] = composed
             /\ CanonFinal[2] = declined
             /\ CanonFinal[3] = declared
             /\ CanonFinal[4] = declaredSrc
             /\ CanonFinal[5] = mountsComposed
             /\ CanonFinal[6] = FALSE
        ELSE TRUE

NoSilentStall ==
    (pending # {} /\ ~failed) =>
        \E cl \in pending :
            /\ CoreFirstOK(cl)
            /\ IF IsPathKind(cl) THEN MountsCleared ELSE TRUE
            /\ LET tag == Decide(cl, composed, declined, declared)
               IN /\ tag # "wait"
                  /\ (tag = "fail-unresolvable" =>
                          \A c \in pending \ {cl} :
                              RankOf(c) > RankOf(cl))

=============================================================================
