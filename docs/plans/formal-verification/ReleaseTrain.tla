---- MODULE ReleaseTrain ----
(***************************************************************************)
(* The single release train (issue #575): gate -> owed -> regression ->     *)
(* npm -> image -> deploy (FastKV publish -> smoke -> Railway pin) ->       *)
(* invariant.                                                               *)
(*                                                                          *)
(* Source of truth: .github/workflows/README.md ("The single train"),       *)
(* docs/agents/deploy-flow.md, and the release-flow notes in AGENTS.md.     *)
(*                                                                          *)
(* The safety claims the model checks:                                      *)
(*   - SmokeBeforePromote: Railway's digest only moves after a green smoke  *)
(*   - RolledBackAfterRedSmoke: a red smoke rolls the config back to the    *)
(*     previous snapshot and leaves the Railway pin alone - the             *)
(*     new-config/old-image window never survives the run                   *)
(*   - NpmBeforeBundle: a release train's config publish never precedes     *)
(*     its npm publish (bundles never ship ahead of npm)                    *)
(*   - NpmLegNeedsGreen, VersionTagOnlyAfterNpm                             *)
(* And the liveness claim:                                                  *)
(*   - NoStrandedRelease: a merged release is never silently lost - it      *)
(*     either publishes or surfaces a red regression that blocks it. The    *)
(*     Nov-03 incident (an automated merge whose push events GitHub's       *)
(*     recursion guard swallowed) lost the release with nothing surfacing:  *)
(*     that is the counterexample this property forbids.                    *)
(*                                                                          *)
(* CONSTANT AllowSilentMerge switches the version-PR merge:                 *)
(*   FALSE - the real policy: a human merges by hand; the merge always      *)
(*           triggers a train event                                         *)
(*   TRUE  - the failed automation: the merge may swallow its own train     *)
(*           event (the GITHUB_TOKEN event-recursion guard)                 *)
(*                                                                          *)
(* Abstractions:                                                            *)
(*   - one train at a time (cancel-in-progress: false); a trigger during a  *)
(*     train queues it, and a queued release train fires when idle          *)
(*   - every leg is idempotent, so re-dispatch from HEAD is just another    *)
(*     train: RedispatchTrain recomputes owed from live state               *)
(*   - prerelease mode (pre.json) is out of scope: changeset consumption    *)
(*     there is a versioning detail, not a shipping-safety one              *)
(*   - parking a release (leaving the version PR unmerged) is deliberate,   *)
(*     so NoStrandedRelease is conditioned on the merge having happened -   *)
(*     no fairness assumption on human merges                               *)
(***************************************************************************)
EXTENDS Naturals

CONSTANT AllowSilentMerge

VARIABLES
    trainActive, phase, releaseLeg, queuedRelease,
    versionPR, pendingChangesets, npmHas, regression,
    configPublished, lastPublishWasRelease, railwayDigest, smoke, versionTagged,
    pinMovedOnGreen, devNoise

vars == << trainActive, phase, releaseLeg, queuedRelease,
          versionPR, pendingChangesets, npmHas, regression,
          configPublished, lastPublishWasRelease, railwayDigest, smoke, versionTagged,
          pinMovedOnGreen, devNoise >>

------------------------------------------------------------------------------

TypeOK ==
  /\ trainActive  \in BOOLEAN
  /\ phase        \in {"idle", "owed", "regression", "npm", "image", "deploy", "smoke", "done"}
  /\ releaseLeg   \in BOOLEAN
  /\ queuedRelease \in BOOLEAN
  /\ versionPR    \in {"absent", "open", "merged"}
  /\ pendingChangesets \in BOOLEAN
  /\ npmHas       \in BOOLEAN
  /\ regression   \in {"pending", "green", "red"}
  /\ configPublished   \in BOOLEAN
  /\ lastPublishWasRelease \in BOOLEAN
  /\ railwayDigest \in {"old", "new"}
  /\ smoke        \in {"notrun", "green", "red"}
  /\ versionTagged \in BOOLEAN
  /\ pinMovedOnGreen \in BOOLEAN
  /\ devNoise \in BOOLEAN

------------------------------------------------------------------------------

Init ==
  /\ trainActive  = FALSE
  /\ phase        = "idle"
  /\ releaseLeg   = FALSE
  /\ queuedRelease = FALSE
  /\ versionPR    = "absent"
  /\ pendingChangesets = FALSE
  /\ npmHas       = FALSE
  /\ regression   = "pending"
  /\ configPublished   = FALSE
  /\ lastPublishWasRelease = FALSE
  /\ railwayDigest = "old"
  /\ smoke        = "notrun"
  /\ versionTagged = FALSE
  /\ pinMovedOnGreen = FALSE
  /\ devNoise = FALSE

------------------------------------------------------------------------------

(* A release train event: only when the platform is idle (one train owns   *)
(* main; triggers during a train queue). The fire conjunction is inlined   *)
(* at each site so no caller's writes conflict with it. *)
(* Changesets land on main; the train runs. The leg is a release leg when  *)
(* npm owes (a version PR already merged but unpublished) - this is how a  *)
(* stranded release is finally healed by an unrelated push.                *)
PushMain ==
  /\ pendingChangesets' = TRUE
  /\ UNCHANGED << queuedRelease, versionPR, npmHas, configPublished,
                  lastPublishWasRelease, railwayDigest, versionTagged,
                  pinMovedOnGreen, devNoise >>
  /\ IF trainActive
       THEN UNCHANGED << trainActive, phase, releaseLeg, regression, smoke, devNoise >>
       ELSE ( /\ trainActive' = TRUE
              /\ phase' = "owed"
              /\ releaseLeg' = (versionPR = "merged" /\ ~npmHas)
              /\ regression' = "pending"
              /\ smoke' = "notrun" )

(* The repo is not always quiet: tools run, branches move, nothing lands   *)
(* on main. Toggling the environment keeps liveness counterexamples on     *)
(* real cycles rather than stuttering ones - a stranding is visible in a   *)
(* quiet period of unbounded length.                                       *)
ToggleNoise ==
  /\ devNoise' = ~devNoise
  /\ UNCHANGED << trainActive, phase, releaseLeg, queuedRelease, versionPR,
                  pendingChangesets, npmHas, regression, configPublished,
                  lastPublishWasRelease, railwayDigest, smoke, versionTagged,
                  pinMovedOnGreen, devNoise >>

(* release.yml opens the version PR. *)
OpenVersionPR ==
  /\ pendingChangesets
  /\ versionPR = "absent"
  /\ versionPR' = "open"
  /\ UNCHANGED << trainActive, phase, releaseLeg, queuedRelease, regression,
                  pendingChangesets, npmHas, configPublished,
                  lastPublishWasRelease, railwayDigest, smoke, versionTagged,
                  pinMovedOnGreen, devNoise >>

(* The human merge of the version PR - the release lever. The merge        *)
(* triggers a train event (the bumped version is missing from npm, so the  *)
(* train is a release leg). With AllowSilentMerge the event may be         *)
(* swallowed by the automation recursion guard: the version PR merges and  *)
(* nothing ever fires. *)
MergeVersionPR ==
  /\ versionPR = "open"
  /\ versionPR' = "merged"
  /\ pendingChangesets' = FALSE
  /\ IF ~AllowSilentMerge
       THEN IF trainActive
              THEN ( /\ queuedRelease' = TRUE
                     /\ UNCHANGED << trainActive, phase, releaseLeg, regression, smoke >> )
              ELSE ( /\ queuedRelease' = FALSE
                     /\ trainActive' = TRUE
                     /\ phase' = "owed"
                     /\ releaseLeg' = TRUE
                     /\ regression' = "pending"
                     /\ smoke' = "notrun" )
       ELSE ( /\ queuedRelease' = queuedRelease
              /\ UNCHANGED << trainActive, phase, releaseLeg, regression, smoke >> )
  /\ UNCHANGED << npmHas, configPublished, lastPublishWasRelease,
                  railwayDigest, versionTagged, pinMovedOnGreen, devNoise >>

(* Recovery is re-dispatch from HEAD: the owed leg recomputes from live    *)
(* state, so a stranded or failed release simply runs again. *)
RedispatchTrain ==
  /\ ~trainActive
  /\ versionPR = "merged"
  /\ ~npmHas
  /\ queuedRelease' = FALSE
  /\ trainActive' = TRUE
  /\ phase' = "owed"
  /\ releaseLeg' = TRUE
  /\ regression' = "pending"
  /\ smoke' = "notrun"
  /\ UNCHANGED << versionPR, pendingChangesets, npmHas, configPublished,
                  lastPublishWasRelease, railwayDigest, versionTagged,
                  pinMovedOnGreen, devNoise >>

DequeueTrain ==
  /\ ~trainActive
  /\ queuedRelease
  /\ queuedRelease' = FALSE
  /\ trainActive' = TRUE
  /\ phase' = "owed"
  /\ releaseLeg' = TRUE
  /\ regression' = "pending"
  /\ smoke' = "notrun"
  /\ UNCHANGED << versionPR, pendingChangesets, npmHas, configPublished,
                  lastPublishWasRelease, railwayDigest, versionTagged,
                  pinMovedOnGreen, devNoise >>

------------------------------------------------------------------------------

OwedLeg ==
  /\ trainActive /\ phase = "owed"
  /\ phase' = IF releaseLeg THEN "regression" ELSE "image"
  /\ UNCHANGED << trainActive, releaseLeg, queuedRelease, versionPR,
                  pendingChangesets, npmHas, regression, configPublished,
                  lastPublishWasRelease, railwayDigest, smoke, versionTagged,
                  pinMovedOnGreen, devNoise >>

(* The regression matrix gates the publish: green opens npm, red ends the  *)
(* run having shipped nothing. *)
RegressionGreen ==
  /\ trainActive /\ phase = "regression" /\ releaseLeg
  /\ regression' = "green"
  /\ phase' = "npm"
  /\ UNCHANGED << trainActive, releaseLeg, queuedRelease, versionPR,
                  pendingChangesets, npmHas, configPublished,
                  lastPublishWasRelease, railwayDigest, smoke, versionTagged,
                  pinMovedOnGreen, devNoise >>

RegressionRed ==
  /\ trainActive /\ phase = "regression" /\ releaseLeg
  /\ regression' = "red"
  /\ phase' = "done"
  /\ trainActive' = FALSE
  /\ UNCHANGED << releaseLeg, queuedRelease, versionPR, pendingChangesets,
                  npmHas, configPublished, lastPublishWasRelease,
                  railwayDigest, smoke, versionTagged, pinMovedOnGreen, devNoise >>

NpmLeg ==
  /\ trainActive /\ phase = "npm" /\ releaseLeg
  /\ regression = "green"
  /\ npmHas' = TRUE
  /\ phase' = "image"
  /\ UNCHANGED << trainActive, releaseLeg, queuedRelease, versionPR,
                  pendingChangesets, regression, configPublished,
                  lastPublishWasRelease, railwayDigest, smoke, versionTagged,
                  pinMovedOnGreen, devNoise >>

(* The image leg: sha tags always; the version tag (and latest/rc floats)  *)
(* move on release legs only - version tags stay append-only. *)
ImageLeg ==
  /\ trainActive /\ phase = "image"
  /\ IF releaseLeg THEN versionTagged' = TRUE ELSE UNCHANGED versionTagged
  /\ phase' = "deploy"
  /\ UNCHANGED << trainActive, releaseLeg, queuedRelease, versionPR,
                  pendingChangesets, npmHas, regression, configPublished,
                  lastPublishWasRelease, railwayDigest, smoke, pinMovedOnGreen, devNoise >>

(* The FastKV publish: on a release leg the preflight npm gate admits the  *)
(* deploy only once npm has the version (bundles never ship ahead of npm;  *)
(* in-train the npm leg ran minutes earlier, so the gate is a no-op).      *)
DeployLeg ==
  /\ trainActive /\ phase = "deploy"
  /\ ~releaseLeg \/ npmHas
  /\ configPublished' = TRUE
  /\ lastPublishWasRelease' = releaseLeg
  /\ phase' = "smoke"
  /\ UNCHANGED << trainActive, releaseLeg, queuedRelease, versionPR,
                  pendingChangesets, npmHas, regression, railwayDigest,
                  smoke, versionTagged, pinMovedOnGreen, devNoise >>

(* The boot smoke gates promotion: green pins Railway to the new digest;   *)
(* red rolls the config back to the previous snapshot and leaves the pin   *)
(* alone. *)
SmokeGreen ==
  /\ trainActive /\ phase = "smoke"
  /\ smoke' = "green"
  /\ railwayDigest' = "new"
  /\ pinMovedOnGreen' = TRUE
  /\ phase' = "done"
  /\ trainActive' = FALSE
  /\ UNCHANGED << releaseLeg, queuedRelease, versionPR, pendingChangesets,
                  npmHas, regression, configPublished,
                  lastPublishWasRelease, versionTagged, devNoise >>

SmokeRed ==
  /\ trainActive /\ phase = "smoke"
  /\ smoke' = "red"
  /\ configPublished' = FALSE
  /\ phase' = "done"
  /\ trainActive' = FALSE
  /\ UNCHANGED << releaseLeg, queuedRelease, versionPR, pendingChangesets,
                  npmHas, regression, lastPublishWasRelease,
                  railwayDigest, versionTagged, pinMovedOnGreen, devNoise >>

------------------------------------------------------------------------------

Next ==
  \/ PushMain \/ OpenVersionPR \/ MergeVersionPR \/ RedispatchTrain \/ DequeueTrain
  \/ ToggleNoise
  \/ OwedLeg \/ RegressionGreen \/ RegressionRed \/ NpmLeg \/ ImageLeg
  \/ DeployLeg \/ SmokeGreen \/ SmokeRed

(* Fairness: every leg eventually runs when its phase is reached; the      *)
(* regression outcome is nondeterministic, so GREEN needs strong fairness  *)
(* (a red run is healed by a human fix landing, which keeps the green      *)
(* outcome enabled infinitely often). Re-dispatch is a human action, like  *)
(* the merge - no fairness on either: parking a release is legitimate.     *)
Spec ==
  /\ Init /\ [][Next]_vars
  /\ []<>( <<OwedLeg>>_vars )        \/ <>[]( ~ENABLED <<OwedLeg>>_vars )
  /\ []<>( <<NpmLeg>>_vars )         \/ <>[]( ~ENABLED <<NpmLeg>>_vars )
  /\ []<>( <<ImageLeg>>_vars )       \/ <>[]( ~ENABLED <<ImageLeg>>_vars )
  /\ []<>( <<DeployLeg>>_vars )      \/ <>[]( ~ENABLED <<DeployLeg>>_vars )
  /\ []<>( <<SmokeGreen>>_vars )     \/ <>[]( ~ENABLED <<SmokeGreen>>_vars )
  /\ []<>( <<SmokeRed>>_vars )       \/ <>[]( ~ENABLED <<SmokeRed>>_vars )
  /\ []<>( <<DequeueTrain>>_vars )   \/ <>[]( ~ENABLED <<DequeueTrain>>_vars )
  /\ ( []<>( ENABLED <<RegressionGreen>>_vars ) => []<>( <<RegressionGreen>>_vars ) )

------------------------------------------------------------------------------

(* Railway's pin only ever sits on a digest a green smoke promoted: the    *)
(* pinMovedOnGreen bit is set only in SmokeGreen, so any other action      *)
(* moving the digest would strand the pin without the bit.                 *)
SmokeBeforePromote == railwayDigest = "new" => pinMovedOnGreen

(* A red smoke rolls the config back to the previous snapshot. (The        *)
(* Railway pin persists - it belongs to the last green promotion; that     *)
(* pin only moves after a green smoke, which SmokeBeforePromote covers.)   *)
RolledBackAfterRedSmoke == smoke = "red" => ~configPublished

NpmBeforeBundle == lastPublishWasRelease => npmHas

NpmLegNeedsGreen == phase = "npm" => regression = "green"

(* The smoke gate only ever sees a release config after npm had the version.*)
SmokeGateConsistent == (phase = "smoke" /\ releaseLeg) => npmHas

VersionTagOnlyAfterNpm == versionTagged => npmHas

(* A merged release is never silently lost: it either publishes or a red   *)
(* regression surfaces that the release is blocked. A swallowed merge      *)
(* event (the naive design) leaves the release parked with neither.        *)
NoStrandedRelease ==
  []( (versionPR = "merged") => <>( npmHas \/ (regression = "red" /\ phase = "done") ) )

=============================================================================
