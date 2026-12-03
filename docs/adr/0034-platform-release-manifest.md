# ADR 0034: The platform release manifest — one pin, everything derived

Date: 2026-10-20
Status: Accepted (amended 2026-10-23, #546; 2026-10-24, #573/#574; 2026-10-28; 2026-11-11, #874; 2026-11-30, #1069; 2026-12-01, #586)

Depends on: ADR 0001 (FastKV registry — namespace=signer, action-indexed writes), ADR 0020/0021 (universal runtime image, identity-driven boot), ADR 0031 (package shape), ADR 0032 (framework-owned files inventory), ADR 0033 (database seam), ADR 0040 (the registry wire cutover — the thin tag + immutable version records this decision now publishes through).

Implements the platform-release-manifest plan (retired 2026-11-28; this record is where its decisions live).

## Context

A child app's sync posture is spread across five surfaces a human must keep in agreement: the pnpm catalog, the shared-dep pins, `ci.image`, the framework-owned file inventory, and the `extends` config. The catalog is already derived (`upgradeTemplate` copies the parent's published catalog through the extends chain), but the rest is hand-correlated: the runtime image is pinned to a sha-tag no tool orders, template sync pulls the parent repo's `main` HEAD rather than any release, nothing verifies the booted host's shared scope against child bundle pins, and a parent's publish gives children no repo-side drift signal. One citynode commit — bump `everything-dev` to `2.0.0-rc.14`, pin the image to `sha-3272362` — is a human correlating two pins no tool checks.

The shape of the fix is a depth move: children currently hold the whole interface (five surfaces); they should hold one string, with a manifest composer holding the implementation.

Considered and rejected: **full runtime shared-scope** (children stop bundling singletons) — maximum decoupling but loses the determinism `syncResolvedSharedDeps` buys and complicates SSR/node remotes; **manifest-in-image-only** — reading it would require a `docker pull` per upgrade check; **npm-as-source** — the npm dist-tag carries no image identity; **embedding the image digest in the manifest** — locally the image builds *after* the FastKV publish, so a digest-bearing manifest cannot ride the atomic config write and the two homes diverge by construction; **caret-tolerant pins and per-dep compat ranges** — indirection nobody needs on day one (recorded as future seams, not built).

## Decision

1. **One manifest per framework release, one composer, two homes.** The deploy train composes a `PlatformReleaseManifest` from release inputs (framework version, release catalog, resolved shared deps, template inventory, compat floor) and publishes it to:
   - **FastKV** — the pointer slot `apps/<root-account>/<root-gateway>/manifest.json` (composed originally as `platform.json`; the registry wire cutover, ADR 0040, renamed the key and split it into the thin tag + the immutable `versions/<v>.json` record), riding the same atomic `__fastdata_kv` write as the config and the per-deploy audit manifest (third `registryEntries` key), carrying the manifest's own SRI. Resolved through the extends chain like the catalog — the root runtime owns it, children read it.
   - **In-image** — generated *inside the docker build* (a `RUN` step after the workspace builds, not a host `COPY`) at the deterministic path `packages/everything-dev/dist/platform-manifest.json`, which the runtime stage copies wholesale. This is a deliberate, tiny exception to ADR 0020/0021's "the image stages no dists": one JSON file, generated in-build so local and CI images are byte-identical by construction. The booted host self-describes (`bos platform manifest`).

   ```jsonc
   {
     "schemaVersion": 1,
     "kind": "everything-dev/platform-manifest",
     "frameworkVersion": "2.0.0-rc.14",      // readFrameworkVersion — the single version source
     "everyPluginVersion": "3.0.0-rc.9",
     "image": { "ref": "ghcr.io/everything-project/everything-dev", "tags": ["v2.0.0-rc.14"] },  // derivable tags only — a sha tag is a git fact an image build cannot see
     "catalog": { /* the release catalog — upgrade's existing source, relocated */ },
     "sharedDeps": { /* exact versions + singleton/strictVersion flags — the shared-deps.json shape */ },
     "templateInventory": [ { "path": "…", "sha256": "…" } ],  // ADR 0032's ownership inventory, per-release and hashed
     "compat": { "minChild": "…" }             // global floor, v1
   }
   ```

2. **The digest derives — it is never embedded.** The manifest carries `ref` + tags; deploy preflight resolves `ref@digest` from the registry by the version tag (the image/bundles same-SHA invariant makes this sound, and the tags derive from the version alone — no git fact an image build cannot see). One writer, one write; `ci.image` is removed entirely (amended 2026-10-21, #493 — a deploy fails fast when an authored config sets it). The one publisher-side divergence between the homes is the compat floor: the FastKV copy's floor is the previous release (amended 2026-10-24, #573 — the pointer read that names it is a hard gate: a registry failure throws and nothing publishes, the old "a fetch failure skips the manifest for this deploy" path is deleted; an absent pointer — a first release — floors at the release's own version), while the in-image copy — which cannot read the registry inside the build — stamps its own version, a floor that only ever fails closed.

3. **Children record one exact pin** — `release: "2.0.0-rc.14"` in `bos.app.ts` (the original `platform` authored key was renamed at the RC-path consolidation; `bos upgrade` rewrites it surgically and the old key still parses). Default (field absent): latest via extends, resolved explicitly inside upgrade (it reads the authored config; defu inheritance alone cannot surface it). Offline dev caches the resolved manifest at `.bos/manifest.json` (relocated from the original `.bos/platform-manifest.json` by the registry-primitive sprint) — gitignored local memo; trust lives in the authored pin plus the published manifest. Everything derives from the resolved manifest: catalog entries, the deploy-time image ref `ref@v<version>` + registry digest (the `ci.image` slot is gone — amended 2026-10-21, #493), and the release-scoped template-sync delta. Invariant, recorded: **the pin is exact in v1 — no ranges; resolution picks one manifest.** (Superseded 2026-12-01, #586 — the pin gained a range grammar; see the amendment below.)

4. **Template sync pulls the release, not `main`.** The manifest names the release; sync threads the release tag through the existing tarball resolver (it already accepts a `ref` and returns the resolved sha), compares local file hashes against `templateInventory`, and touches only changed files. The sync snapshot gains a release-provenance field beside `parentRef`. Child workflow wrappers' reusable-workflow refs (`consumer-deploy.yml@main`) rewrite to `@v<version>` under the same rule. Authority shift, recorded: **at sync time the file-list authority is the release manifest's `templateInventory`; the installed package's inventory remains the fallback when no manifest resolves.** `bos sync` keeps its explicit-drift-pull role, now release-scoped too.

5. **Compatibility is verified, additively.** A new platform check — child slot-pin `requiredVersion` ranges against the manifest's `sharedDeps`, plus the global `compat.minChild` floor, via the existing caret/prerelease-aware range checker — runs at three sites sharing one implementation: `bos platform manifest`, the deploy smoke gate (an in-image read, beside the existing federation exec), and `bos mf check`. The federation check's exact pluginVersion equality is untouched — this check is a sibling, not a relaxation, so previously-green deploys stay green.

6. **Drift alarm.** `bos upgrade --check` diffs the recorded release against the latest published manifest and exits nonzero on drift (dry-run's existing comparison, mf-check's renderer exit pattern). Amended 2026-10-24, #573: the promised child CI drift job never shipped and the promise is withdrawn — the drift alarm is the manual `bos upgrade --check` (ADR 0032 records the `platform-drift` job's removal from the child template), and the release classification itself moved in-train as owed-work detection from live state, so a drifted child still fails loud at its next deploy's composition gate rather than silently aging. Manifest keys move on the **release leg** only (amended 2026-10-24, #573): a production build deploy whose framework version moved past the published pointer writes the immutable `versions/<v>.json` record and flips the `manifest.json` thin tag, after the npm-publish preflight gate has confirmed the framework version is actually published; non-release deploys — including `config`-only publishes (`bos publish`, no build) and staging — write no manifest keys at all, and the pointer read that classifies the leg must succeed (an unknown state is never silently classified as non-release).

7. **Additive, not breaking.** Manifest absent → today's behavior (parent-catalog tarball walk against `main` HEAD). Old children upgrade into this world on their next `bos upgrade`; the `platform` field is a new root config key wired through the authored-config schema, serialization order, and sync's managed-key list so it survives personalization.

## Amendment (2026-10-23, #546 — shared-singleton truth gates)

The first pin cycle exposed the failure class the manifest was designed to
prevent — it just surfaced at the *composition* end, not the publish end. A
root republished with a drifted `react` while a pinned child stayed on the
old install; the child's bundles still claimed to satisfy the parent config,
and the composition died with the federation runtime's negotiation error
(`__webpack_modules__[e].call`). Five lessons, now shipped as gates:

1. **Bundles declare what they embed.** Every uploaded workspace's build
   report records the shared-singleton versions its build actually installed
   (`sharedVersionRecord` in `every-plugin`'s build plugins); the version
   manifests carry them, and UI slots stamp `sharedVersions` beside the pin.
   A pin now names bytes, not a wish.
2. **The publish train verifies the declaration.** The truth gate
   (`platformTruthViolations`) cross-checks every workspace's embedded
   versions against the release manifest's `sharedDeps` and fails the publish
   (`PublishTrainError` kind `platform-truth`) on disagreement — a stale
   install can no longer publish a manifest that lies about the uploaded
   bytes.
3. **The booted host fails loud.** The boot guard in `ui-compose` raises
   `SharedSingletonSkewError` when the core-UI provider and consumer slots
   disagree on strict singletons — the named error replacing the cryptic
   negotiation crash.
4. **Pre-flight mirrors exist before the crash.** `bos mf check` gained the
   UI composition gate (`checkUiCompositionCompat` — the boot guard's mirror,
   naming slot=version pairs), and `bos platform manifest --check` reports
   pin drift ("parent platform is X (published), you pinned Y") instead of
   surfacing the pin-not-found error raw.
5. **Bundles are traceable to the release that built them.** The build train
   stamps `MF_BUILD_VERSION` from the installed framework version, so a
   bundle's provenance is a fact, not a guess.

**Stale-pin semantics — decided empirically 2026-10-23, superseded 2026-10-24 (#574):** the day-one arrangement accepted that a root republish overwrites the pointer slot, so a child pinning a version the chain no longer served resolved only while the fresh `.bos/manifest.json` cache (24h TTL) still stood in — past that, resolution failed loud with `platform pin <version> not found in the extends chain`, and the upgrade was the pathway that cleared it. That acceptance lasted exactly one release cycle: the registry wire cutover (ADR 0040) split the pointer in two, and pinned resolution is now **slot-first** — the chain is scanned for the immutable `apps/<account>/<gateway>/versions/<v>.json` record, and a record that once published resolves forever. A root republish flips the thin tag but cannot touch old records, so old pins stay resolvable indefinitely (`provenance: "record"`, `fromCache: false`). The offline cache is an offline-dev aid only — it stands in solely when a record *read fails* (unreachable), never to satisfy an absent record, and the upgrade-of-record never picks a release from it. A pin whose record never published fails loud with the actionable error: `platform pin <release>: no version record in the extends chain — the release's manifest leg never published it; re-run the release deploy (or \`bos upgrade\` to re-pin)`.

The pin lifecycle is exercised end-to-end by
`packages/everything-dev/tests/integration/platform-upgrade-e2e.test.ts`
(release 1 publishes → child pins → deploy derives the image pin → release 2
publishes and the pointer flips — the old pin still resolves from the
immutable record → a never-published pin fails loud → re-pin → the #546
skew replay → the mixed-tree replay → the #874 boot replay).

## Amendment (2026-10-28 — release-scoped extends inheritance)

The skew-loud boot (item 3 above) exposed a residual structural gap, observed
often in the wild: a child pinned to rc.N — its lockfile, and therefore its own
`ui`/plugin builds, at rc.N — inherits the `app.auth` slot (children never
author it; `bos init` deletes the whole `app` slot) from the parent's **live
config pointer**, whose auth bundle moved to rc.N+1 the moment the root
published. The next child deploy/restart composed auth@rc.N+1 with ui@rc.N and
degraded health. The platform pin governed image, sync, and compat *reporting*
— but nothing mapped it onto inherited slot pins: extends inheritance was
pointer-live, not release-scoped.

Two changes, shipped together, make a pinned child's runtime a deterministic
function of (child code, pinned release):

1. **The release manifest records its own slot-pin map** (the `remotes`
   field in the schema — the slot-pin map this amendment calls `slots`;
   additive, optional; old readers strip it). The release leg composes it from
   the release's publish payload: every pinned slot, keyed by dotted config
   path (`app.auth`, `app.auth.ui`, `plugins.votes.ui`, …), each carrying the
   slot's production base and its immutable version-manifest pin. Old releases
   carry no `slots`; old pins stay resolvable forever, so the slots the map
   does record survive every later root publish.
2. **The deploy train stamps inherited slots from that map.** Before the
   boot-check walk, every remote slot the leaf does *not* author (present in
   the release's `slots` map, not authored by the leaf) is re-pointed at
   the release's recorded production URL + pin — child-wins over the parent's
   live config pointer at every consumer boot. A slot is authored only when
   its entry names a code source (`production`, `development`, `pin`, `extends`, `proxy`,
   a bare plugin ref, or `ui: false`); an entry carrying only configuration
   (`variables`, `secrets`, …) is still stamped, its configuration kept
   (amended 2026-11-01, #679). Slots the child authors stay untouched;
   a no-`slots` manifest stamps nothing; rollback payloads are canonical and
   skip stamping.

**Amended 2026-11-02: consumer-boot stamping is the primary plane mechanism**
(plugins plane included). #679's stamping ran only on the deploy train — a
child's next deploy — while every consumer (`bos dev`, host boot, tenant
resolution, type generation) extend-merges the parent's **live** config
pointer fresh, so local dev of a pinned child kept following the parent's
newest bytes and skewed anyway. The stamping core moved to
`services/resolution/release-plane.ts` (one implementation, two seams):

- **Consumer boot** (`ResolutionSession`, default-on when the authored
  `platform` pin resolves): the extends-merged shape is stamped with the
  pinned release's recorded slots — `app.*` **and, now, `plugins.*`** —
  by *merging* `{ production, pin }` into the existing inherited entry,
  which makes the rc.26 invalid-schema mode impossible (the live entry
  already carries the slot's full shape). Nothing is created: a slot path
  absent from the merged shape is post-release provisioned (added by a
  later parent release), is omitted from the child's plane, and is
  surfaced by the dev-boot audit instead of being silently live-followed.
- **Deploy payload** (unchanged semantics, `allowCreate`)
  : `app.*` only, creating when absent — kept so the published artifact
  hard-carries the plane even for consumers that never re-resolve.
- **Pre-`slots` releases**: a manifest without the map stamps nothing;
  children degrade to live-follow exactly as before the amendment (they
  remain protected by the composition gate until their next upgrade).
- **Pinned resolution failures fail loud** (slot-first contract names the
  key) — the plane never degrades a broken pin into silent skew; the
  composition gate covers children below the point where a pin exists.

Finally, the deploy train gained the **composition gate** (`PublishTrainError`
kind `composition`, Layer 1 of the fix): before publish, the extends-merged
shape is cross-compared on embedded shared singletons — the same check the
booted host performs, moved to preflight — and a pinned child additionally runs
`checkPlatformCompat` against **its own** resolved release (never the parent's
latest). A skewed composition now dies as a red CI run with the `bos upgrade`
remediation named, instead of as a degraded production boot.

Relaxing the `everything-dev/ui/auth` strict singleton to sonner-style
tolerance was explicitly rejected: the singleton exists because two divergent
session-read copies disagreed into redirect loops (d57b8f4); tolerance
reintroduces that bug class. Children pinned to pre-`slots` releases are
protected by the composition gate until their next `bos upgrade` + deploy makes
release-scoping effective.

## Consequences

- The manual `bump + pin image` chore commit dies; dev/prod framework skew becomes mechanically impossible — one field in, catalog, image, sync source, and compat all derived out.
- Sha-tags stop mattering to children; digests derive at deploy time from the manifest's tags.
- Framework releases gain a machine-readable contract; `upgradeTemplate`'s catalog source moves from "walk the parent repo tarball" to one registry read.
- The citynode correlator-commit class of error is caught at deploy time by the platform check instead of at runtime by a federation failure.
- With release-scoped extends inheritance, a root publish can no longer skew or break an un-upgraded platform-pinned child's runtime; child deploys stay green between `bos upgrade`s.
- Shipped since the #546 stale-pin lesson (moved up from the seams below): the **versioned manifest history** — each release lands once at the immutable `versions/<v>.json` record beside the pointer slot (ADR 0040; one derivation per wire key in `services/registry/pointer.ts`), which is what makes old pins resolvable forever, what the release-scoped `remotes` map hangs from, and what the deploy-record audit trail references.
- Future seams, recorded not built: boot-time release scoping for children pinned to pre-`slots` releases that cannot redeploy. (Built since: caret-tolerant release pins and per-dep compat granularity — the 2026-12-01 amendment above.)

## Amendment (2026-11-11 — the booted host rides the pin (#874))

The skew-loud boot and release-scoped stamping froze what a child *composes*,
but one loader never got the memo: the orchestrator's host load read the fixed
manifest name at the **mutable slot root** — the document every root republish
overwrites. A pinned child (rc.43 pin, rc.42 image, both healthy) booted the
root's newest host bytes the day they published, and the fail-loud
shared-singleton resolver crashed the app with a bare package error — drift
killing the app once more, through the one slot that had no gate.

Decision, generalizing the #826 rule to boot paths:

1. **Boot-path loads resolve the pin.** The orchestrator resolves the host
   slot's `digest` through the verify engine and registers the manifest from
   the pin's immutable coordinates — the hashed browser-manifest copy when
   the build emitted one, else `versions/<dirId>/mf-manifest.json` (CDN only;
   staged layouts stay flat), else the slot-root fixed name (legacy pins and
   dev boots). `pinnedManifestDocumentUrl` in the deploy/version-manifest
   module is the one implementation, shared with `mf check`'s host probe —
   the check now grades the composition the boot will actually load.
2. **The residual skew fails named.** When a pinned host's shared singletons
   cannot resolve in the booting image, the orchestrator appends the two plane
   identities (image frameworkVersion, the pin) and the remediation —
   `Host release skew … bos upgrade && bos deploy` — instead of the bare
   package error.
3. **The invariant, now testable:** a root republish cannot move the bytes a
   pinned child boots. Exercised by the #874 replay — e2e (two generations at
   one slot root; the boot registers the pin's generation) and the orchestrator
   unit replay (dev fallback, legacy pins, production resolution failures).

Consequences: children on frozen images stay green across parent publishes —
the image moves only when the child moves it. Legacy pins (pre-`dir`
manifests) keep the slot-root tier — protected until their next `bos upgrade`,
which is the repair that moves them onto immutable coordinates.

## Amendment (2026-11-30 — workflow wrappers stamp at init (#1069))

Decision 4 wrote the wrapper-ref rule but shipped only half of it: `bos sync`
rewrote the reusable-workflow refs at content-build time, while `bos init`'s
copy phase wrote the templates verbatim — so every freshly-scaffolded child
was born running the wrappers against `@main`, violating the policy the
release-manifest model exists to enforce: **a child runs the workflow revision
matching its own release pin — never `@main`, never a floating latest.**

1. **Init stamps the same pin sync builds into its content.** After the
   template copy, `stampWorkflowRefs` (one implementation with
   `applyReleaseRefs`, the pt-4 rewrite) runs over the copied tree's
   `.github/workflows/*.yml`, before the init snapshot hashes the bytes — so
   the baseline sync later compares against is already the pinned shape, and a
   same-release sync is a clean skip. The pin derives from what the release
   tarball actually resolved from (`resolveWorkflowReleasePin`): the canonical
   `v<version>` tag when it resolved, else the resolved commit sha.
2. **The tag always exists when a pin resolves.** Verified against the train:
   the release leg's npm stage (`scripts/publish-release-packages.ts`) creates
   the `v<frameworkVersion>` GitHub release — tag included — *before* the
   FastKV manifest publish, so any `frameworkVersion` a child can resolve
   already has its tag; the tarball resolver itself fails loud on a missing
   ref, so an init/upgrade never completes against an unstamped tag.
3. **Upgrade rewrites in the same step that moves the pin.** The migration
   phase's template sync (ADR 0032's version-delta gate) rebuilds the wrappers
   from the new release with the new pin — the ref and the authored `release:`
   cannot drift apart. Hand-edited refs are framework-owned surface: they
   conflict and are overwritten by the resolution the operator approves.
4. **No resolved pin → no silent guess.** `--source` scaffolds resolve no
   platform manifest and keep `@main`, with a loud init warning naming the
   files; `bos upgrade` pins them at the first release alignment. `init` never
   invents a ref it has not proven resolvable.

**The drift alarm landed, local-only (follow-up closed).** `bos upgrade --check`
now asserts the wrappers against the pin without the tarball pull rejected above:
the child's committed wrapper bytes already carry the stamped ref, and the
expected pin resolves from the child's own authored `release` as the canonical
`v<release>` tag — the shape a release-manifest stamp produces (point 2); a
wrapper stamped with `resolveWorkflowReleasePin`'s resolved-sha fallback (no tag
resolved at stamp time — a local/branch source, point 4's posture before the
first alignment) classifies `pinned-ok` too. Classifications: `pinned-ok` (every
framework-workflow ref matches the expected pin or is a framework sha stamp),
`drift` (refs exist but disagree — `@main`, an older tag, a hand edit), `absent`
(no wrappers, no framework refs, or no authored release — the `--source`
posture of point 4, not drift). Drift surfaces in the dry-run report's notes and
`workflowRefDrift` field and exits `--check` nonzero; the fix stays what point 3
recorded — the migration phase re-stamps on the release move, with
conflict-resolution taking the template. The check is read-only.

## Amendment (2026-12-01 — caret-tolerant pins and per-dep compat windows (#586))

Decision pt 3's invariant — "the pin is exact in v1 — no ranges" — is
**superseded**. Plan 079 shipped a range pin grammar and per-dep compat
windows; this amendment records what a pin now is.

**Grammar.** The authored `release:` value parses as exactly one of: an exact
release (`2.0.0-rc.14`), a caret range (`^2.0.0-rc.14`), or a tilde range
(`~2.0.0-rc.14`). Anything else fails loud at resolution — never
interpret-or-ignore.

**Precedence.** An exact pin wins over everything, unchanged: slot-first
resolution over the immutable `versions/<v>.json` records, so an old pin
resolves forever. A range pin resolves over the chain's published records and
picks the **highest release whose version satisfies the range and clears the
release's own compat floor** — deterministically (sorted by semver,
chain-scan-order-independent; a same-version ambiguity refuses to pick).
**Never a silent downgrade**, and **the offline cache never satisfies a range
miss**: it stands in only where it already did (a record *read failure*,
offline dev), never to fill an empty window — an empty window fails loud
citing the range and the releases seen.

**Per-dep compat windows.** A release may scope `sharedDeps.<name>.compat:
{ minChild, maxChild? }` (optional; absence = today's behavior). The compat
check enforces the window **where present**, falling back to the global
`compat.minChild` floor otherwise; the strict/non-strict singleton split rides
untouched above it. The three gates — `bos platform manifest`, the deploy
smoke's in-image read, `bos mf check` — share the one implementation.

**Drift alarm.** `bos upgrade --check` is range-shaped: a range pin is behind
only when a published release satisfies the window, clears the floors, and is
**newer than the installed framework version** (upgrade is what moves the
install); latest-in-window is clean, and the exit names the resolved target.
Exact pins keep the authored-release-vs-chain-head alarm. The expected
workflow-wrapper pin derives from the resolved target, never the raw range (a
`v^x` ref matches nothing and would cry drift on a healthy tree).

### What this does and does not flex (the operator clarification, #1191)

- **The release axis is what flexes — nothing else.** A range lets a child
  track a release line. The strict singletons, the `SharedIdentity` boot skew
  gate, and `mf check`'s exact federation `pluginVersion` equality are
  untouched: a range pin composes exactly the bytes its resolved release
  records, and a range resolution is judged by the same compat machinery an
  exact pin is.
- **Upgrade is rebuild, not reconfig.** Moving to a newer in-window release is
  an act of `bos upgrade` — install the new framework packages, sync the
  release's template, redeploy. There is no serving window in which a child
  mixes release generations: everyday resolution picks the target, and the
  tree runs it only once the rebuild lands. This is also why the drift alarm
  compares against the *installed* framework version, not the authored string.
- **Dep-level singleton flexibility is a separate future decision.** The
  per-dep windows record what a release tolerates; they do not relax
  singleton exactness at the federation layer. Loosening a strict singleton
  the way [ADR 0037](0037-sonner-shared-singleton.md) tolerates sonner stays
  gated on a separate ADR and on ecosystem stability — ADR 0037's posture
  (tolerant entries degrade, strict entries fail) is the model to extend, not
  a license this amendment grants.
