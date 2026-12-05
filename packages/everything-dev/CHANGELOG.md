# everything-dev

## 2.0.0-rc.49

### Minor Changes

- 4a274c2: Remote-component loads (`everything-dev/ui/remote`) gain a stall watchdog: a client `loadRemote` that makes no progress within 8s is retried (up to 3 attempts) with named `console.warn`/`console.error` signals, and a permanently stalled boundary holds its server-rendered markup instead of failing silently. Before, a stalled `@/ui` component load left the boundary's SSR content visible but unclaimed — interactive controls inside it (e.g. the docs search input) were dead with no signal at all, which is what wedged the deploy train's docs-search regression under CI runner starvation. Real (non-stall) load failures keep failing fast as before.

### Patch Changes

- c996fdc: Authored writes validate themselves (#1333, #1337): resolution now fails loud naming the key when a plugin entry authored in the active config resolves to neither a local path nor a production URL (inherited drops warn aggregated instead of vanishing); `bos plugin add` existsSync-checks local sources, re-reads and re-resolves the written entry (rolling the authored config back byte-exactly on failure), registers the plugin dir in pnpm-workspace.yaml and runs the install, renames a vendored `plugin.dev.ts` to `bos.dev.ts` with a backup, and surfaces a built `plugin.manifest.json`'s declared secret names into the authored entry, the composition delta, and commented `.env` placeholders (no manifest → one loud notice; `EmitPluginManifest` now stamps `secrets: string[]` from the definition's zod schema, names only); `bos init --overrides ui` stamps `ui: { path: "ui" }` so the copied workspace actually runs in dev.
- 1f5ac8d: Generated artifacts tell the truth (#1336): `generateCodeArtifacts` now runs an authoring pass keyed on the authored config and workspace presence instead of the resolved environment — the core ui's five bootstrap stubs (and declared plugin ui manifests) are emitted whenever their workspace exists on disk, even when the slot classifies remote (the unstamped-ui child shape, #1337), and never created for absent workspaces. `bos typecheck` no longer lies when it checks nothing: every skipped workspace carries a reason (`no authored local target` / `localPath missing on disk` / `no tsconfig.json`), a zero-checked run fails with the full list and a remediation hint, and the CLI renders skip reasons. Stub headers and the `bos types gen` report describe enforced reality.
- 126a92a: dev: SSR waits correspond to builds — the session computes its SSR intent per source (a parent SSR pin now turns on local plugin ui node builds even when the core ui is remote; `--no-ssr` opts every source out), the planner stamps the answer onto local ui slots, and the host compose waits for a source's SSR container only when a build was requested — a remote-core-ui child with a local folder-form plugin ui boots instead of hanging for 120s (#1345, #1350)
- f29e82c: The host surface's customize menu and intro invitation link `/customize` with plain anchors instead of typed TanStack Links, so the framework UI no longer type-depends on child-optional routes (a parent that excludes `/customize` no longer breaks consumers' typechecks). Styling and `data-testid` attributes are unchanged.
- Updated dependencies [c996fdc]
- Updated dependencies [1f5ac8d]
- Updated dependencies [126a92a]
  - every-plugin@3.0.0-rc.21

## 2.0.0-rc.48

### Major Changes

- 91fd905: Removed the self-contained bundle tier end-to-end: the resolver's staged namespace (`BOS_BUNDLE_DIR` — `bundleUrlToStagedPath`, `bundleUrlToLocalPath`, `BundleResolver`, the `./resolution/resolver` export) and the staged-manifest boot preference. Boot is registry-tier only — pin-verified CDN fetch; the bundle cache survives as the federation loader's SRI last-known-good under an implicit root, and the `BOS_BUNDLE_CACHE_DIR` knob is gone. The regression fixture boots over HTTP like production, and the runtime image build now verifies every framework-dist import resolves after the prune.

### Minor Changes

- cce855a: ADR 0059 §1/§4 close-out. `bos types gen` emits the typed `@/ui` facade (`src/ui.gen.ts`) for every local consumer UI workspace: components resolve the active core-UI provider through the runtime compose payload and are typed against the provider's emitted declarations (no hand-maintained props mirror); plugin UI tsconfigs map `@/ui`. The deploy smoke asserts the HostSurface/RuntimeControl markers on rendered SSR documents — red on absence, red smoke → no promote. `everything-dev/ui/remote` matches providers by composition key as well as container name, fails with a named error on the server, and component loads suspend instead of rejecting so the `<Suspense>` fallback is the document's SSR shape. UI builds map `@/ui` through an exact rsbuild alias (the `@` directory alias cannot append the `.gen` suffix) and carry rspack `extensionAlias` for `.js` → `.ts`/`.tsx`, so source-first plugin UI builds compile workspace sources that use explicit `.js` relative specifiers. The core `./components` expose ships the missing primitives (spinner, table, select, dropdown-menu, tooltip, checkbox, separator, item, input-group, sheet, toggle, toggle-group); `ui/sidebar` (core chrome) and `ui/sonner` (the Toaster mounts once, ADR 0037) are excluded by recorded rationale.
- 3307f05: The auth client gets one canonical name: `authClient` (exported from `everything-dev/ui/auth` and re-exported from `@/app`) — a page singleton on the browser, read in components via the unchanged `useAuthClient()` hook, which the router context carries (request-scoped on the server, the singleton on the client). `authClientFromContext` becomes framework-internal plumbing: router factories and the SSR pipeline mint through it, and it throws a named error on the server if an app calls `authClient()` there instead.
- ad4b651: Authored requirement edges — the attachment field is now **`requires: string[]`** (renamed from `dependsOn`; BREAKING for authored configs — rename the field in `bos.app.ts`), with the semantics plan 082 phase 5 specced: unknown requirements **fail loud at resolve time** naming the declared edge and the known slots; explicit edges already won over the implicit everything-feeds-api edge; cycle detection unchanged — both locked by tests. The runtime map records `backends[].requires: string[]` plus `requirementStates: [{key, satisfiedBy}]`, and a declared-but-shadowed requirement is a named `requirement-shadowed` declined claim. Still not cross-plugin _type_ dependencies: the published manifest remains the only type channel. The legacy-JSON migration renames `dependsOn` → `requires` during v1→v2 translation.
- 0001431: `bos check` — every local gate in one pass: install (package-surface drift, the `bos install --check` render probe), lock (bos.lock.json vs the resolved composition), manifest (release compat floor + strict-singleton pins), mf (federation compat + the per-consumer facade capability gates). One report, exit 1 on any red. Serving parity stays `bos compose status`; served-byte drift stays `bos verify`.
- b87bfb1: `bos compose status|log|explain` — the renegotiation ledger made readable (plan 082 phase 2). `status` pairs the frozen lockfile against `/.well-known/version` per slot (parity / differ / pointerless / unlocked + restart flags). `log` reads the publish ledger newest-first with per-entry config change summaries. `explain <remote|route>` renders the decision trace for one subject — pin, serving state, route ownership, declined claims, and guard verdicts surfaced verbatim from `/health` — sourced only from durable state, never a parallel explanation layer.
- 675508d: `bos install` — the checkout front door: renders the bos-owned package surfaces (authored shared pins re-stamped from the workspace catalog, catalog fill-ins from the render), runs `pnpm install` and the workspace `prepare` script, and regenerates types — the setup-correct superset of a bare `pnpm install`, which skips lifecycle scripts under the workspace's ignoreScripts config. `--check` verifies the render is clean — reports hand-edited drift per surface and exits 1 without installing (the package-plane companion to `bos lock --check`).
- 26a7825: Capability recipes — `bos capability add auth|i18n|docs` (ADR 0058 §2–3): a recipe composes the capability (auth/docs reuse the plugin add's extends-chain resolution and delta printer), verifies or scaffolds the authored-surface affordance (public sign-in button; language selector + the AppI18nProvider seam via the i18n-seam maintenance step), prints the declared secrets/env (`AUTH_DATABASE_URL` + social-provider client IDs; docs prints the ADR 0053 content-source reminder and the `content: "repository"` option), and names the intent skill to read next. Zero prompts — flags only, `--json` for machine output, idempotent re-runs report `capability.unchanged … reason=already-in-place` and change nothing. Ship intent skills `everything-dev#capability-auth` and `everything-dev#i18n`. Also fixes `expressChainEntry` to carry the `ui` attachment through composition (auth-ui travels with a composed `app.auth` entry as authored `{ name }`; pipeline-stamped ui fields re-merge from the targeted `bos://` ref at resolve).
- 38b53cd: Composition events: `everything-dev/ui/composition-events` — a typed EventClient (`composition-events` pluginId, dev-only — the production entry folds to a no-op) with `generation-joined`, `generation-retired`, `remote-dropped`, and `skew-refusal`. The client compose seam (`ui/hydrate.tsx`) emits at the seams that already exist: per-remote registration, per-source drops, digest-parity refusal, and core-only fallback. A devtools panel ("Composition events") lists the latest 50 events next to the router and query panels.
- b0df9f3: The custody deploy loop runs from the browser (#1251, plan 080's deploy leg): the deploys console gains a custody section — register the OutLayer wallet, see the machine identity with a live balance line, fund through the handoff link with the exact gas cost visible, map a domain under the custody account, and deploy a serving stage, gated on the balance. Under it: the auth plugin exposes the existing balance probe as `POST /custody/balance` (`registered`/`ok`/`message`/`fundUrl`), the session context carries the user's custody accounts (`near.custodyAccounts`) so the namespace guard and the node ownership checks admit the custody identity alongside linked NEAR accounts, `everything-dev/auth/custody` exports the probe for the plugin, and the auth client gains a typed `custody.balance` action. The CLI custody path is unchanged. Also fixes the plugin ui build composition: development-condition source builds now resolve `.js`-specified imports to their TS sources (`extensionAlias`), so `pnpm run build` is green again for plugin uis importing `better-near-auth/react`.
- 351196f: Route-claim declines become structured domain data, and "shadowed" retires to the logs. `constructTree` returns `declined` — `{owner, id, cause, detail}` records with causes `core-wins`, `mount-not-declared`, `parent-declined` (ADR 0010 decision #1's precedence outcomes) — and no longer logs internally: the host logs each decline from the record, keeping the legacy "core ui wins; shadowed route skipped" phrase on core-wins lines for upgrade-audit continuity, and the client hydration path drops its compose log noise entirely. The runtime map renames `shadowed`/`SHADOWED_ROUTES` to `declined`/`DECLINED_CLAIMS` with the same discriminated cause, emits `RUNTIME_EXTENDS` (extends chain minus this runtime's own config) and `RUNTIME_LOCKFILE` (pointer digest, locked release, serving drift), and types every emitted collection against the composition contract instead of the local `as const` values. RuntimeControl now reads the map: page owner (core when unclaimed), composed sources with digests and route counts, backends with composed plugin versions and contract hashes, content sources, declined claims, unresolved sources called out loudly, release + serving digest, repository and remote-manifest links. Vocabulary note: "shadowed" → "declined claim" per GLOSSARY.md; ADR 0010's prose annotated. #1136 slice 2 (ADR 0059 §3) and slice 3's token/lineage items.
- 509328c: Delete the workspace-orchestrator seam: the `BOS_WORKSPACE_CHILD` env gate, the `workspace-parent`/`workspace-child` roles, and the reserved `bos dev --workspaces` surface are gone — never had a caller or an owner; operator decision recorded in #352. `role` is dropped from the pid-registry entry shape and the `bos ps` contract (`ProcessRoleSchema`/`ProcessRole` removed); reads stay tolerant of old registry files that still carry a `role` field.
- 0e61de9: The dev adopt loop arms from the builder's done-signal instead of the 3s settle window (#1103): the rspack watch builders (plugins and the api/auth host-path slots) already publish `dist/dev-generation.json` (`status: ready|building`), so a content change under a ready marker adopts immediately — cutting settle's fixed 3s from the edit→serving loop — while a building marker defers until the flip's own fs.watch event wakes the next tick. A pre-commit re-verify re-samples the slot and defers when the signal flipped building (or the content moved on) between the tick's sample and the commit, so a rebuild that races the adopt still never serves a half-written generation. Slots whose builder publishes no marker keep the settle heuristic unchanged. New exports on `everything-dev/dev-adopt`: `DevBuildSignal`, `readDevBuildSignal`; `AdoptObservation` gains optional `buildReady`.
- 5ff3bd2: Repository-scoped docs content (ADR 0054 §4 + the sequenced-next deploy-train content leg, #1025): a composing runtime can declare `content: "repository"` on a remote plugin entry (e.g. the docs plugin) and its own checkout's markdown corpus — the `docs/` tree, `GLOSSARY.md`, and `plugins/*/docs/**` under ADR 0053's conventions — compiles during its own deploy, uploads as a content-addressed artifact under the plugin's bundle slot, and the artifact URL is wired into the plugin's `sources` variable. The plugin bundle itself stays inherited; compiling requires velite in the composing repository's devDependencies (fail-loud guidance when missing), and any compile/upload failure fails the deploy at build time, never the runtime boot.
- e4c2362: Framework-home identity single-sourcing (#1256): the release record stamps `frameworkHome` from the publishing environment, and the platform image ref, upstream issue URLs, FRAMEWORK-OWNED headers, and scaffolded AGENTS copy all derive from it (constant fallback for pre-field records). Authored `repository` now defaults from the repo-root package.json when absent, and `bos init` stamps the child's own package.json instead of claiming the framework home.
- 3b1f526: The window: `everything-dev/ui/host-surface` and `everything-dev/ui/inspect` — the document-level shell becomes platform surface with a face. The frame (hairline inset ring, safe-area-aware thin toolbar) carries the status sphere: a live composition light (green = serving/pin parity, amber = pendingRestart or pointer drift, red = restartRequired, gray = unknown) polled from `/.well-known/version`, opening a menu whose Inspect item swaps the entire view for the inspector — a full-viewport metadata view over the build-time runtime map (sources, backends, routes + owners, declined claims), the live endpoints, and redacted raw manifest/config tabs. Esc or the sphere returns to the exact route and scroll. The floating magnifier popover (`RuntimeControl`) and its `runtime-control*` testids are retired; testids are now `host-surface.sphere` / `host-surface.menu` / `inspect.*`. The core ui's `__root.tsx` keeps the single mount, passing the generated runtime map as props — no framework coupling to generated modules, no host changes, plugin routes wrapped automatically.
- 449a62b: Hosting stages — the runtime deployment concept, on the Fly substrate (plan 078, re-entry of plan 032; #1010 amendment vocabulary):

  - **One concept: a stage.** Every runtime deployment — the platform's own app, a dedicated tenant, a future preview — is a stage of a runtime's stack; the hosting adapter materializes stages (Docker in dev/CI, Fly in production) and the reconciler converges each watched runtime's stage to its published pointer. `RuntimeDescriptor.instance` → `RuntimeDescriptor.stage`; `SiloTeardown` → `StageTeardown`.
  - **Fly hosting substrate via `@alchemy.run/fly`** (catalog bumped to alchemy 2.0.0-beta.87): the fly adapter is an embedded alchemy stack — `Fly.App` + `Fly.Machine` running the universal image env-only with `deploy: { strategy: "bluegreen" }` (new machine healthy before the old retires). Observe/restart/stop go through the typed Machines-API client (`@distilled.cloud/fly-io`); teardown goes through alchemy `Destroy` so the state ledger stays truthful. The reconciler selects the substrate via `hosting.reconciler.substrate` ("docker" | "fly"); credentials resolve from `FLY_API_TOKEN` (env or alchemy profile), the org from the token.
  - **`bos stage deploy/status/stop/destroy`** — operate a runtime stage explicitly: `bos stage deploy <stage> --account <acct> --gateway <gw> --image <ref> --substrate fly`. Deploys generate a per-stage `BETTER_AUTH_SECRET` when none is supplied (printed once); the reconciler path delivers vault rows via `withSecrets`.
  - **Node bindings contract (#1046 slice)** — a `nodes` table in the api shell (a node is a binding row plus a published config), the self-gated `GET /api/tenants/bindings` the host resolver consumes (gated by `BOS_STAGE_ROUTING`-independent `BOS_TENANTS_TOKEN` when set), and `POST /api/nodes` + `/api/nodes/remove` (session/API-key gated; role and ownership hardening is #1120's surface).
  - **Host: longest-suffix binding lookup** — `<slug>.<zone>` hostnames resolve against the nearest bound ancestor suffix, and bindings may carry `tenancy: "dedicated"` with `hostingApp`/`hostingUrl`.
  - **Host: stage routing** — dedicated tenancy hands the request to the tenant's own stage through the substrate (`fly-replay` when the host runs on Fly, a 302 to the stage URL otherwise; `BOS_STAGE_ROUTING` overrides, default auto). The host never proxies request bodies. Shared tenancy still contributes browser code only — a dedicated binding short-circuits before any tenant server config is loaded on the shared host.

- 14318f9: `bos init` writes declared maps and spawn output prints the composition (ADR 0057 rule 3, #1021). Every init path now authors the child's `plugins` map explicitly — `--level simple` writes an empty declared map (a pure static shell composes nothing beyond app-level inheritance), `--level advanced` copies the parent's starter set (`ai`, `docs`, intersected with what the parent actually declares), and the new `--compose <keys>` flag names the exact set when given, replacing the level default. Entries the child does not own locally are written as targeted `bos://<parent>#plugins.<key>` refs — the same authored shape `bos upgrade`'s composition migration writes — so init-written maps and upgrade-migrated maps stay consistent; owned plugin workspaces keep their `local:` development form. Interactive init asks which plugins to compose at every level (pre-checked per the level default, not only under `--overrides plugins`), and `--no-interactive` keeps working with the level default deciding. Init fails loud when `--compose` names a plugin the parent does not declare.

  Spawn output prints the composition: the app-level slots inherited through `extends` (core, host, ui, api, auth), each declared plugin with how it resolves (local workspace or parent extends ref), the mounts it claims, and the secret names it declares — so the operator knows what they will be asked for before first boot. The result carries the same summary as structured data (`composition` on the init result), and the serialized `bos.app.ts` keeps an explicit empty `plugins: {}` for simple children, so "declares exactly what it composes" holds by inspection.

- 54900f3: `InspectorLive` on `everything-dev/ui/inspect` — the live half of the inspector as a presentational export (version/health payloads + composed-remote keys as props), plus composed-remote rows now fall back to the client compose payload when the serving pointer has no remote digests (local dev).
- d795a5f: The framework auth client remaps the better-auth organization endpoints the auth plugin disabled server-side, so stock client calls keep working on rc.22+ children: `authClient.organization.listMembers(...)` now routes to the permission-filtered plugin route (`GET /v1/auth/members`, member emails filtered by the org's email:read permission instead of a bare 403), and `authClient.organization.listOrganizations(...)` routes to `GET /v1/auth/organizations`. Direct-argument calls (POST bodies) are folded into the GET query. Also ships `organizationMembersQueryOptions(authClient, organizationId)` — a TanStack Query factory beside `sessionQueryOptions` — so children don't hand-roll the call. Fixes the silent member-role loss (#632) that turned owner-gated child UIs into "Community not found" from rc.22 through rc.24.
- 8e77f26: `bos plugin add <key>` now resolves from the resolved extends chain (ADR 0058 §1, composition policy per ADR 0057): with no `--source`, the key resolves outward — child config first, then each ancestor, nearest declaring runtime wins — and writes the parent's entry as a targeted `bos://<declaring-runtime>#plugins.<key>` extends ref (the same shape the `bos upgrade` composition migration writes), carrying the declaring entry's child-relevant fields (variables/secrets/contract/content/routes) while deploy pipeline state stays re-targeted and `development` remains the child's own override. Explicit `--source` still wins for third-party plugins. `bos plugin remove <key>` writes the explicit app-level `auth: null` omit for the app-level plugin (auth) and deletes the declaration for `plugins.<key>` keys — an explicitly emptied map stays `plugins: {}` so "declares exactly what it composes" remains honest. Both commands regenerate types (failing loud before claiming success if generation cannot run), are idempotent (`already-composed` / `not-composed`, exit 0), and print a machine-parsable composition delta line — `plugin.added key=<key> scope=<app|plugins> mounts=<routes|none> secrets=<names|none> ref=<ref|none> skill=<intent-skill>` — also available as a structured `delta` on the command result; secret names only, never values. The remove-path stale "inherited from the parent runtime" refusal is gone: removal is expressible everywhere (declared maps are complete post-#1020, and `auth: null` is the authorable app-level omit).
- 53711b8: Retire the plugin-path navigation ceremony (#346): `pluginPath`, `pluginHref`, and `pluginSearch` are deleted from `everything-dev/ui/auth` (and the `@/app` re-exports). `bos types gen` now widens the core ui's route-tree types with the composed plugin paths (from the runtime map, `route-tree-composed.ts`), so `<Link to="/settings">` — including typed `search` and path `params` — type-checks natively, exactly like any core route; dynamic paths use TanStack's `to="/orgs/invites/$id" params={{ id }}` shape. **Children that use the helpers must migrate their call sites to literal `to` paths (and run `bos upgrade` so `bos types gen` emits the widened tree).** The widened union is valid only while the owning plugin ui is composed in — core-only fallbacks keep their documented 404 behavior — and its faithfulness rests on the model-checked composition contract (ADR 0066). Plugin search-param schemas are not in manifests yet (#345's recorded limit), so fabricated route nodes carry a loose record search schema. The auth capability recipes scaffold native `to="/login"` links.
- 4c8c1b8: The plugin composition policy is enforced (ADR 0057, #1020 + #1022): a runtime's `plugins` map is its composition — entries compose only when declared, and `extends` never contributes plugin entries across the map. A child that declares no map composes zero declared plugins; declaring any map replaces the whole set (child entries verbatim, no parent fill); `null` omits inside a declared map; app-level composition (`app.auth`) still flows through ordinary app-section inheritance with `auth: null` as the omit escape. Chain order never resurrects an omission — tested at merge level and through live resolution across the full grandparent→parent→child matrix.

  `bos upgrade` migrates one time: children whose authored config declares no `plugins` map get their pre-policy inherited entries written into `bos.app.ts` (deployed entries as targeted `bos://…#plugins.<key>` refs to the declaring runtime, pipeline state stripped, child-authored fields kept), with a printed notice naming ADR 0057 and the delete-to-slim escape hatch — today's compositions survive the cutover byte-for-byte. `bos upgrade --check` surfaces the pending migration without running it. Re-runs are no-ops; the migration only fires when the authored config lacks an explicit map and the chain would change composition.

- fe824b2: Forced-remote sources resolve production URLs from the published config

  `bos dev --ui remote`, `--api remote`, `--host remote`, and `--remote-plugins` now read absent production URLs from the runtime's own published config (`bos://<account>/<domain>`) before giving up — the same pipeline state a pinned child inherits frozen through its release composition, read live from the pointer the authored config itself declares. Authored fields still win; unforced boots never touch the registry.

  Two behavior changes fall out of the same seam:

  - A forced-remote source with no production URL anywhere (authored or published) now fails loud at resolution with the consulted ref named, instead of silently dropping the plugin or building an empty-URL remote that dies later in artifact generation with a relative-URL `TypeError`.
  - The nightly backcompat plane consumes the root runtime's published UI, API, and template bundles from source — the mode works again (it has been red since it shipped) and the registry sentinel runs from source via the development condition instead of failing on a never-built dist.

- 12afb31: Discovery index family (plan 089, ADR 0066): the publish train writes a tiny `index/<account>/<gateway>.json` record — `{account, gateway, network, publishedAt, configDigest}` — in the same atomic batch as the config key, and the registry plugin's directory lists `index/` first, resolving apps by ref (config fetched only when the resolver needs it), falling back to the legacy `apps/` namespace scan when the index yields zero entries (the pre-plan-089 namespace marker). Resolution fan-out is capped at 8 concurrent. New `discovery` key kind in the typed key model; the two-segment and `apps/` wire forms are unchanged.
- e37e783: The registry primitive's `list` gains an explicit `network` option for ref-less listings, and discovery drops the runtime ref it used to pass — the ref made the FastKV list URL two-segment, which FastKV treats as a signer filter, so the public directory was blind to every app it did not publish itself. Discovery now lists the namespace-wide one-segment form on the configured namespace's network; the two-segment form stays available (and pinned by tests) for explicit signer-filtered listing.
- bf113d8: Registry-layer consolidation (plan 090, ADR 0040's one-parser/one-derivation rule restored): `parseBosRef` now delegates to `parseRuntimeRef` — `bos://` refs strip fragments, percent-decode segments, and cut gateways at the first path segment everywhere (previously the walkers' parser kept the raw remainder). The pointer plane derives through `keyPathOf` (byte-identical wire keys; the stale pre-cutover header is gone) with a `versionsPrefixOf` helper replacing the hand-built versions list prefix. New `appMetadata` key kind — the registry plugin's directory metadata now lives at `apps/<a>/<g>/meta.json`, written there and read exactly, falling back to the legacy untyped `…/manifest` key whose prefix collided with the release thin tag. The npm-packaging `manifest-normalizer` module moved from `services/registry/` to `services/release/`; the registry plugin drops its vestigial drizzle devDependency and virtual-module declaration.
- 0046def: Retire the `db-topology` patch step from `bos upgrade --from v1` (#1066): the api db-layer template has emitted `namespace: false` (public-schema topology) since the template fix landed, so the regex-patch that re-spliced the api onto public after every upgrade is obsolete — it stays deleted, along with the `biome-ignore noTemplateCurlyInString` hack its source-splicing required and the stale `pnpm db-topology` pointer (no such script exists). The `checkDbTopology` audit check remains as the verify: trees still carrying the v1-era `plugin_api` layer get a warn finding with the real remediation (replace the layer with the current scaffold form). The `upgrade.maintain` contract enum drops `db-topology` — children pin the framework version they ship with, so no cross-version caller exists.
- 5a0c15a: The generated runtime map now carries lineage and deployment provenance for the RuntimeControl: `ui/src/lib/runtime-map.gen.ts` emits `RUNTIME_EXTENDS` (the extends chain minus this runtime's own config — null for a root runtime; absolute config paths never enter the public surface) and `RUNTIME_LOCKFILE` (the committed lockfile's pointer digest, locked release, and serving drift, typed as `RuntimeLockfileProvenance`). All emitted collections (sources, backends, routes, mounts, content sources, shadowed, unresolved) are now typed against their composition contract instead of the local `as const` values, so consumers compile against remote-capable shapes even in a local-only workspace. RuntimeControl reads the runtime map: page owner (core when unclaimed — it never guesses), composed sources with kind/availability/digests/route counts, backends with composed plugin versions and contract hashes, content sources, shadowed claims, unresolved sources called out loudly, release + serving digest, repository and remote-manifest links. Plan 073 §3 item for #1136.
- d26cf62: Runtime map records plugin origin — the placement taxonomy becomes inspectable (ADR 0057)

  Plugin records in the runtime map (`sources` and `backends` in `.bos/generated/runtime-map.json` and the typed `ui/src/lib/runtime-map.gen.ts`) carry `origin`: `"app"` for entries beside `host`/`ui`/`api` (the app-level `auth` slot — flows to children through ordinary app-section inheritance, exactly as `app.ui`/`app.api` do) and `"declared"` for entries in the `plugins` map (the declaring runtime's composition). Host, api, and the core ui are not plugins and carry no origin. The descriptor schema (`AppDescriptorSchema.auth`/`plugins` and the mirrored `BosConfigSchema` shapes) now states the placement rule — per ADR 0057 rule 1, placement is the taxonomy, no marker flag. This is the inspection surface; the merge enforcement (`extends` never contributing plugin entries across the map) ships alongside it — plugins maps never inherit across extends, with the `bos upgrade` migration preserving existing children's compositions (ADR 0057). Docs: the runtime-map guide gains an origin lookup, and the `extends-config` skill documents the placement taxonomy.

- 224af79: New `everything-dev/ui/theme.css` subpath: the one `@theme inline` name-to-variable mapping the ui workspaces consume. The core sheet and the plugin sheets (auth, ai, docs) replace their hand-copied 74-line mapping blocks with a single import, so the mapping can no longer drift from the utilities it serves and inherits into new sheets with one line. Emitted CSS is byte-identical except one intended inheritance effect: `ease-out`/`ease-in-out` utilities in plugin sheets now resolve to the platform's easing curve (from the core theme) instead of Tailwind's default — three component sites affected (auth checkbox, docs nav-tree and docs-reader carets, ai chat). Plan 073 §5 item for #1136.
- 7ea4a13: feat(dev): supervisor-owned SSR intent — always-emit node env for ui-local dev, ambient BOS_SSR retires (plan 078 phase 2). Dev sessions with local ui build the SSR container by default (`--no-ssr` opts out to web-only); the serving gate reads supervisor-set intent, so ambient shell BOS_SSR no longer flips dev rendering. Deploy builds unchanged.
- 833afb3: Staleness doctor (plan 013 + #350): `checkEnvironmentStaleness` probes the workspace for the stale-state classes that keep biting — nested `node_modules` singleton shadowing (catalog-driven, symlink-aware) and stale framework dists fail `bos dev` preflight with remediation text; the stale `bos` binary, a drifted effect-tsgo patch (fix: `pnpm run prepare`), and a live sibling session sharing the tree (concurrent `bos types gen` race — now also a non-blocking prelude warning on `bos typecheck`) warn only. `bos status` gains a non-blocking staleness section.
- f3dfa4f: Subpath standardization (rc-stage, no aliases — same posture as the ADR 0040 wire cutover): every export path is now `domain/thing`, mirroring the `ui/*` and `hosting/*` families that already followed the rule. Renames — `dev-adopt` → `dev/adopt`, `dev-log-pipeline` → `dev/logs`, `integrity` → `deploy/integrity`, `version-manifest-resolve` → `deploy/version-manifest`, `dag` → `registry/dag`, `resolution` → `resolution/session`, `resolver` → `resolution/resolver` — hard removal, importers update at the upgrade (`bos upgrade` rewrites the one child-authored path, `everything-dev/integrity`, via the import-rewrite table). The dead `everything-dev/lockfile` subpath is removed outright: it never found an importer; the schema stays in-package (ADR 0042 amended). Nothing moves on disk — only export keys, the tsdown entry list loses the lockfile chunk, and the ADR prose naming the old paths is corrected (0002, 0003, 0027, 0040, 0042).
- ad14edb: The `@/ui` facade renders real markup server-side and the expose slims to shadcn primitives (issue #1260). SSR: the host compose threads a session-bound expose resolver through `constructTree` into the generated routeConfig loaders, which register it into the caller's bundled `everything-dev/ui/remote` before route modules evaluate — so facade components resolve through the SAME container generation the tree was minted from (integrity-verified, generation-keyed caches), and the client hydrates the same components once the browser expose lands, with React selective hydration keeping server HTML visible until then. The `render-null-on-server` gate in `remoteComponent` is gone; the `null` fallback only shows without server HTML. Generated routeConfig loaders take the optional resolver argument and register it; client construction omits it. The core ui's node container now ships the `./components` expose. The expose ships shadcn primitives only (`ui/src/components/expose.ts` — everything under `ui/`); app-flavored components (ConfirmDialog, Markdown, stepper, info rows, error surface, …) stay source-owned in the core barrel and never ride the expose, and the scaffold prune protects the expose file so child providers keep the capability surface. SSR documents preload the expose's static dependency chunks (resolved from the core's mf-manifest, best-effort) instead of discovering them after remoteEntry → manifest → hydrate. The published manifest carries the expose surface (`components: [{ expose, exports }]`) for agent-facing discovery, and `remoteComponent` is documented provider-indirection: any composed source's exposes resolve server-side, not just the core's.

### Patch Changes

- 39abf80: upgrade-audit codemods begin migrating from regex/string surgery to structural matching (`@ast-grep/napi`): `port-route-guards` and `migrate-route-mounts` first — guard statements and `createFileRoute` path arguments are located as AST nodes and spliced by exact node spans, so formatting variations the literal replace missed now transform; behavior preserved for the shapes the regexes already matched, with the same fallback notes for unrecognized input. `retire-zephyr` joins: the `if (shouldDeploy) { … withZephyr … }` excision and the `shouldDeploy ? withZephyr(…) : base` default-export unwrap are now matched as AST nodes and spliced through the shared `span-edit` helper, while the import/declaration removals keep their usage re-scan guards. The migration finishes with the oxc-parser jobs: `prune.ts`'s import/barrel parsing and `migrate-ui-seam.ts`'s `createQueryClient` extraction are now AST-driven — dynamic imports keep their targets alive and type-only barrel re-export lines are never excised, exactly as the regexes behaved, while `extractCreateQueryClient` additionally lifts the arrow-declarator form the old regex missed.
- 388c507: The browser auth-client mint honors the first caller's context again (#1144): `authClientFromContext` on the browser seeds the singleton with the page's runtime config and CSP nonce (falling back to the page nonce) instead of minting bare from `window.__RUNTIME_CONFIG__` — under a nonce-based CSP the wallet connector's injected frame keeps its nonce, and an embed/test config override feeds the right `hostUrl`/SIWN recipient instead of throwing (config absent) or silently targeting the outer host's auth (config present-but-different). First caller wins; bare `authClient()` callers share the seeded singleton.
- 85285bc: The auth client is derived from context, never constructed ad hoc: a new `authClientFromContext` export in `everything-dev/ui/auth` is the single derivation every router mint site uses (client bootstrap, SSR router, route-head, hydration stream) — it reuses the client already on the context and constructs from runtime config only when the context carries none. The duplicated `?? createAuthClient(...)` fallbacks are gone; `@/app` re-exports the helper. Skills (`ui-integration`, `api-and-auth` — including a duplicated "Auth on the Client" block, `plugin-client`, better-near-auth `client`/`tanstack`) now teach the canonical path; standalone apps keep their direct-construction guidance. No behavior change: the minted clients are byte-identical in each plane.
- c097fb2: ui: `authClientFromContext` returns `undefined` instead of throwing when the runtime config carries no auth variables — the graceful degradation a runtime that omits the auth plugin needs (ADR 0057's `auth: null` omit). Router creation (client, server, hydrate) built the auth client unconditionally, so a ui-only child crashed on first render — `Missing auth runtime configuration` on the server, the same throw in the hydrate path on the client. No composed child ever hit it: every existing child inherited auth at app level. Found by the ejlbraem.com consumer receipt (#1026) — the first ui-only render.
- 045385b: Boot-metrics emitter: every dev and start session now writes `.bos/boot-metrics.json` at session-ready — mode, startedAt, ssr, totalToReadyMs, the bootstrap and spawn phase timings, and per-service spawn/ready timings — the machine-readable boot record the Go timing harness consumes, and `bos clean` removes it as regenerable state.
- 77793bc: The pid registry (pids.json) serializes its read-modify-write mutations on an exclusive kernel flock: concurrent `bos dev` sessions no longer drop each other's registry entries (a lost entry is an orphaned process tree no tool can find or kill), and the shared temporary write path can no longer interleave between writers. The registry lock waits ~250ms under contention and then degrades to an unlocked write with a warning, so a stuck lock never wedges `bos`.
- 0afbe42: feat(build-train): the content-hash staleness oracle judges all prerequisite builds (#1176)

  Non-deploy `bos build` trains and dev boot's `ensureFreshDeps` stop judging prerequisites by mtime — the mtime oracle's blind spot (content changed under fresh mtimes, e.g. fresh checkouts) is judged correctly now, and all three verbs (dev, build, deploy) share one verdict per workspace state. The mtime oracle remains the fallback where no workspace root resolves. Recorded in the ADR 0022 addendum; implementation of its decision (1).

- f83dd1f: feat(platform): per-dep compat windows on release manifests (plan 079 phase 2) (#586)

  `sharedDeps.<name>.compat` lets a release express what it tolerates per dependency — `checkPlatformCompat` enforces the window where present and falls back to the global floor otherwise; strict singletons and the federation pluginVersion gate are untouched. Range pins are now floor-aware in production: resolution skips candidates whose own compat floor exceeds the child's framework version.

- ef8325b: Fix #1259: a `bos dev` session double-opened the auth PGlite data dir — the zero-config seed (#1076) handed the auth workspace's absolute dir to every spawned unit and the host alike, so the auth dev child and the host's in-process auth slot both opened it and the kernel flock refused the second, stranding the session with auth permanently unavailable. The auth dev child now runs its runtime against a throwaway in-memory database while the host's in-process load is the session's sole opener of the real dir (ADR 0051: the child is the artifact server), and a new preflight opener check fails `bos dev` loud when any composition would put two live openers on one file-backed pglite dir — opener labels instead of a runtime driver error (ADR 0044 amendment). The ui build's rspack resolve now maps node-style `.js` specifiers onto TS sources (`extensionAlias`) in both the web and the SSR environments, mirroring the plugin backend build — with SSR intent the container resolved `better-near-auth` to its TS source and then failed on `Cannot find module './store.js'`, degrading boot SSR composition to a 503 on every route.
- c1eea9e: Dev shell slots (plan 069 phase 1): `startPluginDevServer` gains `shell?: boolean` — static dist + `/health` delivery with no plugin runtime, DB, or initialize. Opt-in per dev session via `BOS_DEV_SHELL` (`1`/`*`/comma-separated slot keys); unset keeps today's behavior byte-identical.
- 4f71bbb: fix(deploy): a first-release smoke rollback no longer leaves the platform pointer pointing at a release whose deploy failed. When no snapshot precedes the failed release, the rollback republishes it stamped `rolledBackFrom` (defeating the identical-config skip) and deletes `manifest.json` in the same atomic write via the FastKV null tombstone; the deploy audit entry records `firstReleaseRollback`. `bos rollback`/`bos promote` stay restore-only.
- db85d7c: Forced-remote slots (`bos dev --ui remote --api remote --remote-plugins <id>`) adopt the published record's version-manifest pin, not just its production URL. The slot resolved its URL from the published pointer but kept no digest, so the derivation skipped it and the consumer loaded the retired fixed-name `remoteEntry.js` — which 404s on the CDN — and hung the boot for its full 120-second readiness budget before failing permanently. The backcompat consumer shape (`source host/auth + published UI/API/plugin chain`) now resolves immutable hashed entries with SRI integrity, the same treatment a pinned child gets.
- 9799571: Merge-review residue sweep (#1114 — #1099 #1100 #1101 #1106 #1108 #1109):

  - **Static slots tell the truth (every-plugin):** `startDirectModuleHost` gains `static?: boolean`; a static slot's `/` reports `status: "static"` instead of a permanent `"loading"`, and its RPC/API paths answer 501 with an explanation instead of an eternal 503 "Plugin still loading...". A static slot is a local backend dev slot serving the built dist + health only — no plugin runtime, DB, or initialize; the host executes the backend in-process. The concept renames plan 069's "shell slot" (env `BOS_DEV_SHELL` → `BOS_DEV_STATIC`): "shell" already means the CSR shell, the api shell, and the CLI shell; "static" is what the slot does. GLOSSARY gains the entry.
  - **`BOS_DEV_STATIC` gate trims to one all-value (everything-dev):** `*` opts every local backend slot in; `1`/`true` are no longer synonyms (a child serve process keeps the internal `BOS_DEV_STATIC=1` handshake). The gate parses once per descriptor-map build and the `plugin:` key strip is one helper.
  - **Dev-generation digest is consumed, not just written (every-plugin):** `waitForRemoteEntryReady` returns the ready generation's digest; after a load the marker is re-read and drift (the load raced a rebuild) warns. A transient marker failure (network, 5xx) retries the marker instead of permanently degrading to entry polling — only a 404 or a non-marker body means "no marker here". The marker's field is `digest` (the generation digest — hash over one build's emitted assets), retiring the pre-cutover "fingerprint" wording before it could spread.
  - **The digest vocabulary cutover reaches the last live surfaces (everything-dev, host):** the dev-adopt plane renames `BackendDistFingerprint` → `BackendDistSample`, `fingerprintContentOf` → `distDigestOf`, `createBackendFingerprintSampler` → `createBackendDistSampler` (observation/served fields carry the sample); ui-compose's `variantFingerprint` becomes `variantCacheKey` — the name the digest module's species table already records; the agent skill doc reads "deployment digest". Every remaining mention of the retired word is history: ADRs, released changesets, the cutover record in `everything-dev/digest`, and biometric passkey copy.
  - **The ast-grep codemod seam hardens (everything-dev):** `applySpanEdits` fails loud on overlapping spans instead of silently corrupting; the withZephyr matchers and the span-start comparator share one module; the retire-zephyr ternary docstring describes what actually matches.
  - **`@ast-grep/napi` moves to the workspace catalog** (was direct-pinned in everything-dev).
  - **One Standard Schema bridge (every-plugin, ADR 0060 decision 2):** the new `every-plugin/schema` export owns `orpcSchema(...)`; the per-plugin copies in registry and proposals are deleted. Tests pin the ast-grep UTF-16 offset contract, backtick route-path rehoming, and the shell-slot responses.

- 84dbc56: Bump the Module Federation catalog pins: runtime/enhanced family 2.9.2 → 2.9.4, `@module-federation/node` 2.7.52 → 2.7.54. Notable since 2.9.2: webpack 5.112 peer support, and rejected remote-entry promises are auto-evicted from `globalLoading` (#5006 — that fix actually landed in the 2.9.1 line already). Host↔plugin shared-version agreement is unchanged; `bos mf check` remains the compatibility gate.
- c2a9506: Bump the Module Federation catalog pins: runtime/enhanced family 2.9.4 → 2.9.5, `@module-federation/node` 2.7.54 → 2.7.55. Notable since 2.9.4: layered remotes initialize with their declared share scopes (#5279), same-version shared modules are preserved across scopes (#5079), webpack/rspack layer support aligned (#5039), manifest stats collect from the compilation graph (#5080), and shared provider negotiation gains a concurrency test (#5312). Host↔plugin shared-version agreement is unchanged; `bos mf check` remains the compatibility gate.
- 7fd8b7e: Harden the organization endpoint remap plugin (`orgEndpointRemapPlugin`): a remapped POST whose body cannot be parsed into an args object (invalid JSON, non-object, `null`) now fails loud with a clear error instead of silently forwarding a body-less POST to a GET-only route; folding into the query accepts only `string | number | boolean` arguments — anything else errors instead of being mangled by `String()` (`[object Object]`, `1,2`); and a relative URL (client minted without a `hostUrl`) is skipped instead of crashing on `new URL()`. `organizationMembersQueryKey` is reshaped to the standard `["organization-members"]` tuple form, and the `api-and-auth` skill mentions `organizationMembersQueryOptions`.
- 728ef21: Give each app's core UI a per-app container name when it is pulled into another host (#1036). A plugin entry that extends an app attaches that app's core UI; resolution now derives its container name from the pulling entry's key (sanitized, never a provider-reported name that can repeat across providers), and the composition keys the pulled UI under that same per-app key instead of dropping it or colliding with the consumer's own `ui` container. The snapshot watch verifies a pulled UI against the extended app's `app.ui` pin, so an upstream republish is noticed without a restart.
- b180fc8: PGlite data dirs now take a cross-process lockfile: a second process opening a held dir fails loud — with the holder's pid, host and acquisition time — instead of corrupting it (the corruption path upstream pglite leaves open, electric-sql/pglite#1106). Stale locks left by dead processes are stolen automatically on take.
- 5020d71: `bos db studio`/`db` drizzle-kit sessions no longer bypass the PGlite cross-process lock: `pglite:` bindings run the drizzle-kit child under the same data-dir lockfile the runtime driver takes (issue #1112), so a session against a dir a live dev stack holds open fails loud with the holder's identity instead of corrupting committed data. Lock holder records gain a boot id — a holder from a previous OS boot reads as dead even when a recycled pid looks live — and the seed phase's comments/wording now describe the shipped lock instead of the old no-lock reality. The lockfile test suite gains the real two-process repro (a child process attempting an actual open against a parent-held dir is refused). Upstream NodeFS data-dir locking (electric-sql/pglite#892) is tracked for adoption when it ships.
- 28cc92f: feat(platform): caret- and tilde-tolerant platform pins (manifest resolution v2, phase 1) (#586)

  `release:` accepts exact, `^`, and `~` pins. Range pins resolve deterministically to the highest published release in the window that clears the release's own compat floor — exact pins keep today's byte-identical slot-first path; an empty window fails loud listing the candidates seen; the offline cache never satisfies a range miss. Strict singletons, SharedIdentity, and the mf check gate are untouched. Phase 1 of plan 079; per-dep compat windows and drift-alarm semantics follow.

- d2979d1: feat(upgrade): drift-alarm semantics for range pins (plan 079 phase 3) (#586)

  `bos upgrade --check` reports a range pin as behind when a newer published release satisfies the window and clears the compat floors, naming the upgrade target; latest-in-window is clean. Exact pins unchanged. Records: ADR 0034 amendment (the no-ranges invariant is superseded — grammar, precedence, and what this does and does not flex) and the publishing-chapter guidance for children tracking release lines.

- db85d7c: The pid registry's writer flock degrades to an unlocked write with a warning on platforms where `fs-native-extensions` cannot load (the npm tarball ships no linux-x64-musl prebuild — alpine containers and musl distros crashed every `bos dev`/`bos start` boot at the first registry write with `ADDON_NOT_FOUND`). Platforms where the addon loads (macOS, glibc Linux) keep the kernel flock unchanged.
- 2a5248b: Child workflow wrappers are stamped with the release-pinned ref (`v<version>`) at init and rewritten by upgrade; `@main` references no longer ship in generated children.

  `bos init` now runs the same release-pin rewrite the template sync builds into its content over the copied `.github/workflows/*.yml` (ADR 0034 pt 4, ticket #1069), deriving the pin from the release tarball's resolved tag (or sha). A `--source` scaffold resolves no pin and keeps `@main` with a loud warning; `bos upgrade` re-points the refs in the same step that moves the authored release, so they never drift apart.

  `bos upgrade --check` now asserts the stamped refs locally against the authored release pin (no release tarball pull): drift (`@main`, an older tag, a hand edit) flags the dry-run report's notes and `workflowRefDrift` field and exits nonzero; a `--source` scaffold without a resolved pin stays a documented non-drift posture, and the fix remains the upgrade re-stamp.

- 76e46d9: feat(build-train): opt-in remote content-addressed build cache (#484)

  When `BOS_BUILD_CACHE_REMOTE=1` (+ the deploy storage credentials), the train publishes each member's dist keyed by its input hash after a build and restores it on a cold local cache — restoring only ever marks a member fresh after the recorded per-file hashes verify. Upload or restore failures are non-fatal; the default (env unset) stays local-only.

- e4c2362: Repository moved to everything-project/everything-dev: the publishable packages' repository/bugs/homepage metadata, the scaffolded child surface (issue links, AGENTS copy, consumer workflow `uses:` refs), and the platform image namespace default now point at the new location.
- b541c18: runtime-map: the generated `RuntimeBackendEntry` interface now declares `pluginManifestUrl` and `integrity`, which the generator already wrote into remote backend entries. The emission skew red every spawned child's typecheck — `tsc` rejected the child's own `runtime-map.gen.ts` object literals as unknown properties the moment it composed any remote backend (host/api from the extends chain), so every `--overrides ui` child failed `pnpm run typecheck` on first run. Found by the ejlbraem.com consumer receipt (#1026).
- dc270b7: Session reads get one shared source in the framework: `useSession()` (the `["session"]` query via `sessionQueryOptions`) and `useSessionPending()` (its pending state) are exported from `everything-dev/ui/auth` and re-exported through `@/app`, and the core UI surfaces (`_public` layout, dashboard, `use-identity`) stop hand-rolling `useQuery(sessionQueryOptions(...))` and their own pending derivations. TanStack dedupes the shared key, so every component read participates in the same fetch; consumers of both session systems read the same `SessionData`. The plugin-UI surfaces migrate to the helpers in a follow-up; the cross-system dedupe (better-auth's session atom vs the query cache) and the server-side `session.cookieCache` flip stay open on #1037 — both change freshness semantics that need a deliberate call.
- 4e70607: `bos deploy --smoke` no longer destroys its own publish on hosts without a docker daemon: the deploy plan probes docker for every runtime tier, and when the daemon is absent the smoke step is planned as a loud skip ("docker is not available — boot gate not run") instead of a boot attempt that fails and rolls the just-published config back. The new `--require-smoke` flag lets CI demand the gate actually ran — it fails the deploy before publish (nothing published, nothing to roll back) when the smoke cannot run on the host.
- 78ad3ff: intent validate typechecks everything-dev skill snippets — a top-level `types` entry exposes the package surface, and the skills' snippets were brought up to the current plugin API (Layer-returning `initialize`, no `shutdown`, Tag-based service access) with excerpt-only blocks excluded from checking
- b7d078f: Expose `scrollToTopSelectors` on the app-owned router factory options so apps can declare extra scroll-reset targets (e.g. a dashboard shell's internal scroller) while scroll restoration stays enabled.
- 9601bbb: feat(dev): SSR on by default for ui-local dev sessions (plan 078 phase 3) (#472)

  Dev sessions with local ui render through SSR without a flag; remote ui sessions keep the CSR shell with a startup notice (production does the same for unpinned remotes). `--no-ssr` opts a local session out to web-only build + CSR shell; `--ssr` is a compat no-op. Measured per-keystroke cost of the always-node-env build: +0.59s median (tolerance <1s). Serving gate reads supervisor-owned intent; ambient `BOS_SSR` is inert (phase 2).

- 531c50d: feat(ssr): tenant SSR collapses to pin presence + policy; the loader never loads an unverified SSR entry (plan 078 phases 4-5)

  `allowSsr` is pure policy — capability travels with the artifact (a verified SSR pin in the effective config). `loadRouterModule` refuses a source whose SSR entry lacks an integrity digest instead of silently skipping verification. Records: new ADR for the SSR pin design; book updated.

- f881e24: Contract layer accepts any Standard Schema v1 (ADR 0060, accepted by maintainer decision 2026-11-30): `createAuthMiddleware`'s `orgMetaSchema` takes any `StandardSchemaV1` — existing Zod contracts stay unchanged and inference is identical for Zod inputs — and the plugin dev server's OpenAPI spec registers the Effect Schema JSON-Schema converter so raw Effect Schema contracts no longer degrade to empty schemas. Forward contracts author against Standard Schema v1 directly (simplest form); the pilot migrates one proposals route input, and per-plugin migration continues per ADR 0050.
- db85d7c: `bos start --config-path` derives `BOS_ACCOUNT`/`BOS_GATEWAY` from the mounted config when the operator env carries none — the same identity the identity-driven boot gets from its env. Namespace-scoped surfaces (the auth middleware's own-namespace guard, node binding creation into the runtime's own zone, verify, upgrade) read those variables; a config-mounted boot without them refused its own zone's writes with 403 and refused namespace-scoped actions outright.
- 1a0d569: The PGlite cross-process data-dir lock is now a kernel flock (via fd-lock) instead of the hand-rolled create/pid-check/rename-steal protocol: a second opener still fails loud with the holder's identity, a dead holder's lock is released by the OS so the dir is immediately re-takable, and the steal window that could double-hold a dir (found by the formal model, issue #1180) is gone. The lock file is now a permanent rendezvous inode and is no longer removed on release. Holder records remain for the refusal message only.
- bd4508d: feat(build-train): per-member input manifests replace whole-tree hashing (#480)

  The content-hash staleness oracle now hashes only declared inputs — tsconfig-resolved sources, package.json, and the build configs the member consumes — instead of the entire workspace tree. Docs/test/changelog edits no longer force prerequisite rebuilds; generated `src/**/*.d.ts` strays stop invalidating; ambiguity resolves toward building. One-time cache miss on first run after upgrade (the selfHash scheme changed).

- a659c51: Consolidate the upgrade train's eleven per-phase error classes into one parameterized `UpgradePhaseFailure` (`phase` is data; the `UpgradePhaseError` union and `isUpgradePhaseError` keep working). Deadline legs now abort their `AbortSignal` at the deadline — the install and approve legs terminate their execa child instead of leaving a hung `pnpm` running with live stdio pipes after `UpgradeDeadlineError` fires (issue #1113) — and the deadline message is now honest per phase: cancelled legs say the child was terminated, abandoned legs (reads / the blocking realign publish) say nothing was left half-applied. The upgrade handler's inline `"Unknown error"` fallback is unified with the shared `renderCause`.
- 50c79bb: The upgrade train's orchestration is Effect-native: each phase (resolve → packages → report → preflight → apply → install → migrate → sync → realign) is an `Effect.gen` pipeline failing through a typed `UpgradePhaseError` union that carries its phase, replacing the single `Effect.tryPromise` body. The network legs (registry resolve, parent-plugin listing, pnpm install/approve, owned-slot realign) run under fiber deadlines, so a hung leg now fails with a remediation message instead of hanging the train forever. Handler behavior, result shapes, phase timings, and every CLI message are unchanged.
- 368f909: `bos upgrade --from v1` stops destroying three kinds of authored config: api `variables` now survive the descriptor translation (the `BosConfig` surface carried the field for plugins but not for `app.api`, so a v1 config's api variables vanished), the `port-route-guards` maintenance step skips and flags custom `_authenticated`/`_admin` bodies instead of rewriting them whole (the inline-resolution pattern still rewrites), and the local router-client shim is opt-in behind `--ui-seam-shim` with a loud note when skipped — moving off the shim stays manual by design, so scaffolding it for every migrated app no longer forks the seam silently. The v1-upgrade integration suite covers all three (#1040).
- 0e00227: The soft-refresh poller marks its `/.well-known/version` requests with `x-everything-version-watch: 1`, so deploy diagnostics and regression tests can distinguish them from the admin version card and host inspector reads.
- 00a57a7: Dev session: unit children are recorded in the pid registry as they start, not once at boot — dev-adopt swaps and crash-restart replacements were invisible to startup adoption and `bos kill`, so a session killed after a swap left its replacement child and watchers alive holding ports, untracked. Closing the terminal (SIGHUP) now tears the stack down gracefully instead of bypassing finalizers.
- Updated dependencies [cce855a]
- Updated dependencies [aa01654]
- Updated dependencies [b0df9f3]
- Updated dependencies [351196f]
- Updated dependencies [ef8325b]
- Updated dependencies [0e61de9]
- Updated dependencies [5c8191e]
- Updated dependencies [c1eea9e]
- Updated dependencies [af5d043]
- Updated dependencies [48b1883]
- Updated dependencies [9799571]
- Updated dependencies [84dbc56]
- Updated dependencies [c2a9506]
- Updated dependencies [aa14f75]
- Updated dependencies [7fd8b7e]
- Updated dependencies [e4c2362]
- Updated dependencies [7ea4a13]
- Updated dependencies [61d3db1]
- Updated dependencies [f881e24]
- Updated dependencies [ad14edb]
  - every-plugin@3.0.0-rc.20
  - better-near-auth@2.0.0-rc.10

## 2.0.0-rc.47

### Major Changes

- 59c35f0: Retire the JSON authored-config form — `bos.app.ts` is the only local config entry. Both read funnels (`readConfigInput`, `loadNodeConfig`) fail loud with the upgrade pointer when they meet a `bos.config.json`; the on-chain FastKV payload key and the resolved-config cache keep their JSON shape (protocol, not authored form). `bos upgrade` now converts committed `bos.config.json` trees to descriptors as its first migration phase — lossless where the descriptor can express the config (plugins pipeline fields rewrite to targeted extends refs), with the original preserved under `.bos/sync-backup/`; fields the descriptor cannot express (authored `gateway`, remote-only plugins without an extends target, auth-attachment `ui.production`) abort the conversion loudly with the manual path, and the tree is never left half-converted. The upgrade pre-flight (`readExtendedRootSource`, `loadParentPluginOptions`) reads legacy trees directly — upgrade is the converter. Children must run `bos upgrade` before any other command; scaffold-time transient JSON (`bos init`) is unchanged.
- 1751cc9: Retire the `plugin.dev.ts` dev-overlay name — every unit's dev overlay is `bos.dev.ts`, matching the root form. The plugin dev server and the core-ui workspace detection fail loud when only the legacy `plugin.dev.ts` exists, and `bos upgrade` renames it automatically (original preserved under `.bos/sync-backup/`; canonical wins when both exist). The scaffold template, framework-owned inventory, child-owned-block splice, tsconfig includes, and test setups all ship the new name. Children on the legacy name must run `bos upgrade` (or rename by hand) before the next `bos dev`.

### Minor Changes

- 77fa796: Born-healthy init contract: the scaffold matrix drives the real `InitFlowService` hermetically (`parentConfig` seam skips the FastKV fetch for `--source`-style runs) and enforces install → types → typecheck → build → boot gates per starter level and composition. First run caught and fixes four consumer-facing defects: `generateDatabaseMigrations` resolved `--dir <ws>` from inside the workspace (every api-bearing `bos init` failed at the migrations leg); the ui pruner kept only the first barrel importer's names (later routes lost `Badge`/`InfoRow`/`SectionHeader` and advanced children failed typecheck); the slim api template never exported `ContractType` (generated ui types didn't compile); `drizzle-orm` was undeclared in the framework package, killing `bos` for ui-only children. Starter exclusions now also strip the parent-coupled `deploys` and `things` routes, and stale product-route exclusion globs (explore/stake/nodes/admin-surfaces) are pruned with a coherence test pinning list ↔ tree.
- 23d9b90: Dead-symbol sweep across the live export entries (#734). Zero-reference symbols are deleted outright (`./types` dead type aliases + `SharedDepConfigSchema`/`RuntimeLineageSchema`, `./registry/fastkv` `getFastKvBaseUrlForNetwork`/`buildRegistryConfigUrl`, `./deploy/rollback` `RemoteDescriptor`, `./dev-adopt` `fingerprintDebugOf`, `./federation` `ensureNodeRuntimePlugin`/`loadBosConfigForMfCheck`, `./ui/metadata` `createDotIconSvg`/`createPngIcoBuffer`, `./ui/auth` `isPasskeyAutofillAvailable`). Symbols consumed only inside their own module are un-exported (~50 across `./types`, `./resolution`, `./hosting/*`, `./snapshot`, `./lockfile`, `./auth/near-signer`, `./resolver`, `./dev-log-pipeline`, `./dev-adopt`, `./federation`, `./integrity`, `./ui/*`). The `./config` barrel is trimmed to the names its consumers import (the concern modules keep everything — relative intra-package imports are unaffected). ED-test-only symbols whose tests import the defining module relatively stay exported — un-exporting is structurally impossible for flat modules without code moves; the follow-up public-surface guard snapshot pins them instead. Consumers re-verified per symbol on latest main (`5ad280cb`); the 2026-11-03 dead inventory had drifted — e.g. `parsePort`/`isLocalDevelopmentTarget` gained relative consumers in `services/resolution`, and every `./descriptor` symbol is now consumed by emitted child-repo code or the descriptor pipeline, so those stay.
- baf22e0: New `./dev-log-pipeline` subpath export: the shared log-level resolver
  (`resolveLogLevel`, `toEffectLogLevel`, `LogLevelEnv`) that the host's SSR
  seams consume — src under the `development` condition, dist otherwise.
  Pairs with the host's generation-scoped composition (ADR 0049): the
  federation debug marks (expose loads with generation ids, integrity
  verification, container waits) surface under the same CLI flags
  (`BOS_LOG_LEVEL` / `DEBUG`) with no new env vars.
- 5ad280c: New `./dev-adopt` subpath export: the backend dev-generation plane's shared
  primitives — the built-dist fingerprint (`dist/remoteEntry.js` +
  `dist/mf-manifest.json`, content-identity), the settle state machine
  (`advanceAdopt`), and the stat-memoed sampler (`createBackendFingerprintSampler`).
  Pairs with the dev plugin adopt (issue #942, ADR 0051): the host's dev serving
  plane reloads rebuilt plugin generations in-process and swaps the serving
  router (`host/src/services/dev-plugin-adopt.ts`), and the dev session replaces
  the affected plugin/api/auth child — one log line per generation move
  (`[dev] plugins/auth moved to generation N`). Editing a plugin's source now
  reaches `/api/rpc/<plugin>/*` without a restart.
- ad20bd1: Remove the root `.` export entry — `import ... from "everything-dev"` no longer resolves. The entry was an `export *` barrel over six modules (~308 symbols, most never consumed); the sole external consumer (`plugins/registry`, the `BosConfigInput` type) now imports from `everything-dev/types`. Intra-package consumers already import submodules directly. `src/index.ts` is deleted; no other subpath is affected.
- fecb9d7: An attached plugin mounting into an area the runtime does not declare is now omitted with a compose log line instead of failing the whole composition — the runtime map generator mirrors the engine (`every-plugin/ui/manifest` construct + the codegen static model), so starter levels that strip a mount (simple drops `_authenticated`) no longer break `bos types gen`, `bos dev`, or SSR for children inheriting plugins that target it. Core ui sources keep the fail-loud throw: a mount typo in the runtime's own ui is still a config error.
- 5b02501: Remove the nine dead export-map entries (`./sdk`, `./ui`, `./cli`, `./cli/init`, `./plugin`, `./bundle-cache`, `./contract.meta`, `./ui/router`, `./ui/router-defaults`) — no external consumer was found on any shipped code path (host, ui, api, plugins, templates, scaffolded child code, regression tests). `src/sdk.ts` (pure re-export facade) and the `src/ui/index.ts` barrel are deleted; the other modules stay and their intra-package consumers keep using relative imports. The `bos` bin is unaffected (`dist/cli.mjs` is still built from the `cli.ts` entry).
- 6525639: The build train's child env contract is SSR-safe (#940): `trainBuildEnv`
  strips the dev-session `BOS_SSR` flag from every train build child (a
  build-shape build that half-included the node env would emit hashed server
  entries over a live dev container) and pairs with the every-plugin
  rsbuild factory's clean-keep so the plain train preserves a running
  dev:ssr stack's SSR container. Host side, `FederationContainers` /
  `waitForLocalContainer` gain a bounded recovery budget and composeUi
  serves the last-good generation loud when a local SSR container
  transiently disappears mid-rebuild — a healthy tree never 500s while a
  concurrent build rewrites the dist.

  Also fixes a dev-boot crash from the boot-seam consolidation: the
  orchestrator's unit list is now the spawnable service-descriptor set, so
  folder-form plugin ui keys (which no service spawns) no longer crash
  `unitSpecFor` at boot.

- 01f9c9a: The upgrade migration deletes legacy state for real (issue #921): it absorbs a legacy `.bos/sync-snapshot.json` into `bos.lock.json`'s `template.sync` only after verifying the lock carries the baseline (an unparseable legacy file beside a lock without a baseline is left in place), deletes children's unowned `.changeset/` directories and scrubs their retired `changeset`/`version`/`release` scripts, and logs every deletion. `bos upgrade --dry-run` now previews the full cleanout plan (snapshot, `.changeset/`, retired scripts) before anything is written.

### Patch Changes

- df19051: Bumps the `better-auth` peer range (`better-auth`, `@better-auth/core`, `@better-auth/api-key`, `@better-auth/passkey`) from 1.7.14 to 1.7.28 — 14 upstream patch releases across sessions, API keys and passkeys. The workspace pins and the v1→v2 upgrade catalog move together.
- 094e4cf: Build-train cache v2 and staleness reporting (#481, #482, #483). `.bos/build-cache.json` moves to a versioned v2 shape (`{ version, members }`) whose entries carry per-file mtime/size stats manifests: unchanged trees reuse the recorded input hash without reading file contents, any drift (changed/new/removed file) falls back to a full rehash, and pre-v2 flat caches invalidate cleanly. `recordBuilt` now also persists a dist output record (tree hash + stats manifest + an entry-file anchor hash that is re-verified on every judgement), and `isStale` rebuilds when the dist bytes no longer match. `bos build --dry-run` reports per-member staleness verdicts (fresh/stale/forced) with stale reasons — `no-cache-entry`, `missing-dist`, `input-hash-mismatch`, `dist-hash-mismatch`, `dependency-stale:<name>` — through the new `verdicts` event on the `WorkspaceBuildRender` seam; it runs no builds and exits 0 regardless of verdicts.
- 043869f: `bos db doctor` resolves the workspace's data schema per topology — `plugin_<slug>` for plugin workspaces (the v2 namespace the runtime driver scopes pooled connections to and `runMigrations`/`detectDrift` check via their `schemaName` parameter), `public` for the api shell and auth — instead of hard-coding `table_schema = 'public'` in the missing-tables query. A v1 per-plugin database (tables in `public`, journal present) now reports `drift-safe-repair` — matching the boot failure it actually produces — instead of a false `healthy`, and a healthy consolidated database (tables in `plugin_<slug>`) is no longer misreported as drifted, which invited a destructive repair. The report carries the checked schema as `dataSchema`, rendered in `bos db doctor` output. Fixes #663.
- eb95a22: `bos db repair --mode history-reset` no longer drops the migration journal wholesale and no longer re-applies into the wrong schema. Under the legacy shared journal (`drizzle.__drizzle_migrations`, the default storage before ADR 0045) the reset is now slug-scoped: it deletes only the rows whose hashes the workspace's local migrations reference, so resetting plugin A no longer wipes the recorded history of every sibling workspace and the api shell on the same database. Under per-workspace journals (ADR 0045) the drop is scoped to the workspace's own journal table by construction. The re-apply pass now runs the runtime migration runner (`runMigrations`) under the workspace's data schema (`plugin_<slug>` for plugins, `public` for api/auth) — the same journal, schema, search_path, and drift-tolerant preflight a boot performs — replacing the drizzle-kit pass whose config has no notion of the v2 data schema and which created `public`-schema copies of plugin tables without fixing the `drift-safe-repair` boot it was run for. A journal-only reset on a healthy consolidated database usually self-heals on next boot; the `public`-targeted drizzle-kit pass only added destruction risk. Fixes #664.
- 87fc782: Deploy boot resilience: the orchestrator's remote boot fetches (host pin resolve, manifest fetch, module load) retry transient undici socket failures with a bounded schedule instead of dying on the first `fetch failed` blip (the 2026-11-20 rc.46 train lost its smoke gate to one). The post-publish smoke fails fast when the container logs a `Failed to start:` line instead of burning the full 240s probe deadline, and surfaces undici's hidden `error.cause` in poller failures. The publish gas-prepayment check reads the raw yoctoNEAR wire balance (`rpc.getAccount`) instead of near-kit's lossy human-NEAR `getBalance` string — the prepayment-lock protection (the 2026-11-04 outage guard) has been silently soft-skipping since the near-kit migration, and now actually verifies the account can afford the gas lock again; a non-integer RPC response classifies as an unexpected format instead of misreporting the RPC as unreachable, and the custody balance gates share the same yocto parsing — an unreadable balance soft-skips preflight with a named reason and fails loud on the hard gate.
- 4bde32e: Fix dev boots with folder-form plugin UIs: the port planner's unit list included standalone `plugin-ui:*` units the session descriptor map folds into their plugin's dev process (`BOS_UI_PORT`), so every folder-form boot named a unit the orchestrator could never resolve and crashed at startup. The planner now mirrors the session map's folder-form folding. `BOS_READINESS_DEADLINE_MS` can also stretch the per-unit readiness window — default windows assume warm builds and a cold first boot on a loaded machine can outlive them.
- 53e0866: `bos typecheck` and `bos` boot fail with an explicit remedy when run in a checkout that was never bootstrapped: "regeneration unavailable in this checkout — bootstrap it first: pnpm install && pnpm run prepare" instead of a bare module-resolution error (#956). Error rendering now skips a `cause` whose text already appears in the outer message, so wrapped failures print once instead of twice.
- 10e59b2: The generated `.env.example` ends with an "Operator flags" block documenting `BOS_HOLD_ON_BACKEND_CHANGE`, `BOS_RECONCILE_HELD_GENERATIONS`, `BOS_SNAPSHOT_DIR` and `BOS_LOG_LEVEL` — each with an empty default, which is the current behavior. The block comes from the renderer (`renderEnvFile`), not a hand edit, so it survives regeneration and reaches every child on upgrade.
- 3d6e104: Fix the deploy train's promote leg, which failed every deploy after #1017. It now asks Railway for the status of the deployment it triggered (`FAILED`/`CRASHED` fails at once), then confirms in one or two requests that a different process is serving the published pointer. A runtime that reports a `bootId` is confirmed in about two seconds once Railway reports the deployment live; the 8-minute budget applies only when Railway cannot say. Runtimes without a boot identity keep the previous uptime-based check.
- f9ffd2e: Fix #933: publish the `@module-federation/*` rows in the platform catalog as exact versions matching the root lockfile (`@module-federation/*` 2.9.2, `@module-federation/node` 2.7.52). Caret rows made children that re-resolve their lockfile float to a newer patch than the host image was built from, so their plugin bundles reported a mismatched `pluginVersion` and the deploy smoke `bos mf check` rejected every redeploy ("redeploy this plugin" could never succeed). Exact rows also match the gate's own semantics — the compat check compares versions for equality — and a unit drift guard (`mf-catalog-pin.test.ts`) now fails CI if a floating `@module-federation/*` row is reintroduced or the lockfile falls out of step with the catalog. `bos upgrade --check` stays clean: the rows move only when the parent catalog itself moves.
- 47f3fde: Opening a persistent PGlite data dir now waits for the database to finish starting and, when the directory was initialized by a different PostgreSQL major, fails with an error naming both majors and the two recovery paths (restore a dump into a fresh data dir, or remove the directory to re-initialize) instead of surfacing `PGlite failed to initialize properly` from the first query. Found while evaluating the `@electric-sql/pglite` 0.4 → 0.6 bump (#978): 0.6.0 bundles PostgreSQL 19 and cannot open a directory written by 0.4.x (PostgreSQL 17).
- a9578cf: The Railway promote leg now verifies its own rotation instead of trusting the CLI's exit code: after the redeploy, `bos deploy` polls the runtime's `/.well-known/version` and `/health` until a fresh process is serving this train's published pointer (baseline pre-redeploy sample, 3-consecutive-samples stable within an 8-minute budget), and fails the train loud with a Railway-dashboard diagnosis when the redeploy never lands — a crashed replacement, a wrong service/environment target, or an old deployment still taking traffic all used to report green while production served a stale generation. The probe targets `https://<runtimeConfig.domain>` (override with `probeBaseUrl` in tests); legs without a published pointer digest skip it, so existing embedders are unaffected.
- 58b1ef7: The publish preflight's add-key repair hint now prints a runnable `near-cli-rs` command. The old hint used flags no `near` CLI accepts (`--receiver-id`, `--method-names`, an unflagged `network-config`) and carried a stray quote; it now shares the argument vector `bos login --key` runs (`grant-function-call-access`), and targets the network the probe checked instead of always saying `mainnet`.
- 4a8ae7f: Registry pointer and version-record reads no longer collapse "unreachable" into "absent". `fetchRegistryKey` now resolves `null` only for a real 404 / empty entry and rejects with `RegistryError` (`kind: "unreachable"`) when the registry cannot be read, and it bypasses the 30s GET cache so a post-publish read never serves pre-publish bytes. Consequences: the release classifier, the burned-version check and the smoke pointer check fail with an accurate diagnosis instead of acting on a guessed "nothing published", and the compat-window gate fails the train when it cannot read the pinned window instead of silently skipping it.
- d7b5769: requireAdmin redirects non-admins to `/` instead of `/dashboard` — the typed `to: "/dashboard"` navigation hard-coded a parent-product route that `simple`-level children strip, failing their typecheck the moment framework `ui` source joins their program
- ccb2ac8: `bos seed` provisions the owner admin in one transaction. The `user` → `near_account` → `account` inserts used to land one by one, so a failure after the first left a partial owner that every re-run reported as "already provisioned" — and the owner's first wallet sign-in minted a second, non-admin user. A re-run against a user found by email now backfills the missing wallet and provider rows instead of returning early.
- 59bfb85: Fix the scaffolded `db:studio`, `db:doctor` and `db:repair` scripts. They invoked `bos db:studio` and friends, which the CLI reports as unknown commands; they now run `bos db studio`, `bos db doctor` and `bos db repair`. Existing apps pick the fix up on the next `bos upgrade` (`package.json` is framework-owned).
- 48f9a69: Small-wins batch (#783, #735, #354, #967). The deploy train's preflight publish-key health probe routes through an injected `PreflightService`/`TrainDeps` seam (`checkPublishKeyHealth`), so train suites stay hermetic with a fake layer instead of module-level near-signer mocks; production behavior is unchanged. Cross-runtime contract strings are single-sourced — `contract-strings.ts` (`WELL_KNOWN_VERSION_PATH`, `MISSING_MANIFEST`), `MF_MANIFEST_FILENAME` now exported from the browser-safe `every-plugin/ui/manifest` contract and re-exported by `every-plugin/build/artifact-names`, `RESOLVED_CONFIG_FILENAME`, `REGISTRY_NAMESPACE_MAINNET`, and `MANIFEST_TAG_REL_KEY` exported from their canonical homes, with every inline literal routed through the const and the sha384 SRI expression already shared via `computeSri`. The dev session's file log sink gains `drain()` behind a short timeout in the shutdown finalizer so the final log batch reaches `.bos/logs` before exit; `tests/integration/publish.subprocess.test.ts` is resurrected behind `skipIf(CI !== "true" && !BOS_SMOKE)` to smoke the built `dist/cli.mjs` (`--help`, `config`, `publish --dry-run` with a stub key); the TUI's `clipLine` clips by terminal display cells (wcwidth-style table for combining marks, ZWJ/variation selectors, East Asian wide ranges, and common emoji blocks) instead of UTF-16 code units. The rsbuild ui factory pins `server.host` to `127.0.0.1` so the Supervisor's readiness probe target agrees with the bind address instead of lapsing a serving ui unit (#967).
- d7b5769: generated child `.env` stamps `AUTH_ALLOW_PGLITE_DEFAULT=1` — the auth plugin refuses a fresh empty PGlite data dir in a production-mode host, so every CLI-spawned child's auth failed on first `bos dev` boot (the flag was documented but never landed in the env template)
- d314ce2: Harden `bos types gen` against stale remote sources. Fetched remote-plugin contract types are now validated before writing: every-plugin-rooted import/export specifiers are checked against the installed every-plugin `exports` map, and a dropped subpath (a v1-era remote advertising `every-plugin/zod`, for example) fails with `ContractTypesImportError` naming the owning remote, the offending specifier, and the redeploy remediation — instead of writing a stub that silently collapses to `any` downstream. Unresolved-source failures in the runtime map are now attributed: the reason names the runtime identity (`bos://account/gateway`), whether the slot was declared by this app or inherited from the provider ref via extends, plus the fetch URL and underlying error, so a rotted preview URL is actionable without a multi-repo investigation.
- 0385efa: `bos deploy`'s upload concurrency cap (`BOS_UPLOAD_CONCURRENCY`) holds for the whole train again. A woken waiter was never counted against the cap, so every queued upload permanently leaked a slot — on a many-workspace deploy the cap drifted until uploads ran unbounded against the storage origin.
- Updated dependencies [4bde32e]
- Updated dependencies [5ad280c]
- Updated dependencies [4bde32e]
- Updated dependencies [fecb9d7]
- Updated dependencies [939be44]
- Updated dependencies [1751cc9]
- Updated dependencies [48f9a69]
- Updated dependencies [6525639]
  - every-plugin@3.0.0-rc.19

## 2.0.0-rc.46

### Patch Changes

- 74a8904: Redesigned deploy output into a phased, scannable structure: `▶` phase headers (Preflight → Build → Release → Publish → Verify → Promote) with a consistent ✓/…/✗ line grammar, nearblocks explorer links for every transaction hash, boot-gate polls reporting elapsed time instead of attempt counts, and deploy failures rendered as structured what-happened / why-it-matters / what-to-do blocks keyed off the failed leg. The gas prepayment and signing-key preflight checks now read from the FastNEAR free RPC (`NEAR_READ_RPC_URL` overrides) instead of the signing stack's pinned RPC, and their skip warnings name the endpoint and the real error.
- 28b368e: Fix extends-merge union arrays: merging configs where both parent and child declare an empty `secrets`/`connectSrc` array at the same path previously deleted the key entirely (the union helper returned `undefined`, which the merge customizer assigned through). The union now always yields an array, restoring associativity and the self-merge fixpoint property of config resolution. Surfaced by a new property-based law suite (`tests/unit/merge-properties.test.ts`) checking merge associativity, child precedence, parent-null shadowing, idempotence on resolved configs, digest atomicity, and publish-canonicalization invariants (`local:` targets never publish, seed never publishes).
- 74a8904: `bos status`/`bos dev` no longer report false-clean when a check itself fails: the boot composition audit prints what it skipped and why, the deployed-vs-served version check reports an unreachable published config instead of silently vanishing (and is now actually rendered, including the split-brain verdict), and the parent runtime check distinguishes "no published config" from an unreachable registry with the real cause. Device-flow approvals print elapsed-time progress every 30s under a `Delegate key` phase header instead of dead air mid-deploy.

## 2.0.0-rc.45

### Minor Changes

- 0689d78: Bump Alchemy to `2.0.0-beta.85` (npm `latest`) and Effect to `4.1.4` in lockstep. Alchemy's provider split (beta.84) moved Docker out of the monolith, so the hosting adapter now imports `@alchemy.run/docker` — declared as a new optional peer (`>=2.0.0-beta.85 <3.0.0`) alongside the tightened `alchemy` peer range (`>=2.0.0-beta.85 <3.0.0`, was `>=2.0.0-beta.79 <3.0.0`: the split means code written for beta.85 cannot run on older alchemy). The `effect` peer and the `@effect/platform-node`/`@effect/platform-node-shared` dependencies move to `4.1.4` because alchemy beta.85 imports `effect/dist/crypto/Digest.js`, which only Effect 4.1 ships. No behavioral change to the Docker hosting seam: same `Alchemy.Stack` per instance, same `Deploy.deploy` plan/apply semantics against the `@alchemy.run/docker` provider.
- 11a88f8: One-trip deploys: `bos login` now installs everything `bos deploy` needs in a single browser approval — the scoped deploy key (`bundles:write`, account/gateway-scoped) as the session credential, and a registry-scoped delegate key added to your account by your wallet (kept in `.bos/session.json`, reused across re-logins). `bos deploy` then publishes through the gasless NEP-366 relay with no keychain and no env vars; any remaining browser approval happens before the build, never after. **Breaking:** `--wallet` is removed from `publish`, `deploy`, `rollback` and `promote` — a login session is the default path. Signing mode resolves explicitly: `--private-key`, then `publish.auth` (`key` / `session` / `custody`), then an available key (`NEAR_PRIVATE_KEY` / `~/.near-credentials`), then the login session; the preflight plan carries one validated `signing` arm. The login site now derives from the root of the `extends` chain (pass `--site` for a local stack), `--key` stays the explicit "also export a NEAR publish key / print the deploy key for CI" flag, and `cdn.upload` joins `cdn.origin` in the authored config so uploads no longer need `BOS_STORAGE_ORIGIN`. Custody publishes get a preflight gas-balance gate with the funding link, and the auth plugin mints deploy keys for the custody wallet's hex account. A failed deploy-key mint degrades to a plain session key with a warning.

### Patch Changes

- bdd38ed: fix(auth): Better Auth api-key calls that omit `configId` no longer fail with "No default api-key configuration found". The auth plugin now fills it in: `apiKey.create({ name })` makes a personal `user-keys` key (`api_…`), a create with `organizationId` makes an `org-keys` key (`org_…`), and `get`/`update`/`delete` look in `user-keys`. Existing keys, prefixes and explicit `configId` calls are unchanged, and `apiKey.list()` still returns the caller's personal keys.
- 0017c0d: deploy-history wire: expose the deploy-record schema and FastKV fetchers

  New export subpath `everything-dev/registry/fastkv` re-exports the registry fetchers (`fetchDeployManifests` et al.) so consumers read deploy history through the typed key model instead of hand-built key strings. The train's per-deploy record (`DeployRecordSchema`, `PlatformManifestPinSchema`, `deployRecordTsOf`) now composes through `packages/everything-dev/src/services/registry/deploy-record.ts`, making the written record shape and the reader share one derivation per wire rule (ADR 0040). The api's `/deploys` reader is repaired to the post-Nov-3 layout: deploy records from `apps/<a>/<g>/deploys/<ts>.json`, release pins from the version record with thin-tag fallback, and `releaseVersion` carried alongside `imageRef` for digest resolution.

- 678ea71: Stop failing `bos deploy` when `bos.dev.ts` uses descriptor-form keys (`api`, `ui`, `auth`, `host`). The unknown-authored-keys walker consulted the dev overlay against the resolved-config schema, where those keys only exist under `app` — so any child whose overlay legitimately overrides, say, `api.variables` (citynode.app) was refused at deploy with "unknown keys: api". The overlay is never published and is already gated by the strict descriptor parse (`DevOverlayError` names the file for a truly unknown key); the deploy gate now reads the authored leaf only.
- d5e5c16: New export subpaths `everything-dev/deploy/rollback` (the rollback safety gate: `verifyRollbackSnapshot` pinned-remote SRI verification, `buildRollbackPayload` rolledBackFrom stamping) and `everything-dev/auth/near-signer` (`submitRegistryWrite` + signing strategies), the same implementations the CLI's rollback flow and deploy train use, so server-side consumers share one verification path. The api console gains `POST /hosting/rollback` (`hosting.rollback { account, gateway }` variables + optional `ROLLBACK_PRIVATE_KEY` secret): it republishes the config snapshot at a chosen block height with the CLI's full verification semantics — pinned-remote SRI checks, refuse rather than half-execute, pre-cutover snapshots refused as deliberately unrestorable (ADR 0040 §4) — and rides the config + a per-deploy audit record through one atomic `__fastdata_kv` write on the ADR 0040 wire. Own namespace only; `/deploys` rows on the runtime's own namespace gain a rollback button with confirmation and refusal surfacing. The instance half (restart against the rolled-back pin + drift marker) is fly-hosting ticket 08.
- 11a88f8: SSR: the request-scoped auth client now forwards only the caller's credentials (`cookie`, `authorization`, `x-api-key`, plus `user-agent` and forwarding IP headers) instead of every incoming header, so server-side auth-client calls in route loaders resolve with the caller's session without leaking transport headers (`host`, `content-length`, `accept-encoding`) into the self-fetch. Adds a regression test for cookie forwarding.
- d4954a5: Forward the SSR request's headers into the request-scoped auth client (#896). The router context now carries `headers`, and the fallback `createAuthClient` calls in `createRouter` and `getRouteHead` forward it — previously only `renderToStream`'s eager client got the request headers, so auth-client calls made from `getRouteHead` or any router built without an injected `authClient` fetched unauthenticated and 401'd.
- 11a88f8: `everything-dev/ui/auth` now exports the workspace synchronization helper (`createWorkspaceSynchronization`, `reportWorkspaceRefreshError`, `WorkspaceRefreshError`, `teamWorkspaceQueryKey`). Plugin UIs that change the active organization or team (invite acceptance, team edits, org switching) can refresh the session, the team-workspace query, and route guards the same way the core shell does, instead of hard-coding the shell's query keys. The core ui re-exports them from its previous `@/lib/workspace-synchronization` path.
- Updated dependencies [d4954a5]
  - better-near-auth@2.0.0-rc.9

## 2.0.0-rc.44

### Patch Changes

- 07765ba: auth: admin member management no longer depends on the admin's own organization membership (#876 follow-up)

  `adminAddMember` forwarded the caller's headers into Better Auth's `addMember`, which checks the
  caller's **organization** permissions — so a platform admin who was not a member of the target
  organization (the whole point of an admin route) got FORBIDDEN. The mutation is now a direct write,
  like every other mutation in `AdminOrganizationsService`: it enforces the organization membership
  limit through the plugin's membership policy and refuses duplicate memberships. The integration
  suite now covers adding a member to an organization the admin does not belong to — the case the
  previous tests masked by creating every fixture organization owned by the admin.

  Two smaller consistency fixes ride along:

  - `adminUpdateMemberRole` refuses to demote an organization's **only owner** to a non-owner role,
    matching `adminRemoveMember`'s existing last-owner guard.
  - `getOrganizationForAdmin` guards with the standard `requireAdmin` middleware instead of a
    hand-rolled role check, matching the admin routes' pattern.

  `crossSubDomainCookies` (#668) also gained config-time warnings for the two ways a shared cookie
  domain fails silently at the browser: a `domain` that does not cover the app's own `baseUrl` host
  (browsers drop the cookie outright, breaking sign-in) and localhost/loopback base URLs (browsers
  refuse `Domain` attributes there). The auth plugin README now documents the full multi-app recipe —
  shared cookie domain + shared `BETTER_AUTH_SECRET` + shared `postgres://` `AUTH_DATABASE_URL` —
  mirroring the ADR 0027 decomposition.

- a19b559: Auth plugin surfaces cross-subdomain cookie configuration (#668). New authored variable under `auth.variables`: `crossSubDomainCookies: { enabled, domain }`, mapped to Better Auth's `advanced.crossSubDomainCookies`. When enabled, session cookies carry `Domain=<domain>` so a multi-app family on sibling subdomains (`app.example.com`, `activity.example.com`) shares one session — by config alone, no local auth code. `domain` must be a dot-prefixed registrable domain (`.example.com`) when enabled; without it Better Auth falls back to the base URL's root domain. Absent or disabled config leaves cookies host-scoped (behavior unchanged). Sharing a cookie domain requires every app on it to run the same `BETTER_AUTH_SECRET` — the sealed cookie is decrypted with it — plus sibling `trustedOrigins` entries.
- ed70afd: auth: stop creating duplicate personal organizations when metadata or slug drifts off the canonical form (#877)

  `findPersonalOrganization` matched only the byte-exact pair `slug = userId AND metadata = '{"isPersonal":true}'`,
  while the lenient `isPersonalOrganization()` predicate accepted either signal. An organization whose metadata
  was non-canonical JSON (pretty-printed, extra keys) or whose slug had been renamed was invisible to the finder,
  so the `user.create` hook silently created a second personal organization on the next signup/session — observed
  in production as users with multiple personal orgs plus dangling `user.last_active_organization_id` /
  `session.active_organization_id` pointers.

  The finder now resolves the personal organization with the lenient signals:

  - `slug = userId` (unchanged), or
  - metadata containing a top-level `"isPersonal": true` flag **and** the user holds a membership in that organization.

  Matches are deterministic (`created_at asc, id asc`, limit 1), so historical duplicates converge on the oldest row
  instead of generating new ones. `ensurePersonalOrganization` still writes the canonical metadata string on create;
  nothing about creation changes.

  Two deliberate hardenings beyond the literal issue proposal:

  - The metadata signal is matched with a text pattern, not `metadata::jsonb->>'isPersonal'`. The column is
    `text` and better-auth stores raw strings when callers pass non-object metadata, so a bare cast would throw
    on malformed rows — inside the `user.create` hook, that breaks every signup on the deployment.
  - The metadata branch is bound to the user through a membership check. An unbounded `metadata isPersonal OR slug`
    predicate would let any user's lookup match any other user's personal-flagged organization.

  The orphan sweep keeps its strict canonical-only deletion query on purpose: widening it to the lenient signals
  would delete non-canonical organizations that may hold user data.

- 9da8ed9: Boot the pinned host, not the parent's newest bytes (#874): the orchestrator
  resolves the host slot's `digest` and registers the manifest from the pin's
  immutable coordinates — a root publish can no longer move the host bytes a
  pinned child boots. `mf check` probes the same pin. When a pinned host's
  shared singletons still cannot resolve in the image, the boot fails with the
  skew named — image version, pin, and `bos upgrade && bos deploy` — instead of
  a bare package error.
- 350beba: Revert the regression harness's file-backed pglite substitution: the dev stack
  opens the auth database from two processes (the auth service and the auth-plugin
  instance composed into the api/host), and a per-secret shared data dir turned
  that topology into ADR 0044's silent-corruption case — the suite died on
  system-catalog reads past EOF (`pg_attribute`, "unexpected data beyond EOF").
  The harness is restored to in-memory pglite, whose per-process databases made
  the dual-open harmless. App fixtures for regression specs still seed over HTTP;
  a file-backed mode needs a single-writer story first (seed through the running
  stack, not pre-spawn against shared files).
- Updated dependencies [59cfe70]
  - every-plugin@3.0.0-rc.18

## 2.0.0-rc.43

### Minor Changes

- 31b655d: `bos clean` — the local-only rule's exit valve (ADR 0047, #844)

  One command that removes regenerable `.bos` state and refuses the artifacts that are truth or identity:

  - **Removes**: `logs/` (except files touched within the last hour — a live session is appending), `bundles/` (regression container staging), `regression/` (seeds + image staging), `generated/`, `bundle-cache/`, `snapshot/`, `sync-backup/`, `import-backup/`, `compose-retired/`, `manifest.json` (release-manifest cache), `bos.resolved-config.json`, `build-cache.json`.
  - **Never touches**: `db/` (PGlite data), `session.json` (credentials — that's `bos logout`), `infra-state.json` (machine port prefs), `deploy-state.json` (cleaning the skip-unchanged accelerator would silently cost full re-uploads). The guarded set is reported as `kept` with its reason.
  - `--dry-run` reports per-category bytes without deleting; `--config-dir` targets another checkout.
  - Route `POST /clean` in the CLI contract; the partition (`planClean`/`executeClean` in `services/clean.ts`) is the unit-tested contract surface.

- a1ea884: Handler-seam cleanup around the #844 sweep

  - `bos upgrade --json` / the result contract gains a `cancelled` status: declining the interactive plan (`Write? no`, or ctrl-c) reports a cancelled result through the normal pipeline instead of calling `process.exit` from inside an Effect generator. Exit code stays 0; the renderer prints "Upgrade cancelled — nothing was written".
  - The dead `cli/snapshot.ts` and `cli/upgrade.ts` re-export shims are deleted — importers (handler, the upgrade plan, five tests) resolve `services/scaffold/{snapshot,upgrade}` directly.
  - The `typesGen` handler moves out of `handlers/upgrade.ts` (~705 → ~515 lines) into its own `handlers/types-gen.ts` — pure move, registered identically in the plugin router.

- 210c88a: One committed artifact — the lock absorbs the sync baseline (ADR 0047, #844)

  - `bos.lock.json` gains an optional `template.sync` section (`{ syncedAt, files }`): the template sync baseline, absorbed from `.bos/sync-snapshot.json`. The annotation is carried forward by every writer (`bos lock`, the deploy train's persist leg), never produced by `lockfileOf`, and never enters the pointer or lockfile digest.
  - `bos sync`/`bos upgrade` now conflict when a locally-modified template file has no recorded baseline — the previous fallback classified it `updated` and let the template win silently. The error names the remedies: `bos lock` + commit, or one `--force` (backed up).
  - `bos upgrade`'s migration phase absorbs a legacy `.bos/sync-snapshot.json` into the lock and deletes the file (reported under migrated files). Lock-less repos keep the legacy file, now local-only.
  - The template `.gitignore` drops the `.bos` negations — `.bos/` is local-only runtime state; the single committed artifact is `bos.lock.json`.

- 2fb981b: Regression harness runs on wiped file-backed pglite dirs — seed-phase integration

  `.env.test`'s in-memory pglite marker now substitutes per-workspace pglite dirs
  under `.bos/regression/db` (absolute paths; start-stack wipes the root per run),
  because an in-memory database cannot be seeded — nothing exists before its
  service process creates it, so the pre-spawn seed phase (#866) had nothing to
  address. A wiped dir keeps in-memory's isolation while opening the pre-spawn
  window: **apps that declare a `seed` block get it applied on every regression
  boot automatically**, which is also the migration path off direct-DB seed
  helpers and the postgres service containers they force. Explicit database URLs
  (postgres or custom pglite dirs) still pass through untouched, and dev-root
  URLs stay refused.

- 560c2fd: auth: remove organization approval — it's application business logic, not auth (#857)

  Organizations are now created **active**; the auth plugin never sets or enforces a
  pending/rejected status, and no middleware gates on organization status.
  Self-service activation flows (create organization → create onboarding code →
  redeem, invite, join) now succeed end-to-end for a fresh user with no
  platform-admin step.

  **Breaking — removed surfaces:**

  - `listOrganizationRequests` / `reviewOrganization` auth routes (the platform-admin
    review queue) and the organization-approval gates in every default middleware,
    the session context, and the invitation/onboarding flows.
  - `requestedBy` / `rejectionReason` fields on the organization contract output.
    The `status` field stays (pass-through data). The DB columns (`requested_by`,
    `rejection_reason`) remain in place, unused, so no migration is required.

  **Migration for deployed consumers:** existing `pending`/`rejected` organizations
  become fully operable the moment this ships (the session context stops filtering
  them and no middleware asserts status). If approval was a product requirement for
  your app, implement it app-side before exposing org-scoped writes — org status in
  metadata, your own middleware, your own admin surface. To retire stale rows, flip
  `status` to `active` in an app-managed migration (the columns are app-owned data
  now).

- 14f5e0c: Call-only plugin entries (#848): a `plugins.<key>` attachment can now consume a deployed app's API as a typed oRPC client — `plugins.feedback.getProjectBySlug({ slug })` from any plugin's `createRouter`/Effect services — without federation-loading the remote bundle, composing its routes, or handing it secrets or a database. The entry is a regular plugin entry with two locators: `proxy` (the traffic endpoint — the live app origin whose `/api/rpc` serves; the attachment-level proxy field gains its runtime) and `contract` (a pure `bos://account/gateway[#target]` types locator whose targeted entry's stamped production — the artifact CDN — serves the sha256-verified contract types). The two origins differ in production, which is why one URL cannot play both roles. Detection is structural (proxy present, no `extends`/`path`/URL fields — declaring both fails loud), so there is no discriminator field. The host forwards `/api/rpc/{key}/*` to the proxy endpoint through the same dispatch seam as composed plugins with `x-api-key` server-side; typegen fetches types from the contract origin; readiness probes the endpoint's rpc ping (manifest-200/rpc-401 was false confidence); health surfaces the attachments as `plugins.rpc`; the runtime map marks them call-only.
- 71f65d2: Ship `useScrollToHash` from the `everything-dev/ui` surface: a ref-setter hook that scrolls to a section once it mounts while the current location hash matches its id, closing the gap where hash links like `/dashboard/node#payouts` never scroll because the router's hash scroll runs once on navigation, before the target section renders from a client query (#820). Pass the bare hash id (no `#`); the hook scrolls once per hash visit, ignores other hashes, and re-scrolls when the hash returns after leaving — child apps carrying local copies of this helper can import the framework one and delete their own.
- 982a2fa: Seed phase: automatic seeding on dev boot with a seeded marker, auth-owner admin bootstrap first (#865)

  Consumer apps hand-roll seed scripts and run them by hand; a fresh checkout boots empty and
  nothing tells the developer the environment is unseeded. Seeding is now a platform capability —
  declared in config, checked automatically, run when needed:

  - **Authored `seed` block** — `seed: { version, auth: { ownerAdmin }, steps }` in `bos.app.ts`
    (or the dev overlay). Steps are workspace-relative idempotent scripts (upserts by contract),
    the general surface for app data. The descriptor/resolved schemas, conversion pick lists,
    canonical key ordering, and the scaffold emitter all carry the block; publish canonicalization
    strips it (workspace-relative steps never reach FastKV).
  - **`bos dev` seeds before serving** — when the marker (one `bos_seed_state` row in the api
    database) doesn't match `seed.version`, the boot runs the phase pre-spawn: it migrates every
    local workspace from disk first (fresh checkouts have no tables until the services'
    migrate-on-boot fires — and services hold their PGlite data dirs open for their lifetime, so
    nothing can run after them, ADR 0044), then provisions, then runs steps in order, first failure
    aborting the boot loudly. Second boot does nothing; a version bump re-runs.
  - **Owner-admin bootstrap first** — `seed.auth.ownerAdmin` (`true` derives the NEAR account from
    the top-level `account`, or name one explicitly) writes the SIWN row shape (`user` role `admin`
    - `near_account` + `account`) into the auth database, so the configured owner signs in with
      platform-admin rights immediately — `/near/verify` resolves the pre-provisioned `near_account`
      and issues a session for the admin user instead of minting a duplicate.
  - **Production: explicit only** — `bos seed --env production` requires `postgres://` URLs,
    env-provided owner credentials (`SEED_OWNER_ADMIN_NEAR_ACCOUNT` / `SEED_OWNER_ADMIN_EMAIL`,
    never config defaults), and a confirmation prompt; non-interactive stdin must pass `--yes`
    explicitly rather than hanging on a prompt. The deploy train never seeds.
  - **DevEx guards** — the phase refuses to run while a dev stack is live for the project (the
    shared pid registry is checked when pglite URLs are in play — a cross-process seed would
    block on the PGlite file lock indefinitely, ADR 0044); a seeded boot pays only the marker
    read (migrations run only when the phase will actually seed); `SEED_STEP_TIMEOUT_MS` bounds
    each step (SIGTERM → SIGKILL, default off).
  - Route `POST /seed` in the CLI contract; the runner (`services/seed/runner.ts`) and the marker
    semantics are the unit-tested contract surface (`tests/unit/seed-phase.test.ts`,
    `tests/unit/seed-config.test.ts`) with the auth-schema provisioning canaried against the real
    plugin migrations in `tests/integration/seed-phase.test.ts`. Docs: `docs/seed-phase.md`.

- 5aa85a4: `bos upgrade` shows its plan before writing — per-file consent instead of refuse-or-force (#844)

  On a TTY, `bos upgrade` now stops and shows what it is about to do before doing it:

  - **The version plan**: resolved release, package deltas (`from → to`), changelog link.
  - **The file plan**: every file the sync will write — template updates, new files, and conflicts (labeled "local edits — template wins (backup kept)") — as a multi-select, **defaulting to overwrite all**: space toggles, enter confirms.
  - **Write?** — nothing lands until the confirm. Cancelling leaves the tree untouched.
  - **Post-upgrade clean** (default on): runs `bos clean` after a successful upgrade with the sync/import backups preserved — they are the review surface for the files just overwritten. Surfaced as a note in the result.

  Under the hood:

  - `bos sync`/`upgradeTemplate` gain `overwrite: string[]` — the approved write set. When present it is an exhaustive filter over updated/added/conflicted: selected files are written (backed up), deselected conflicts are preserved (never an abort), and a preserved file **keeps its old baseline** — so the skip never launders a local fork into the new normal: the next upgrade re-asks (the three-way comparison conflicts again when the template has moved), instead of today's silent template-win.
  - The selection rides the train's re-exec boundary (`--overwrite a,b,c` to the migration child), so the migration phase's sync applies the same approved set.
  - `--force` keeps its meaning (overwrite everything, no prompts) and non-TTY runs (CI, scripts) keep the classic refuse-on-conflict behavior. The preflight abort names the interactive plan as the remedy.
  - `--overwrite a,b,c` also works hand-written; `--clean-after` runs the post-step non-interactively.

- 2e1ece5: The #642 revival — integrity back in the federation pipeline (ADR 0046 ticket 03): the MF fetch hook installs inside `createPluginRuntime` (the host's `__mfInstance` probe is gone), the registry keys by the resolved hashed artifact URLs — `resolvedIntegrityMap` derives them (entry, ssr entry, files-map entries) from the pin's resolution and rides the runtime config as `integrityMap` — and a lazily-fetched file whose served bytes drifted from the pin fails with the tagged `IntegrityMismatch` naming expected and actual, refusing the plugin load instead of a webpack TypeError. The SRI primitive collapses into the engine (`computeSri`) — the only `createHash("sha384")` site outside the storage boundary is the engine's. Migrated call sites: SnapshotWatch's entry verification, tenant override verification (blocking and stale-while-revalidate modes preserved), the SSR-entry gate in federation.server, ui-compose's manifest fetch (compose parity stays), and the local dist hashing in `diff.ts`.
- 2e1ece5: The chain walker (ADR 0046 ticket 02): `verifyChain(config, { depth })` walks the distribution spine at pointer (pinned manifest documents), entries (+ the pinned remoteEntry/ssr bytes), or files (+ every file in each manifest's files map) depth — one engine call per hop, one report shape (the `bos verify` result, generalized with per-entry legs and an `ok` verdict). Consumers collapse onto it: `bos verify` gains a `--depth` flag (default `files`, report unchanged), the smoke gate walks the booted identity in-image at entries depth as a pre-promotion leg, the SnapshotWatch adopt transaction verifies the full extends-merged candidate composition instead of the ui slot alone, and `verifyRollbackSnapshot` delegates at pointer depth with the canonical report wording.
- 2e1ece5: Digest identity consolidation (ADR 0046 ticket 04): one module (`everything-dev/fingerprint`) owns every composition-plane identity, and the recorded fingerprint seam is closed. `deploymentFingerprint`/`pointerFingerprint` are renamed `deploymentDigest`/`pointerDigest`, and the deployment digest now derives from the pointer inputs — the pin coordinates resolution stamps onto every resolved slot (`digest` field) — plus the resolved entry coordinates, so a pointer-only republish (identical entry bytes, changed files map) moves it: the host's adopt comparison now notices such publishes instead of serving stale pins until restart, and the client soft-refresh signal moves with it. The vocabulary cutover renames every wire field the old word survived in — lockfile + boot snapshot (`fingerprint` → `pointerDigest`, schemaVersion 1 → 2; old files fail the strict parse naming the field and regenerate on the next `bos lock` / first adopt), deploy records and their summaries, the CLI contract results, the client payload (`deploymentFingerprint` → `deploymentDigest`), and `/.well-known/version` (now `deploymentDigest` + `pointerDigest`). The endpoint split also fixes the ops split-brain detector's cross-plane comparison — published pointer digest vs the host's served pointer digest (previously compared against the serving-generation digest, which never matches). The compose variant fingerprint is renamed `variantCacheKey` — it hashes dev mtimes, a cache key, not an identity. The module's own subpath retires with the word: `everything-dev/fingerprint` is removed and replaced by `everything-dev/digest` (hard removal — importers update at the upgrade).
- 2e1ece5: The Verifier engine (ADR 0046 ticket 01): one fetch → sha384 → compare implementation behind the `Verifier` `Context.Service`, the `Verified<T>` branded artifact type, the yieldable `IntegrityMismatch` / `ProvenanceUnknown` / `SignatureInvalid` error taxonomy, and process-lifetime verified-document caching where the cache is the last-known-good. `bos verify`, `resolveRemoteVersion`, and `fetchVerifiedManifest` now ride the engine — report and CLI surfaces are unchanged.
- 2e1ece5: Manifest attribution (ADR 0046 ticket 05): the deploy train signs each slot's version manifest with the runtime's existing publish identity — the explicit publish key (`resolveSigningKey`, near-kit) or the custody wallet (OutLayer `signMessage`, `format: "raw"`) — and the chain walker verifies the signature against a key record published in the on-chain config: `publish.verification: { publicKey } | "off"` (absent ≡ off, the rollout default; unsigned manifests verify as today and old readers strip the field). The payload is the canonical key-sorted serialization the version-id derivation already uses (`signaturePayloadOf`; the `signature` field never enters the version id, like `builtAt`), so signer and verifier agree on the bytes regardless of the stored document's whitespace. The verifying key rides in the signature block, letting the walker distinguish _wrong signature_ from _signed by an unregistered key_ — both are the engine's tagged `SignatureInvalid`, a distinct leg in the verify report (`VerifyRemoteResult.signature`) that fails the chain hard: `bos verify` exits nonzero with an attribution column, and the smoke/adopt legs refuse the composition while the SRI legs still report. A signing identity that doesn't match the key record fails the train before anything uploads — rotation is a config publish, never a silent key swap.

### Patch Changes

- e139d6e: The `.bos/logs` pruner sees every writer's names; sync backups are bounded (part of #844)

  - `pruneDatedLogs` now matches the pre-#476 PID-less `dev-<ts>.log` legacy format, the PID-less `dev-latest.log`, and the regression stack's `framework-<port>.log` / `regression-<mode>.log` wrappers — on a long-lived checkout 192 of 205 log files were invisible to the pruner. The <24h live-session guard, the newest-20 keep, and the 7-day age cap are unchanged and now apply uniformly across all classes.
  - `bos sync`/`bos upgrade` prune `.bos/sync-backup/` to the newest 10 timestamped dirs after each backup — upgrade sediment no longer accumulates forever.
  - `docs/agents/how-it-fits.md` stops claiming logs have no rotation (it landed in #596/#603) and documents the pruner's actual coverage.

- e82f0bd: Strip `createRpcClient` to a bare typed oRPC client: `createRpcClient(hostUrl, path = "/api/rpc")`. The wrapper's transport opinions (429 retry, connection-error toast, `credentials: "include"`, SSR header merging, browser memoization) move into the UI seam (`everything-dev` `ui/api.ts` `createApiClient`/`createPluginApiClient`), where they already belonged — server consumers now get a plain Promise-native client with no hidden globals. Transport customization (headers, timeouts, retries, test doubles) is `RPCLink`'s native surface; Effect callers lift calls with `Effect.tryPromise` and own timeout/retry/cache in their service layer.
- Updated dependencies [e82f0bd]
- Updated dependencies [2e1ece5]
- Updated dependencies [2e1ece5]
  - every-plugin@3.0.0-rc.17

## 2.0.0-rc.42

### Patch Changes

- 9b5dd56: Emit declaration files for the compose, snapshot, and lockfile entrypoints — the exports map pointed their `types` at dist files the dts build never produced (chunk emission ships JS without declarations), so every generated child failed `tsc --noEmit` with TS7016 on `everything-dev/ui/compose`. The build now fails loud when any exports subpath resolves to a missing dist types file, so this class of regression cannot ship again.
- dedaf60: De-scale the router's default pending boundary so navigations no longer blank the page: the default pending component renders a compact centered spinner instead of a full-viewport "Loading..." takeover, and `defaultPendingMs` moves from 100ms to 333ms so brief navigations keep the previous page visible with the root progress bar carrying the signal. Pairs with the login route rendering instantly from the hydrated session cache instead of blocking on a session fetch.

## 2.0.0-rc.41

### Minor Changes

- e685c4c: Immutable version directories — parent republishes can no longer rot pinned slots (#826)

  Workspace deploys now dual-write every dist file into a content-addressed `versions/<dirId>/…` directory beside the existing flat slot-root layout, and the version manifest declares its directory via a new `dir` field. Pin resolution prefixes artifact coordinates (`entryUrl`, `browserManifestUrl`, `ssrEntryUrl`) with the manifest's directory, so a child pinned to an older slot keeps loading the old deploy's entry **and** its expose chunk, chunks, and manifests from the same frozen directory — a parent republish that overwrites the fixed-name files at the slot root no longer produces mixed builds (`__webpack_modules__[r] is not a function`). Legacy manifests without `dir` resolve exactly as before.

  - `versionDirPath(files)` derives the directory from the dist's file map (content-addressed: identical bytes → identical directory → unchanged redeploys skip the copy entirely via the previous pin's `dir`)
  - The upload service treats `versions/**` as write-once: an upload whose bytes differ from the stored object fails with a new `CONFLICT` (409) error, mirroring the platform "version is burned" rule; identical bytes stay an idempotent skip
  - Serving classification treats everything under `versions/` as immutable (cache-control `immutable`), independent of filename hashing
  - Staged (in-image) dists ignore the directory — the staged namespace materializes flat, so staged resolution passes `{ ignoreDir: true }`

- 0e2e7f9: Right-sized deploys: ui-only trains skip Railway, drift alarm (`bos verify`), restart advisory

  - **Ui-only deploys stop restarting the host** (#826 follow-up): the train diffs the published config against the live one, and when the change touches only SnapshotWatch-adopted surfaces (the ui slot, plugin ui overrides) the Railway leg skips — the soft-refresh banner carries the adoption instead of a restart. `--force-railway` overrides; any backend/host/config change keeps the full train; uncertainty reads cold.
  - **`bos verify`** — the drift alarm: for every published pin, SRI-verify the version manifest and hash every file it names against the served bytes (the manual curl+sha384 sweep, automated). Rot fails the command naming the file; being behind the parent's live release is advisory. Child deploys run it post-publish, non-blocking, with the report on the job summary.
  - **Restart advisory**: when a snapshot adopt moves a boot-frozen slot's pin (api/auth/plugin backends — the swap cannot adopt them), the host surfaces `restartRequired` at `/.well-known/version` and `/health` instead of silently serving the previous generation.
  - **Ui-only CI runs the smoke spec**: a diff confined to `ui/` replaces the full sharded browser regression matrix with the app-load spec (boot + hydration + runtime-config shape).

### Patch Changes

- ad8414f: Mount guards are ordinary beforeLoads supplied by the composing framework, replacing gate kinds. The mount registry now carries shape metadata only (`guarded`, `implemented`) and `constructTree` takes `guards` keyed by mount id — construction fails loudly when a guarded mount has none. The default wiring guards `authenticated` with `requireSession` and `admin` with `requireAdmin`, so a client-rendered full page load resolves the session through the query cache instead of reading a signed-in visitor as signed out (#818): full loads of authed pages no longer bounce through `/login`, and admin pages keep the `?redirect=` return path. Banned users now bounce at the mount, and signed-in non-admins on admin mounts land on `/dashboard`. The engine's invented `HostContext`/`GateUser` types are gone — it has no auth semantics.
- Updated dependencies [e685c4c]
- Updated dependencies [ad8414f]
  - every-plugin@3.0.0-rc.16

## 2.0.0-rc.40

### Minor Changes

- 1b0feda: Per-workspace migration journals (ADR 0045) — the journal's identity follows the workspace's identity, the same rule the data model already follows.

  `getMigrationStorage` now resolves `drizzle.__drizzle_migrations_<slug>` by default (the planned phase-2 flag flip). "Every row in my journal is mine" holds by construction, which makes #805's ahead-of-build guard sound again: unknown rows in a workspace's own journal genuinely mean a newer build migrated that database, and boot fails closed with the hashes, timestamps, and remediation (`BOS_ALLOW_SCHEMA_AHEAD=1` allows once). With the shared journal the guard could not work — rows carried no workspace attribution, so every shared-DB workspace saw its siblings' rows and refused boot (the outage the previous patch mitigated by downgrading the guard to advisory).

  - **Boot adoption**: on first boot with an empty per-workspace journal, the runner copies this workspace's known hashes out of the legacy shared journal under the workspace's advisory lock — attribution by construction, idempotent, duplicate-DDL tolerant. The legacy table is never modified, so pre-ADR rollbacks keep working (old builds read the legacy journal and apply nothing).
  - **Workspace-scoped advisory locks**: the migration runner and the driver's `CREATE SCHEMA` guard serialize on `<journal-schema>.<journal-table>` for the workspace's own journal — cross-workspace boots no longer contend (disjoint schemas; the ADR 0019 catalog race needs same-name objects), same-workspace concurrency still serializes.
  - **Zero interface change**: `databaseLayer(tag, url, { pluginId, schema, migrations, namespace })` is untouched; drizzle-kit configs, Studio, and CLI bindings already routed through the journal resolver and follow automatically. `{ isolated: false }` remains an explicit override to the legacy shared coords.
  - Journal `created_at` is coerced at the read seam (node-postgres delivers bigint as a string; `new Date("1730…").toISOString()` was the `RangeError` that turned the guard's clean failure into `unknown failure`).

### Patch Changes

- d30ae8f: Auth production-safety family (#803/#804/#805):

  - **Fail closed in production when `AUTH_DATABASE_URL` is unset.** The auth
    plugin's secrets schema no longer silently defaults a deployed host to a
    fresh, empty PGlite data dir — production boots without the URL now refuse
    with an error naming the variable and the fix. The zero-config default
    stays for local dev; `AUTH_ALLOW_PGLITE_DEFAULT=1` accepts it deliberately.
  - **Fail closed when the shared auth DB's migration journal is ahead of the
    plugin's known set.** `runMigrations` compares the journal against the
    build's known hashes before migrating: unknown rows (a newer plugin build
    migrated this DB) fail the boot with the unknown hashes, timestamps, and
    remediation instead of silently writing on top of an unseen schema.
    `BOS_ALLOW_SCHEMA_AHEAD=1` permits a deliberate rollout.
  - Preflight no longer recommends clearing `AUTH_DATABASE_URL` without a
    production caveat.

- cb8710a: The auth plugin derives `isProduction` from the served origin's protocol
  (`https:` ⇒ production) instead of `NODE_ENV` (#635): the published bundle
  bakes `NODE_ENV` at build time, so localhost ran with production cookie
  settings — secure cookies plus the 5-minute cookie cache — and sessions
  silently dropped on plain http after about five minutes. Production behavior
  is unchanged.
- 32df683: Boot snapshots now stage for extends-chain children (#800): the authored
  `app.<plugin>.ui` descriptor's `name` is optional, matching the release-scoped
  stamper's canonical `{ production, digest }` form — the schema requirement was
  silenty disabling snapshot staging for every child inheriting platform auth
  (the stage failure surfaced as a dim `Note:` while deploys "succeeded" with no
  staged generation). Resolution never consumed the authored name (the runtime
  container name derives from the plugin workspace), so nothing downstream
  changes. A deterministic staging failure now also prints as a yellow warning
  naming the consequence ("restarts will resolve from the live registry")
  instead of a dim note.
- a580ea5: Contract/error-surface fixes (#678, #798): the auth `getContext` contract now
  declares the host-injected `nearAccountId` (nullable, optional), so plugin
  ContextSchemas derived from the contract see it without a local widening and
  output validation doesn't strip it; and `unwrapDatabaseError` stringifies
  non-Error causes without ever throwing — a null-prototype cause (a rewrapped
  fiber failure) used to raise `TypeError: Cannot convert object to primitive
value` from the message getter, masking the real database error everywhere it
  was read.
- c061bb7: Interactive `bos deploy` bundle-upload resolution (#666): the upload origin now
  defaults to the platform upload service (`https://upload.everything.dev`) when
  the effective CDN is the platform CDN, instead of reusing the `bos login`
  session's app-site URL (which 404s uploads after a full build). The preflight
  probe distinguishes an app host from the upload service via the guarded
  `POST /api/storage/bundles` route and fails fast with the fix. Local/private
  origins (test harnesses, deliberate local stacks) skip the upload-route probe.
- 1b0feda: Fix the production plugin-boot outage from the #811 ahead-of-build journal guard: every shared-DB workspace (api + all plugins falling back to `API_DATABASE_URL`) failed to load with `unknown failure` on every boot.

  **Root cause (two stacked bugs):**

  1. The guard treated any `drizzle.__drizzle_migrations` row the build doesn't know as "a newer build migrated this DB" and failed boot. But the journal is intentionally shared by every workspace on one database (data tables are `plugin_<slug>`-schema isolated; the journal is not), and journal rows carry no workspace attribution — so sibling plugins' rows always look "unknown", and the guard fired 100% of the time for every shared workspace. auth (dedicated DB) and the non-DB plugins were the only survivors.
  2. The guard's error formatter crashed before it could fail cleanly: journal `created_at` is `bigint`, node-postgres delivers int8 as a **string**, and `new Date("1730...").toISOString()` throws `RangeError: Invalid time value` — the "unknown failure" every plugin surfaced. Dev never caught it because pglite typing differs.

  **Fix:** `readJournalRowsIn` now coerces `created_at` at the read seam (string/number → finite number, else `null`), and the unknown-row check is **advisory** (logged warning with hashes + timestamps, boot proceeds) until per-workspace journals land and the check becomes sound. `BOS_ALLOW_SCHEMA_AHEAD` is removed — it shipped with #811 and has no meaning under the advisory check.

- 262fd23: Rate-limit hardening for the signed-out symptom (#634): `GET
/api/auth/get-session` is exempt from the general `/api/*` bucket — a 429 on
  the session read is what made the UI present "signed out" — while the
  mutation tier is unchanged. `docs/self-deploy.md` documents `RATE_LIMIT_MAX`
  / `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MUTATION_MAX` as instance tunables.
  (The limit raise to 2000 and trusted-proxy keying already shipped; the
  client-side false-empty flashes are #683.)
- e0d2aef: Router pending defaults (#683, trivial slice): the default pending boundary
  renders a spinner instead of bare "Loading..." text, and `defaultPendingMs`
  drops to 100ms (from the router's 1000ms default) on both the client and SSR
  routers — cold authed navigations no longer sit blank for up to a second, and
  children no longer need to re-declare `pendingMs` + `pendingComponent` per
  layout. The session-cache unification (double fetch, false-empty flashes)
  remains a separate design discussion under #683.
- b470469: Template/upgrade script hygiene (#799, #802): the child root `test` script's
  plugins loop is guarded with `[ -d plugins ]` (matching the typecheck script),
  so plugin-less children no longer exit 1 with all suites green; and `bos
upgrade` retires the dead `dev:postgres` / `dev:postgres:down` /
  `dev:postgres:reset` scripts left in children scaffolded before ADR 0038
  retired docker-compose.
- Updated dependencies [b4f2821]
- Updated dependencies [6084c5b]
  - better-near-auth@2.0.0-rc.8

## 2.0.0-rc.39

### Minor Changes

- 7363c4e: Per-identity PGlite data dirs — multiple in-process plugins no longer share one data dir (fixes #787). The zero-config default is now `pglite:.bos/db/<slug>` (slug = the workspace's migration slug, e.g. `pglite:.bos/db/api`, `pglite:.bos/db/auth`, `pglite:.bos/db/agent_connect`): multiple live PGlite instances on one data dir don't coordinate and silently corrupt committed data — heap/index divergence made `SELECT` see empty tables while `INSERT` failed with duplicate-key on empty tables (first SIWN sign-in broke). Changes: (1) `pgliteDefaultUrlForSlug(slug)` replaces the single shared default everywhere (`resolveDatabaseUrl`, bindings, conventional env templates, deploy smoke); `PGLITE_DEFAULT_URL` remains as the layout base/legacy-pin literal, `PGLITE_DEV_DATABASE_URL` is removed (use `pgliteDefaultUrlForSlug(normalizeDatabaseSlug(secret))`). (2) `createDatabaseDriver`'s pglite branch refuses a second concurrent open of one data dir in-process (decoded-absolute guard key — relative, `file://`, and bare spellings of one dir all collide), throwing with a remediation message; sequential close→reopen stays legal, in-memory stays exempt; `file://` URLs are now decoded before `mkdirSync` (the raw URL created a literal `file:` junk directory). (3) `bos dev`'s one-time repair splits `.env` pins that share the legacy `pglite:.bos/db` literal into per-identity subdirs (idempotent; only the exact legacy literal; a rewrite is skipped if its target dir is occupied by a pin that stays). (4) `bos dev` preflight fails any remaining composition where two or more `*_DATABASE_URL` secrets resolve to the same pglite dir (in-memory exempt). (5) The regression-env dev-data guard refuses any `pglite:.bos/db` URL including per-slug subdirs. Scaffolded plugin defaults, dev overlays, and templates pin per-identity dirs; ADR 0044 records the decision and supersedes ADR 0038's shared-dir topology. Real data sharing is unchanged on `postgres://` (plugin secrets fall back to `API_DATABASE_URL` with `plugin_<slug>` schema isolation).

### Patch Changes

- def20e4: Export the db support types the migration-runner signatures reference — `DriftReport`, `MigrationReport`, `MigrationDatabase`, `RunMigrationsOptions`, `LoadMigrationsOptions` are now re-exported from `everything-dev/db` alongside the functions that consume them, so external consumers (the sync-owned plugin `src/db/layer.ts` template and any child workspace calling `runMigrations`/`detectDrift` directly) typecheck without local structural copies.

  Fixes #789.

- c2a2926: Dev-boot composition audit stops flagging coherent rc.38 children (surfaced by the opencrosspost.com boot — three divergence lines whose named repairs could never clear them):

  - Subpath singletons (`everything-dev/ui/auth`, `everything-dev/ui/i18n`) resolve through their base package's installed version when probed locally. The subpath has no own package.json or catalog row, so every child's ui/auth-ui remotes — whose bundles embed the subpath in their shared maps — printed `everything-dev/ui/auth@unknown` divergences forever, and the audit's own repair instructions (`bos deploy --packages ui` / `bos upgrade`) were no-ops for the actual half of the comparison.
  - The auth mirror (`plugins.auth`, added by config.ts mirroring `app.auth` as the plugin runtime's compose surface) no longer reports "missing from the release composition — it composes live, unpinned bytes" when the manifest records `app.auth`: the mirror composes app.auth's pinned bytes, and a recorded `app.auth` covers it. A mirror over an unrecorded `app.auth` is still a genuine provisioned line.

- 52370a9: Deleting `.bos/logs` mid-run no longer wedges the dev orchestrator in an ENOENT rejection loop. The dev log file sink now recreates the directory on a missing-dir write failure and retries once; when the path still can't be written (e.g. `.bos/logs` replaced by a file), entries degrade to drop-silently with a single warning instead of failing per line, and a later recovery resets the state. The writer's promise chain internalizes failures, so the fire-and-forget `logger.write` call site can never surface an unhandled rejection — which was the loop edge: each failed write rejected, the rejection handler logged through the (console-patched) bridge back into the pipeline, and every ingested line enqueued another failing write. The orchestrator's `unhandledRejection`/`uncaughtException` handlers now use the real console captured at module load, so rejection reporting can never re-enter the pipeline through `patchConsole`.

  Fixes #791.

- 81ba11a: `bos dev` no longer registers ports it never owned. The teardown port registry is populated from the resolved runtime config, so remote extends-chain entries (auth/ui/plugins served from `https://` URLs) contributed their derived implicit ports (443/80) — every shutdown then probed them, reporting a false "Port N still bound after teardown" attributed via lsof to an unrelated process (Chrome's network service on 443). Registration now mirrors the planner's allocation gating: only `source: "local"` services are registered, which also stops `bos kill` from refusing to unregister with "ports still bound after kill: 443" and keeps `claimedPorts()` clean.

  Fixes #790.

- Updated dependencies [7363c4e]
  - better-near-auth@2.0.0-rc.7

## 2.0.0-rc.38

### Minor Changes

- e633d93: The approved boot snapshot's wire schema ships as the `everything-dev/snapshot` subpath (ADR 0041): a persisted, verified serving state — runtime ref, authorizing manifest tag, pointer fingerprint, the resolved published config, the pinned-remote mirror, and the deploy-record key — written on adopt so a restart can serve the approved composition during a registry/CDN outage. Schema and path helpers only; the coordinator and boot-path wiring follow in the boot-snapshot sprint's next tickets.
- bde5817: `bos lock` — freeze the resolved composition into `bos.lock.json` (ADR 0042). The command resolves the authored config through the full extends chain + release stamping (the same resolution session the deploy train uses) and writes the lockfile atomically; `bos lock --check` re-resolves and exits 1 on drift for CI. The runtime map gains lockfile provenance: when a lockfile exists, the generated map carries its fingerprint, release, and resolved-at, and names every source/backend whose serving digest differs from the frozen one (`lockfile.drift`) — the explainer can no longer drift silently from the frozen composition. `everything-dev/lockfile` gains `readLockfileIfExists` and the shared `writeLockfile` producer seam.
- c797040: `bos promote <block-height>` — activate a recorded deployment without rebuilding (ADR 0042 ticket 05, absorbing the unified-rollback plan): the same SRI-verified, boot-checked, pointer-restoring republish as `bos rollback --version`, framed as promotion — no rolledBackFrom brand on the payload, an already-live target is an idempotent no-op rather than a refusal, and the version is required (promotion targets a record, not "previous"). The lockfile consumption rides the train's ticket-04 leg: the promoted composition is frozen into bos.lock.json atomically after confirm, and the deployment record named its digest all along. The Railway image leg stays in CI's deploy workflow (the CLI holds no Railway credential); the config/pointer/lockfile plane is complete from here.
- e633d93: The composition lockfile's wire schema ships as the `everything-dev/lockfile` subpath (ADR 0042): `bos.lock.json` freezes one runtime's exact composition — the pinned descriptors and bare plugin refs in walk order, optional shared-singleton and contract records, and a fingerprint that equals the pointer fingerprint of the frozen config and recomputes from the stored record alone. Schema and path helpers only; the `bos lock` producer and boot consumer follow in the composition-lockfile sprint's next tickets.
- fc552a6: Registry starts consume `bos.lock.json` (ADR 0042 ticket 03): when a lockfile is present for the booting runtime, its frozen remote coordinates are the boot's authority — missing pins are stamped from the frozen descriptors and drifted coordinates are overridden, with every stamp and disagreement reported as a loud warning in the start summary. The boot never fails because of the lockfile — enforcement lives in CI via `bos lock --check`. The `everything-dev/lockfile` surface gains `applyCompositionLockfile` (pure application: stamping, drift reporting, runtime-ref guard).
- f015cb3: The deploy train freezes the composition it publishes (ADR 0042 ticket 04): every publish composes `bos.lock.json` from the exact publish payload and writes it atomically (healed on already-published idempotent runs), and the per-deploy audit record (`deploys/<ts>.json`) names the lockfile's content digest and fingerprint — a deployment record now answers "what exact composition was live". `everything-dev/lockfile` gains `digestOfLockfile` and the sync `writeLockfileSync` (the train's publish path is sync-fs). The registry's fingerprint module consolidates both identity hashes: `pointerFingerprint` remains THE composition identity (lockfile, deploy records, watch change-detection); `deploymentFingerprint` (the serving-generation payload hash, moved here from the host) is documented as derived from the same remotes after entry resolution — their semantic merge stays a recorded seam, since both sides of every existing comparison must move together.
- 7e8575d: The two-plane boot, staging leg (ADR 0043): the deploy train now writes the approved boot snapshot for the composition it just confirmed live — stamped with the release thin tag (when the release leg ran) and the lockfile's content digest — so restarts of the published runtime boot from the staged state instead of resolving. Non-fatal like every provenance leg. `everything-dev/snapshot`'s `bootSnapshotOf`/`BootSnapshotSchema` gain the optional `lockfileDigest` staging stamp (the identity tying an approved generation to the deployment record that named it — enforcement deferred; the strict-reader downgrade window is accepted per the ADR 0040 posture). The ADR names the contract: the control plane (registry + train + CI) produces and activates; the application runtime starts from a digest-verified artifact, converges through the watch, and stays fail-loud for fresh activations. Remote-tier staging rides the hosting adapter later (recorded seam).

### Patch Changes

- 741fe1a: Registry starts gain the approved-snapshot boot rung (ADR 0041): every verified generation is persisted (`.bos/snapshot/<account>/<gateway>.json`, `BOS_SNAPSHOT_DIR` overrides the root) by the host's snapshot coordinator on adopt — and by `bos start` itself when it resolves the registry cold — so a restart during a registry/CDN outage boots from the last verified composition, with a loud warning in the start summary; the pointer watch adopts the published config the moment the registry returns. A definitive "no config published" still fails loud; a corrupt or fingerprint-mismatched snapshot refuses instead of serving; `BOS_SNAPSHOT_BOOT=never` disables the rung. The `everything-dev/snapshot` subpath gains `readBootSnapshot`, `verifiedBootSnapshot`, and `BootSnapshotIntegrityError`.
- fefd0a0: The host's /health carries composition provenance for the approved-snapshot boot rung (ADR 0041): a `snapshot` block reports whether the process booted from the persisted snapshot, whether the pointer watch has adopted a published generation since boot, and whether the boot is still degraded (snapshot-sourced, not yet adopted). The overall status stays "ready" — degradation is provenance, not readiness — and the marker clears the moment the watch adopts. `bos start` stamps the host process with the marker env only when it actually served the snapshot.
- af52791: Publish confirmation now treats a failed on-chain execution as the designed success state: the registry namespace is codeless, so publishes execute with `CodeDoesNotExist` and the transaction classifier maps near-kit's typed errors (execution failure → included, consumed nonce or missing publish key → terminal with a `bos login --key` repair hint, chain-unknown → grace window) instead of regexing messages. The content read-back also outranks the transaction probe — a "dropped at broadcast" verdict can only be emitted after the registry content check failed to verify in the same iteration, never before a verify.
- 4d16ba1: Publish confirmation now queries the submitted transaction's status: rejected or dropped transactions fail fast with their on-chain fate instead of a generic "registry serves a different value" timeout, and a transaction that will never apply is retried once with identical content (fresh nonce) before the deploy fails.
- 4d16ba1: The release deploy's post-publish smoke now decodes the `manifest.json` pointer through the thin-tag schema (`version`) instead of the pre-cutover field name (`frameworkVersion`), so release trains after the registry wire cutover verify the published pointer instead of always failing with "release pointer serves nothing" and rolling back a good config.
- ebbaaf2: `bos deploy --wallet` now parses (the deploy schema was missing the `wallet` field that publish and rollback already had — the gasless NEP-366 relay path was unreachable from the deploy command). The signing stack also honors `NEAR_RPC_URL`: near-kit's default mainnet RPC (free.rpc.fastnear.com) currently accepts signed broadcasts and silently drops them post-acceptance, so publishes can pin the signing stack to an endpoint with a real transaction pool (set `NEAR_RPC_URL=https://rpc.mainnet.near.org`).
- 2f7902c: Stop the init/sync copy from carrying `*.gen.ts` artifacts into child projects, and make contract-type generation degrade to the `.bos/generated/auth` stubs when auth resolution fails instead of skipping the write. Together these fix child typechecks failing with `TS2307: Cannot find module '.../auth/src/auth-export.ts'` when a stale root-authored `plugins/_template` gen file leaked into the scaffold and a transient auth-registry outage prevented regeneration.
- 64763ca: The deploy preflight verifies the signing key's on-chain health before the build train runs: the key must exist on the publisher account and be scoped to `__fastdata_kv` on the registry namespace with enough remaining allowance for one publish (300 Tgas prepaid). A rotated or exhausted key now fails in seconds with the exact on-chain repair command (`near account add-key …`) instead of surfacing after a full build as a broadcast that never appears on-chain. The confirmation classifier also recognizes the chain's real not-found shape (`UNKNOWN_TRANSACTION`), so a dropped broadcast again reaches the terminal verdict and its one identical resubmit instead of timing out generically.
- abb3596: The deploy preflight checks the publish account's balance before building: a publish whose account cannot cover the gas prepayment now fails in seconds with the exact amounts and a top-up hint, instead of dying hours later as a silent "dropped at broadcast". Broadcasts surface the pool's admission verdict (`NotEnoughBalance`, stale nonce) at submit time instead of fire-and-forget, registry writes attach 30 Tgas instead of 300 Tgas (shrinking the prepayment lock 10×), and the function-call key allowance floor follows.

## 2.0.0-rc.37

### Minor Changes

- 602545a: Registry wire cutover (ticket 10): `manifest.json` thin tag + `versions/<v>.json` records, strict no-alias resolution

  The registry wire cuts over atomically with this release. **Old CLIs fail loud until `bos upgrade`** — a child below the cutover floor resolves nothing and is told to upgrade.

  **New keys** (the old `platform.json`, `platform-versions/`, and `manifests/` keys are abandoned in place — FastKV is immutable, never written again):

  - `apps/<account>/<gateway>/manifest.json` — the thin tag: `{ schemaVersion, version, digest }`; the digest pins the record's exact bytes
  - `apps/<account>/<gateway>/versions/<v>.json` — the full manifest, immutable
  - `apps/<account>/<gateway>/deploys/<ts>.json` — the per-deploy audit record

  **Strict no-alias cutover**: resolution speaks only the new format. An extends target still publishing the pre-cutover composition is rejected loud: "the runtime you extend publishes a pre-cutover composition — it must redeploy on ≥ 2.0.0-rc.37". No dual-read, no legacy parser in the core. The resolution machine verifies the thin tag's digest against the fetched record's bytes — a mismatch is an `integrityFailure`, never a silent pass.

  **Manifest + config wire**: the manifest's `slots:`/`pin:` maps are now `remotes:`/`digest:`; stamped config entries carry `digest:` (republishes scrub legacy `pin:` stamps). The compat floor never sits below the cutover release — pre-cutover children cannot parse the wire.

  **Operator notes**:

  - Run `bos upgrade` on any child before (or immediately after) the parent's first post-cutover deploy; until then the child fails loud with exactly that instruction.
  - The release train writes the version record + flips the thin tag in one atomic FastKV write; publish confirmation now verifies both legs byte-equal before the publish counts.
  - `bos manifest` (`--check`) replaces the retired `bos platform manifest` surface.
  - The compat window's non-release freshness gate now compares against the published version record the tag names (the full manifest no longer rides the pointer).

### Patch Changes

- 7b0a5c6: `bos platform manifest` is removed — the command is **`bos manifest`** (no alias; `--check` semantics unchanged). The mf-check compat section and its result field are labeled `manifest`, and the local manifest cache moved from `.bos/platform-manifest.json` to `.bos/manifest.json` (the stale file is deleted on the next `bos upgrade`).
- e600338: The authored config's `platform:` pin field is renamed to `release:` — run `bos upgrade` to migrate; the upgrade rewrites the key surgically and stamps the current chain release.

  `bos upgrade` no longer dies on the pin it exists to move: the release is chosen fresh from the registry (never from the offline cache), the target release's version record is verified before anything mutates, and a child authored against a release whose record is absent upgrades anyway — the stranded-pin state is repaired, not refused.

  The upgrade install now handles pnpm's supply-chain holdback: a stale lockfile entry naming a fresh framework release is repaired automatically (exclude posture reconciled, lockfile regenerated, one retry) instead of failing with the raw `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` dump.

  Fixes the version-record read double-prefixing its registry key (`apps/a/g/apps/a/g/...`), which made every pinned release unresolvable while its record sat published — the stranded-pin incident.

- 1c26350: Fix the scaffolded child api template (`.github/templates/api/`): the slim shell declared only the `API_DATABASE_URL` secret while `plugin.dev.ts` also wrote `BETTER_AUTH_SECRET` (a secrets-vault concern only the platform root's api consumes), and the shell's `initialize` passed the connection string where `DatabaseLive` expects the plugin config object. Fresh `bos init` children with an api override now typecheck against the live root's published contracts — surfaced by the init.full integration gate after ticket 04 repointed its parent to the production root (the previously stale deployed auth contract had been self-skipping that assertion).

## 2.0.0-rc.36

### Minor Changes

- 2d6be1f: Consumers collapse onto the registry primitive. The `everything-dev/fastkv`
  subpath export is removed (no shim, strict cutover policy) — import
  `everything-dev/registry` instead; `fetchDeployManifests`,
  `fetchBosConfigFromFastKv`, and the transport helpers remain reachable from the
  root export, and `fastkv.ts` now delegates to the client + key model so absent
  and unreachable registry reads are finally distinct (`RegistryError` propagates
  where every previous fetcher collapsed into "No config found" — that message is
  preserved for absent reads). The pre-cutover wire keys
  (`platform.json`, `platform-versions/<v>.json`, `manifests/<ts>.json`) are
  derived in exactly one file (`registry/pointer.ts`); the deploy train's inline
  derivations and the legacy `getPlatformManifestKey`/`getPlatformVersionSlotKey`
  helpers are gone. The post-publish smoke on release trains reads the pointer
  and fails the leg — rollback engages — when it doesn't serve the version just
  published.

### Patch Changes

- ead04cb: The release-pointer reads fetch the runtime-prefixed wire key exactly once.
  `readPlatformPointer` / `readPlatformVersionSlot` passed a full key into
  `fetchRegistryKey` (which wraps with `apps/<account>/<gateway>/`), so every
  pointer and version-slot read resolved a double-prefixed key that can never
  exist and returned null — the Nov-03 release-train deploy failed its smoke
  leg on this ("release pointer serves nothing") and rolled back, and the
  version-slot immutability check silently passed, burning the rc.35 slot.
  Pointer keys are now derived from their relative forms in one place
  (`registry/pointer.ts`), the release leg's pointer flip verifies as a
  confirmed leg of the publish-confirmation machine (retry-until-deadline
  through the pre-cutover transport, the wire key named on timeout), and
  unit tests pin the exact read URLs so the seam gap that hid this cannot
  reopen.

## 2.0.0-rc.35

### Minor Changes

- 548ba57: The registry primitive's consumer surface: a new `everything-dev/registry` export
  (the typed key model, the one transport, the resolution machine behind
  `RegistryClient`), and `plugins/registry` becomes the typed consumer surface —
  discovery/claims/metadata re-pointed onto the client, new `getManifest` and
  `resolveRuntime` routes, and the client composed in-process via `servicesTag`
  (host/api/plugins consume it without HTTP). The tsdown entry for the new subpath
  ships with the export, so production-conditions builds (containers, plugin bundles)
  resolve it the same way development does.

## 2.0.0-rc.34

### Minor Changes

- 7aee23f: The registry resolution state machine and the cache stand-in layer: `resolveRelease`
  (`Pinned | Latest → Resolved | Unresolved`) with the digest chain (thin-tag digest
  verified against the fetched record's bytes), a structured `Unresolved` reason
  (`absent | unreachable | integrityFailure`) carrying the dead-end diagnostic — what
  the tag serves, the chain walked, and the terminus's last write — and the #546 cache
  stand-in (`hit | stale | miss`) that serves unreachable reads only. The pinned
  resolution scans the extends chain's immutable version records, so a root release
  never strands a child pin (#574). `resolvePlatformManifest` survives as the machine's
  compatibility adapter with exact old semantics.

## 2.0.0-rc.33

### Patch Changes

- 28ae09b: Upgrade coherence: exact-pinned release catalogs, fail-loud install drift, a drizzle-config sync guarantee, and the retired postinstall typegen scrubs from child roots.

  - The platform release manifest freezes its catalog to the exact versions the release was built with (workspace package versions for framework rows, lockfile resolutions for range rows; unknowable rows keep their authored range). Children install these rows verbatim, so `pnpm install --force` during `bos upgrade` can no longer float a framework package past the release its platform pin names — the mixed tree that synced rc.30 template bytes (calling the since-removed `drizzleCredentialsFor`) against rc.31 packages and failed every build. Both publish homes (FastKV + in-image) compose through the same `resolveExactCatalog`, keeping the byte-identity invariant.
  - `bos upgrade` fails loud before the migration phase when the installed framework version escapes the release target, naming the drifted rows and the remedy; legacy range rows only violate when the installed version escapes the range, so pre-exact trees keep upgrading.
  - Template sync now maps `plugins/<key>/drizzle.config.ts` for plugins that carry a config without `src/db` (config-only plugins were stranded on stale template bytes), and a guardrail test pins every plugin copy byte-identical to the api template.
  - `migrateChildRootPackageJson` deletes the retired `postinstall: bos types gen` script by value on the next migration — it ran before the child's local workspace packages were built and crashed with a stack trace on every fresh install; `bos dev`/`build`/`typecheck` regenerate types.

## 2.0.0-rc.32

### Patch Changes

- 74e9cbe: Release-train sequence hardening: Deploy's preflight npm gate now waits for the Release workflow's publish instead of refusing in the same-push race window (bounded 15-min poll, cache-busted version endpoint, registry outage still warns without blocking); the changesets version PR fast-paths its CI even through the merge queue when the batch diff is release-mechanical (`scripts/version-only-diff.mjs` — version/internal-range package.json lines, changelogs, `.changeset/**`, lockfile, generated catalog baseline); the Release workflow engages auto-merge on the version PR for zero-touch releases (the `hold-release` label parks a big scope in the same release), and its concurrency drains superseded runs so the bot-branch force-push race self-heals.

## 2.0.0-rc.31

### Minor Changes

- 68642d2: Upgrade/audit correctness for pinned children — the opencrosspost rc.30 regression class:

  - **The release-plane audit's "what does this runtime compose" probe now reads the pnpm-workspace.yaml catalog.** It previously read only the legacy `package.json#workspaces.catalog` location and fell back to root `node_modules/<pkg>` (absent under the isolated linker), reporting every shared singleton as `@unknown` — a coherent pinned plane rendered as a wall of false divergences ("app.ui was built against react@19.3.1, this runtime composes react@unknown").
  - **Honest provisioned/uncomposed slot reporting.** A manifest slot the merged config does not compose (a child declaring its own `plugins` domain wholesale-replaces the inherited one) is now an informational "not composed by this config" note — no longer the unactionable "run bos upgrade to inherit". The genuinely-provisioned case (a config slot the pinned manifest lacks, composing live unpinned bytes) is now detected and reports "run bos upgrade to re-pin and claim it".
  - **Correct repair commands for owned slots.** Slot paths are not publish keys: `app.<key>[.ui]` slots now name `bos deploy --packages <key>` (they were never publishable via `bos plugin publish`), and `plugins.<id>[.ui]` name `bos plugin publish <id>`.
  - **`bos upgrade` realigns owned slots itself.** After a framework version delta, the migration phase audits the freshly resolved plane and republishes owned slots still built against the old chain through the scoped deploy train (`bos deploy --packages …`), best-effort — no stored publish session (or a failed republish) degrades to the printed hand-repair instruction without failing the upgrade. `--no-realign` opts out.
  - **No more interactive `pnpm approve` on fresh installs.** `bos init` and `bos upgrade` run `pnpm approve --all` after installing, persisting the pnpm ≥12.11 permissions policy (dep-shipped agent skills, build scripts) into pnpm-workspace.yaml so every later install is prompt-free. Best-effort: older pnpm without the command is a no-op.
  - **`--json` output is machine-parseable.** The CLI banner no longer prints on `--json` invocations — it corrupted stdout for anything piping `bos upgrade --check --json`.
  - **Chain-composed plugins receive the platform root secret.** The host's plugin secrets assembly unions the declared secret list with `BETTER_AUTH_SECRET` from the environment — every plugin's secrets schema requires it (the vault derives the runtime KEK from it), but a published `app.auth` fragment carries only the slot's own operational secrets, so a consumer composing the production auth slot failed its schema validation with the per-run generated secret unreachable.
  - **The consumer rc gate** (`fresh-init-dev`): the release a consumer resolves must scaffold a fresh child the way `bos init` really does — pin and catalog from the published platform manifest, framework packages resolved through the extends chain — install prompt-free, resolve its pin against the extends chain, and boot under `bos dev` cleanly (no release-plane divergence block, no shutdown noise, graceful quit), with strict zero-divergence assertions. Local-only for now (skipped in CI, child linked to the local framework): the shipped rc.30 bytes still carry the consumer-facing defects above and the root's live config composes plugin slots the rc.30 release manifest does not record — flip the skip back to CI-only once a release ships the fixes and records the live slots.

- 812b98a: Flatten the db surface: `agent-connect` moves onto the standard `databaseLayer` seam, and `everything-dev/db` becomes a curated, audited interface.

  - `plugins/agent-connect`'s hand-rolled db trio (`src/db/index.ts` / `layer.ts` / `migrate.ts`) — a verbatim copy of `databaseLayer`'s boot sequence that was never sync-managed and rotted (its stale comment claimed `bos sync` copied it) — is replaced by the standard 36-line seam every other plugin uses. `DatabaseLive(config)` now takes the initialize input; behavior (namespaced `plugin_<slug>` schema, journal, drift handling) is unchanged.
  - `everything-dev/db` drops `export *` (9 modules, ~47 exports) for an explicit curated list: workspace-config resolution (`resolveDatabaseUrl`, `workspaceIdentityFromModuleUrl`, `PGLITE_DEFAULT_URL`), the layer seam (`databaseLayer`, `loadMigrations`, `runMigrations`, `detectDrift`, `DatabaseError`, `LoadedMigrations`, `Migration`, `MigrationStorage`), the test kit (`createDatabaseDriver`, `getMigrationStorage`, `pluginMigrationSlug`, `pluginSchemaName`), and `suppressPgQueryQueueDeprecation` for the host. Removed exports had no external consumers; the superseded `isRetryableMigrationError` is deleted.
  - The pglite defaults (`pglite:.bos/db`, `pglite::memory:`) are single-sourced in `packages/everything-dev/src/db/defaults.json` — the framework's own consumers (`binding.ts`, `services/infra.ts`, deploy smoke, regression env) read it instead of repeating literals. Scaffolded plugin defaults and init templates deliberately keep frozen copies: a database location is pinned at init, it must not silently follow a framework upgrade.

### Patch Changes

- 812b98a: Drizzle-kit configs are static `dialect: "postgresql"` — remove `drizzleCredentialsFor`. drizzle-kit 0.31 has no `pglite` dialect (its config schema validates against `postgresql|mysql|sqlite|turso|singlestore|gel`), so the URL-scheme-driven dialect switch produced configs that failed drizzle-kit's own validation and never typechecked against `defineConfig`. Every workspace `drizzle.config.ts` now hardcodes `dialect: "postgresql"` and passes the resolved `*_DATABASE_URL` through as-is — any plain `postgres://` DSN works unmodified. The zero-config `pglite:.bos/db` default remains a runtime-driver concern only (boot migrations); `db:push`/`db:studio`/`db:migrate` require a configured postgres URL and fail loudly at connect time otherwise.

## 2.0.0-rc.30

### Patch Changes

- 31fa1a4: CI economy overhaul: the `main` ruleset now routes every merge through the GitHub merge queue (one full-suite run per batch against the real merged tree, required check `CI gate`), CI no longer re-runs on push to `main`, and the changesets version PR fast-paths to an all-skipped green run instead of paying the full regression matrix over a package.json-only diff. Deploy and Release trigger directly on push and gate themselves (tip guard, runtime-relevance diff, merge-queue provenance with a `workflow_dispatch --force` escape hatch), and the never-run `test:regression:backcompat` tier runs on a nightly schedule (`backcompat-nightly.yml`).
- 284000d: The release plane moves to consumer boot: every `bos dev`, host boot, tenant resolution, and type generation run of a platform-pinned runtime now stamps its inherited config slots (`app.*` **and** `plugins.*`) with the pinned release's recorded `{ production, pin }`, instead of extending-merging the parent's live config pointer — production, local dev, and compile-time contracts resolve the same co-versioned bytes, so a parent's rc.N+1 publish no longer skews a pinned child's composition (the rc.27-pinned child whose auth bundle moved underneath it). The stamp core moves to `services/resolution/release-plane.ts` (one implementation; the deploy payload seam unchanged — `allowCreate` keeps #679 semantics); post-release provisioned slots are omitted and surfaced for the dev audit rather than silently live-followed; pre-`slots` releases degrade to exactly today's behavior, and per-session release resolution is shared between the plane and the dev upgrade notice.
- a140fba: The dev chain audit closes the loop: a successful `bos dev` boot fetches each composed remote slot's version-manifest and compares its embedded **strict singletons** (critical names per the shared-dep specs — `every-plugin`, `effect`, `@orpc/*`, the UI flips) against the versions this runtime actually composes; divergences print one line per slot with the ownership-correct repair — inherited → `run bos upgrade`, owned → `run bos plugin publish <key>`, and slots provisioned upstream after the pinned release print "run bos upgrade to inherit". The audit never blocks boot and reads no npm. It is the user-visible face of the compat machinery: same strict-singleton law as the training gate (critical ⇒ exact), slot payloads, and boot guard, so one mismatch reads the same in the train and on screen.

## 2.0.0-rc.29

### Patch Changes

- 84b5028: Surface the upgrade path at child dev boot: when the resolved chain head is a newer release than the runtime's authored `platform` pin, `bos dev` prints the lag with the `bos upgrade` repair — instead of waiting for a load-time skew to explain it. FastKV's pointer only advances when a release leg completes, so the notice never fires mid-train; a lagging pin always means the new chain is already servable.
- 5d581d5: Gate non-release deploys against the live compat window: when the platform pointer stays put, the upload leg now refuses bundles whose embedded singleton versions diverge from the published release manifest's `sharedDeps` — a chain that moved mid-version (a catalog bump without a version bump) previously landed skew on every pinned child while every in-train version stamp agreed. Failed legs surface the offending rows with the release-train remediation; the release leg itself is unchanged (it repins the window with the chain).
- baff734: Keep the v2 migration's catalog baseline in lockstep by construction: the baseline moves to `everything-dev/src/services/scaffold/upgrade-audit/steps/v2-catalog.ts` (verbatim mirror of the parent workspace catalog), regenerated by `pnpm run sync-catalog` alongside the parent catalog rows with a write self-check, so release-train version bumps no longer re-stale it. The mirror itself is refreshed (every-plugin 3.0.0-rc.15, everything-dev 2.0.0-rc.28, better-near-auth 2.0.0-rc.6), `migrate-pnpm` imports it privately, and the drift error names the exact rows to copy or delete.

## 2.0.0-rc.28

### Minor Changes

- e8fc814: New plugin: the Agent Connect control plane — every signed-in user gets an owner-controlled agent account on the NEAR Intents Agent API (https://api.agentsonintents.com). The owner signs the rules once with their wallet; agents hold revocable `ngt_` grant tokens that only act inside the owner-signed policy. The plugin consumes `@near-intents-agent-api/sdk` (catalog-pinned, the only protocol dependency — route outputs are the SDK's own types, never re-declared) and adds only platform concerns: session ownership via the auth context, the sealed grant-token vault (HKDF-SHA256 → AES-256-GCM, never sent to a browser), the pre-send intent ledger (persist before send; prepare routes accept an optional client idempotency key — same key replays the stored intent or resends the stored request, cross-type reuse conflicts), submit and status polling share one reconciliation path (a later success applies the same local effects as an immediate one), and the oRPC surface (`agent/create`, `agent/list`, `agent/{id}`, `agent/intents/prepare|submit|status`, `agent/{id}/grants`) which exposes the domain to REST and MCP through the host's OpenAPI mounts. Owner intents follow the BFF split — prepare returns `intent.payload` + preview, the browser signs via better-near-auth's `signAgentIntent`, submit carries the wallet's output. Dormant until `NEAR_INTENTS_AGENT_API_KEY` is configured; own `plugin_agent_connect` schema (`AGENT_CONNECT_DATABASE_URL`, pglite default); `AGENT_CONNECT_ENCRYPTION_KEY` isolates the vault key.
- 8c916ff: Second catalog leg: react/react-dom 19.3.1 (strict singletons — floating children realign via `bos upgrade`), effect 4.0.0-rc.118 with the vendored clone retagged and the unstable/http subpaths promoted to effect/http/\*, alchemy 2.0.0-beta.83 (beta.84 removed the Docker/Util surface), module-federation 2.9.2, tanstack query 5.104.5 / table 9.3.1 / form 1.33.5 / intent 0.5.6, zod 4.6.7, yaml 2.9.1, drizzle patches.
- 680ea78: PGlite is the only local database — docker-compose is retired (ADR 0038). The zero-config dev default is now a persistent, file-backed PGlite data dir (`pglite:.bos/db`, per workspace process), so concurrent local projects can never collide on DB ports and data survives restarts without any `.env`. `bos dev` migrates leftovers once: compose-era `postgres://everythingdev:…@localhost:543x/…` URLs in `.env` are rewritten to the pglite defaults and a scaffold-shaped `docker-compose.yml` is relocated to `.bos/compose-retired/`. `db:*` commands work against pglite (drizzle-kit pglite dialect selected by URL scheme); the CLI/scaffold drop the compose template, `dev:postgres*` scripts, post-init docker prompt, and preflight auto-start; regression tests and the deploy smoke run on pglite (`TEST_DATABASE=postgres` + an external URL remains the parity escape hatch). Production `postgres://` URLs are unchanged.

### Patch Changes

- 282ede6: Auth plugin surfaces rate-limit and client-IP configuration (#688). New authored variables under `auth.variables`: `rateLimit: { enabled, window (seconds), max, storage: "memory" | "database" }` and `ipAddress: { ipAddressHeaders, trustedProxies }`. A new `rate_limit` table backs `storage: "database"` — the multi-replica option, since in-memory buckets are per instance (migration applied on boot). `trustedProxies` is strictly opt-in: Better Auth walks the forwarded chain right-to-left and takes the first untrusted address, so list your proxies' own addresses, never a range that also covers clients (#338). Deployments behind appending proxies (Cloudflare + Railway) should name a single trusted header (`cf-connecting-ip`, `x-real-ip`) — the default `x-forwarded-for` cannot resolve a client IP through an untrusted comma-chain, which is why the boot WARN fell back to a shared per-path bucket. Absent configuration leaves Better Auth's defaults unchanged; `BETTER_AUTH_RATE_LIMIT_DISABLED=1` still wins. The root runtime's canonical posture in `bos.app.ts` is `ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] }` with no `rateLimit` — library defaults stand; the root is Cloudflare-proxied, children inherit it through `extends`, and each deployment can override.
- 8c916ff: Bump the platform catalog: better-auth 1.7.7 → 1.7.14 (with @better-auth/\*), @orpc suite 2.0.0-beta.35 → 2.0.0-beta.45 (`PublisherResumeOptions` takes `ttl` in milliseconds instead of `seconds`), @tanstack/react-router 1.170.32 → 1.170.46 (router-core 1.171.39, router-plugin 1.168.48, router-generator 1.167.46), and the Effect toolchain trio in lockstep (@effect/tsgo 0.63.0, oxlint 1.90.0, oxlint-tsgolint 7.0.2005). The pnpm pin moves to 12.16.1.

  Overrides now reference the catalog through pnpm's `catalog:` protocol so shared-dep pins cannot drift from the catalog (#659/#682); `bos upgrade` reconciles child overrides, propagates the pnpm pin forward-only to existing v2 children, and regenerates the framework `minimumReleaseAgeExclude` rows from the catalog with `minimumReleaseAgeExcludePrune` enabled — the list replaces instead of accumulating. The v1→v2 migration's `V2_CATALOG` baseline is drift-guarded against the parent catalog (row-for-row, both directions), closing #650's outdated-catalog vector.

- 680ea78: Concurrent `bos dev` sessions in one config dir no longer crash artifact generation: `.bos/bos.resolved-config.json` is now written atomically (tmp + rename) so a sibling session never reads a torn file, and the contract-bridge stale sweep removes gen files with `rmSync(…, { force: true })` so a file vanishing between the existence check and the removal no longer fails the boot with `ENOENT … lstat`.
- 024e9c7: Release-scoped slot stamping no longer skips a slot the child only configures. A child that sets `auth: { variables, secrets }` (or a remote-only `api: { variables, secrets }`) had that slot counted as authored, so the deploy train left it unpinned and the auth server (or api) kept following the parent's live config pointer — under a host and auth UI pinned to the child's release. A slot now counts as authored only when it names a code source (`production`, `development`, `pin`, `extends`, `proxy`, a bare plugin ref, or `ui: false`); configuration-only entries get the release's `production` + `pin` stamped with their `variables`/`secrets` kept. Affected children pick this up on their next deploy after upgrading.
- 2f72431: Auth plugin onboard page: a rescan by someone who has left the community now says they're no longer a member instead of "You're in". The page checks a fresh organization list against the redeemed organization ID, clears a stale active organization, and shows a retryable error if the check fails. The redeem's refusal for a member who left now carries `data.action: "rejoin-organization"`. Child apps can configure the joined screen through the `onboard` auth variable: `links.next`/`links.home` (with an `{organizationId}` placeholder) and `links.explore` for the success and error panels (defaults stay `/build`, `/dashboard`, `/explore`; `next: false` hides the build link), plus `community.url`, an app endpoint that returns the joined community's page and channels for a "Visit {community}" button and channel links.
- 86eb1df: SSR session resolution is tri-state and never round-trips the public edge on the hot path (#689). The host's per-request in-process `getContext` resolution now distinguishes **unresolved** (no auth plugin, or resolution failed → `undefined`) from **authoritative sign-out** (getContext succeeded with no session → `null`). The SSR query-cache seeding follows: authoritative null seeds the cache (the same explicit signed-out entry sign-out writes), undefined leaves it empty so the guard's fetch still runs — closing the #527 failure mode where a wedged auth resolution redirected signed-in users to /login without ever fetching. A server-side session-fetch failure degrades to a signed-out render instead of failing the whole document: an edge rate-limit or block page can no longer 500 every SSR page for every visitor.
- 25aab41: Keep the v2 catalog baseline in lockstep with the parent workspace catalog: add the `@near-intents-agent-api/sdk` row to `V2_CATALOG` so v1→v2 child migrations no longer strip it, and point the lockstep drift error at the exact parent rows to copy or delete in `migrate-pnpm.ts`.
- Updated dependencies [e8fc814]
- Updated dependencies [8c916ff]
- Updated dependencies [150b092]
  - better-near-auth@2.0.0-rc.6
  - every-plugin@3.0.0-rc.15

## 2.0.0-rc.27

### Patch Changes

- ccaa284: Hotfix for the rc.26 slot-stamping incident: the deploy train now stamps only `app.*` slots (the base-runtime slots children never author — auth, host) from the release manifest's slots map. Plugin slots were being stamped into the child's leaf payload, which both expanded a declared-plugin child's composed plugin set to the whole parent set (violating the extends contract — a child's declared `plugins` object owns the entire plugin domain via a wholesale replace) and produced schema-invalid `plugins.<id>.ui` records (stamped ui entries carry no required `name`, and the wholesale replace never fills it) — blocking every child with authored plugins from deploying. Children pinned to rc.26 with authored `plugins` are CI-blocked until they run `bos upgrade`; live apps are unaffected (the boot-check refused the publish before any registry write).

## 2.0.0-rc.26

### Minor Changes

- 471188b: Release-scoped extends inheritance + deploy-time composition gate — a platform-pinned child can no longer be skewed or degraded by the parent publishing a newer framework release. The release manifest records its own slot-pin map (`slots`, additive), and the deploy train re-points every inherited slot (e.g. `app.auth`) the child does not author at its pinned release's bytes instead of the parent's live config pointer; the same train now cross-checks the extends-merged shape on shared singletons (the boot guard's mirror) and runs the platform compat check against the child's own pin, failing the publish with the `bos upgrade` remediation named instead of shipping a broken composition.

### Patch Changes

- 8c19959: Unify the five hand-rolled semver comparators into one rc-aware module (utils/semver): the platform compat gate now orders prerelease versions (a child pinned below the release's prerelease compat floor or ahead of the published release is flagged instead of silently passing), exact shared-dep pins are enforced in the deploy truth gate, and a version with a longer prerelease no longer fails caret constraints it satisfies.

## 2.0.0-rc.25

### Patch Changes

- 1e43560: Dev-boot readiness probes no longer wedge: `probeHttpOk` awaited `fetchRaw`'s nested `Effect.runPromise` from inside the probe fiber, which intermittently stalled the boot until the 90s probe deadline. The probe (and the host-manifest fetch) now run Effect-native with the same deadline and fail-loud semantics. Also: the dev session's graceful-shutdown force backstop is a forked `Effect.sleep` fiber (`forkDetach`) instead of a raw `setTimeout`, and a new unit suite (`tests/unit/dev-session-processes.test.ts`) drives the real `runDevSession` against real detached children and watcher grandchildren to lock the process-death contract at unit speed.

  The Go framework regression suite boots the confined death-contract fixture (`tests/regression/fixtures/death-contract` — a minimal authored config whose five services are fake node servers) for every test but one, cutting the suite's boots from 60–120s of full-stack webpack each to ~4s (the orphan test went 213s → 4.6s); the remaining full-stack boot (`sigterm`) keeps proving the real rspack/rsbuild watcher shape dies. CI runs the suite with two stack slots instead of serial and a 12-minute timeout instead of 35 — the RAM-saturation failure class is gone.

- ac9f906: Let a plugin entry set `ui: false` to drop the ui attached from the app it extends. A consumer of another app's plugin otherwise loads that app's whole UI on every page, and two core UI containers both named `ui` collide on the page (#636).

## 2.0.0-rc.24

### Patch Changes

- 3e53023: The pre-publish gate validates the extends-merged boot shape; children deploy and roll back again

  - Regression fix for the rc.23 gate (#625): it validated the canonicalized **leaf** payload against `BosConfigSchema`, whose `app` slots (`host`/`ui`/`api`) are required — but extends children legitimately author none of the host slot and inherit it at boot. Every child full deploy (and config-only publish) failed post-build with `app.host: Invalid input: expected object, received undefined`, publishing nothing. The new `verifyBootPayload` boot-check (`resolution/boot-check.ts`) re-runs the consumer's own walk-merge-parse — `walkExtendsChain` with the payload as the seeded leaf, env pinned to `resolvePublishedConfig`'s `PUBLISHED_CONFIG_ENV` — so the verdict is boot parity by construction: root payloads parse as-is with zero I/O; child payloads are judged on the merged shape their consumers will boot.
  - The boot-check reports structured issues (`code`/`path`/`origin`/`message`) with best-effort origin attribution — a failing path present in the leaf is the leaf's; anything else came from the parent chain — and a chain-failure class for unreachable parents and circular extends, surfaced at preflight instead of as a post-publish smoke failure.
  - `bos rollback` (and the smoke-failure rollback protocol) no longer crash on child snapshots: the historical `BosConfigSchema.parse(targetValue)` threw on host-less child leaves. The snapshot is now boot-checked (unskippable — the rollback command's own vetting covers pins/bytes, not boot-ability) and republished **verbatim**: the old parse's Zod strip mode silently dropped keys the schema didn't know, which broke a rollback's byte-faithful republication guarantee.

## 2.0.0-rc.23

### Patch Changes

- cb5a821: Publish only boot-valid configs; root Railway leg pins the smoked digest

  - The publish train validates the canonicalized payload against `BosConfigSchema` before the registry write: a canonicalization/schema drift now fails preflight instead of failing the post-publish smoke and rolling back production. Root cause of the 2026-10-25 outage where every deploy since #584 published, failed the smoke (`app.host.development — expected string`), and rolled back while the pushed image leaked to Railway.
  - `HostConfigSchema.development` is optional: published configs strip workspace-relative `local:` targets (#584), so production reads no longer require it. The dev-boot port resolver already defaulted to localhost for a missing value.
  - The root Railway leg repoints the service source to `ref@sha256:<digest>` after a green smoke when a workspace-scoped `RAILWAY_API_TOKEN` is present, so the dashboard-connected source can no longer follow a floating tag that Railway may redeploy outside the train (the image job moves that tag before the smoke gate runs). Project-token-only roots keep the plain redeploy and print a drift notice.

- cb5a821: Upgrade derives its migration delta from durable state instead of carrying it on a flag

  - `bos upgrade` no longer forwards the pre-upgrade framework version through the re-exec boundary (`--from <version>`). The migration-phase delta is derived from durable state — the authored `platform` pin vs the resolved release manifest — so the parent and the re-exec'd child compute the identical value, and the `--from` flag stays the v1→v2 train selector it was narrowed to in #505. This fixes the migration phase failing (`invalid_value` on `from` for every version-delta upgrade since that change): packages were applied but the template sync, platform-pin stamp, shared-deps sync, and types gen were skipped, leaving a half-upgraded tree.
  - Half-upgraded trees self-heal: a pin that lags (or is absent) counts as pending migration work — rerun `bos upgrade` and the template sync, pin stamp, and shared-deps sync complete; `bos upgrade --check` reports the pending work instead of "up to date".
  - `--migrations-only` (historically a guaranteed no-op without `--from`) is now the repair path: it completes any pending migration and stays a no-op on an aligned tree.

## 2.0.0-rc.22

### Minor Changes

- a9d7f48: Enforce the i18n-seam guard (#496): the composition-fatal findings (unwired i18n runtime, unmounted provider, absent root) are promoted from warn to blocker, and `bos upgrade --from v1 --maintain i18n-seam` now **fails with `gate-blocked`** when a blocker remains after the step runs — a child core UI that ships no `@lingui/*` share-scope entries can no longer pass silently and only surface later as RUNTIME-012 at SSR composition. Dry-run previews the blockers as notes instead of failing. The maintain branch also now runs on v2 trees (previously the `already-upgraded` early-return made it unreachable on exactly the post-upgrade trees the guard targets).
- 8a0671f: Published payloads never carry `local:` dev targets — children inherit consumable slots (#584)

  Publish canonicalization strips `local:` development refs (app slots, auth/`auth.ui`, plugins and their ui sub-slots) from the published config. A `local:` target is workspace-relative — it resolves only in the repo that declares the workspace, and a child inheriting one could never spawn it. The authoring surface (`bos.app.ts`) keeps its own refs for the parent's own `bos dev`; `extends` now hands children only consumable targets, so a freshly scaffolded child with no local auth workspace runs `bos dev` and loads the auth plugin (server + UI) from its published bundle with no dev override. The runtime's existing production-fallback behavior (`resolveDevelopmentTarget`) is covered end to end by an integration test (runtime slot + dev-harness derivation + planner port allocation).

- 1342ca5: Owed-work detection: the train derives release work from live state (#571)

  New `detectOwedWork` reads two facts — npm registry (a publishable version npm does not serve yet) and the FastKV platform-manifest pointer (trailing the repo's framework version, or absent) — never git history. Unknown states (npm unreachable, FastKV read failure) read as not-owed and never block, matching the preflight npm gate's tolerance. The root's build leg now runs the detection: release deploys move version + floating image tags, non-release deploys push `sha-<short>` only (`conditionImageTags`) — version tags stay append-only, the property pinned children's digest derivation depends on. An owed-on-one-side-only state with a completed release cycle on record (the #568 silent-skip window) is drift: the train fails loudly naming both facts before the image pushes.

- d5d0699: Promote the child-authored agent docs into the template (#597): `docs/agents/` gains `change-placement.md` (bug/missing-capability/pattern-improvement placement, branching-and-stacking rules), `how-it-fits.md` (the drawn runtime tour — authored → published → resolved → served, composition, generated types, `.bos` state surfaces), `testing.md` (testing doctrine and the parent/child coverage boundary), and `coding-standards.md` (write-once, type-safety-is-the-drift-killer, the workaround protocol, the comment `KEEP`/`TODO` policy, deletions-first tests). All four sync to children via the agent-sync globs at the next `bos upgrade`, and the generated child `AGENTS.md` now links them from its Style Requirements, upstream-change-protocol, and Testing sections. The `everything-dev-app` skill reconciles with the corrected child wording (`bos.app.ts`, `pnpm dlx`, the `bos deploy` train) and teaches branch stacking.
- 1cb72f4: redeemOnboardingCode returns the organizationId

  The redemption output now includes `organizationId` alongside `organizationName`, so children can link the freshly-joined member to the organization's public page without a second lookup. Restores a field the local template snapshot carried before the published contract dropped it.

- f13be80: Release-scoped platform-manifest writes: immutable versioned slots, truth gate on every deploy (#573)

  The train's platform-release-manifest leg is now release-scoped (`computeOwedWork` on the single pointer read — the preflight npm gate guarantees npm is published in-train, so the pointer is the release classifier):

  - **Release deploys** write the immutable `platform-versions/<version>.json` slot plus the `platform.json` pointer flip in the same atomic write as the config — a red smoke rolls all of it back (the rollback restores the pointer from its own history in the same write).
  - **Non-release deploys** write no manifest keys at all.
  - **Immutable slots**: an SRI-identical republish succeeds idempotently; a divergent republish hard-fails with a "burned version" error — never reuse a version.
  - **No skip path**: the pointer read failing fails the deploy loud (an unknown state must never silently classify a release as non-release — the #568 window class).
  - **Truth gate on every production deploy**: the shared-singleton cross-check runs against the composed manifest on non-release deploys too — drifted shared deps block until the next rc.
  - The preflight npm-gate message drops "re-run the Release workflow first" — the train owns the npm leg.

  The train's decision threads to the image leg (`releaseLeg`), so version + floating image tags move on the release deploy only — one decision point, no duplicate detection reads.

- b84c6e5: Runtime map gains the backend inventory — host, api, auth server, and plugin backends (#594 review)

  The composition inventory now covers the serving side, not just the ui sources: the map's `backends` section lists the host (source-level — it ships no manifest asset), the api shell, the auth server, and every plugin backend with its workspace path (local) or composed `pluginVersion` + `contractSha256` (remote, from the published `plugin.manifest.json`). Same loud-degradation semantics as ui sources (strict in `bos types gen`, warn on boots, `BOS_MAP_ALLOW_UNRESOLVED=1` offline). The map also records the runtime's `platform` pin and `extends` chain, and the TS surface gains `RUNTIME_BACKENDS`. A parity test runs the real `constructTree` engine over fixture manifests and diffs the composed full-path sets — the static model cannot drift from the engine. Investigation workflows (ownership lookups, shadow detection, drift alarms, change placement) live in `docs/agents/runtime-map.md`.

- b84c6e5: `bos types gen` emits the composition inventory — the runtime map (#594)

  Every types-gen run now also generates the effective route tree: `.bos/generated/runtime-map.json` (machine/human inventory: sources, mounts, routes with owners + full paths, shadowed claims, unresolved sources) and `ui/src/lib/runtime-map.gen.ts` (typed `REMOTE_ROUTES` / `RemotePath` unions). It is a static model of `constructTree` — core-wins precedence applied, peer collisions thrown — so "does this app have /login? who owns /settings?" is answerable without reverse-engineering the runtime compose. Local manifests are freshly generated; remote ones fetch from the published `<ui>/manifest.gen.json`. `bos types gen` degrades strictly (an unresolvable remote fails the run — typecheck catches upstream renames); dev/build/train paths warn and continue. `BOS_MAP_ALLOW_UNRESOLVED=1` for offline work.

- 59f1147: Slot-first platform-pin resolution — old pins resolvable forever (#574)

  An exact `platform` pin resolves the immutable `platform-versions/<pin>.json` slot, scanning the extends chain; the moving `platform.json` pointer serves only unpinned ("latest") resolution. A root release never strands a child pin — slots are immutable and the pointer only moves forward, so the #546 stale-pin class is dead and the "pin not found, publish the release or clear the pin" dead path is deleted:

  - a clean slot miss produces the actionable error ("the release's manifest leg never published it; re-run the release deploy") — the #568 npm-published/manifest-skipped race
  - a slot read _failure_ (offline dev) may fall back to the fresh cache — the `.bos/platform-manifest.json` cache is now an offline-dev aid only, never stale-pin grace; TTL docs updated
  - `bos platform manifest --check`, `bos mf check`, and the upgrade report surface pin provenance (resolved from slot vs pointer)

### Patch Changes

- b150f24: bos dev prunes dated logs — bounded `.bos/logs` sediment

  Every `bos dev` boot wrote a dated `dev-<ts>-<pid>.log` (plus a per-pid `dev-latest-<pid>.log`) and nothing ever cleaned them up — 79 files after nine working days on a child. Each boot now prunes the dated logs: keep the newest 20, drop anything older than 7 days, and never touch files modified in the last 24 hours (a concurrent live session may still be appending). `dev-latest.log` and the regression stacks' non-dated logs are never pruned.

- 7849639: Lossless descriptor round-trip: keep `starter` and remote-only `api` slots

  Two fixes in the same guard class as the earlier remote-only auth attachment drop:

  - The child's authoring-only `starter` level survives the save-path round-trip (`bos plugin add/remove`, `bos config registry use` no longer silently delete it from `bos.app.ts`); resolved configs still strip it, and JSON parents' starter _block_ metadata is untouched. (#565)
  - A remote-only `app.api` entry (authored `variables`/`secrets`, no local workspace) survives `configInputToDescriptor` instead of being dropped — the `slot()` helper required `development` for all three slots; only host/ui are path-strict. (#566)

- 4322bbe: Framework-package self-typecheck lands in CI (`typecheck:packages`) — the app-unit typecheck (`bos typecheck`) never covered `packages/*`, and the unguarded drift had gone red: real src errors fixed in everything-dev (Effect error-channel widens in db ops/dev flow/ops/init flow, the missing `formatUnknownError` import, `runtimeMapStrict` typed on the plain codegen wrapper, `BosConfigInput` accepted by `stripLocalDevelopmentTargets`), and service-layer test-hook files in every-plugin (missing vitest imports, `constructTree` resolver signatures, `.ts`-extension script imports now covered by the self-typecheck tsconfig).
- 733b663: Children are tiered by Railway token scope; the pinned-child repoint becomes an opt-in advanced behavior. Railway authorizes CLI verbs by token scope: a project-scoped `RAILWAY_TOKEN` covers deploy commands (`redeploy`) but not the `serviceConnect` mutation behind `railway service source connect` — so every child deploy since rc.21 failed at the pin with "Unauthorized" _after_ the config published (citynode.app, 2026-10-24, #598). The child railway leg now degrades cleanly by what the repo holds: a project token gets a plain `redeploy --from-source` — and when the platform pin resolves without the workspace token, the leg prints a drift notice (the service source follows the pin only under the token that can repoint it, so post-`bos upgrade` drift is loud, not silent); a workspace-scoped `RAILWAY_API_TOKEN` + `RAILWAY_PROJECT_ID` / `RAILWAY_ENVIRONMENT_ID` opts into the pin-following repoint+redeploy (the project token is dropped from the railway subshell, since the CLI prefers `RAILWAY_TOKEN` when both are set — including set-but-empty GitHub passthroughs). Omitting the token entirely stays publish-only (the leg soft-skips). A project-scoped child token is the default posture: workspace tokens mutate any project in the workspace, so they are never the default child credential. The root tier is unchanged — it never repoints and keeps the advanced image-setting train (image → digest handover → smoke → Railway pin). `consumer-deploy.yml` and `consumer-staging.yml` pass the workspace token and targeting vars through (staging with staging-specific overrides); the reusable composite action `.github/actions/install-playwright` carries the probe-gated browser install for child CIs (also adopted by the parent's own browser suites). Interim to #526/ADR 0035 — the reconciler dissolves the child leg and the per-child token entirely.
- a71ac28: Root template peer dep normalized to `catalog:` — drift-alarm parity (#545)

  The root `package.json` template byte carried `peerDependencies.typescript: "^7.0.2"` (a literal), while the upgrade drift alarm flags any non-`catalog:` ref for an inherited-catalog package — every rc.18+ child's `bos upgrade --check` went red with zero real deltas. The template now uses `catalog:`, and a template↔alarm parity unit test guards the invariant: a dependency field naming a catalog-managed package must use the `catalog:` protocol (or a `workspace:` ref). Children self-heal on their next upgrade when the root migration writes the corrected bytes.

- Updated dependencies [47d39ed]
- Updated dependencies [4322bbe]
- Updated dependencies [b3d6bec]
- Updated dependencies [38fb0a2]
  - better-near-auth@2.0.0-rc.5
  - every-plugin@3.0.0-rc.14

## 2.0.0-rc.21

### Patch Changes

- 50ebfad: Share sonner across the ui graph (tolerant singleton) and surface server errors at the right sites

  The mounted Toaster lives in the core ui's sonner instance; plugin remotes bundled private copies, so every `toast()` fired from plugin ui code — 16 call sites in the auth plugin alone, plus `plugins/ai` — was invisible in production. `sonner` now joins `UI_SHARED_DEPS` as a tolerant singleton: remotes resolve the core's instance (toasts render), keep a bundled fallback copy, and waive `requiredVersion`, so old-provider/new-remote mixes degrade to today's behavior instead of failing a share negotiation (zod's critical:false precedent; the boot gate only checks effect-critical names). The version pins move to the pnpm catalog (`sonner: 2.0.8`) for lockstep. Recorded in ADR 0037.

  Alongside, the login surfaces stop swallowing server errors:

  - the login page renders sign-in failures inline (one concise line + collapsed "Details" disclosure with the server detail) instead of toasting into the void or claiming "no passkey on this device" for a 503; a failed session load during an API outage gets a login-branded `errorComponent` with a retry instead of the document-wide root error
  - the device pairing/approve/verify pages append the server detail under their existing error lines
  - the CLI's device login unwraps the `Effect.tryPromise` wrapper (the cause of the cryptic "An error occurred in Effect.tryPromise" output), carries the host 503 `detail` in its "could not start" message, and `parseSiteErrorDetail` now extracts the host's `detail`/`detailFull` fields

- Updated dependencies [50ebfad]
  - every-plugin@3.0.0-rc.13

## 2.0.0-rc.20

### Minor Changes

- 0afe2a5: The interactive dev renderer emits a machine-readable raw-mode-ready pin (`\x1b]bos;ready\x07`) once stdin raw mode is enabled and the key handler is attached. Regression harnesses driving the TUI under a pty can wait on that pin instead of guessing a settle window after the alt-screen mount — typed bytes (`q`, Ctrl-C) are guaranteed to reach the key path when it appears.
- b9f96a7: Secrets vault v1: sealed runtime secrets behind the existing env resolution (plan 055 ticket 09).

  - `bos secrets set NAME` (hidden TTY prompt), `bos secrets list` (names + set/missing status against the declared config — never values), `bos secrets remove NAME`.
  - The api shell gains a per-deployment vault: `runtime_secrets` table (migration auto-applies on boot), routes at `/api/rpc/secrets/*` and `/api/secrets/*` (session or `x-api-key` auth), values sealed with the proven `createSealedBox` cipher under a per-runtime KEK (HKDF of the platform root secret with a runtime-scoped salt — no new env var, no key ceremony).
  - Reserved-name contract: `BOS_*` and `PORT` are refused — the platform composes them into instance env (`identityEnv`), and operator secrets must never collide with the composed identity. Rules live in the new `everything-dev/hosting/secrets` subpath (store, CLI, and the delivery helper share one source).
  - `SecretsStore.resolve` (unseal) exists at the service level for the reconciler's delivery leg but is deliberately not exposed as a route — the delivery credential is ticket 08's design decision.
  - Dev-restart caveat: with zero-config dev's per-run root secret, stored secrets cannot be opened after a restart; resolution fails loudly with a re-set message. Deployed runtimes with a persisted root secret are unaffected.
  - The stale `bos key generate` section is removed from the cli-reference skill (command was retired in the RC path consolidation).

- c673102: `bos upgrade --from v1`: adopt the v2-upgrade audit tooling upstream (fixes #455). Audits a v1 child app for upgrade readiness (hardline mount-conformance gate, config surface, legacy imports) and applies the deterministic v2 transforms (authored descriptor, bun→pnpm catalog migration, consumerized refs, import rewrites, obsolete-file deletion, plugin dep declarations). State-aware: a tree with an authored `bos.app.ts` exits "already upgraded · v2" instead of reporting the v1-state blocker. Adds re-runnable post-upgrade maintenance steps via `--maintain port-route-guards|db-topology|i18n-seam|compose-seam`, bundles the `v1-to-v2-upgrade` intent skill, and emits `.bos/v2-upgrade-manifest.json` on audit.
- 38c91dd: Zero-config dev: `bos dev` with no `.env` boots the full stack on ephemeral pglite — no compose, no ceremony.

  - `bos dev` no longer creates `.env` from `.env.example`. When no `*_DATABASE_URL`/`*_REDIS_URL` is supplied (shell or `.env`), nothing conventional is generated: plugins fall back to their boot-schema pglite defaults, the DB preflight has nothing to probe, and compose stays down. `BETTER_AUTH_SECRET` is generated per-run (dev-only, not persisted — the boot log says so).
  - The generated `.env.example` leaves substrate URLs empty with an opt-in hint; `.env` present with the URLs set → today's behavior exactly (preflight probes them, compose auto-starts).
  - `plugins/auth` gains the same pglite default the other boot schemas already had (`AUTH_DATABASE_URL`), so auth boots without a URL in dev too.
  - `bos start` warns when no database URL is set — in production that means ephemeral pglite and data will not survive restarts.

### Patch Changes

- 99e260e: Stop rewriting the authored `bos.app.ts` during sync/upgrade: template sync no
  longer runs `personalizeConfig` in sync mode (it only wrote back the child's own
  values while re-serializing the file — dropping hand formatting, comments, and
  remote-only attachments like a published `auth` block), and the upgrade's
  platform-pin stamp is now a surgical line edit that replaces only the
  `platform: "…"` property, failing loud with the version to set by hand when no
  safe anchor exists instead of re-serializing. Explicit composition commands
  (`bos plugin add/remove`, `bos config registry use`) keep re-serializing, but
  the descriptor round-trip no longer drops a remote-only `auth` attachment (no
  local path) — previously the whole auth block with its variables was silently
  deleted. `bos upgrade --check` now prints what drifted (platform, package and
  catalog deltas) before exiting, and the `platform-drift` job was removed from
  the reusable `consumer-ci` workflow — the drift alarm is manual only and never
  a merge blocker.
- 6b58155: Platform compat never lies (issue #546): workspace version manifests now record the shared-singleton versions each build embedded (`shared`), slot resolution stamps them onto UI slots, and the host's SSR composition guard refuses to load a split module graph with a named sources-and-versions error instead of the federation runtime's cryptic negotiation error. `bos mf check` gains a UI composition gate (sibling UI slots cross-checked), `bos platform manifest --check` reports pin drift as "parent platform is X, you pinned Y", deploy builds stamp `MF_BUILD_VERSION` so `buildInfo.buildVersion` advertises the true platform release, and the publish train refuses when uploaded bundles disagree with the release manifest's pins (stale install).
- 642c806: Fix the deploy train's platform-manifest truth gate falsely rejecting deploys when a shared-singleton catalog pin is range-shaped: `every-plugin: ^3.0.0-rc.11` in the workspace catalog was compared string-for-string against the exact version recorded in each uploaded bundle's version manifest (`3.0.0-rc.11`), flagging every plugin workspace with "a stale install publishes a manifest that lies about the uploaded bytes" even though the install was current. The gate now compares semantically via the same `satisfiesConstraint` helper the boot-side compat gate uses — exact pins must match exactly, range pins must be satisfied by the built version (#563 follow-up).
- Updated dependencies [6b58155]
  - every-plugin@3.0.0-rc.12

## 2.0.0-rc.19

### Patch Changes

- ee17b09: - `bos types gen` now generates manifest/route-tree artifacts for a local auth attachment's ui (`auth.ui`), keeping artifact generation hermetic for any child with a local plugin UI override. Fixes everything-dev#549
  - The dev session now spawns a `plugin-ui:<id>` unit for a local ui override whose plugin backend is remote (e.g. a remote auth server with a local `auth.ui` workspace), so the host's SSR container becomes ready instead of timing out after 120 s. Fixes everything-dev#557
  - The host compose now fails loud when a declared local ui source has no usable manifest or an identity mismatch, instead of silently dropping the slot with a warning. Remote sources keep their warn-and-drop isolation. Ships via the platform runtime image. Fixes everything-dev#556
- Updated dependencies [ee17b09]
  - every-plugin@3.0.0-rc.11

## 2.0.0-rc.18

### Major Changes

- 23d8bc1: Release-scoped child lifecycle (ADR 0034): children become pinned snapshots that move only through `bos upgrade`.

  **Removed**

  - `bos sync` is gone. The template-sync engine (`syncTemplate`) is now reachable only through `bos upgrade`, which gates it on the platform release manifest and the framework version delta. `bos sync` invocations in scripts/agents must be replaced with `bos upgrade`.

  **Changed**

  - `bos init` / `bos upgrade` stamp a `platform` pin (the framework release version) into the authored config; everyday resolution (sync, runtime boot) freezes to it, and the upgrade pathway is what moves it.
  - Template sync is release-scoped: it resolves the platform release manifest (failing loud when none publishes) and pulls the release tag, not `main` HEAD. Workflow reusable-action pins are rewritten to `@v<version>`.
  - The legacy `bos.config.json` scaffold path is retired from the template surface: `syncTemplate` reconciles TS-form children only (`bos.app.ts`).children scaffolded as JSON configs upgrade to the authored descriptor form.
  - Upgrade preflight refuses to apply new framework packages while framework-owned files conflict with the upstream release; `--force` bypasses and backs up conflicting copies under `.bos/sync-backup/`.
  - Init snapshots record the delivered (personalized) bytes of framework-owned files, so upgrade hand-edit detection compares against what the scaffold actually wrote.
  - TS-form children now get their personalized workspace manifest and catalog in `personalizeConfig` (previously skipped by the JSON-config branch), so `catalog:` refs normalize on sync.
  - The child-owned block protocol (`// child-owned-start|end` markers) lets hand-authored spans inside framework-owned files (e.g. `api/plugin.dev.ts` `variables`) survive reconciles without conflict.

  **Fixed**

  - TS-form children keep their authored identity fields (account/domain) across template sync instead of drifting back to the extends-derived defaults.

### Minor Changes

- 3b0bbd2: Adds the `HostingAdapter` seam and its Docker dev-substrate implementation (`everything-dev/hosting`, `everything-dev/hosting/docker`): the platform's single substrate-independent surface for operating runtime instances — deploy a digest-pinned image with `BOS_ACCOUNT`/`BOS_GATEWAY` identity env, health-gate on `/health`, observe, restart, stop. Alchemy is the control plane (in-process `Deploy.deploy`, local state ledger); no substrate resource types, ports, or networks cross the seam. First slice of the ADR 0035 deploy console.

  `alchemy` ships as an **optional peer dependency** (satisfied by `devDependencies` in the framework repo): the packed tarball stays lean — consumers who never import `everything-dev/hosting/docker` (i.e. every child) install nothing new, and no naked install hits pnpm's un-approved-builds gate via alchemy's transitive `workerd`. Importers of the Docker adapter declare `alchemy` themselves.

- 23d8bc1: RC path consolidation: remove two dead/duplicate CLI doors and the retired `ci.image` schema key.

  - `bos infra export` is deleted — it had no consumers (the deploy workflow stopped calling it; the only other reference was its own test).
  - `bos key generate` is deleted — `bos login --key` is the single publish-key minting path. The removed command printed the private key to stdout (a log-capture leak the code itself warned about); `bos login --key` exports to the near-cli-rs keystore instead. User-facing messages that pointed at `bos key generate` now point at `bos login --key`.
  - The authored descriptor schema no longer accepts `ci.image` — a `bos.app.ts` that sets it now fails schema validation (it was already rejected at deploy time).

- 8d87150: Sync preserves child-authored content in framework-owned files and children gain a blessed CI surface (#538):

  - **Child-owned block protocol** — a framework-owned file may embed the span between `// child-owned-start` / `// child-owned-end` comments (shown around `variables` in `api/plugin.dev.ts`); sync lifts the span out of the local copy, splices it into the freshly built template content, and never reports it as a conflict. Marker-less local copies migrate once: the `variables: { … },` literal is lifted onto the protocol at the next sync.
  - **Blessed child CI workflow** — `.github/workflows/ci-child.yml` ships as a child-owned placeholder (never in the framework-owned inventory); the template `ci.yml` shrinks to triggers + the pinned `consumer-ci` reusable call + the local `child-ci` call, with lint/typecheck/test and the platform-drift alarm moving into the reusable call itself. The merge gate asserts both calls (`needs: [ci, child-ci]`).

- 8d87150: #536 — `bos types gen` is the complete hermetic local-resolution step: it now writes `.bos/bos.resolved-config.json` (same shape `bos dev`/`bos build` write) and as a regenerable step emits the core ui route tree, so a fresh checkout matches CI after one command. `bos typecheck` materializes the resolved config the same way. Also registers the `--env` / `--dry-run` / `--remote-plugins` flag schemas so the CLI parses them and `bos types gen --help` no longer crashes.
- 8d87150: #537 — `/.well-known/version` now answers a `build` object with the serving build's identity: `frameworkVersion`, `everyPluginVersion`, `gitSha`, and `image.ref`/`tags`. The git sha rides the platform release manifest (optional `gitSha` field) composed identically in both publish homes — the FastKV publish train (deploy HEAD) and the in-image staging (`ARG BOS_GIT_SHA` build arg; CI and the local deploy train pass it, regression builds omit it and the field drops). The host remote can't read the in-image manifest file (its import URL is a CDN bundle), so the CLI orchestrator resolves it once at boot and injects it into the host server. Also fixes the latent `/.well-known/version` bug where the Effect promise was handed to `c.json()` un-awaited, serializing an empty object.

### Patch Changes

- 127afdf: Bump the digest-pinned Node base images to the October 21, 2026 security release (Node 24.22.1), fixing the Brotli decoder out-of-bounds write RCE (CVE-2026-111497), two TLS certificate hostname bypasses (CVE-2026-105483, CVE-2026-106069), DNS NUL truncation (CVE-2026-105482), and related advisories. Also bump react/react-dom from 19.2.4 to 19.2.9 to cover the React Flight RCE advisory (GHSA-xqc2-xf4c-x3h3) as defense-in-depth.

## 2.0.0-rc.17

### Patch Changes

- 6d834dd: SSR compose integrity and deploy-gate hardening: the host compose verifies the pinned compose manifest's SRI on every fetch (a resolved config older than the deployed bundles now fails the compose loud instead of rendering a mixed tree), the deploy smoke's SSR check fails when the host serves the client-shell fallback, platform-manifest cache reads honor a 24h resolvedAt TTL, and remote preload hints are emitted server-side only.
- Updated dependencies [6d834dd]
  - better-near-auth@2.0.0-rc.4

## 2.0.0-rc.16

### Patch Changes

- 0b54b8d: CLI failures now render the real error instead of `[CLI] [object Object]`: structured (non-`Error`) failures stringify through a shared formatter, the exit-path prints non-`CliError` failures too, and the upgrade migration phase prefers the re-exec'd child's parsed `error` field over raw stderr/stdout concatenation (#522).
- 0b54b8d: Children can now author the ADR 0034 `platform: "<framework-version>"` pin in `bos.app.ts`: `AppDescriptorSchema` accepts it and the authored↔resolved round-trip (`toConfigInput` / `configInputToDescriptor` / the `bos.app.ts` serializer) carries it, so sync no longer strips the pin and exact-pin ("exact-or-loud") semantics are reachable (#520).
- 0b54b8d: Release-scoped sync no longer hard-fails on `ref not found (v<version>)`: release tarballs try the canonical `v<version>` tag and then the changesets per-package tag (`everything-dev@<version>`), and child workflow wrappers pin the resolved `v` tag or, failing that, the resolved commit sha. The release train now also publishes the canonical `v<frameworkVersion>` tag (#519).
- 0b54b8d: Fix the SSR authed-route 307 wall (#527): the root route's session resolver no longer seeds a null host-side session into the query cache — a null context session means "the host did not resolve one", not a verified sign-out. The freshly-seeded null was fresh for the guard's staleTime window, so `requireSession` trusted it and redirected to /login without ever running the session fetch, even with a valid cookie. The explicit signed-out entry (written by `clearAuthenticatedQueries`) still wins.
- 0b54b8d: Sync and upgrade no longer break child installs with the parent's `workspace:^` specifiers (#521): every manifest the sync write path produces is normalized into child shape — `workspace:` specifiers for cataloged packages become `catalog:` and cross-field dep duplication is deduped (`dependencies` wins) — covering both the updated and conflicted outcomes. Also fixes the upgrade migration phase crashing with `EISDIR` on pnpm's symlinked `node_modules` entries (glob now ignores nested `node_modules`, unreadable entries are skipped) and makes the scaffolded `bos.app.ts` biome-clean (unquoted keys) so children pass the format check verbatim (#518).
- 0b54b8d: Fix `bos upgrade --check` permanently exiting 1 on v2-layout children: the current catalog now reads from `pnpm-workspace.yaml` (via `readWorkspaceCatalog`, package.json fallback for v1) instead of package.json-only, and purely-additive chain-catalog entries no longer trip the drift alarm — only a pinned version that actually differs counts as drift (#524).

## 2.0.0-rc.15

### Minor Changes

- db75ca0: Child deploys pin their runtime image via the platform release manifest (#493). `ci.image` is retired: the deploy fails fast with a migration pointer when an authored config sets it — children record `platform: "<version>"` and everything derives from the resolved manifest (the image ref `ref@v<version>`, the digest resolved from the registry at deploy time, the Railway service source repointed to the pin before `redeploy --from-source` pulls it, and the `--smoke` boot gate running against `image@digest`); the root runtime derives its build ref from `repository`. Internally, the post-publish legs are now a pure decision table (`resolveDeployPlan` + `resolveRailwayStep`) executed by a thin interpreter — tier precedence (digest handover > child pin > child inherit > root build) is data, not code order — and the resolution session surfaces schema-stripped authored keys (`unknownAuthoredKeys`) so retired or mistyped config keys fail the deploy instead of vanishing.
- 609f31a: The database seam (ADR 0033): `everything-dev/db` gains `databaseLayer(tag, url, { pluginId, schema, migrations?, namespace? })` — the plugin author's whole database surface (driver acquireRelease, migrate-on-boot with the journal-scoped advisory lock, drift detection) providing the typed drizzle db on the plugin-owned tag, which is the swap seam: a different drizzle setup or a totally different storage situation is any other Layer for your own tag. `PluginInitializeInput` gains `pluginId: string` (the host's own id — no more `PluginIdTag` reads in plugin code; the tag stays provided for children's vendored layers). All workspaces' `src/db/` shrinks to a ~15-line plugin-owned `db/layer.ts` with namespaced tag ids (`"votes/Database"` etc.) — `src/db/index.ts` and `src/db/migrate.ts` are folded in and deleted, and `lib/context.ts` joins the db paths in leaving the sync-owned inventory (the drizzle-kit config stays owned — identity-driven wiring carrying journal policy). No codemod: existing children's trio copies keep working; port via the prompt in `everything-dev#init-upgrade`.
- c66d5db: Framework-owned files: one inventory, honest markers, and same-version upgrades that leave them alone (ADR 0032). `bos upgrade` with no framework version change no longer runs the template sync — framework-owned files are only reconciled when the version actually changes (`bos sync` remains the explicit drift-pull). The ownership inventory moves to `services/scaffold/ownership.ts` (dropping the never-synced `tsconfig.contract.json` ghost), commentable owned files carry a canonical `FRAMEWORK-OWNED` header that says local edits are allowed and points at the upstream-issue protocol (https://github.com/NEARBuilders/everything-dev/issues), and the six files that kept lying "BE CAREFUL" headers after ADR 0023 (`ui/src/lib/api.ts`, `ui/src/lib/auth.ts`, `ui/src/routes/__root.tsx`, `ui/src/components/router-error.tsx`, plugin `ui/postcss.config.mjs`) are unmarked. Sync/upgrade output gains a shared outcome block, the upstream-issue protocol on conflicts, and an explicit "framework version unchanged" note; the init-upgrade skill's phantom `--force` flag is gone and the conflict table matches actual semantics (template applied, local backed up).
- 5e22370: Platform release manifest — one pin, everything derived (ADR 0034). The deploy train composes a `PlatformReleaseManifest` per framework release and publishes it to two homes with byte-identical bytes: the FastKV pointer slot `apps/<account>/<gateway>/platform.json` (riding the atomic config write, SRI recorded in the per-deploy audit manifest) and the in-image copy generated inside the docker build (`packages/everything-dev/dist/platform-manifest.json`, self-described via `bos platform manifest`). Children record one exact `platform: "<framework-version>"` pin in `bos.app.ts` — catalog entries derive from the manifest, template sync pulls the release tag instead of the parent repo's main HEAD (reusable-workflow `@main` refs rewrite to the release tag, the sync snapshot records release provenance), and `bos upgrade --check` is CI's drift alarm (exit 1 when updates are available). The digest derives at `ref@v<version>` — it is never embedded or hand-pinned. Manifest-absent children keep today's behavior.

### Patch Changes

- eb19b65: `bos dev` sessions are now killable in every state (#507). An orphaned dev session — parent/wrapper killed so the CLI is reparented — used to crash-loop forever: the force-exit path referenced the session's log pipeline from out of scope (`ReferenceError: pipeline is not defined`), the orchestrator's `uncaughtException` handler swallowed the crash, and the 200ms orphan watchdog re-armed it eternally; even repeated `^C` just re-printed the error. The shutdown lifecycle is redesigned: the session exposes a single total `DevSessionHandle.shutdown("graceful" | "force")` instead of a seven-slot `DevSessionControls` record wired mutually between two scopes; the graceful→5s→force escalation ladder, orphan watchdog (now a scoped fiber), log-pipeline flush, process-group reaping, and registry unregistration all live inside the session where their resources live, each step individually guarded, with `process.exit` unconditional. `devApp` takes `(configDir, data, rendererLayer)` — the `DevSessionData` bundle callers already held — and the `startApp` alias is gone.
- 994e186: Remove the passkey autofill input from the login page — passkey sign-in is now the explicit button only. The fake `autocomplete="username webauthn"` field (and the conditional-mediation request armed on page load) did nothing for visitors without a saved passkey and kept the browser's passkey sheet armed across view switches and navigation. Adds `cancelPasskeyCeremony()` and `isPasskeyCeremonyAborted()` to `everything-dev/ui/auth` so pending ceremonies are aborted when choosing another sign-in method, and ceremony aborts no longer surface as errors.
- 5e22370: Speed up consumer CI: the reusable `consumer-ci.yml` now runs lint, typecheck, and test in parallel jobs (instead of one serial job), caches the pnpm store across runs, and caches generated types keyed on `bos.app.ts` so `bos types gen` is a no-op when the config is unchanged. Child repos using `lint-and-typecheck-gate` now depend on the `lint` and `typecheck` jobs.
- Updated dependencies [5e22370]
- Updated dependencies [609f31a]
- Updated dependencies [2266306]
  - every-plugin@3.0.0-rc.10
  - better-near-auth@2.0.0-rc.3

## 2.0.0-rc.14

### Patch Changes

- 4f1754e: The sync-owned db layer template keeps the api on public-schema topology (`schemaName` undefined) instead of namespacing it into `plugin_api` — reconciling the layer with `bos db doctor` (checks `public`), the drizzle-kit configs (no `schemaNames`), and every v1-upgraded database. Plugin workspaces keep `plugin_<slug>` isolation. Fixes #495.
- 4f1754e: Fix the 2.0.0-rc.13 migration runner breaking every boot on workspaces with `ALTER TYPE ... ADD VALUE` migrations: the ADD VALUE pre-hoist ran against all migrations on every boot (42710 on migrated databases, 42704 on fresh ones) and never journaled the hoisted migrations. The runner now applies one committed transaction per migration under the journal-scoped advisory lock — ADD VALUE stays in-transaction (allowed since PG 12), each migration commits before the next runs, so a later migration can safely use a newly added enum value (the original 55P04 "unsafe use of new value" case), and every migration is hash-journaled. Fixes #502.

## 2.0.0-rc.13

### Minor Changes

- ee049fd: Emit preload hints for composed plugin-UI remotes in SSR pages via new `getRemotePreloadLinks()` from `everything-dev/ui/head`. Plugin remote entries and their browser manifests were previously discovered only after the core remoteEntry executed and hydrate registered remotes, serializing document → remoteEntry → manifest → remoteEntry. The preload link attributes match the MF runtime's own load modes (plain no-cors script for entries, cors fetch for manifests) so the browser reuses the preloaded responses.

### Patch Changes

- Updated dependencies [4d98628]
  - every-plugin@3.0.0-rc.9

## 2.0.0-rc.12

### Patch Changes

- 5e6f95b: Drop the degraded-compose toast. A compose that degraded to the core-only tree
  (dropped remote, digest mismatch, core-over-plugin shadowing) no longer surfaces an
  infinite-duration "Some application features couldn't load" toast — `console.error`
  and the `__CLIENT_PROGRESS__` debug channel remain the signals. The full-page
  startup error UI is unchanged.
- 483e1cb: fix(deploy): resolve the authored config before pipelined uploads start — a folder-form plugin ui upload starting mid-build read a config binding first initialized after the build phase and died with "Cannot access 'rawConfig' before initialization" after all workspaces built successfully
- f94ed04: fix(deploy): ship better-near-auth in the universal runtime image — the CLI dist value-imports BOS_CLI_CLIENT_ID from it at boot (device-login), but the runtime stage never copied the workspace and it was declared only as an optional peer/devDep, so the smoke boot container died with ERR_MODULE_NOT_FOUND and rolled the deploy back. Now a declared dependency of the CLI (owning its runtime closure), copied into the runtime stage with a build-time boot assert that fails the image build instead of post-publish smoke.
- Updated dependencies [5e6f95b]
  - every-plugin@3.0.0-rc.8

## 2.0.0-rc.11

### Minor Changes

- 88dbfd9: Deploy legs report structured outcomes and are runtime-tier aware: `bos deploy` exits 0 for consumer/child runtimes that publish successfully, instead of failing when the Railway leg cannot run. Each leg (image / smoke / railway) now carries `{ status: ok | skipped | failed, detail }` on the deploy result and the CLI renders a per-leg summary (✓ / – / ✗). A runtime that owns its image (`ci.image` configured or a Dockerfile at the config root) is "root" and keeps the hard gates — Railway requires a pinned digest. A runtime inheriting the universal image (ADR 0020/0021) is "child": the image and smoke legs soft-skip with a notice, and the Railway redeploy runs without a digest (`railway redeploy --from-source` is a reload trigger for the freshly published config; the token is project-scoped). "Config published, but the … leg(s) failed" names the failed legs. Child scaffolds declare `@opentelemetry/api` at the root so the `@better-auth/core` optional peer resolves — removing the recurring "Module not found" build warning in consumer CI (existing children are unaffected — the warning is cosmetic).
- 522397c: Deploy output polish (ticket #431) — a sectioned train renderer with attributed warnings:

  - **Sections**: Build / Upload / Publish render through a new `DeployTrainRenderService` (implemented by `cli/render/deploy-train.ts`), in deterministic target order — parallel upload units can no longer interleave their output. Image+Railway leg rows keep `renderDeployLegs`.
  - **Attributed warnings**: `WorkspaceDeployResult` gains the structured `warnings` field the CLI was already rendering — build stderr is buffered per workspace, warning segments (rsbuild boxes, WARNING lines) are extracted and attributed to the workspace; raw stderr streams only under `--verbose`. `$ ` command echoes never count as warnings.
  - **One line per workspace upload by default**: the ✓ line carries the aligned 28-char name column, the bundle base, upload/skip counts, and duration; detail lines (manifest-diff skips, the version-manifest pin row, source archive) print only under `--verbose`, indented under the workspace's named ✓ line — the version-manifest row is no longer a context-free empty-pad row that parallel uploads scatter across other workspaces' output. The upload leg itself is silent — it returns structured detail and the renderer decides.
  - **Output snapshot tests** pin the section layout: column alignment, default-vs-verbose, the publish section (registry URL, fingerprint, slot pins, audit manifest), and the attributed warnings block. Image+Railway keep their existing leg rows (`renderDeployLegs`) — the one section that was already sectioned.

- 1555405: Deploy speed (ticket #430), in the new service structure:

  - **Content-hash rebuild oracle** behind the staleness seam: a Turborepo-style `contentHashStalenessOracle` (workspace tree + transitive local-dependency hashes + build-mode env, persisted at `.bos/build-cache.json`, unknown → build) replaces the deploy blanket force-rebuild of the prerequisite closure. On this repo (13 members) recording costs 765ms and a full freshness judgement 604ms — a warm deploy skips every fresh prerequisite instead of rebuilding them all. `--force-build` (and `BOS_FORCE_BUILD=1`) retains the forced-rebuild escape hatch.
  - **Build concurrency capped** at ~`os.cpus()` (overridable per call via `concurrency`); unbounded parallel workspace builds oversubscribed 2–4 core CI runners.
  - **Uploads concurrent and pipelined**: independent bundle keys upload with bounded concurrency (`BOS_UPLOAD_CONCURRENCY`, default 4) and each workspace's upload starts as its build completes instead of after the whole train; outcomes assemble in target order, so the published config is byte-identical to the serial train's, and the first failure in target order is the one thrown.
  - **Redundant work trimmed**: the docker probe is skipped when an image digest is prebuilt (it could never reach the build branch), and the publish-confirmation wait tracks the submitted transaction — cheap history probes with a 2-probe trial window, then one authoritative read-back; a registry whose history never carries the tx falls back to plain equality polling. The preflight/idempotency config-fetch dedupe was attempted and reverted: the two readers normalize differently (raw JSON vs Zod-parsed), so comparing across them misdetects drift — config reads went 3→2, not 1. Pin-verification's manifest fetch is unchanged (the fetch is the propagation check it exists to be).

  Timing on a fully representative deploy (real uploads + NEAR transaction) requires a funded run; the structural measurements above are from this repo's own workspace closure.

- 92a39ec: Deploy train extracted to `services/deploy/` behind a `DeployTrainService` (ADR 0031 shape): the publish core, preflight, upload leg, rollback flow, and post-publish legs are now service modules with a typed error channel (`PublishTrainError` — preflight/build/reload/upload/missing-manifest/memory-backend/config-write/pin-verification/sign/submit/confirm kinds) replacing string-error overloads between the train and the handlers. Storage, registry reads, and signing are injectable `Context.Service` tags (`BundleStorage`, `RegistryStore`, `RegistrySigner`). Duplicated flows collapsed to one implementation each: the folder-form `-ui` sub-leg now runs the same workspace upload as the main bundle, the smoke-failure rollback and `bos rollback` share the snapshot republish path, and manifest SRI verification (rollback gate + slot resolution) is a single module. Auth guards validate the session/custody handles once per run instead of twice. Behavior-preserving; `bos deploy` and `bos plugin publish` call the same train.
- a499320: The remaining command groups follow the plugin pattern end to end (ADR 0031): `ops` (`OpsService` — status/logs/kill/infra-export, including the deployed-version probe), `db` (`DbOpsService` — studio/doctor/repair, built over `DatabaseBindings`/`DrizzleKit`), `plugins` (`PluginAdminService` — add/remove/list/publish, closed over the deploy train at the composition root), `dev` (`DevFlowService` — the dev/start bootstrap and error-tag mapping), and `init` (`InitFlowService` — the full scaffold orchestration, timings included). Handlers are now thin adapters: yield the session, yield the service, return the contract result. Domain logic still reachable from `cli/` moved into `services/` behind thin facades — `services/status.ts` (was `cli/status.ts`), `services/infra.ts` (was `cli/infra.ts`), `services/db/{doctor,repair}.ts` (were `cli/db-*.ts`), `services/scaffold/prune.ts` (was `cli/prune.ts`) — the `cli/*` paths re-export unchanged surfaces. `infra/materializer` and `infra/planner` no longer import from `cli/` either. Behavior-preserving: same result shapes, error wording, timing phases, and exit semantics.
- a499320: Package restructure (ADR 0031): `everything-dev` now follows the same `contract / handlers / services` shape as every other plugin. The public subpaths are unchanged in name and surface, but several now resolve to new sources — **if you deep-import source paths, update your imports**:

  | Old source                                       | New source                                                                     |
  | ------------------------------------------------ | ------------------------------------------------------------------------------ |
  | `src/fastkv.ts`                                  | `src/services/registry/fastkv.ts`                                              |
  | `src/fingerprint.ts`                             | `src/services/registry/fingerprint.ts`                                         |
  | `src/dag.ts`                                     | `src/services/registry/dag.ts`                                                 |
  | `src/resolver.ts`                                | `src/services/resolution/resolver.ts`                                          |
  | `src/merge.ts` (internal)                        | `src/services/resolution/merge.ts`                                             |
  | `src/resolution/session.ts`                      | `src/services/resolution/session.ts`                                           |
  | `src/federation.ts`                              | `src/services/federation.ts`                                                   |
  | `src/build.ts`                                   | `src/services/workspace/build-train.ts`                                        |
  | `src/auth-login.ts`                              | `src/services/auth/device-login.ts`                                            |
  | `src/near-signer.ts`                             | `src/services/auth/signer.ts`                                                  |
  | `src/publish.ts`                                 | `src/services/deploy/train.ts`                                                 |
  | `src/cli/{init,import,sync,upgrade,snapshot}.ts` | `src/services/scaffold/*.ts` (thin facades kept — `./cli/init` subpath stable) |
  | `src/commands/*`                                 | `src/handlers/*.ts` as `.effect()` generators (directory deleted)              |

  Domain highlights: the deploy train is `DeployTrainService` (`services/deploy/`), the workspace build train `BuildTrainService` (staleness oracle injectable), auth flows are `DeviceLoginService`/`SessionStore`/`SignerService` behind one `SiteClient` (oRPC error envelopes now surface the server's detail verbatim), registry services behind `FastKVRegistryService`, and the `BosDepsTag` grab-bag dissolved into real `Context.Service` tags handlers `yield*` (`ResolutionSessionService`, `DatabaseBindings`, `DrizzleKit`). The contract is the single flag source — `bos <command> --help` renders flags straight from the Zod option schemas (`contract.meta.ts` is a facade). All subpath exports (`./fastkv`, `./fingerprint`, `./dag`, `./resolver`, `./federation`, `./resolution`, `./config`, `./cli/init`, …) keep their names and type surfaces; `./config` consumers are unaffected (barrel re-exports the identical surface). Behavior-preserving throughout: same merge semantics, same exit codes, same login matrix, same build/deploy leg sequencing — pinned by the existing suites.

- 4a7970c: SnapshotWatch adopt resolves the published pointer's extends chain; `walkExtendsChain`/`resolveMergedConfigInput` accept a `seedConfig`

  - A child runtime's published pointer stores only its own overrides — slots inherited from its parent via `extends` (notably `app.host`) are absent. The adopt transaction built a runtime config straight from the raw pointer, so every adopt crashed with `Cannot read properties of undefined (reading 'production')` and the watch retried forever (backing off to 5 minutes). The adopt now derives the pointer through the same extends-walking pipeline the boot path uses, so inherited slots reach the runtime build and hot swaps work for `extends`-based child runtimes.
  - The walk is seeded with the exact pointer bytes the watch fingerprinted (`seedConfig`) — no refetch of the entry itself, and fixture/historical pointers adopt without being published at their own URL. Parent nodes always load normally.
  - No fallbacks: a pointer without a `domain` fails the adopt (there is no bos:// ref to resolve — never guess one), and the watch refuses to run against a `everything.dev`-guessed target — a domain-less production boot config disables the watch with a loud error instead of silently polling another runtime's pointer.
  - An unresolvable extends chain fails the adopt with a surfaced cause and leaves the live snapshot untouched, per the adopt contract.

### Patch Changes

- 1555405: A bogus `BOS_BUNDLE_DIR` normalizes to unset instead of warning

  An empty, whitespace-only, or quoted-empty value (e.g. the literal two characters `""` from a quoting mistake in a deployment env) is treated as unset — the runtime boots in the registry tier silently, with no `staged namespace … not found under ""` warning. A genuinely-set-but-missing bundle dir still warns, now with the value `JSON.stringify`'d so quoting mistakes are self-evident.

- 374594e: oRPC v2 test scaffolds and skills: `RPCLink` snippets now teach `origin` plus a relative `url` (`StandardUrl` — a concatenated absolute URL fails typechecking at the link boundary), and client-side error guidance matches on `error.code` rather than message (oRPC v2 does not transport undefined-error messages). The `_template` integration test and the every-plugin request-context test were switched from message assertions to code assertions.
- 422c23c: Fix three rc-train child boot problems (#462–#464):

  - `createAuthMiddleware` pass-through middlewares (`requireAuthOrApiKey`, `requirePermission`) now declare their output context as `Record<never, never>` instead of `Record<string, never>` — oRPC's `IntersectPick` forced the old shape to provide every context key (including the required `"effect/context"`), failing typecheck at every `.use()` call site on rc-train contracts (#464).
  - Version-manifest pin derivation no longer wholesale-skips development: pinned remote slots derive `entryUrl`/integrity in dev too, so dev children consuming remote production slots stop hanging forever probing the fixed-name `remoteEntry.js` that hash-canonical bundles never serve. Unpinned dev remote slots skip silently and a failed pin fetch degrades to warn-and-skip in dev; the unpinned/failed-in-production hard throw is unchanged (#463).
  - `bos init` defaults its extends prompt (placeholder and default) to the production row `bos://dev.everything.near/everything.dev` — the staging row `dev.everything.near/dev.everything.dev` is still published from the superseded stable train and bricks rc-train children extending it (#462).

- 5b07be1: Regression harness hardening residue (#344, post-#299 checks): the container leg now honors a non-4100 `REGRESSION_BASE_URL` port — `start-container.mjs` adds an explicit runner-port → container-start-port docker map when they differ, and fails loud when the base URL's port collides with the container's fixed 1:1 port block (previously the health probe hung the full 240s budget against a port nobody listens on). The staged layout loader reuses the layout's own base port instead of re-deriving it. `container-build.ts` dedupes the plugin→port mapping into one `pluginPort` helper used by both the slot plan and the static-server layout. The test-plugin fixture drops its dead `eslint-disable` comment (this repo runs Biome; the live `biome-ignore` stays).

  The other #344 findings were already fixed on main and verified here: fail-loud `REGRESSION_VARIANT`, uniform health-loop sleep, live `spawnSync("docker rm")` status checks, 2s DB probe timeout, early-container-exit short-circuit, and stale-container reaping in `start-container.mjs`; the canonical sanitiser import in `container-build.ts`; the corrected `ssr-compose.spec.ts` project docblock.

- 5b07be1: Template hygiene: AGENTS.md and plugin template teach the v2 pnpm world (#454/#456). The scaffolded AGENTS.md gains the ADR 0026 never-use-bun rule (CI fails on `bun.lock`) and a docker-daemon-hangs troubleshooting line; `plugins/_template/README.md` no longer teaches `bun install`/`bun run dev`, points standalone dev at `pnpm`, references the generated rspack config instead of a hand-authored one, and sends plugin authors to the authored descriptor (`bos.app.ts`, or `bos.config.json` in JSON-form projects). A new integration test scaffolds a full child project and runs `biome check .` with the scaffolded config, so sync-owned files stay lint-clean by construction.
- Updated dependencies [a499320]
- Updated dependencies [374594e]
  - better-near-auth@2.0.0-rc.2
  - every-plugin@3.0.0-rc.7

## 2.0.0-rc.10

### Minor Changes

- 420604f: feat(auth): supported deploy-key mint — `bos login --key` now mints a key that passes bundle-upload verification. The CLI login's mint switches to the auth plugin's new server-side `createDeployKey` route (the only layer that may set better-auth `permissions`): the minted key carries `bundles:write` permissions and `account`/`gateway` scope metadata matching the authored config (`--env staging` scopes to `staging.domain ?? domain`), is stored as the session credential, and is printed as `BOS_STORAGE_API_KEY=…` with a non-TTY leak warning. Deploy keys default to 365-day expiry (`--expires-in` overrides; user-keys max raised to 3650 days). The auth plugin's `verifyApiKey` now distinguishes "key lacks required permissions (bundles:write)" (`KEY_MISSING_PERMISSIONS`) from an unknown key (`KEY_NOT_FOUND`) — previously both surfaced as `KEY_NOT_FOUND`/`Invalid API key`, and the upload service maps the richer code to `FORBIDDEN`. Consumer deploy workflows gain a `storage_origin` input (default `https://upload.everything.dev`) so self-hosted `apps/upload` deployments need no template fork, and the staging workflow prefers a dedicated `BOS_STAGING_STORAGE_API_KEY` secret (for consumers whose staging domain differs) before falling back to the shared key. The upload service warns at startup when production runs on the bootstrap key without `BOS_STORAGE_AUTH_ORIGIN` (every API-key upload would fail), and its README gains the deploy checklist.
- 3559291: `RouterError` gains a `showErrorDetails` prop and no longer renders the error-details `<details>` block in server-rendered fallbacks by default — SSR HTML is what gets indexed, cached, and logged, so internal messages (RPC endpoints, digests, provider errors) stay out of it. Pass `showErrorDetails={true}` to render the (React-escaped) block everywhere, or `false` to never render it.

### Patch Changes

- 3559291: Fix generated child test scripts for pnpm 12: `--if-present` was passed after the script name (`pnpm --dir api run test --if-present`), where pnpm 12 forwards it to the script itself — vitest dies with `CACError: Unknown option --ifPresent`. The flag now precedes `run` in the `test`, `test:api`, `test:integration`, and `test:e2e` root scripts.
- 3559291: `bos typecheck` now typechecks plugin UIs: each local plugin with a `ui/tsconfig.json` gets a `plugins/<key>/ui` row that runs the plugin's `typecheck:ui` script (falling back to `tsc --noEmit -p ui/tsconfig.json`), and the typecheck pass materializes the plugin ui's `routeTree.gen.ts` on disk so `createFileRoute` ids resolve. Generated children run `typecheck:ui` per plugin in the root script too. Broken plugin-UI code no longer ships type-clean.
- 3559291: Fix the uninstallable npm tarballs (rc.5–rc.8): `@everything-dev/upload-app` is now a devDependency of `everything-dev` — the upload client is bundled into the published dist, so the leaked `"workspace:^"` runtime dependency is gone and standalone installs resolve again. Release staging now fails the release when any runtime/peer/optional dependency still carries an unresolvable `workspace:` ref, and the integration harness no longer papers over such leaks when installing the packed tarball.

## 2.0.0-rc.9

### Minor Changes

- cd1316a: New `bos import <workspace> [--from <source>]` command: imports a workspace subtree (e.g. `plugins/auth`) from an upstream without cloning. `--from` accepts `<owner>/<repo>[@<ref>]`, a GitHub URL, a local directory, or a `bos://<account>/<gateway>` published runtime — and when omitted, the source is resolved through the authored config's extends chain: the chain is walked outward to the nearest ancestor whose own config declares the workspace (`local:` development path), the tarball comes from that ancestor's `repository` field (rootward fallback when it lacks one), and the ref is pinned to the ancestor's published version-manifest git sha when one is recorded, falling back to the default branch with a warning. Every shared file is classified against a per-workspace baseline (`.bos/import-snapshot.json`, falling back to `.bos/sync-snapshot.json`) into added / unchanged / updated / preserved-local / preserved-local-edit / merged / conflict buckets; local-only files are never deleted and a diverged `package.json` is structurally merged instead of overwritten. Unresolvable conflicts (and a migration chain that cannot be applied verbatim — index reuse, content drift, local-only journal entries — which is held back rather than dropped) gate the run: nothing is written without `--yes` or an interactive confirmation, exiting non-zero with a full `.bos/import-report.md` divergence report covering the conflict checklist, migration chain collisions and delta, and the contract route-set delta. Successful imports back up overwritten files to `.bos/import-backup/`, record new baselines, and support `--dry-run`, `--no-install`, and `--json`.
- 53f7d9e: Custody publish: `bos login --custody` registers an OutLayer Agent Custody wallet during the device-flow approval (stored encrypted per user and network, re-fetchable on re-login), and `publish.auth = "custody"` now implements the long-standing stub — the FastKV `__fastdata_kv` write is submitted through OutLayer's coordinator from the wallet's implicit hex account (the deploy's machine identity), with a gas-balance preflight, typed failure mapping, and an idempotency key derived from the config fingerprint. The approval page gains a custody consent branch. When the `outlayer` CLI is installed, `bos login --custody` also links the wallet into it via `outlayer login --wallet-key`, so one login serves both the bos and outlayer toolchains.
- cd1316a: `bos import` now reconciles diverging migration chains instead of holding them back (NEARBuilders/everything-dev#393). Local journal entries already applied to the database are kept verbatim — never renumbered or rehashed — while colliding upstream migrations are renumbered and appended after the local tail: upstream's `0011_team-member-role` with a local tail at idx 12 becomes `0013_team-member-role` (`.sql` renamed, `meta/*_snapshot.json` renamed, `meta/_journal.json` rebuilt carrying upstream's `when`/`version`). Repeat imports converge: an upstream migration whose SQL content hash matches a locally imported one is recognized by content and not appended twice. The import report and console show the kept, appended (from→to), and content-matched sets plus what the next boot will apply versus what is already applied, and warn that renamed snapshots record upstream intermediate schema states (review `drizzle-kit generate` output against the merged chain). The chain is still held back only for unresolvable drift — content drift on an already-applied migration or an unreadable journal. Appended migrations gate the run behind `--yes`/interactive confirmation like conflicts; `ImportResult` gains a `migrationReconciliation` field (`kept`/`appended`/`contentMatched`) and `migrationCollisions` is now unresolvable-only (`tag-mismatch`).
- 0e4c4d7: Deploy train publishes source archives: `publish.sourcePublish: true` opts each workspace's version manifest into a `source` field (content-addressed `source/<name>.tar.gz` of the workspace subtree, server-computed SRI, deduped against the previous pin), and every pinned manifest now records the repo `gitSha` when the project dir is a git worktree.

### Patch Changes

- 6902c4b: Unblock full-workspace CDN deploys from the Cloudflare proxy timeout. The upload service raises the per-request stat/put fan-out against object storage from 4 to 16 (a 324-file batch no longer exceeds the ~100s proxy window), the upload client retries Cloudflare 522/524 failures (server-side SRI dedupe makes retries idempotent) and maps a 524 to a "upload smaller batches" hint instead of raw HTML, and `uploadWorkspaceDist` caps requests at 100 files regardless of the byte budget so a large dist can never concentrate enough per-file stat/put round trips in one request to blow the proxy timeout.
- Updated dependencies [6902c4b]
- Updated dependencies [0e4c4d7]
  - @everything-dev/upload-app@1.0.0-rc.2
  - every-plugin@3.0.0-rc.6

## 2.0.0-rc.8

### Minor Changes

- 2d6fd86: The organization permission surface is now fully config-declared — the plugin ships no defaults. Auth runtimes must declare `siwn.permissions` (a `statements` catalog plus a `roles` grant map; `owner`/`admin`/`member` are required, arbitrary custom roles allowed). Boot fails loud on a missing declaration or a grant referencing an undeclared statement/action. The root `everything.dev` config declares the canonical posture; children inherit it via `extends` and override per-statement. Effective permissions surface in `getContext` output as a nullable `permissions` map (session principals: the active org's role grants; API-key principals: the key's declared permissions), and the shared middleware factory gains `requirePermission(resource, action)` for routes that gate on that map.

### Patch Changes

- 20f2b95: Document the agent authentication story where agents actually load it: the `talk-to-the-app` skill is now the canonical brief — every API surface (REST, RPC, **and MCP including `tools/list`**) requires a session or API key and 401s anonymous callers; credential paths are the Settings UI, `bos login` (device-flow API key persisted in `.bos/session.json`), `bos login --key` (publish FC key), device-link session tokens, and CI/headless key reuse. The `cli-reference` skill gains `bos login`/`bos logout` and documents `bos publish --wallet` and `key generate --remove-old-keys`. Child-scaffold generators (`buildChildSkillMd`, `buildChildLlmsTxt`, `buildChildAgentsInstructions`) fix the wrong `edk_` key prefix (real: `api_`), add the `bos login` path, and advertise the `/skills/` tree children serve but never linked.
- 2c1d2ce: Migration drift detector tracks table lifecycle (#312): `extractExpectedTables` now removes tables on `DROP TABLE` and re-keys on `ALTER TABLE ... RENAME TO` (schema-qualified or bare, `IF [NOT] EXISTS` forms included) — dropping or renaming a table in a migration no longer puts every subsequent boot into unfixable `drift-manual`. Also: `bos key generate` defaults to **keeping** existing publish keys — removal requires an explicit prompt answer or `--remove-old-keys` (#247).
- c1022af: Bound the boot-path HTTP GET cache (#339): entry count is capped (expired entries swept first, then oldest-inserted evicted) so distinct-URL growth — tenant config endpoints, integrity polls — can no longer creep without bound. TTL behavior unchanged.
- Updated dependencies [cb4a0fe]
- Updated dependencies [2c1d2ce]
  - better-near-auth@2.0.0-rc.1
  - every-plugin@3.0.0-rc.5

## 2.0.0-rc.7

### Patch Changes

- aaab722: Boot failures are diagnosable and every remote-host boot stage is deadline-bounded (CDN-only image hardening, ADR 0021):

  - The log pipeline's multi-line normalizer no longer swallows a source's last event: `flushSource` drains the pending buffer, any error-status flip flushes that source's pending lines before the row flips to failed, and the image smoke stops the container gracefully (`docker stop -t 15`) so the session finalizer's flush runs before `rm -f` — the `Failed to start: …` cause reaches stdout and the artifact logs instead of being lost.
  - `http-client` becomes the single HTTP resilience policy — an `HttpFetch` Effect service (`Context.Service` + injectable base fetch layer) with interruption-backed per-attempt deadlines (the fiber's signal aborts the in-flight request) and capped-exponential jittered retry. The bundle resolver (`bundle-fs-resolve` + `bundle-path` → `resolver`), the federation fetch hooks (`mf` → `federation`), and the orchestrator's manifest fetch all route through it instead of hand-rolling timeouts.
  - Remote-host boot budgets: `loadRemote` (60s), server-ready (120s, shutting the half-started server down on expiry), and a 180s overall remote-host boot deadline — every hang fails named-and-loud with the URL long before the smoke's 240s probe deadline.
  - `BOS_BUNDLE_CACHE_DIR` is no longer set by the runtime image and the resolver never derives it implicitly: a self-activating stale-if-error cache could serve pre-reset bundles after a deploy or rollback. It remains an operator opt-in; transient CDN blips are covered by bounded retry, real outages fail loud.
  - The smoke's failure path probes the CDN from inside the container (manifest + first exposed chunks) and prints a classification — network-class failure vs app-class boot failure — with the full diagnostics in the artifact.

- 3e90dc7: The deploy train's post-publish smoke now boots the exact pinned image (`image@sha256:…`) instead of the bare image ref, whose implicit `:latest` tag is held to the last stable release during prereleases — the v1.x stable rejected the just-published V2 config (`unrecognized key "pin"` on `app.ui`) and failed the boot gate. The deploy preflight's published-config read is fixed: it passed a built `https://` registry URL where a `bos://` ref was expected, so every deploy logged "Note: registry read failed — continuing" and the live pipeline state was never captured; the read now reports network failures as unreachable instead of collapsing into "No config found" (which a config-only publish would have treated as a first publish and wiped bundle URLs). Smoke-failure rollbacks (and the `rollback` command) publish the previous snapshot verbatim via a new `exactPayload` publish mode instead of re-deriving the payload from the authored config, which refused to run whenever the preflight read was unreachable.
- aaab722: Deploy train lockstep: the boot smoke moves from CI into the deploy train as the promotion gate (publish → smoke → Railway). CI's `Runtime image smoke` job is retired — it booted the freshly built image against whatever the _last_ deploy published, so every merge that bumped a shared singleton (`every-plugin` rc.3 → rc.4) deadlocked CI against live published state it was itself gating. In the deploy train the image and the bundles are same-SHA by construction, so `bos deploy --smoke` boots the pinned image identity-driven against the just-published config (health/SSR/OpenAPI/in-image `bos mf check`) and only a green smoke pins Railway; a red smoke rolls the config back to the previous FastKV snapshot before failing the job — the new-config/old-image window never survives the run. The smoke runner is now a shipped `bos smoke` command (child repos' trains can run the same gate), `bos start` honors `BOS_REGISTRY` so a smoke container can follow a custom registry, and the deploy job starts the compose test databases and uploads the smoke artifacts on failure.
- 1f21109: The boot-fetch interceptor is one Effect program now (staged disk → network → stale-if-error on the managed runtime), replacing the hand-rolled retry loops, and idempotent GETs get an interruption-backed per-attempt deadline (30s, tunable via `installGlobalBundleFetch({ timeoutMs })`): `Effect.timeout` interrupts the fiber, whose signal aborts the in-flight request — a hung CDN connection now retries on the exponential schedule and fails loud in ~90s instead of stalling until undici's ~300s registry timeout. Caller-provided abort signals compose and still cancel immediately (cancellation is not retried); the last transient response still surfaces for stale-if-error. The image smoke captures the full container stdout to the artifact (a tail window was cutting the error behind spinner output).
- 56a1117: SSR head/nonce liveness — the stale-head class of CI failure is fixed at both ends:

  - **SnapshotWatch honors `BOS_SNAPSHOT_WATCH_INTERVAL_MS=0`**: the watch layer now actually skips its fork (previously 0 fell back to the 30s default), and a production start booting from an explicit `--config-path` sets 0 itself — an explicit config is the declared truth, so a fixture-booted stack carrying a live identity no longer adopts a foreign module generation 30 seconds into its run. `start-container.mjs` passes the passthrough explicitly (an operator-set interval still wins, enabling deliberate swap testing).
  - **Per-request nonce normalization on the served SSR stream** (`host/src/services/nonce-normalizer.ts`): the react-dom server renderer can carry a previous render's head across module generations (shared-singleton react-dom survives a composition swap), embedding stale script nonces and a stale baked `window.__CSP_NONCE__` while the CSP header carries the fresh per-request nonce — the browser blocks every script, hydration never runs, `window.__RUNTIME_CONFIG__` never lands. The transform rewrites script-tag `nonce` attributes, the baked bootstrap nonce, and the `csp-nonce` meta to the request's own nonce (tight patterns, chunk-boundary-safe, idempotent on healthy renders). Known limitation: head _content_ can remain one generation stale post-swap (title/config from the previous render) — scripts execute and hydrate, but a config-only publish may not reach browsers until the head freshens; react-dom generation isolation remains the follow-up for that.
  - **`waitForApp` fast-fails on CSP blocks**: a script refused by the response's Content-Security-Policy rejects in under a second with the directive and blocked URL instead of burning the full 60s test timeout.

  Verified against the live failure: the start:ssr container reproduced the CI signature deterministically (`[SnapshotWatch] snapshot swapped` 30s in, then 100% of responses carrying a head frozen at the boot render); after the fix, the hammer reports 0/430+ mismatches both with the watch disabled (containment) and with it deliberately enabled through a real swap (normalization), and the start:ssr browser suite is green again.

## 2.0.0-rc.6

### Patch Changes

- c166615: Boot resilience for the CDN-only image (ADR 0021 amendment follow-up): the boot-time fetch interceptor retries transient failures on idempotent GETs — network errors and 429/5xx responses retry twice (250ms, 750ms backoff) before propagating, so a single edge/registry hiccup no longer hard-fails the host or a plugin during the cold-boot load window, which now has no staged fallback. Non-transient statuses and non-GET requests pass through untouched; the stale-if-error cache still sees the final failure.
- 126f47d: The remote host load fails loud on manifest fetch errors instead of silently falling back to the retired fixed-name `remoteEntry.js` (a 404 on the CDN): a transient CDN hiccup during the start stack's boot — a 403 challenge, a 5xx, a timeout — now names the URL, status, and cause in the failure, where before it surfaced as an unnamed `loadRemote` error. The start stack also persists its session log to `.bos/logs` (was discarded via `noLogs`), so a failed remote load in a container is diagnosable from its filesystem.
- 536ec68: Start stacks stop persisting their session log again (the SSR host emits ~80 log events per page render, and the file sink writes every event twice through a serialized appendFile chain regardless of level or dedup — on a loaded machine that chain starves the event loop and degrades SSR/hydration mid-suite). Boot failures remain diagnosable from stdout, which the non-interactive renderer prints at error level and the image smoke captures. Base images (node, postgres, redis) move to an org GHCR mirror synced from the upstream library by a scheduled workflow — Docker Hub and ECR Public both rate-limit shared CI egress IPs (the 504s that motivated the ECR move, then ECR's `toomanyrequests: Data limit exceeded` killed jobs before setup).

## 2.0.0-rc.5

### Minor Changes

- 07d8b2b: Move artifact-control out of `api`/`host` ownership and into a dedicated plugin package. The shared artifact-control client/server helpers remain in `everything-dev`, and the plugin now owns the `/api/storage/bundles` route and its runtime wiring.

  The standalone upload service now requires production storage credentials plus `BOS_STORAGE_AUTH_ORIGIN` for API-key verification, with a bootstrap-key fallback for first deploys and break-glass access.

- 0d536a0: The universal image stages no dists and bakes no config — the CDN (`cdn.everything.dev`) is the single distribution source (ADR 0020/0021 amendment). The Dockerfile `runtime` stage drops the `dist-builder` COPY of `.bos/bundles` + `BOS_BUNDLE_DIR` and the build-time-resolved `bos.config.json` bare-start fallback, so `docker build --target runtime` skips the dist-builder stage entirely — exactly one build of the runtime's bytes exists anywhere (the deploy train's). This heals the SSR/browser pin divergence: the image's staged bytes and the CDN's uploaded bytes were not byte-identical (minifier variable allocation differs per build), so SSR rendered the image's hashed filenames while browsers fetched the published CDN pins → 404 → broken hydration. Boot is now identity-driven (`BOS_ACCOUNT`/`BOS_GATEWAY` → FastKV) or a mounted config (`--config-path`); a bare `bos start` with neither fails loudly. `bos mf check` falls back to the registry identity when no local authored config exists, keeping the in-image smoke gate green. `BOS_BUNDLE_CACHE_DIR` stays (the resilience artifact); `BOS_BUNDLE_DIR` remains an operator opt-in (mounted staged namespace) and the `regression` fixture target is unchanged. A universal image should boot from identity or a mounted config — never from image-build-time config state.
- 53c1b23: Railway deploys are now image-backed — the service's source is a Docker image
  ref (connected once in the dashboard; `:rc` during the prerelease train), and
  `bos deploy` runs `railway redeploy --from-source` to pull and deploy it.
  Railway skips the build entirely for Docker-image sources: no repo upload, no
  snapshot, no Metal-builder build (whose cache-mount validation rejected the
  repo Dockerfile), and the digest-pin Dockerfile mechanism this replaces is
  gone (the CLI v5 dropped `RAILWAY_DOCKERFILE_PATH` and its snapshot respects
  `.gitignore`, so generated Dockerfiles never shipped). The root `railway.toml`
  is deleted — nothing left for it to own; the healthcheck is a dashboard
  service setting. The deploy leg also fails loudly when the Railway CLI is
  missing (a spawn failure previously surfaced as a silent instant exit-1) and
  streams the CLI's output live with full tails on failure.
- 394c536: Rename `@everything-dev/artifact-control-plugin` to `@everything-dev/upload-app` and move it to `apps/upload` — the app-shaped home for the upload service (ADR 0027). The storage port grows `stat`/`list` (ListObjectsV2 with continuation pagination, in-memory parity) and persists per-file SRI as object metadata, so byte-identical re-uploads are skipped as confirmed no-ops (response gains `unchanged`). New inspection routes behind `bundles:read`: `GET /api/storage/bundles` (object listing), `GET /api/storage/versions` (version manifests), `GET /api/storage/integrity` (manifest + entry verification). The client (`createUploadClient`) drops the fabricated session id/finalizedAt — the server never persisted them. The deploy train now hard-errors when no `BOS_STORAGE_ORIGIN` is set with uploads planned (the gateway fallback no longer serves uploads); CI workflows pin `https://upload.everything.dev`.

### Patch Changes

- 77bb92e: Add transport-neutral module endpoint and client entry types, a shared RPC client helper, a reusable direct module host helper, and the initial artifact-control contract/client surface. Generated contract files now reuse the shared client entry type.
- Updated dependencies [07d8b2b]
- Updated dependencies [77bb92e]
- Updated dependencies [394c536]
  - @everything-dev/upload-app@1.0.0-rc.1
  - every-plugin@3.0.0-rc.4

## 2.0.0-rc.4

### Minor Changes

- d7977c8: `bos deploy` (and any publish that uploads bundles) now fails fast in preflight when the workspace's framework packages (`everything-dev`, `every-plugin`, `better-near-auth` — when present as workspace sources) are not published to npm: the deploy train must not ship bundles ahead of the registry, since child scaffolds and the update check read those versions. A 404 from npm blocks the deploy with the exact unpublished versions and the re-run-Release instruction; an unreachable or erroring registry only warns and continues.

### Patch Changes

- 061a104: Clear every `pnpm run lint` warning (75 → 0) and one broken host SSR assertion.

  - **oxlint cleanups**: single-element `Promise.all`, useless `?? {}` fallbacks and spreads, interface method signatures converted to property syntax (`unbound-method`), `await` of synchronous functions removed, template-literal `unknown` interpolations stringified, explicit sort comparators, a `child.pid` guard, and `await act(async …)` in fake-timer tests.
  - **Effect v4 hygiene**: `return yield* new DatabaseError(...)` (yieldable errors), `loadMigrations` exported as an Effect value, `Effect.tryPromise` + `orElseSucceed` instead of `try/catch` in the MF service, `Effect.mapError` instead of `catch`+`fail` in the template plugin, and `Data.TaggedError` for `DepsBuildFailure`, `WorkspaceRefreshError`, `TransientStorageError`, `StorageHttpError`, the template service's `TemplateFetchError`, and the SSR-swap test loader errors (constructor signatures moved to args objects).
  - **UI**: safe-area insets moved from inline `style` to the `safe-area-inset` Tailwind `@utility`; better-auth's `any`-collapsed `Organization`/`Passkey` inference replaced with explicit interfaces and consumers now use the API-contract `Organization` type; the unused `activeOrg` prop removed from `UserNavMenuContent`.
  - **Tests**: reworked the `_template` service test helpers to typed error channels (no `as Effect.Effect<A, never, never>` narrowing), and fixed `ssr-nonce-liveness`'s flip assertion which compared the flipped URL against itself (now guards against the previous deployment's URL leaking).

- 5de3010: `pnpm run release` now builds publishable workspaces in dependency order (topological sort of the workspace dependency graph, deterministic tie-break, loud failure on cycles) instead of glob order. Glob order built `everything-dev` before `every-plugin`/`better-near-auth` had emitted their dist types, so `assertWorkspaceDtsDependencies` failed every publish attempt on a clean checkout — releases could never catch up with the workspace and the npm `rc` dist-tag drifted behind deployed images.
- 96dd346: The update check is now semver-ordered instead of equality-based: `bos dev`/`bos start` warn about outdated packages only when npm offers a version newer than the installed one. An install that is ahead of npm (an image baked from an unpublished workspace version) no longer prints an "Outdated packages" banner suggesting a downgrade. Unparseable versions also stay silent.
- Updated dependencies [061a104]
  - every-plugin@3.0.0-rc.3

## 2.0.0-rc.3

### Minor Changes

- bc2a64a: Add a structured, non-fatal plugin warnings channel. Plugins can declare a `warnings(config)` function on their definition (evaluated once with the validated config; declaring it opts out of the loader's default missing-secret warning), and warnings are surfaced through `InitializedPlugin.warnings`, the host's `PluginStatus.warnings`, `GET /health` and `GET /api/_health`, and consolidated `[Plugins][<key>] ⚠` log lines. The host now emits a default warning when a plugin's declared secrets resolve to nothing (optional secrets were previously silent). The auth plugin omits social providers with missing credentials — better-auth's misleading "Social provider X is missing clientId or clientSecret" boot warning is replaced with per-provider warnings naming the exact variable path and secret key (e.g. `GitHub social sign-in is disabled — GITHUB_CLIENT_SECRET is not set`).
- 2d7a779: Push a floating `:rc` image tag on every prerelease deploy (npm's `rc` dist-tag mirror for the Docker image — `:latest` keeps being held so stable deployments are untouched), and make the outdated-packages check dist-tag-aware: prerelease installs now compare against the `rc` dist-tag instead of stale `latest`, so the banner no longer shows misleading "downgrade" arrows while the workspace is on the rc train.

### Patch Changes

- 56cba00: DB driver treats Railway's public proxy (`*.rlwy.net`) like its internal counterpart for TLS: the Postgres behind it presents a self-signed certificate chain no client CA bundle can verify, so bare URLs now default to encrypted-unverified TLS instead of failing at plugin boot with `self-signed certificate in certificate chain`. Explicit `verify-ca`/`verify-full` and `DB_SSL_REJECT_UNAUTHORIZED` still force verification, and `bos start`/`bos dev` now warn at boot when a `*_DATABASE_URL` points at the public proxy, suggesting the private `*.railway.internal` URL.
- Updated dependencies [bc2a64a]
  - every-plugin@3.0.0-rc.2

## 2.0.0-rc.2

### Minor Changes

- a3f6c55: Split the runtime image leg out of the deploy train

  - `bos deploy` gains `--image-digest` (or `BOS_IMAGE_DIGEST`): when set, the image build/push leg is skipped and the Railway deploy pins a thin `FROM <image>@<digest>` Dockerfile to the pre-pushed digest. The digest is validated (`sha256:<64 hex>`) — a malformed value fails the deploy before any publish, both as a flag and via env. With a digest present, the image ref is resolved from the pushed ref (`BOS_IMAGE`/repository derivation); `ci.image` is excluded because it is a build-time choice, not a pin-time one, preventing a digest/ref mismatch. Without a digest the behavior is unchanged — the image is built and pushed locally when docker is available.
  - The production Deploy workflow now runs two jobs, image first: an `image` job builds the `runtime` stage and pushes it to GHCR (sha-<short>, exact version tag, floating v<major> + `:latest` on stable and non-semver versions — `:latest` held during prereleases, same parity as `computeImageTags`) and outputs the captured digest — resolved from the registry per pushed ref with all tags asserted equal, not scraped from a single push output. The `deploy` job passes `BOS_IMAGE`/`BOS_IMAGE_DIGEST` so the config/bundle publish only happens for a deploy whose image is already in the registry, and a failed image push no longer leaves a partially published deploy.
  - `staging.yml` and the consumer workflows are unchanged: `bos deploy` still builds and pushes the image itself when no digest is provided, and child repos (no Dockerfile) degrade exactly as before.

### Patch Changes

- a3f6c55: `everything-dev/ui/auth`'s published types collapsed to `any`: when the dts build ran while a workspace dependency's dist types (better-near-auth) were missing or unresolvable, rolldown-plugin-dts silently emitted `createAuthClient(options?): any`, poisoning `AuthClient`, `SessionData`, `Organization`, `Passkey`, and the session query types for every npm consumer (this shipped in 2.0.0-rc.1). The emitted declaration also referenced `RelayedTransactionT` without importing it. The everything-dev build now guards both ends: it fails fast when the workspace dependencies' dist types are missing (`pnpm --filter better-near-auth build` fixes it) and fails the build if the emitted `createAuthClient` return type collapses to `any`.
- a3f6c55: Three export subpaths shipped pointing at unpublished `./src/` files — `./fingerprint`, `./version-manifest-resolve`, and `./ui/version-check` — so every consumer outside the monorepo (notably child repos, whose scaffolded `ui/src/components/version-refresh-banner.tsx` imports `everything-dev/ui/version-check`) failed to resolve them at typecheck and runtime. All three now follow the canonical exports shape used by every other subpath: a `development` condition mapping to `src` plus dist fallbacks (`./dist/*.d.mts` / `.mjs` / `.cjs`). Release staging also now fails loudly when any export target still points at `./src/` after development conditions are stripped, instead of publishing a dangling path.
- 63f942c: Self-contained image boots its own staged bytes + Docker Hub frontend flake fix

  Three fixes from the release-upgrade CI failures (run 37995405819):

  - **Staged-slot preference (`everything-dev`)**: when a runtime stages its own namespace under `BOS_BUNDLE_DIR`, a config slot resolves from the staged dist's own `versions/*.json` manifest instead of the config's pin whenever the pinned manifest file is absent from the staged namespace. Previously, a pin that predated the image (deploy lag after a release bump of `every-plugin`) resolved its stale hashed remoteEntry from the CDN with a 200 — the MF `loadShare` then threw `Version X from host … needs Y` and every plugin failed to load (`/api` 503). The image now boots its own bytes (ADR 0020 "cold boots need zero network"); slots absent from the staged namespace (the template plugin, registry-tier children) keep the pinned/network path, and a pinned manifest that IS staged keeps its SRI verification.
  - **SharedIdentity guard for hashed entries (`every-plugin`)**: `fetchRemoteIdentityManifest` normalized only a literal `remoteEntry.js` suffix, so production hashed-entry remotes (`remoteEntry.<hash>.js`) probed `<entry>/mf-manifest.json` → 404 → the guard silently skipped verification. It now strips any `remoteEntry.*.js` suffix, so a stale-deploy load is refused with the `bos mf check` remedy instead of a cryptic `loadShare` version error.
  - **Bundle URL→staged-path shared mapper (`everything-dev`)**: `bundleUrlToLocalPath` now delegates to a new `bundleUrlToStagedPath` (namespace taken from the URL itself), also used by the staged-slot preference; behavior is unchanged for identity-checked resolution.

  Ops: the runtime image Dockerfile drops its `# syntax=docker/dockerfile:1.7` directive — BuildKit's built-in frontend covers the features used (`RUN --mount` needs 1.2+), removing the Docker Hub frontend pull whose `auth.docker.io` 504s flaked the regression suites.

- Updated dependencies [63f942c]
  - every-plugin@3.0.0-rc.1

## 2.0.0-rc.1

### Patch Changes

- 45f8656: Scaffolded docs reference `bos.app.ts`, not `bos.config.json`. The init-scaffolded README/AGENTS/skill templates told users the runtime configuration lives in a root `bos.config.json` — but the scaffold generates (and tests assert) the authored `bos.app.ts` descriptor. Cosmetic doc sweep; legacy JSON configs in existing child repos still load.

## 2.0.0-rc.0

### Major Changes

- d57b8f4: Consolidated `bos deploy` — one command runs the full train, and `bos publish` is config-only (ADR 0020/0021).

  **`everything-dev` (breaking):**

  - `bos deploy` is the full train: preflight (config → auth guards → signing → storage/CDN credentials → registry reachability, all before any build) → staleness-checked build train → bundle upload to the R2-backed storage → FastKV publish with read-back confirmation → `runtime` image build pushed to GHCR by short-SHA and `latest` tags (image name: `ci.image` in `bos.config.json`, `BOS_IMAGE` env, or derived from `repository`) → pull-only Railway deploy pinned to the pushed digest via a generated thin `FROM <image>@sha256:<digest>` Dockerfile in `.bos/deploy/` (`RAILWAY_DOCKERFILE_PATH`). Missing legs (no `ci.image`, no docker, no `RAILWAY_TOKEN`) degrade gracefully with a notice — child repos get build+upload+publish only.
  - `bos publish` no longer builds or uploads — it re-publishes the current `bos.config.json` and confirms the read-back. The `--deploy` and `--packages` options are removed (`bos build --deploy` is gone too); use `bos deploy`.
  - `DeployResultSchema` replaces the required `redeployed` boolean with optional `image`/`service`; the deploy command's `railway redeploy` branch (which re-deployed the _old_ image) is deleted.
  - Storage-mode disclosure: the bundle upload response carries `storage: "s3" | "memory"`; `bos deploy` hard-fails when the receiving instance only has in-memory storage (bytes would be lost on restart).
  - Scaffolded children get `"deploy": "bos deploy"` and single-command deploy/staging workflow templates.

  **`api`:** `POST /api/storage/bundles` responses include `storage: "s3" | "memory"` reflecting the resolved bundle-storage backend.

- d57b8f4: Effect-native plugins: `.effect()` handlers, Layer-returning `initialize`, router merging, and direct package imports. Implements `plans/infra/effect-native-plugins.md` (the handler-idiom half of the oRPC v2 + Effect 4 migration).

  **every-plugin — breaking `createPlugin` API**

  - `initialize` returns an Effect `Layer` instead of a deps record. The runtime builds the Layer in the plugin's lifecycle scope and exposes services through the oRPC context (`effect/context`), so handlers access them with `yield* Tag` in `.effect()` generators or `Context.get(context["effect/context"], Tag)` in plain/streaming handlers. `Layer.buildWithScope` + `Context.get` extraction in plugin code is gone.
  - `createRouter(builder, plugins)` — the deps parameter is removed. Sibling plugin entries in `plugins` carry `{ client, router }` for cross-plugin router merging (nesting a sibling's router also surfaces its routes in the host's OpenAPI spec and MCP tools).
  - `shutdown` is removed — Layer finalizers scoped to the plugin handle teardown.
  - New optional `servicesTag` on the plugin definition lets the host read a plugin's services from the built Effect context without importing the plugin module (used by the host to mount the auth plugin's Better Auth handler).
  - `@orpc/experimental-effect` (`.effect()` builder extension) and `@orpc/openapi` `.route()` extension are pre-loaded by the runtime; plugins import `oc`, `ORPCError`, `zod`, `effect` directly and the `every-plugin/orpc`, `every-plugin/effect`, `every-plugin/zod` re-export barrels (plus the `runEffect`/`flattenError` bridges) are deleted.
  - `@orpc/openapi`, `@orpc/experimental-effect`, and `@orpc/publisher` are now Module Federation shared singletons.
  - `InitializedPlugin.context` (deps record) is replaced by `InitializedPlugin.effectContext`; `usePlugin`'s `createClient` injects `effect/context` so server-side/SSR calls work with `.effect()` handlers.

  **Host**

  - `/api/rpc/*` and `/api` handlers inject the serving plugin's Effect context; the base API handler receives the merged context of all initialized plugins so merged sub-routers resolve their own services. MCP tool invocations get the same injection.

  **API plugin**

  - The four template-plugin passthrough handlers and their re-declared schemas are deleted; the template router is merged directly as `things`, so its routes appear under `/api` OpenAPI docs and MCP automatically.

  **Plugins**

  - `_template` (reference implementation), `apps`, `auth`, `proposals`, and `votes` migrated to the new API. Streaming handlers stay async generators and read services synchronously from the injected Effect context.
  - `bos upgrade`'s `ensureEffectImports` codemod now rewrites legacy `every-plugin/effect` imports to `effect` directly.

  **Atomic deploy required** — unchanged from the parent migration: old remote plugins are incompatible and all remotes must be redeployed together (`bos publish --deploy`).

- d57b8f4: Migrate the framework to Effect 4 (`4.0.0-rc.112`) and oRPC v2 (`2.0.0-beta.35`).

  **every-plugin**

  - Layer-based plugin `initialize`: services are built with `Layer.mergeAll` + `Layer.buildWithScope` inside an `Effect.gen`, replacing the removed `tools.buildService` API. `PluginServicesTools` is gone.
  - `Context.Tag` replaced by `Context.Service<Self, Shape>()("id")` throughout.
  - Effect 4 API migration: `Effect.either` removed (use tagged results or `runPromiseExit`), `Effect.catchAll` → `Effect.catch`, `Effect.async` → `Effect.callback`, `Layer.scoped` → `Layer.effect`, `Cause.isInterruptedOnly` → `Cause.hasInterruptsOnly`, `Fiber.RuntimeFiber` → `Fiber.Fiber`.
  - `PLUGIN_ERROR_STATUS_MAP` now spreads oRPC v2's `COMMON_ERROR_STATUS_MAP` (providing a map replaces the default entirely) and keeps the v1 TIMEOUT → 504 / CONNECTION_ERROR → 502 overrides.
  - `getMajorMinorVersion` preserves prerelease segments (`4.0.0-rc.112` → `^4.0.0-rc.112`) so Module Federation requiredVersion ranges keep host/plugin lockstep on RC builds.
  - Publisher retention option renamed to `resume: { enabled, seconds }`.

  **everything-dev**

  - CLI runtime fully migrated to Effect 4; the orchestrator no longer depends on `@effect/platform`/`@effect/experimental` (no Effect 4 release) and spawns processes via `child_process.spawn` with `Effect.callback` exit handling and `Stream.fromReadableStream` output pipelines.
  - `bos upgrade` codemod rewrites `Effect.provide(Layer)` call sites to the v4 `Layer.buildWithScope` + `Context.get` pattern and emits balanced-import rewrites.
  - Contract parsing reads zod 4 schema internals (`def` instead of `_def`) and oRPC v2 `~orpc.inputSchemas[0]`, fixing boolean/negated flag parsing.

  **Host / API / plugins / UI**

  - All workspaces on the same Effect 4 + oRPC v2 versions via the catalog. oRPC v2 OpenAPI generator/reference plugin wiring, RPCLink `origin`/`url` split, `errorStatusMap` on all handlers.
  - Breaking change for deployed remotes: hosts and plugins must be redeployed together (`bos publish --deploy`). v1 remote bundles are incompatible with the v2 host.

- d57b8f4: Manifest composition replaces route-tree grafting as the composed-SSR model (plan 034, ADR 0007/0008). The host constructs the ENTIRE route graph from generated manifests (`manifest.gen.json` + `routeConfig.gen.ts` per ui source) through the core ui's `./compose` engine; `defineUiPlugin`, the `./tree` expose, `composeApp`/`graftCopy`, the v1 mount registry, the homegrown digest, and the dedicated `ui-ssr`/`plugin-ui-ssr` dev servers are deleted. `bos dev --ssr` now composes from source manifests in the host process (no extra servers or probes); `BOS_UI_COMPOSE` is gone. Client runtime config changes shape: `ui.compose` is now `{ digest, remotes: [{key, name, entry}], manifests }` and `ui.composeDigest` is removed. Plugin ui remotes consume shared deps with `import: false` (the core provides); mounts are registry v2 (`public`/`authenticated`/`admin` implemented, `org`/`team` declared) and root-level pathless layouts.
- d57b8f4: Plugin identity unified and shared dependencies specified once.

  **every-plugin**: new `every-plugin/identity` — one derivation for npm/remote/container names from the config layout key (`remoteName`, `containerName`, `identity`, `pluginLayoutKey`, `resolveDevPluginId`); `plugin.dev.ts` no longer carries `pluginId` (the dev server derives it from the workspace `package.json`, fixing the `dependsOn` sibling lookup). New `every-plugin/shared-deps-spec` — the canonical shared-dependency lists, criticality, and version resolution; unresolved versions now **fail the build loudly** (`SharedDependencyResolutionError`) instead of silently degrading to `*`/`latest` and disabling the strict-singleton guard; all four consumers (rspack, rsbuild, runtime mf-config, host pre-registration) derive from it. The `apps` plugin is renamed `registry` (dir, package `@everything-dev/registry-plugin`, config attachment key `plugins.registry`, `apiClient.registry.*`) — the attachment-key rename is a published-config break; land it with the bundle deploy.

  **everything-dev**: consumes both modules; scaffold (`_template`) stops emitting `pluginId`.

- d57b8f4: `bos plugin publish <key>` joins the atomic-deploy train — full parity with
  `bos deploy` scoped to one plugin: preflight (storage/CDN credentials +
  signing) fails fast before any build, then build → upload to the R2-backed
  storage → compose + pin the workspace's version manifest → config write-back
  → FastKV publish + read-back confirmation. Breaking: the image-native
  `applyPluginPublishUrl` path is deleted — a plugin publish ships real bytes
  to the storage origin; it requires the storage credentials (BOS_STORAGE_API_KEY
  or a bos login session) it previously skipped. Tenant UI overrides are
  pin-aware: the org node-config editor accepts and verifies a
  `pin: { manifest, integrity }` (the "fetch bundle" flow copies the pin from
  the deployed config), and the host verifies tenant override entries at their
  pin-derived hashed URLs instead of the fixed entry name. The dormant
  local-production config helper (`prepareLocalProductionConfig`, ADR 0009) is
  deleted.
- d57b8f4: The slot pin gets an explicit representation: config slots carry
  `pin: { manifest, integrity }` (the versioned WorkspaceVersionManifest
  filename + that document's SRI) instead of the overloaded flat pair — the
  top-level `integrity` is now always a direct entry SRI, only for unpinned
  fixed-name slots. Breaking: the flat `manifest` key is retired (deploy
  write-backs scrub it), and outside development every remote slot MUST pin a
  version manifest — an unpinned remote slot fails config resolution loudly
  (pre-pin configs are pre-atomic-deploy and not servable). Fixed-name entry
  fallbacks are development-only at every consumer (host html shell, head
  scripts, SSR entry loads, compose webEntry); a production slot without a
  derived `entryUrl` fails loudly. Extends merge treats the pin atomically (a
  child pin replaces the parent's whole). Also adds `resolveEntryUrlForEnv`
  to `every-plugin/ui/manifest` — the shared consumer contract for entry-URL
  resolution.
- 9191ab3: pnpm workspace, node runtime — the v2 clean break (ADR 0026)

  - `bos init` emits pnpm-native children: `pnpm-workspace.yaml` (synthesized
    globs + merged catalog), a `packageManager` field, pnpm filters in every
    generated script, and pnpm prose in AGENTS.md/onboarding. The child's
    authored config is always the generated `bos.app.ts` (never a copied
    `bos.config.json`, never bunfig). Installs run `pnpm install --ignore-scripts`;
    stray `bun.lock`/`pnpm-lock.yaml` are removed so installs re-resolve.
  - The orchestrator spawns node/pnpm: dev services launch through `pnpm run dev`
    (host via `NODE_OPTIONS=--conditions=development`; plugins through
    `every-plugin dev`'s tsx path), the bun-flag chaining is gone.
  - Workspace-root discovery reads `pnpm-workspace.yaml` first (package.json
    `workspaces` stays the pre-v2 fallback) — fixes the prerequisite train
    silently no-oping after the catalog moved.
  - Non-framework `workspace:` deps normalize to `catalog:` in generated
    children (pnpm does not link catalog-indirect workspace members).
  - Child CI templates are pnpm/node (`pnpm/action-setup` + node 24, `pnpm audit`
    with `AUDIT_STRICT` gating, stray-bun guard).

### Minor Changes

- d57b8f4: Atomic deploys phase A (tickets 01-02 of .scratch/atomic-deploys): builds emit content-hashed entrypoints (`remoteEntry.[contenthash].js`, `remoteEntry.server.[contenthash].js`), immutable hashed `mf-manifest.json` and `style.css` copies, and a per-dist `build-report.json` for the deploy leg — fixed-name entry aliases are fully retired (hard break; dev servers keep the fixed dev names as the dev serving contract). Bundle cache classification now treats any content-hashed name as immutable regardless of base name. New `every-plugin/version-manifest` export defines the immutable per-deploy `WorkspaceVersionManifest` document, and config slots accept a `manifest` pointer (versioned manifest filename) — the deploy unit for atomic, additive deploys.
- d57b8f4: Atomic deploys phase A completed (tickets 03-04 of .scratch/atomic-deploys): the deploy leg now composes an immutable per-workspace version manifest from the server-computed SRI map, uploads it additively at `versions/<id>.json`, and pins slots by manifest pointer (`manifest` + the manifest's SRI) — a dist that cannot pin (no build report / no entry SRI) aborts the train instead of writing fallback pointer entries (hard break). Upload transport hardened: status-0 retries on fresh connections (`connection: close`, 5 attempts, backoff+jitter), retryable statuses capped at 3. Resolution derives entry-level fields (`entryUrl`, hashed browser-manifest `entry`, entry SRI, `ssrEntryUrl`) from the version manifest behind a content-addressed per-pin cache; consumers (host html/head/ui-compose/plugins SSR loads/federation SSR entries/mf type inference, hydrate manifest registration) prefer the derived hashed URLs with fixed-name fallbacks only for dev and local slots.
- d57b8f4: Fix auth plugin remote load by resolving its MF container name from its `plugin.manifest.json` (mirrors the resolution `plugins.*` already use). Without this, in remote mode the host registered the auth remote under the slot key `"auth"` while the container's self-name was `everything-dev_auth-plugin`, causing `@module-federation/node`'s chunk-URL fallback to silently return empty chunks and throwing `ModuleFederationError: undefined is not an object (evaluating '__webpack_modules__[e].call')` — the only plugin to fail. Bos configs can set an explicit `app.auth.name` to pin the remote name.
- 95261fe: Finish ADR 0023: the generated bootstrap stubs now read two authored override exports from `ui/src/app.ts` — `appLocale` (SSR locale negotiation: locales, defaultLocale, cookieName) and `apiConnectionError` (localized API connection-failure toast copy). Default error/pending/not-found components are set inside the authored `createRouter` factory in `ui/src/router.tsx`. Hard break to v2: children that hand-customized `hydrate.tsx` / `router.server.tsx` get them backed up and deleted by `bos sync`/`bos upgrade`, and must port the customizations into the authored seams (the sync output prints the port guide; originals land in `.bos/sync-backup/<timestamp>/`).
- 1d0bfff: Authored `bos.app.ts` is now the canonical config form. `findConfigPath` prefers `bos.app.ts` over a legacy `bos.config.json` when both coexist — a generated write-back file can no longer shadow the authored descriptor.

  Publish fixes for TS-form projects:

  - Config-only `bos publish` no longer crashes with ENOENT when no `bos.config.json` exists. It resolves the authored config via the resolution session and merges authored hand-edits over the currently published FastKV config (child-wins), so live bundle URLs and integrity carry over while authored edits win. Removing a slot from the authored config still requires `bos deploy`, which regenerates the payload from scratch. When the registry read fails (unreachable — as opposed to a genuine first publish), config-only publish aborts instead of publishing a URL-less payload that would wipe live bundle URLs.
  - The deploy train no longer writes the URL-injected config back to the authoring root for TS-form projects — pipeline state stays in FastKV. Legacy JSON-form children keep the existing `bos.config.json` write-back.
  - The FastKV registry key remains `apps/<account>/<gateway>/bos.config.json` (unchanged wire format).

  Config-mutating commands (`bos plugin add`/`remove`, `bos upgrade`, `bos registry use`) now write the authored form: TS-form projects are edited in place via the descriptor serializer (authored leaf + delta, no inherited values baked in); JSON-form children unchanged, except `plugin remove` of a parent-inherited plugin now writes a null-sentinel override (the descriptor form cannot express removal, so TS-form projects get explicit guidance instead). Swept hardcoded `bos.config.json` paths to the form-aware helpers (`bos status`, `bos mf check`, shared-deps, bundle-fetch identity) and neutralized "No bos.config.json found" error wording (shared `MISSING_CONFIG_MESSAGE`).

- d57b8f4: `bos.app.ts` is operative: the config loader accepts the authored TS descriptor alongside `bos.config.json` (JSON preferred when both coexist, so the parent's pipeline-written state is untouched; a TS-only child is the new child form). The authored descriptor materializes into the same `BosConfigInput` the pipeline consumes — import-extends (an imported parent descriptor is an inlined parent) and `bos://`/file extends refs flow into the existing JSON extends chain unchanged, so publish/sync canonicalize the resolved config to JSON for FastKV with identical resolution. `bos init` scaffolds children with the TS config form by default: the personalized config materializes into an authored `bos.app.ts` and the JSON copy is removed; `bos sync` reads TS-form children through the same materialization and never injects the parent's JSON into them. Golden-fixture coverage extended: the materialization round-trip (descriptor → config input → descriptor) is proven lossless outside `extends`/`name`, and a TS-authored child is proven to resolve identically to the equivalent JSON child. ADR 0005 status advances to Accepted (phase 1). Closes #188.
- d57b8f4: `bos dev` reads the `bos.app.ts`/`bos.dev.ts` pair: development opens pick up a root `bos.dev.ts` overlay (a `Partial<AppDescriptor>`, child-wins, never published); malformed overlays fail loudly naming the file. CLI internals: plugin.ts decomposed into per-command modules, the dev/start result carries session data (pendingSession channel deleted), `keyPublish` prompts via the shell (additive `removeOldKeys` input, piped-stdin defaults to Y as before), and the init flow fetches the parent config once.
- d57b8f4: `bos login` — sign in with your NEAR account through the hosted site via the OAuth 2.0 Device Flow (RFC 8628), the same flow the site's QR pairing uses: the CLI requests a device code, you approve at `/login/device` in any browser (same machine or not — it works over SSH and headless), and the CLI mints its credential from the approved session. `--key` exports a scoped FastKV publish key to `~/.near-credentials`; the gasless delegate key is approved in the browser on the same page (wallet signs the `addKey`). `bos logout` revokes the credential. `bos publish --wallet` publishes gaslessly via a NEP-366 delegate action through the platform relayer. New `publish.auth` config surface (`session` | `key` | `custody`). The auth server's device-authorization plugin now serves the flow at `/login/device` (moved from `/device` — nothing had shipped against the old path) and accepts any non-empty `client_id` (public-client device flow — user approval is the trust boundary; the code↔client binding is still enforced at the token endpoint). The site's `/login` now preserves full redirect targets including query strings.
- d57b8f4: `bos rollback`: republish an earlier config snapshot from the registry's publish history. `fetchConfigHistory` reads the FastData exact-key history (newest-first, limit 1–200). Before republishing, every pinned slot's version manifest must still serve and match its SRI — a gone or mismatched byte refuses with a per-slot report and `--force` cannot override it (force only admits pre-Phase-A snapshots with no verifiable pins, which are warned loudly). The target is stamped `rolledBackFrom` (additive config field) so publish dedup treats the rollback as distinct state, and an identical-to-live target short-circuits. No flags → interactive selection over the history listing; `--previous` and `--version <block-height>` for scripts.
- d57b8f4: Add a `bos typecheck` command that runs TypeScript type checking across all local workspaces (host, ui, api, auth, and every plugin with a `tsconfig.json`), streaming errors inline and failing with a non-zero exit if any workspace fails. Root `bun run typecheck` now delegates to it.

  - New `bos typecheck [packages]` aggregates pass/fail across all configured local workspaces instead of stopping at the first error.
  - Framework source hardened for strict consumer configs (`noUncheckedIndexedAccess`): safe non-null assertions in `contract.ts`, `fastkv.ts`, and `api-contract.ts`.
  - `plugins/apps` tsconfig aligned with the plugin template (`types: ["node"]`, DOM lib) so its typecheck passes.

- 96928b0: Release workflow adopts the canonical changesets flow: `release.yml` now runs on every push to `main` — pending changesets open or update the `chore: version packages` PR automatically, and merging it publishes the packages to npm (under the `rc` dist-tag while `.changeset/pre.json` pre mode is active) and creates GitHub Releases. The manual `workflow_dispatch` trigger remains for retries; the `force_release` and `ref` inputs are gone. Publishing moved from inline workflow steps into `scripts/publish-release-packages.ts` (`pnpm run release`), porting the build → stage → publish → release logic verbatim, including the already-published/existing-release skip guards.
- ## d57b8f4: Child bundle storage (ADR 0020): `POST /api/storage/bundles` uploads workspace dists to the platform storage (session or API-key auth, account-pinned, path allowlist, traversal rejection, 64 MB ceiling, server-side SRI) backed by an S3-compatible client (R2 in production via `BOS_STORAGE_*`, in-memory fallback). `bos publish` gains the CDN deploy path: with the CDN origin resolved (env or the base's inherited bundle URLs), dists upload in batched requests and every bundle URL (root's own included) points at the CDN origin with integrity fields; the credential rides the `bos login` session or `BOS_STORAGE_API_KEY`.
- d57b8f4: `bos init` delivers a child-sized docker-compose (api + api-test Postgres,
  no auth databases — auth is inherited via extends) and only when the api or
  host workspace is overridden locally.
- d57b8f4: `bos init` now scaffolds the agent workflow layer into child repos: `.agents/skills/` (the mattpocock workflow skills verbatim — grill → spec → tickets → implement/tdd → code-review — plus the repo-authored `everything-dev-app` orientation glue skill), `docs/agents/` tracker/triage/domain conventions, and `skills-lock.json` provenance. All of it is framework-owned under `bos sync` (updates with upstream drift, child-added skills left untouched). The child `AGENTS.md`, `skill.md`, and `llms.txt` surface the workflow skills so a fresh agent session discovers them unprompted.

  Also fixes `bos init` crashing on TS-form children (`bos.app.ts`): shared-deps sync and config resolution no longer require a `bos.config.json` that the authored-config conversion intentionally removes — the init flow passes the converted config explicitly and tolerates resolution before the first `bun install`.

- d57b8f4: Add shared internationalization support for CityNode with English, Spanish, French, and Chinese catalogs.

  - Detect and persist a global locale across the main and auth UI bundles.
  - Localize login, public navigation, landing, discovery, and community application flows.
  - Save signed-in language preferences in account settings.
  - Format public dates and numbers with the active locale and document the translation workflow.

- d57b8f4: Upgrade build toolchain to Rspack 2.2 / Rsbuild 2.2 / Module Federation 2.9

  Version catalog bumps: @rspack/core + @rspack/cli → 2.2.6, @rsbuild/core → 2.2.8,
  @rsbuild/plugin-react → 2.1.0, @module-federation/\* → latest 2.x (enhanced 2.9.0,
  node 2.7.50). @module-federation/runtime-tools and @rspack/dev-server are now
  explicit dependencies where used.

  BREAKING (every-plugin): EveryPluginDevServer removed from every-plugin/build/rspack.
  Plugin dev serving is now standalone — `every-plugin-serve` (supervised
  `rspack build --watch` + plain node:http server with the same contract: health,
  remoteEntry statics, oRPC RPC/OpenAPI, sibling composition, effect context).
  Plugin dev scripts use `every-plugin-serve` instead of `rspack serve`.
  EveryPluginBuild carries the build-side responsibilities only.

  Deploy note: `bos mf check` compares host and remote pluginVersion exactly, so
  after the 2.9.0 host deploys, remote-only plugins must be redeployed on
  Module Federation 2.9.0 to stay compatible.

- d57b8f4: `bos init` scaffolds a commented `bos.app.ts` and a `bos.dev.ts` dev-overlay
  starter next to it.
- f9d2dce: Per-remote failure isolation in composition (ADR 0024 §5): a plugin source that cannot produce a usable manifest — fetch failure with no last-good snapshot, unparsable content, or an identity mismatch with its config key — now drops itself with a warning and the healthy subset composes, instead of the whole composition failing (SSR 500) or all remotes degrading to the core-only tree. The digest and the client payload are computed over the healthy set in canonical (sorted) order, so server-side drops hydrate cleanly; a client-side drop degrades to client-render. The core source failing stays a loud failure.
- d57b8f4: Migrations serialize on a journal-scoped Postgres advisory transaction lock (ADR 0019): the dev double-boot (plugin dev-server + the host's in-process load), parallel test files, and overlapping production replicas converge on the journal instead of colliding in pg_catalog — a blocked migrator waits (bounded by `lock_timeout`) and then applies nothing the winner committed. SAVEPOINT-based duplicate-DDL tolerance stays as defense-in-depth for non-participants (`drizzle-kit`), the journal-init retry stage is absorbed into the locked transaction, and the regression pre-migration mirror takes the same lock. Fixes the flaky dev-stack plugin-boot failure that served stacks without a failed plugin.
- d57b8f4: Config pipeline is Effect-native (ADR 0009 §6): `loadResolvedConfig`, `resolveRuntimePlugins`, and `buildRuntimeConfig` run as `Effect.fn` cores with a typed error channel — `Schema.TaggedError` classes (`ConfigLoadError`, `CircularExtendsError`, `ConfigNotLoadedError`, `ConfigNotfoundError`, `ConfigExtendsError`, `ArtifactGenError`) replace thrown `Error` strings, all with identical messages and `instanceof Error`, so no caller changes. Exported signatures stay Promise-based (bridges); the `*Effect` exports are available for Effect callers. `code-artifacts.ts` gains the same treatment (`generateCodeArtifactsEffect`). Behavior-preserving: resolution outputs, warning discipline, and cache side effects are pinned by the existing suite.
- d57b8f4: Serve a client compose payload on the no-SSR client shell so CSR deployments compose plugin UI routes. Previously `runtimeConfig.ui.compose` was only embedded when SSR rendered the page, so default `bos dev` (no `--ssr`) and any CSR-only runtime (no `ui.ssr`) fell back to the bundled core-only route tree — plugin routes like the auth plugin's `/login` were absent and dynamic core routes (`_public/$accountId`) swallowed the path instead. The shell now embeds the same manifests + digest + plugin web entries the SSR path uses (built without touching MF loaders); when no plugin declares a ui, or the payload cannot be built (warn-logged), the shell keeps the bundled core-only tree.
- d57b8f4: DB driver honors libpq `sslmode` from the connection string — `require`/`prefer`/`allow` encrypt without certificate verification (managed providers hand out unverifiable certs), `verify-ca`/`verify-full` verify, bare non-local URLs keep verification on, and `DB_SSL_REJECT_UNAUTHORIZED` still overrides. Fixes production deploys that began failing the moment TLS verification was flipped on by default.
- d57b8f4: Deploy origin safety: `bos.config.json` gains an authored `cdn.origin` (inherited via extends) that `bos deploy` requires before uploading — the dev-resolved `host.url` is never promoted to a published bundle URL again, a `bos login` session pinned to a local site is a hard error, and the upload origin is probed (`/.well-known/mcp.json`) in preflight so a wrong-port target fails before the build train. Config-only publishes (`bos publish`) require no origins.
- d57b8f4: Add mobile-to-desktop sign-in and passkey-based NEAR wallets:

  - RFC 8628 device authorization flow (official Better Auth `deviceAuthorization` plugin, first-party session path with a configurable `deviceLink.clientId` variable — default `everything-dev`, citynode.app overrides with `citynode-web`), a `/device-link/claim` endpoint that exchanges the polled session token for an httpOnly cookie, and auth-plugin UI pages for QR pairing (`/login` "sign in with phone"), `/device` code verification, and `/device/approve` approval.
  - Passkey sign-in through the official `@better-auth/passkey` plugin: session-less first-time registration (generated-email user via `registration.resolveUser`) with a sign-in orchestration that creates the credential on first use, plus "sign in with passkey" buttons on `/login` and `/onboard`.
  - NEP-616 deterministic (`0s…`) passkey wallet support: `/near/link-passkey-wallet` verifies a NEP-413 assertion against the user's stored passkey credentials server-side (challenge binding, user-verification enforced, nonce replay protection) and links the derived account — no public key crosses the wire, no on-chain lookup needed. `/near/verify` also accepts passkey wallet-contract accounts.
  - `siwnClient` gains a `wallets` option for registering near-connect sandbox wallet executors.
  - Organization onboarding stations: capped, expiring onboarding codes (named after an event) with QR pairing, live redemption status, and event-team membership. Station codes always grant plain membership — revocation now rejects prior redeemers too, and the plaintext code is displayed once at creation.

- f151e1b: Differential bundle uploads: each deploy's version manifest now records the dist's full per-file SRI map (`files`), the next deploy hashes its local dist against it and re-uploads only new or changed files. Previous pins resolve from a new `.bos/deploy-state.json` pointer (written after every confirmed publish) with the published config as fallback; any unusable previous manifest degrades to a full upload. `--full-upload` / `BOS_FULL_UPLOAD=1` bypasses the diff.
- d57b8f4: Adopt the Effect DevTools toolchain: native TypeScript 7 (`@effect/tsgo`) with the Effect language-service plugin, and Oxlint with type-aware Effect rules.

  TypeScript peer/dev ranges are narrowed to `^7.0.2` (no more `^5` support): `every-plugin`, `better-near-auth`, and `@everything-dev/auth-plugin` now require TypeScript 7, and `everything-dev` moves its devDependency to `^7.0.2`. Builds are unaffected (rspack/rsbuild transpile); typechecks and the editor language service run on the patched TS 7 native compiler.

  TS 7 compatibility fixes: the test-plugin fixture consumes the built `every-plugin` declarations, and a new root `tsconfig.base.json` consolidates shared compiler options across parent-owned workspace tsconfigs (scaffolded `ui/`/`api/`/`plugins/*` tsconfigs stay self-contained since they are copied verbatim into child projects).

  Contract declarations move into the plugin build entirely: `every-plugin build`/`deploy`/`dev` regenerate `types/contract.d.ts` from `src/contract.ts` via the patched TypeScript 7 binary whenever it is stale (rspack watch keeps dev types fresh automatically), and `EmitPluginManifest` embeds the fresh file with a verified sha256. The per-workspace `tsconfig.contract.json` files are removed — `bos sync` migrates child projects, and `every-plugin types` regenerates manually. `bos typecheck` now regenerates client-stub types itself before type-checking, so the root `types:gen` script is gone. Remote plugin-manifest fetches during `types gen` retry on transient network failures.

- d57b8f4: Complete folder-form plugin UI sources: a `ui/` directory with route files but no own `package.json` is now built entirely by the plugin's `every-plugin dev`/`build` (a generated rsbuild config under `.every-plugin/`), replacing the separate plugin-ui workspace.

  - Dev orchestrator passes `BOS_UI_PORT` to the plugin dev process — including the auth app slot, whose `plugin:auth` descriptor is never spawned — so the plugin ui dev server always listens on the port the runtime config advertises (previously it auto-picked a port, breaking client-side compose of plugin routes)
  - Folder-form ui builds output to the ui source root's `dist/` (web + `ssr/` containers), matching what the host's local SSR container server and manifest reads expect
  - Generated rsbuild config now carries a `deployLabel`
  - `bos dev` warns and suggests a single restart when its build step finds the everything-dev dist stale — the running CLI keeps the previously imported build, so orchestrator changes are one session behind without it
  - New `csr` browser-regression mode (`regression:start:csr` / `test:regression:browser:csr`): the dev stack without `--ssr`, running a focused spec set that pins client-side manifest composition of plugin routes (including a no-CSP-violation assertion) — the default dev path was previously untested by the regression suite

- d57b8f4: Foreign-namespace bundle resilience for the child tier (ADR 0011 amendment): the host's `/bundles/*` route falls through to a proxy + stale-if-error disk cache for namespaces mapped from the runtime config's slot URLs — a base-origin outage now degrades to serving last-known-good bytes (`x-bundle-cache: stale`) instead of a hard 502. The CLI fetch adapter gains the same cache for boot-time outbound fetches (one cache root, two entrances, `BOS_BUNDLE_CACHE_DIR`, default `.bos/bundle-cache` — deliberately separate from `BOS_BUNDLE_DIR`: cached bytes are a resilience artifact, never a deployment). Never enabled for plain dev sessions; cached bytes serve only when the origin fails, so normal operation keeps serving fresh.
- d57b8f4: Framework UI files children receive as byte-identical copies move into the `everything-dev` package as ui subpaths — hydrate (client bootstrap), router-client (client router factory), router-server (SSR router module), entry (web entry runner), and router-error (the generic error boundary). Child copies shrink to thin wiring stubs that inject only the app's generated artifacts (`routeTree.gen`, `routeConfig.gen`, `styles.css`) and join the framework-owned sync set. The framework router/hydrate modules import the package's own api/auth/runtime/manifest surfaces; compose payload digest parity is unchanged (the hydrate suite ports to the package and keeps the digest-mismatch fallback coverage). `RouterContextWithApi` gains the optional `authClient` the routers already threaded. Closes #186.
- d57b8f4: Hermetic boot for image-native runtimes (ADR 0011 amendment — the image consumes what it stages): a self-contained runtime resolves its own-namespace bundle URLs (`https://<domain>/bundles/<account>/<gateway>/…`) from `BOS_BUNDLE_DIR` on disk instead of round-tripping through its own public origin, so a cold boot no longer depends on the gateway, DNS, or the host being up. Registry-tier children are unaffected — remotes still load from their published URLs. `BOS_BUNDLE_DIR`-less environments see zero behavior change.

  Also fixes the production crash-loop class this exposed: port allocation no longer reserves ports for remote-source services (they spawn nothing locally), a stale PID-registry claim (PID reuse across container restarts) can no longer wedge a pinned port — claims record the process generation and are pruned when it no longer matches — and Docker healthcheck start-periods no longer kill a cold boot mid-startup. `bos start` reports `InfraError`/`DevStepError` failures instead of escaping them as unhandled rejections.

- d57b8f4: Image-native artifacts: the runtime image stages every workspace's dists and the host serves them same-origin from `/bundles/<account>/<gateway>/<workspace>/…` (`BOS_BUNDLE_DIR`). The publish writes deterministic bundle URLs — no CLI session, no uploads, no CDN provider. Deploy workflow: publish (config to FastKV) → `railway up` (image build ships the artifacts) → `bos mf check` gate. Supersedes the DB-backed bundle storage pre-release (ADR 0011).
- d57b8f4: `bos init` prunes unreferenced ui sources for ui-override children. After copying the parent's ui workspace, a static import graph seeded from framework-owned files and the copied routes walks `@/` and relative imports — named imports through the components barrel keep only the named exports' files; a namespace import keeps everything it exports. Unreachable lib/component/provider files are deleted (their tests go with them, orphaned tests whose subject doesn't exist get cleaned up, empty directories collapse, and the components barrel loses the dead export statements). Framework-owned files, generated types, and route files are never pruned. The init snapshot records the post-prune state, so `bos sync` never re-adds pruned files. On the citynode template this removes the whole app-detail family, four unused shadcn primitives, and dead lib files for every fresh child.
- d57b8f4: Add `--env staging` flag to `bos key generate`.

  - `bos key generate --env staging` resolves the staging account from `bos.config.json`'s `staging.account` field (falling back to the top-level `account` if unset), matching the behavior of `bos publish --env staging`.
  - The network is inferred from the resolved account (`.testnet` suffix → testnet, else mainnet), same as before.
  - CLI output now suggests the correct GitHub Actions secret name: `NEAR_TESTNET_PRIVATE_KEY` for staging, `NEAR_PRIVATE_KEY` for production.
  - The `KeyPublishResult` now includes an `env` field indicating which environment the key was generated for.

- c520871: Deepen i18n: locale negotiation from `citynode_locale` cookie + `Accept-Language` (with q-values) during SSR, `Vary: Cookie, Accept-Language` on localized responses, request-scoped locale in router context, a shared locale selection across the main UI and auth bundle runtimes, and localized router-error/API-connection/tenant-validation copy.
- f9d2dce: Manifest contract v2 (ADR 0024): route records adopt the TanStack virtual-file-routes vocabulary — `type: "route" | "layout" | "index"` replaces the `isLayout`/`isIndex` booleans — and the manifest version is enforced at every load: the host's manifest loads and the client's compose-payload parse reject a skewed major with one diagnostic (a version-skewed payload degrades to the core-only tree instead of silently mis-constructing). The folder-form ui's composition key now derives solely from the `plugins/<key>` layout — a non-derivable key fails the build loudly instead of silently falling back to the container name (the drift that mis-keyed manifests). Mount registry version bumps to 5, invalidating all compose digests once.
- d57b8f4: `bos publish` signs FastKV registry transactions in-process via near-kit.

  - Replaces the near-cli-rs shell-out: the publish transaction is built and signed with `near-kit` directly (no external binary, no curl|sh installer in CI, no key passed through argv).
  - Key resolution: explicit key or `NEAR_PRIVATE_KEY` / `BOS_NEAR_PRIVATE_KEY` env, falling back to the near-cli-rs credentials file at `~/.near-credentials/<network>/<account>.json`; when neither exists on an interactive terminal, signing falls back to the near-cli-rs OS keychain (`sign-with-keychain`) so existing local keys keep working; actionable error when nothing is available.
  - Real transaction hashes come from the RPC outcome instead of regex-parsing CLI output. The transaction is submitted with `waitUntil: "NONE"`: FastKV writes are action-indexed (the namespace contract need not exist or execute — a `CodeDoesNotExist` execution outcome is expected), so publish succeeds when the indexer reflects the write, verified by the confirmation loop. Submission-level failures (invalid signature, exhausted allowance) still abort with actionable errors.
  - Publishes are skipped when FastKV already holds an identical config (`isConfigAlreadyPublished`), saving allowance and the confirmation wait.
  - `near-cli.ts` is slimmed to key management (`bos key generate`); CI workflows drop the NEAR CLI install steps.

- d57b8f4: No-watch regression stacks: `BOS_NO_WATCH=1` makes every local service build once and serve the built output instead of running rspack/rsbuild watchers — the regression suite needs no hot reload, and the watchers were the stack's heaviest processes (freezing shared CI runners under their accumulated footprint ~26 tests in). Plugin API services run a one-shot `rspack build` and serve `dist` statically; folder-form ui sources build once and serve the ui source root's `dist` on `BOS_UI_PORT`; the core ui gains a `dev:built` script (`rsbuild build && rsbuild preview`). Local `bos dev` stays watch-mode. The CI regression suite also splits into two parallel jobs (SSR + CSR), each with its own 20-minute budget and a resource watchdog logging memory/top processes to the failure artifacts.
- d57b8f4: One row per plugin in the `bos dev` service table: `plugin-ui:*` companion rows merge into their parent as an inline `· ui :<port>` annotation (the `auth` app slot shows as one PLUGINS row, e.g. `AUTH (local) running :3002 · ui :3011`), SERVICES lists only host/api/ui, and a merged row counts as ready only when both its api and ui surfaces are ready. Auth-mirror detection now exists in exactly one shared helper (`isAuthMirrorPluginEntry`) — the inline copies in the infra planner, DAG, and api contract bridge are deleted.
- d57b8f4: Single-ceremony passkey sign-up with a linked Passkey Wallet:

  - A passkey registration begun without a session now ends signed in, with the Passkey Wallet derived from the new credential linked as the member's primary NEAR account — one biometric prompt. It applies only to a user created by that registration who owns exactly that credential; "add a passkey" while signed in never mints a session or changes the primary NEAR account. The verify-registration response carries `passkeyWallet` (`linked` or `unavailable`).
  - Registration asks for a discoverable, user-verified ES256 or EdDSA credential; registrations and sign-ins without user verification, or with a key that cannot derive a Passkey Wallet, are refused (`PASSKEY_UNSUPPORTED_AUTHENTICATOR` / `PASSKEY_USER_VERIFICATION_REQUIRED`).
  - The passkey plugin accepts every configured Gateway Origin of the runtime's network (`passkey.gatewayOrigins.{mainnet,testnet}`), with the rpID unchanged. The network comes from the runtime account.
  - better-near-auth: Passkey Wallet linking is one operation (`linkPasskeyWalletFromCredential`) shared by `/near/link-passkey-wallet` and the sign-up hook. Linking uses the new `passkeyWalletNetwork` option instead of a hard-coded mainnet; a network with no passkey wallet factory skips linking and reports `PASSKEY_WALLET_UNAVAILABLE`. `getPasskeyWalletFactory` and `isPasskeyWalletAvailable` are exported.
  - everything-dev: `signInWithPasskey` no longer falls through to registration; use the new `createAccountWithPasskey` to create an account. `isPasskeyAutofillAvailable` and `isUnsupportedAuthenticatorError` support browser autofill and unsupported-authenticator messaging.
  - Users created by abandoned passkey registrations (older than an hour, with no passkey, NEAR account, account, session or phone number) are swept every 15 minutes, with their personal organization.
  - The login page offers passkey autofill and points to Sign in with phone or a NEAR wallet when no passkey is found; the onboarding page offers "Create account" and "I already have an account", notes when no passkey wallet exists on the network, and offers an optional display name after joining.

- d57b8f4: Sunset the DB bundle flow and Zephyr (plan 043 Phase B, ADR 0011) — the image is the deployment.

  - Delete the platform bundle storage: the `bundle_objects` table (migration squashed pre-release), the `BundleStorage` service, `POST /api/storage/bundles`, the oRPC `serveBundle` route, and its host bodyLimit scoping. `/bundles/*` is served from the runtime image's filesystem via `BOS_BUNDLE_DIR` (Phase A) — with it unset, bundle URLs no longer fall through to any storage route.
  - Remove Zephyr entirely: the `withPluginDeploy`/`withZephyr` attach points, `BOS_CDN_PROVIDER`/`DEPLOY`/`FORCE_COLOR` env wiring, deploy-output parsing (`[BOS_DEPLOY]` lines, `ZE…` errors, retry backoff), the `deploy.cdn` config field, the `--cdn` flag, and zephyr build plugins from the catalog and all workspaces. `bos publish --deploy` unconditionally writes deterministic `https://<domain>/bundles/<account>/<gateway>/<workspace>/` URLs.
  - `bos plugin publish <key>` now builds the plugin and writes its deterministic bundle URL (no deploy script, no integrity hash).
  - Workspace `deploy` scripts are removed — `bos build --deploy` is the only deploy path.

- d57b8f4: Consolidate the migration runner and DB driver into `everything-dev/db` (advisor plan 008).

  **Root-cause fix for the boot race** (`duplicate key value violates unique constraint "pg_type_typname_nsp_index"` on `drizzle.__drizzle_migrations` when plugins booted concurrently against one shared database): `ensureMigrationTable`'s retry used `Effect.retry(..., until: isRetryableMigrationError)` — in Effect, `until` means _stop_ retrying when the predicate is true, so the race error the retry was built to absorb got zero retries (verified: 1 attempt with `until`, 4 with `while`). The shared runner now uses `while: isRetryableMigrationError`. `plugins/auth` had no retry at all and now inherits the shared one.

  **Shared runner** (`everything-dev/db`): `runMigrations(db, migrations, opts) => Effect<MigrationReport, DatabaseError>` with SAVEPOINT/ROLLBACK/RELEASE duplicate-DDL tolerance (fixes the proposals/votes bare-`continue` 25P02 aborted-transaction bug — the fix previously lived only in api and never propagated), retryable-SQLSTATE journal-init backoff, hash-tracked idempotence, and the duplicate-table preflight. `detectDrift`/`loadMigrations`/`loadMigrationsFromDisk` move with it; `loadMigrations` takes the bundler's virtual-module loader as an option so the shared package never names `virtual:drizzle-migrations.sql`.

  **Shared driver** (`everything-dev/db`): `createDatabaseDriver(url, schema, namespace?)` — engine by URL scheme (`pglite:`/`:memory:` → PGlite, else postgres), protocol-level `search_path`, **one-time** `CREATE SCHEMA` via `pool.connect()` (replaces votes/proposals' per-connection `on("connect")` handler that re-raced `CREATE SCHEMA IF NOT EXISTS` on every connection), env-driven pool config (`DB_POOL_MAX` etc.), idempotent close (drops auth's `pool.end()` stack-trace noise). Plus `pluginSchemaName(pluginId)` and a single shared `DatabaseError`.

  **Workspaces**: api/votes/proposals/auth `db/migrate.ts` and `db/index.ts` become thin sync-propagated adapters (< 40 lines; `bos sync` copies api's canonical copies verbatim into plugins). `plugins/_template` aligns fully to the standard flow: `migrator.ts` deleted (renamed to `migrate.ts`), canonical layer adopted, journal standardized to `drizzle.__drizzle_migrations` (pre-existing tables are auto-recorded by the preflight; the old in-schema `drizzle_migrations` table is frozen, matching 017/D6), and the `TemplateDatabase` alias is dropped. `adoptPublicTables` is deliberately **not** ported: it was a one-time boot-time `ALTER TABLE ... SET SCHEMA` relocation for pre-schema-isolation databases (live dev DB has zero `public` tables); legacy adoption stays with the fail-closed `detectDrift`/`bos db doctor` path, never boot-time magic.

  **Drivers stay excluded from the bundle graph**: the shared driver dynamic-imports engines (`pg`, `@electric-sql/pglite`, `drizzle-orm/*`) via bare specifiers, and everything-dev's tsdown config adds them to `deps.neverBundle`. This matters beyond hygiene: tsdown's unbundle mode otherwise rewrites dynamic imports into relative paths into its vendored `dist/node_modules/` copies, which (a) defeats rspack's `externals: ["pg", "@electric-sql/pglite"]` (externals match bare requests only), dragging pglite's `pglite.wasm`/`pglite.data`/`initdb.wasm` binaries into the MF dev bundles where they fail to resolve or parse as JS, and (b) makes node resolve `drizzle-orm` from the vendored `dist/node_modules/drizzle-orm` (nearest node_modules wins) whose copied layout breaks ESM resolution in the host process. Every workspace with a database already declares `@electric-sql/pglite` + `drizzle-orm` as its own dependencies, so bare runtime imports resolve everywhere — dev, prod MF bundles (via rspack externals), and `bos init` scaffolds.

  Regression suite added at `packages/everything-dev/tests/unit/db-run-migrations.test.ts`: fresh-schema, partial-overlap savepoint path (previously failed on proposals/votes with 25P02), duplicate-preflight journal recording, and a retry-semantics test pinning 3+ gen-runs on `23505`.

- d57b8f4: Plugin build framework consolidation: `EveryPluginComposedBuild` (the rspack stack — manifest emission + Module Federation + MF data-URI fix — in one composed plugin) and `createPluginBaseConfig()` replace per-workspace config boilerplate. New `every-plugin <dev|types|build|deploy>` CLI is the plugin package contract, absorbing the `build:types → tsc → rspack` chain; per-workspace scripts shrink to one-liners and `every-plugin-serve` bin is a single source import. Per-workspace `rspack.config.js` files are deleted — the CLI synthesizes the composed config (opt-in typed `build.config.ts` overrides). `deploy` builds the same as `build` — deploy URLs are written by `bos publish --deploy` (image-native), not by build hooks.
- 9191ab3: Node-based universal image (ADR 0026 ticket 04)

  - All five Dockerfile stages run `node:24-alpine` with pinned pnpm — no `oven/bun` base remains. The runtime `CMD` boots `bos start` on node (the start stack loads the host/api/plugins in-process through Module Federation; no child spawns on that path).
  - The dist-builder's workspace builds and the deploy train's build leg spawn `npm run build` (was `bun run`), and shared-deps catalog changes run `pnpm install`.
  - The every-plugin bin re-execs through tsx: `dev` carries the `development` condition; other commands run the built dist when present (fresh checkouts fall back to tsx + src for the bootstrap build).
  - The image prune script reads workspace globs from pnpm-workspace.yaml.

- c520871: Publish gate: before writing to the registry, every pinned slot's bytes are fetched from its production URL and checked against the pin's SRI. A publish whose pinned bytes are missing or mismatched is blocked instead of silently republishing broken pointers.
- d57b8f4: Purge the stale public surface: delete dead every-plugin exports (`PluginMetadataRegistry`, `LegacyPluginRuntimeConfig`, `PluginConstructor`, `ERROR_PATTERNS`, `getPluginSharedDependenciesVersionRange`, and the deprecated `createLocalPluginRuntime` / `createTestPluginRuntime` / `PluginMap` / `InferBindingsFromMap` testing helpers), restore the `bos upgrade` legacy dist-import rewrite to its original `everything-dev/dist/` → `everything-dev/` pattern (the mapping table had degenerated to an identity rewrite that could never fire), and replace the dead subaccount workflow in generated child AGENTS.md with the DAO-owned tenant flow.
- d57b8f4: Add `bos registry use` — compose sections from a published runtime into local `bos.config.json`.

  - `bos registry use <account>/<gateway> --sections app.ui,app.host,plugins.<key>` fetches the published config from FastKV and merges the selected sections (production URLs + integrity) into the local config, preserving everything else (account, domain, extends, development URLs).
  - `--dry-run` previews the merge; unknown sections fail with the list of composable sections available on the remote runtime.
  - After writing, run `bos types gen` to refresh generated types.
  - Ships with a new `registry` skill documenting the FastKV key layout, the namespace=signer law, and efficient registry read/write patterns.

- d57b8f4: Regression hardening for silent stack failure: plugin database pools now run with connection-level `lock_timeout` (10s, `DB_LOCK_TIMEOUT_MS`) and `idle_in_transaction_session_timeout` (30s, `DB_IDLE_TX_TIMEOUT_MS`) so a wedged lock wait or leaked transaction fails fast and names itself instead of hanging the pool — `ALTER DATABASE` never reaches connections that already exist. The auth handler gets a server-side deadline (`AUTH_TIMEOUT_MS`, default 30s) answering 504 instead of hanging the caller when Better Auth wedges, and the dev orchestrator now logs child exits that happen after a service reported ready — an OOM-killed or crashed service no longer disappears into total silence.
- d57b8f4: Atomic deploys tickets 05-06: (1) an aborted deploy train is now a structured `{status:"error"}` — upload failures no longer propagate raw out of `bos deploy`, and the train-level tracer (real `publishToFastKv` against a mock storage origin with batch-500 and socket-kill injections) proves the previously published version stays fully live: pointer untouched, pinned bytes byte-identical + SRI-verified, retention across a completed v2 switch. (2) The host gains a `RuntimeSnapshot` service — an atomic Ref over the UI/SSR base state (config + compose state + deployment fingerprint) with `get`/`swap`/`modify` (a throwing modify leaves the state untouched); the SSR fallback and static-asset request paths resolve per-request against the snapshot's current base config via the new `getBaseConfig` seam, so in-flight requests keep the state they captured (session-level blue/green) and ticket 07's swap coordinator can adopt a new published pointer without a restart.
- d57b8f4: Simplify the contributor getting-started flow to two commands: `bun install && bun run dev`. When the `bos dev` DB preflight finds local Postgres down (and every failure is an unreachable local service, `docker-compose.yml` exists, docker is reachable, and the stack is not test-mode), it now starts the compose services itself (`docker compose up -d --wait`) and re-probes once before failing. `.env` was already auto-created on first run — docs no longer tell you to copy it by hand, and `bos init`'s printed next steps drop the manual docker line.

  The dev bootstrap is also quieter: docker compose output is captured instead of drawn over the spinner (its tail is shown only when compose fails), the compose step renders as "Starting local Postgres..." on the spinner, and bootstrap-phase Effect INFO logs (e.g. `[env] ... updated` drift lines) no longer print to the console by default — pass `--log-level info` (or set `BOS_LOG_LEVEL` / `DEBUG=1`) to restore them. Warnings and errors always print.

- d57b8f4: Fix the recurring post-sign-in redirect loop structurally: the session read path and auth redirect policy now have one owner (`everything-dev/ui/auth`), shared across the core ui and plugin ui remotes as a strict Module Federation singleton. A mixed deploy can no longer run two divergent session-read copies whose guard decisions disagree into "Too many redirects" — the login guard and the authenticated guard read through exactly one module, and a version mismatch fails loudly at load instead of silently loading a second copy. Child projects receive the consolidated guards via `bos sync` (`ui/src/lib/auth-guards.ts`, `ui/src/lib/plugin-path.ts`, and the plugin's drifted `session-cache.ts` copy exit sync ownership). See ADR 0018.

  Also kills the silent dist-staleness class for build tooling: the bundler-configuration factories (`every-plugin/ui/mf-build`, `every-plugin/build/rspack`) resolve from source under bun (the workspace runtime) while node/npm consumers resolve the immutable published dist, and the `everything-dev/ui/mf-build` re-export shim is deleted (`ui/rsbuild.config.ts` imports `every-plugin/ui/mf-build` directly, like the generated plugin configs already do). Shipped code still resolves dist, with `bos build`/`bos deploy` unconditionally staleness-checking the framework prerequisites before any target — the train is the only supported build path.

- d57b8f4: Source-first local dev for the framework packages plus quieter builds.

  **every-plugin**

  - Silenced route-generator build warnings: colocated `*.test`/`*.spec` route files are excluded from route scans via `routeFileIgnorePattern` (prefix with `-` to fully opt out), and the node-environment UI build no longer races the web environment writing `src/routeTree.gen.ts` (its write goes to a scratch path).
  - `every-plugin dev` re-execs with `--conditions=development` (guarded by `EVERY_PLUGIN_DEV_CONDITIONS=1`) so the runtime resolves framework packages from TS source.
  - Plugin rspack builds resolve `every-plugin`/`everything-dev`/`better-near-auth` through the `development` export condition (TS source) for all local flows; the gate is `DEPLOY !== "true"` (the rspack CLI defaults NODE_ENV to production even for dev watch). Adds json and `.js`→`.ts` extensionAlias rules to make source-resolved packages (package.json imports, node-style specifiers) bundler-compatible. Deploy builds keep the dist-first snapshot that ships.

  **everything-dev**

  - `bos dev` spawns services with `bun --conditions=development`, so bun-runtime chains (plugin dev servers, MF runtime requires) consume framework sources directly; the host dev server gets `NODE_OPTIONS=--conditions=development` (tsx is TS-capable node).
  - Root `dev*`/`bos` scripts run the CLI with the development condition, so the CLI itself starts from source on fresh clones without a prebuilt dist.
  - The quiet dist rebuilds at `bos dev` bootstrap remain: rsbuild/rspack config loaders (jiti / native `.mjs` import) are conditions-inert and require dist.

- f5f1a5f: Add task-shaped skills `talk-to-the-app` (MCP/REST/RPC surfaces, API-key auth, discovery) and `add-a-route` (one complete contract → Effect handler → UI client → route → publish slice), and rework the public `/skill.md` into an entry-point router over the full 20-skill family with shared facts, pairings, and rules to work by. Every existing skill gains "the tasks you will actually be given" walkthroughs and grounded error-word → action tables.
- d57b8f4: `bos init` api-override children now receive a slim generic API shell (ping,
  db plumbing, middleware wiring) instead of the parent's full domain API.
- d57b8f4: Atomic deploys tickets 07-08: the host gains a `SnapshotCoordinator` (adopt the published FastKV pointer: derive via version manifests, pre-warm a fresh compose state, SRI-verify pinned entries, atomically swap the RuntimeSnapshot — any failure leaves the live snapshot untouched) and a `SnapshotWatch` supervised fiber replacing the setInterval integrity monitor (pointer poll → adopt on fingerprint change; per-tick entry SRI verification with re-adopt-then-alert on mismatch; production-only).
- d57b8f4: Atomic deploys watch hardening: the adopt transaction serializes through a semaphore (concurrent adopts cannot race the swap), the watch interval reads `BOS_SNAPSHOT_WATCH_INTERVAL_MS` (default 30s), extends-ref slots re-read their parent config from FastKV and verify against the parent's latest integrity (the upstream-republish detection the old monitor had, ported into the watch tick), the tick rides the host logger, and an unchanged-pointer verification failure alerts directly (re-adopting an identical pointer cannot heal serving-side corruption). The legacy setInterval integrity monitor is deleted — the watch fiber covers it.
- d57b8f4: SSR loader calls to plugin APIs now carry a per-call deadline (15s, opt-in at the `createPluginsClient` call site and enabled for the SSR render path). A wedged plugin endpoint rejects into the route's error boundary and closes the stream — the page degrades to an error instead of a never-ending suspended stream that hangs browsers and regression suites. The better-auth client surface is deliberately left unwrapped (its client objects carry non-call function-valued members).
- d57b8f4: `bos init` gains starter levels: `--level simple|advanced` (default `simple`).
  Simple scaffolds the public shell only; both levels exclude parent-only
  product routes. The chosen level persists in `bos.app.ts` and the sync
  snapshot.
- d57b8f4: Static docker-compose — infra auto-provisioning removed. The committed `docker-compose.yml` (api 5432, auth 5433, api-test 5434, auth-test 5435; project-scoped volumes) is now a plain template file that `bos init` copies like `Dockerfile`/`railway.toml` — nothing in the CLI generates or rewrites it, and sync treats it as hand-managed (skipped if locally modified). `.env.example`/`.env.test` still render from the runtime's secrets, but database URLs are mapped by convention (auth secret → auth db, every other `*_DATABASE_URL` → the shared api db; test twins on 5434/5435) instead of crawling resolved-config secrets with origin/port maps. `bos infra export` (CI plan) emits the same conventional services. Dev port state no longer persists postgres/redis ports — only explicit `devPorts` pins (ADR 0012); `bos dev` still picks a free port when the conventional one is busy. Existing projects keep their current docker-compose.yml untouched (it is never overwritten again); adopting the static file is opt-in and renames containers/volumes, so copy old volume data first (migration snippet in the file header).
- d57b8f4: Stream-driven ANSI TUI for `bos dev` — drops ink and React from the CLI package. The interactive view is now a pure render function over a single session-state holder with a hand-rolled alt-screen renderer (raw-stdin `q`/`l`/`ctrl+c` keys, terminal fully restored on exit); the piped/non-TTY fallback reuses the same render helpers and prints incrementally, deleting the duplicated streaming view. `ink`, `react`/`react-dom` (peer), `gradient-string`, and their type packages are removed from the manifest; the banner gradient is a small truecolor ramp.
- d57b8f4: Complete organization teams and wallet invitations across the auth plugin, API, and dashboard. Team workspaces now carry feature-area context through node mutation authorization, and organization owners can invite either an email address or a NEAR account, target a team, and manage wallet-aware pending invitations. Invitees can accept email or wallet invitations from the dashboard or claim link and land in the targeted workspace.
- d57b8f4: Tenant draft/url helpers move into the framework: `everything-dev/ui/tenant` is the single owner of the tenant origin construction (`buildTenantUrl`, `tenantLabel`, `isLocalHostname`), the node-config draft helpers (schema, diff, bundle entry resolution, sha384 integrity preflight), and the new `gatewayForAccount` — which derives the gateway for an owner account from the runtime config (the runtime's gateway when the account is on the runtime's network, null otherwise) instead of hardcoding per-network domains. The app-owned `ui/src/lib/tenant-url.ts` and `ui/src/lib/tenant-config-draft.ts` copies are deleted; call sites (tenant live site, node config, node directory, app detail runtime, staking poc) import from the package, so children stop receiving the copies via `bos init` and versions flow through the catalog / changeset release. Closes #184.
- d57b8f4: Generated infra now includes isolated test databases alongside dev databases. `docker-compose.yml` gains `postgres-api-test` (port 5434, `api_test_db`) and `postgres-auth-test` (port 5435, `auth_test_db`) services, and a committed `.env.test` maps every `*_DATABASE_URL` secret and `BETTER_AUTH_SECRET` to the test databases. Test suites load `.env.test` instead of `.env`, so regression runs (which drop and reseed plugin schemas) can never touch dev data. The infra planner also skips persisting port state when `NODE_ENV=test` or `BOS_TEST=1`, in addition to the existing `BOS_NO_PERSIST_PORTS=1`, preventing test runs from repinning dev ports.
- d57b8f4: Add a typed mount contract for ui plugin grafting: `defineUiPlugin({ name, mounts, tree })` declares a plugin's ui surface against the canonical `MountId` union (derived from `MOUNT_REGISTRY`, with `MOUNTS` exported). Root `_mount` declarations are validated at construction — typos and undeclared mounts throw with the offending route id and a closest-mount hint instead of silently never grafting; raw `routeTree` exports keep working via the derivation fallback. `MOUNT_REGISTRY_VERSION` bumped to `2026-09-19.1` (invalidates all compose digests).
- d57b8f4: Type `rpcBase` as a root-prefixed path at the runtime-config schema source (`z.templateLiteral`), drop the unchecked `/${string}` casts in the client factories, and pass DAO transaction args to near-kit without the `Record<string, never>` cast.
- f9d2dce: Invert router control: the app's authored router factory is now load-bearing. The client hydrator accepts `createRouter` and `createQueryClient` (framework factories remain the fallback), and the SSR router module mints each request's router through the same factory — so notFound/pending/error components, scroll behavior, and query timings are app-customizable for the first time, with server/client parity.
- f9d2dce: The core ui's bootstrap stubs are now generated, not authored: the web entry, hydrate bootstrap, SSR router module, compose expose, and globals are emitted as `.gen`-suffixed, gitignored files by the framework's code-artifact generation pass (`bos dev`/`build`/`typecheck`), regenerated from the installed package version. The build surface retargets to the generated paths and core-ui detection no longer requires an entry stub. Sync drops the retired stub files from its ownership list and tolerates templates that no longer ship a file. Per ADR 0023.
- d57b8f4: UI route grafting foundation: grafted ui-plugin composition, digest-cached SSR compose, plugin ui SSR fields, mf-build shared surface

  Adds `everything-dev/ui/compose` (`composeApp`, mount registry, deterministic graft order, staticData.nav manifest, digest helper, compose cache) and `everything-dev/ui/mf-build` (`createUiSharedDeps` catalog-enforced singleton list, `pluginUiDeployFields`, engine entries) subpath exports. `plugins.<id>.ui` gains `ssr`/`ssrIntegrity` fields so plugin ui remotes contribute server route-tree exposes; the core `ui` remote now also exposes `./tree` for grafting. Host gains `services/ui-compose.ts` (digest-keyed composed tree cache wired into the SSR handler — opt-in via `BOS_UI_COMPOSE=1` until grafted-route client composition ships) and CSP origins for plugin ui remotes.

- d57b8f4: The core UI rsbuild config is synthesized when the ui workspace has no local `rsbuild.config.ts` — the every-plugin generated-config model. The ui package's dev/build/preview scripts route through the new `bos-ui` bin (`everything-dev/ui-build`), which honors a local `rsbuild.config.ts` as an override and otherwise generates one from the shared `every-plugin/ui/mf-build` factory (provider role, `CORE_UI_PLUGIN_KEY`, the web/node exposes, public copy, and the `APP_NAME`/`APP_ACCOUNT` defines derived from the resolved runtime config). The config drops from the scaffold: `bos init` no longer copies it and `bos sync` treats an existing child config as app-owned. Closes #187. Also raises the ui lib target to ES2024 (`Promise.withResolvers`).
- f9d2dce: Sync stops managing every ui source file — the app owns its ui after init (ADR 0023): `router.tsx` (the router policy seam, including the query-timings export), `app.ts` (the `@/app` surface), lib, routes, components, providers, and hooks are scaffolded once and never overwritten. `bos sync`/`bos upgrade` migrate children off the retired bootstrap stubs: unmodified copies are deleted silently, hand-modified copies are backed up first, and the result reports both. Framework behavior flows through package versions from here.
- d57b8f4: Unified dev-session log pipeline: normalize → classify → level-filter → broadcast to the screen tail, log file, and `l`/shutdown export. Adds `bos dev --log-level` (error|warn|info|debug, overrides `BOS_LOG_LEVEL`; `DEBUG` still shows everything), collapses multi-line Effect Logger objects and stack traces, folds `LOG_NOISE_PATTERNS` into the classifier, collapses `[Database]` startup runs to a single `db ready` event per plugin, and logs clean SIGTERM quits at info instead of `[ERR]`. The log file now always receives every line.
- 9191ab3: Deploy-identical dist builds, unified bundle resolution, pin-enforcement fix

  - `bos deploy` workspace builds are now dist-first with no source maps (DEPLOY=true) — the same mode the universal image's dist-builder uses, so image bytes and CDN-uploaded bytes are built identically.
  - The universal image's prod-builder prunes node_modules to the union of every workspace's production dependency closure (dev-only-deletion; nothing hand-curated).
  - The bundle fetch interceptor resolves own-namespace URLs with one layered policy — staged disk → network — so a partially-staged namespace boots over the wire instead of 404ing; own-namespace misses never touch the write-through cache (stays scoped to foreign namespaces). Template-plugin dist leaves the image and loads from the CDN as a consequence (ADR 0021 amendment).
  - Pin enforcement no longer fires on configs without a production form — the image's baked boot fallback no longer crashes `bos start` under NODE_ENV=production before the registry fetch runs.
  - CI gains a runtime-image smoke gate: boots the built image the way production does (env identity → published config → staged bundles), asserts health/SSR/API + `bos mf check`, and prints image size.

- ## d57b8f4: Universal runtime image (ADR 0021): tier auto-detection — an identity whose namespace is not staged under `BOS_BUNDLE_DIR` drops to registry tier (network fetch + `BOS_BUNDLE_CACHE_DIR` stale-if-error cache) instead of deterministically 404ing own-namespace URLs; the host's `/bundles/*` FS route is namespace-scoped (foreign namespaces fall through to the proxy handler). Dockerfile: the deployable stage is named `runtime` (last, default target); the regression fixture is `regression`. The deploy train pushes the image to GHCR by SHA-tagged digest and Railway deploys the pushed digest.
- 3e47fea: Version-aware runtime image tags: `bos deploy` now pushes the exact `v<version>` tag (and a floating `v<major>` tag on stable releases) alongside `sha-<short>`. `:latest` is held while the workspace version is a prerelease — the Docker analog of the npm `rc` dist-tag — so deployments pulling `:latest` keep serving the last stable image until a stable release moves it.
- d57b8f4: Atomic deploys tickets 09-10: the MF integrity fetch hook now treats an SRI mismatch like an origin failure — last-known-good bytes from the bundle cache serve instead (with `x-bundle-cache: stale`) and corrupted origin bytes are never written into the cache; the host process installs the outbound bundle-fetch tier (staged own-namespace reads + stale-if-error). The host serves `GET /.well-known/version` with the deploy fingerprint, which rides the client config; a soft-refresh banner (`version-refresh-banner`) polls it for signed-in sessions and offers a reload when a newer deploy is served.
- d57b8f4: Version observability (atomic-deploys 12): `GET /.well-known/version` now returns the per-slot manifest pins from the adopted pointer and the watch fiber's last-tick outcome beside the fingerprint; `pointerFingerprint`/`slotPins` are shared so CLI and host compute the same identity. Every publish writes the per-deploy manifest key (audit trail, previously wallet-only), prints the fingerprint + pins, and returns them. `bos deploy --status` lists recent publishes newest-first from the manifests key family; `bos status` reports the deployed-vs-served fingerprint delta — the split-brain detector. The admin dashboard gains a version card (`admin-version-card`) reading the version endpoint, and `/llms.txt` + `/skill.md` document the surface for agents.

### Patch Changes

- d57b8f4: Add platform-admin node structure and validator reporting pages, plus a proposal review queue with approve and reasoned reject actions. Ensure remote auth contracts without additional type exports receive a generated fallback so repository typechecks remain usable.
- d57b8f4: Audit and fix agent information flow for first-load discovery.

  - Rewrote `ui/public/skill.md` with two explicit agent modes: talk to the app via MCP/REST (with API key auth instructions), and clone & modify (with AGENTS.md reference, architecture notes about Module Federation code bundles, and regression test info).
  - Expanded `ui/public/llms.txt` to include API, MCP, auth, and repository source sections.
  - Added `/.well-known/mcp.json` host route for MCP discovery (server name, endpoint, transport, auth scheme).
  - Deleted stale `LLM.txt` (superseded by AGENTS.md).
  - Created `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/domain.md` to resolve dangling AGENTS.md references.
  - Added agent communication surface section and `.agents/skills/` workflow skills mention to AGENTS.md.
  - Added `/settings/api-keys` route with API key create/list/delete UI and API Keys tab in settings layout.
  - Exposed auth and plugin router routes as MCP tools (in addition to base API) in `mountMcpRoute`.
  - Updated `buildChildAgentsInstructions` in init.ts with MCP/API-key sections and "remotes are code bundles" note.
  - Added child `llms.txt` and `skill.md` template generation in init.ts `personalizeConfig`.
  - Added MCP endpoint regression test (`mcp_test.go`), agent surface content tests (`agent_surface_test.go`), and browser test for settings API keys page.

- c520871: The API client retries rate-limited (429) responses up to three times, honoring the server's `Retry-After` (capped at 2s) before failing — transient edge saturation self-heals in queries and the session check instead of surfacing errors.
- d57b8f4: **BREAKING for child projects (sync-surface change):** `createAuthMiddleware` moved framework-home — it is now exported from the new `everything-dev/api` subpath (src in dev, dist in prod, mirroring `everything-dev/ui/auth`) and is generic over the workspace's auth context (`createAuthMiddleware<AuthContext>(builder)`); the five near-identical copies (`api/src/lib/auth.ts`, `plugins/*/src/lib/auth.ts`) are deleted and `bos sync` no longer owns or restores `lib/auth.ts` paths. Child projects: import `{ createAuthMiddleware }` from `everything-dev/api` and source `AuthContext`/`AuthOrganizationContext` types from the generated `auth-types.gen.ts` (`AuthPluginContext` is the same type the old copies aliased). Out of scope, unchanged: the `DecoratedMiddleware`/`.use()` typing limitation advisor-plan 007 noted.
- d57b8f4: Port allocation is now atomic block allocation (ADR 0012 §3/§4): `bos dev --port N` derives the whole layout deterministically (api N+1, auth N+2, ui N+3, plugins N+10…) and the block is probed and acquired as a unit — a busy port anywhere in the block moves the entire block (+100) instead of shifting only the ports after it, so layouts can never end up half-shifted. Explicitly-passed port flags are pinned: if that exact port is occupied, allocation fails loudly naming the port and holder instead of silently drifting it. When the block does drift, a prominent notice lists who holds the preferred range (live sibling sessions via registry claims, foreign processes via the lsof ownership probe). Only explicitly-passed port flags are persisted to `.bos/infra-state.json` (merged with previous explicit choices) — drift is never persisted, so restarts always re-try the preferred base. Registry entries gain a lease key + refcount-ready shape (backward compatible) for the upcoming shared-plugin broker. Deletes the production-dead divergent allocator (`prepareDevelopmentRuntimeConfig`) and the destructive `.env`-rewriting dead materializer path whose test certified `BETTER_AUTH_SECRET` rotation and user-key loss.
- d57b8f4: fix(auth): derive cookie Secure from the baseURL protocol, not NODE_ENV

  The regression container serves http://localhost:<port> in production mode.
  `advanced.defaultCookieAttributes.secure: isProduction` forced the `Secure`
  attribute onto every better-auth cookie (spreading after the baseURL-derived
  value), so cookies set over plain http were never sent back — sign-in
  succeeded but every session-bearing request 401'd. The Secure attribute and
  the `__Secure-` name prefix now derive together from the baseURL protocol via
  `advanced.useSecureCookies`: https deployments (production, staging) are
  unchanged, http origins issue sendable cookies.

- d57b8f4: Fix `bos dev` stacks whose `app.auth` plugin has a local folder-form ui (`plugins/auth/ui`): the atomic port-block allocator (ADR 0012) stopped reserving a `plugin-ui:auth` port for the auth mirror, so the runtime config advertised an empty auth ui url — the browser could never load the auth remote and the `/login` page never rendered (both dev regression browser suites failed). The mirror's ui surface now gets a block-allocated port again and the planner patches `plugins.auth.ui.url` with it. Regression stack logs drop the colon (`regression-dev-ssr.log`) so failed-run artifact uploads no longer bounce off upload-artifact's invalid-character check.
- d57b8f4: `bos kill` is now as disciplined as the session's own teardown: it escalates SIGTERM → 5s → SIGKILL on the process group (the old single-signal kill left anything that ignores SIGTERM — rspack watchers especially — alive forever), reaps orphaned child processes even when the session's own pid is already dead (a SIGKILLed orchestrator used to leave its whole detached tree unkillable by any `bos` command), verifies every claimed port is actually releasable before unregistering (reporting the surviving holder's pid and command when it isn't), and is idempotent. New `bos dev` sessions adopt the same way: at startup they reap orphaned children from dead same-project sessions before allocating ports, so a stale session can no longer poison the next run. Fixes a registry bug where unregistering a dead session's pid was a silent no-op (the entry stayed in `~/.cache/everything-dev/pids.json` forever). Adds an ownership probe (`lsof`-based) used in the port-still-bound reporting.
- d57b8f4: Build output hardening for the platform deploy path.

  - Show all stdout during deploy builds (not just chunks matching a provider regex). Chunks can split across boundaries so a filtered URL never matched — deploy builds now pass all stdout through unconditionally.
  - Extract build-result classification as a pure function from the build attempt, making the exit-code classification testable without spawning processes.
  - Fix variable shadowing where inner `const result` shadowed the outer `await run(...)` binding.
  - Remove the unnecessary per-workspace env copy.

- d57b8f4: Update `buildSignedDelegateAction` callbacks in the citynode UI to the two-argument `(builder, receiverId)` form required by `better-near-auth` 1.10.x and the documented `near-connect` skill, and pass `receiverId` into `functionCall` in place of the previously hard-coded `prepared.data.contractId`. This matches the new callback signature in both signature shape and behaviour since `buildSignedDelegateAction` forwards its receiverId to the builder callback.

  Make `init.full.test.ts` permissive about custom UI/API implementations: it now scaffolds `["template"]` only (no proposals, votes, apps), writes a permissive gen-file stub after `types:gen` runs, and only typechecks `api` and `plugins/_template`. The full UI scaffold typecheck moved out of the regression because `ContractRouterClient<T>` reproduces its conditional shape for any stubbed `T`, and pinning the typecheck against citynode-specific plugin-namespace calls would couple the regression to a specific configuration.

  Restore the missing `checkCdnProviderDeployable` export from `packages/everything-dev/src/build.ts` so the framework tarball build (a prerequisite of the test) no longer fails on the pre-existing broken `publish.ts → build` re-export.

- 9191ab3: The build train's children run pnpm, not npm (ADR 0026 completion): `buildWorkspaceTargets` (target + default spawn), `ensureFreshDeps` (prerequisite rebuilds), and the container dist builder spawn `pnpm run build` instead of `npm run build`. The deploy CLI is itself a pnpm run-script, so pnpm exported its workspace settings (`node-linker`, `catalog`, `link-workspace-packages`, `overrides`, …) as `npm_config_*` env vars — every npm child then warned `Unknown env config` (one wall of warnings per workspace, and npm's next major drops unknown env configs). pnpm children read those settings natively; the warnings are gone and the fleet posture is uniform.
- d57b8f4: `bos build` reports unknown/unsatisfiable targets instead of a bare "[CLI] Unknown error": invalid target names get "Unknown build target(s): … — valid targets: …" (framework packages build via the prerequisite train), remote-only/no-match selections get "Nothing to build — no local targets matched: …", and a missing bos.config.json says so. `BuildResultSchema` now carries the `error` field the CLI already tried to print.
- d57b8f4: CI overhaul: workflow_run deploys, no commit-back, drop dead postinstall everywhere.

  - Deploy/staging workflows (repo + child templates) trigger via `workflow_run` on CI success and check out the exact CI-validated SHA; the notify/`repository_dispatch` job is gone.
  - The "Commit and push bos.config.json updates" step is removed from deploy/staging — the runtime fetches config from FastKV via `BOS_ACCOUNT`/`BOS_GATEWAY`, so deployment URLs never need committing (everything-dev#243).
  - All `bun run postinstall` steps removed from every workflow; child scaffolding no longer writes a `postinstall` script (dead code under `ignore-scripts = true`; `bun typecheck`, `bos dev`, `bos build`, and `bos publish` regenerate types on demand).
  - `release.yml` drops unused `packages: write`; `docker.yml` drops its never-called `workflow_call` trigger; `@railway/cli` is pinned; missing job timeouts added.

- d57b8f4: CLI hygiene batch (plan 041): removed two dead `@effect/platform` dependencies (zero imports, one peer-incompatible with the vendored effect pin); `zod` is now a real dependency of the published package (the CLI imports it at boot; it was peer-only, which crashes under strict-peer installers); `@types/node` and `vitest` now follow the root catalog; the CLI flag parser reads its input schemas from an exported, compile-checked `commandOptionSchemas` map instead of reaching into oRPC's private `~orpc` internals through an `any` cast; AGENTS.md no longer documents a nonexistent `bos info` command; and the snapshot-hash helper, duplicate-object SQLSTATE list, and NEAR CLI install check each exist in exactly one place.
- d57b8f4: Invalidate configuration discovery caches and safely search relative paths through the filesystem root. Treat duplicate runtime dependencies as a single graph edge.
- 95261fe: Consumer-coupling fixes: the deploy image leg skips with a notice when no Dockerfile exists at the config root (children fetch the universal image — ADR 0020/0021) and `bos init` no longer scaffolds a Dockerfile into fresh children; `bos pluginAdd` with a remote URL switches the plugin to remote (drops a conflicting `development: local:` entry — dual local-dev/prod-URL mode is now hand-edit only); the typegen write pass sweeps stale per-plugin `plugins-client.gen.ts` / `auth-types.gen.ts` and `.bos/generated/plugins/<key>` dirs for plugins that flipped local→remote or were removed; the local api/auth contract fallbacks fail loudly instead of emitting imports to missing files; config reads fall back form-aware — `readBosConfigForBuild` prefers the materialized resolved snapshot, then the authored `bos.app.ts` descriptor, then legacy `bos.config.json`, and `bos registry use` reads the authored descriptor before the legacy JSON.
- d57b8f4: Fix `bos sync` leaking parent-only root `package.json` scripts into child projects. When syncing the root package, scripts are now filtered to the child-appropriate set generated by `buildChildRootScripts`, so parent-specific commands (regression tests, etc.) no longer appear in child projects and child script values (e.g. `typecheck`) stay correct.
- d57b8f4: Tenant creation on the admin dashboard now requires connecting a sputnik-dao account via the Trezu wallet (separate from the existing SIWN session wallet). The connected DAO account owns the new tenant: `tenants.accountId` is the DAO, `bos.config.json` is published at `bos://<dao>/<gateway>` and inherits the platform base. The API gains `requireAdmin` + a server-side `get_policy` view call that confirms the session user's primary NEAR account appears in an explicit DAO policy group before accepting the create. `tenants.owner_kind` (default `platform`) is added to flag DAO-owned rows and to gate the DAO-aware republish flow.

  The platform subaccount flow (`siwn.subAccount.*`, `NEAR_SUB_ACCOUNT_PARENT_KEY_*`) is removed. Existing tenants created before this update keep working — the host is account-agnostic — but the admin wizard is now DAO-only.

- d57b8f4: Fix `db studio` for local plugins: `SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string`.

  drizzle-kit loads drizzle.config.ts through its bundled tsx CJS transform, which defines `import.meta.url` but not `import.meta.dirname` — so plugin configs derived their migration slug from `npm_package_name ?? "unknown"`, looked up a nonexistent secret (`UNKNOWN_DATABASE_URL`), and silently fell back to a `pglite:` pseudo-URL that the pg driver parsed into a passwordless connection.

  The database tooling is rebuilt around explicit database identity:

  - New pure primitives in `everything-dev/db`: `workspaceIdentityFromModuleUrl` / `workspaceIdentityFromWorkspaceDir` (slug, secret name, journal coordinates, workspace dir — derived once from the workspace `package.json`) and `resolveDatabaseUrl` (env → nearest `.env` → loud error for connection-requiring drizzle-kit commands → in-memory pglite placeholder only for `generate`/`check`).
  - All workspace drizzle configs (`api`, `auth`, `proposals`, `votes`, `_template`) now derive identity from their own module location and fail loudly when the database secret is missing, instead of silently migrating an empty in-memory database.
  - `DatabaseBindings` and `DrizzleKit` Effect services: typed resolution of plugin → database binding and a single spawn choke point that materializes the canonical secret into every drizzle-kit child process (also fixes the latent same bug in `db repair`).
  - `bos db studio` now runs through the services; behavior of the CLI output is unchanged.

- d57b8f4: Fix host crash after login caused by a pg-pool search_path race.

  - The `on("connect")` handler in `api/src/db/index.ts` and `plugins/_template/src/db/index.ts` ran `CREATE SCHEMA` and `SET search_path` concurrently with the first query on each fresh connection. pg-pool does not await `on("connect")`, so after idle connections closed (30s timeout) the next query (e.g. `listRootNodes`) could land before `SET search_path`, hitting `relation "nodes" does not exist` in the `public` schema. The concurrent `client.query()` calls also produced `Connection terminated` errors (the deprecation warnings at startup were the same root cause).
  - Set `search_path` at the protocol level via the pool's `options` config (`-c search_path=<schema>,public`) so every connection has it before any query. Move `CREATE SCHEMA IF NOT EXISTS` to a one-time `pool.connect()` call before returning the driver, eliminating the race entirely.
  - Add `uncaughtException` and `unhandledRejection` handlers in `host/src/program.ts` so a dropped DB connection logs an error instead of killing the host process (which cascaded to SIGTERM of all dev services).
  - Fix Docker healthcheck to specify the correct database (`pg_isready -U everythingdev -d api_db` / `-d auth_db`), eliminating the `FATAL: database "everythingdev" does not exist` log spam every 3s.
  - Harden `bos db:studio` local path to pass the resolved `*_DATABASE_URL` explicitly to the spawned drizzle-kit process, fixing the `SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string` error when dotenv `override: false` left a stale empty shell env value in place.

- d57b8f4: fix(db): treat `*.railway.internal` database hosts as local (no TLS verification)

  `resolvePoolSsl` verified certificates for any bare non-local URL, but Railway
  private-network Postgres (`auth-db.railway.internal`, `api-db.railway.internal`, …)
  presents a self-signed certificate chain no client CA bundle can verify — plugin
  and auth boots failed at migration/driver with `self signed certificate in
certificate chain`. Those hosts are VPC-scoped private traffic, so they now fall
  into the same no-TLS bucket as `localhost` / `host.docker.internal`.

- d57b8f4: Client compose degradation builds a real core-only route tree. When client composition
  failed (a plugin remote's chunk load error, a digest mismatch) the hydrate bootstrap
  passed `routeTree: undefined` to `createRouter`, leaving the router's `routesById`
  unset — every page then crashed with `Cannot read properties of undefined (reading
'__root__')` instead of degrading. Compose failure or digest mismatch now constructs
  the core-only tree from the payload's core manifest plus the app route config and
  client-renders it (never hydrates over SSR'd composed HTML); a router created without
  any tree fails loudly at creation instead of crashing cryptically during render.
- d57b8f4: Deploy folder-form plugin uis and harden SSR composition against ui-less remotes.

  - **Folder-form plugin ui deploy**: `bos publish --deploy` now uploads `<plugin>/ui/dist` (web `remoteEntry.js` + `ssr/remoteEntry.server.js`) as its own bundle key (`<key>-ui`) and pins `<slot>.<key>.ui.production` / `.integrity` / `.ssr` / `.ssrIntegrity` in `bos.config.json`. Previously these fields were never written, so a deployed plugin ui (e.g. `app.auth.ui`) resolved with an empty production URL and production boot crashed.
  - **SSR composition guard**: the host skips plugin ui sources with no production URL (logged warning naming the plugin) instead of crashing SSR composition with `TypeError: fetch() URL is invalid` from a relative `/mf-manifest.json` fetch.
  - **Config resolution guard**: a remote ui target with no URL drops out of runtime resolution entirely instead of resolving to `{ source: "remote", url: "" }`.

- d57b8f4: Fix `run()` capturing empty stdout for successful subprocesses — the deploy image leg falsely failed with "Failed to resolve the current git SHA". Reads the settled execa result instead of the promise object, and reports missing binaries (ENOENT) as failures instead of exit code 0.
- d57b8f4: Remove deploy lock feature and add `bos infra export` command.

  - Removed `bos deploy lock acquire/release/inspect` commands and FastKV-backed deploy lock logic. Concurrent deploys now follow last-write-wins semantics (harmless redundancy for Railway redeploy).
  - `bos infra export [--target ci|local] [--network mainnet|testnet]` emits `{env, services, account, gateway, project, generatedAt}` JSON. The deploy workflow consumes this to populate `$GITHUB_ENV` instead of repeating `API_DATABASE_URL`, `AUTH_DATABASE_URL`, and `CORS_ORIGIN` literals. Host port comes from `BOS_CI_HOST_PORT` env or `runtimeConfig.host.port`.
  - `buildOriginMap` now derives plugin origins from `runtimeConfig.plugins[id].extendsRef` / `runtimeConfig.auth?.extendsRef` (already populated by `loadResolvedConfig`), removing the duplicate raw-JSON read and the parent-runtime fallback logic.
  - New tests cover the CI plan builder and the resolved-config origin lookup.

- 9191ab3: Deploy prerequisite builds run in the deploy build mode. `ensureFreshDeps`' children (the prerequisite train) now receive the same `DEPLOY=true` / `NODE_ENV=production` env as the target builds they precede — previously they ran with the invoking shell's ambient env, so a bundler-config workspace in the prerequisite closure (host, force-rebuilt via the registry plugin's dependency edge) loaded its rsbuild config in source-first mode and died in jiti before any output. The build-mode contract now lives at one seam: `buildWorkspaceTargets` builds the env once and both the prerequisite loop and the target loops receive it. Also drops the vestigial `"host": "workspace:*"` devDependency from `plugins/registry` — nothing imports host; it only dragged host into every deploy's prerequisite closure for a doomed duplicate build.
- d57b8f4: Dev bootstrap rewritten as one Effect program (`ShellEnv`/`ProjectEnv` as services).

  - `bos dev` and `bos start` run `planInfra → loadProjectEnv → syncEnvFile → mergeEnvTiers → preflight` inside a single Effect program with tagged error channels (`DevStepError`, `DevConfigMissing`, `DevPreflightFailed`, `StartFetchFailed`, …); the oRPC handlers are now thin `Effect.runPromise` seams. Progress events and phase timings are unchanged.
  - `ShellEnv` is a `Context.Service` captured as the program's first step — before any `.env` loading — and handed to the spawn side through the parked dev session; the module-scope `shell-env.ts` snapshot and `cli/infra.ts`'s `loadProjectEnv`/`ensureEnvFile`/`syncEnvFile` loose helpers are gone (unified behind `ProjectEnv`, which also serves the database-bindings `loadEnv` delegate).
  - Pure merge helpers (`composeSpawnEnv`, `mergeGeneratedOverFileEnv`) stay pure functions; three-tier precedence (shell > generated > `.env`) is unit-tested at the single merge point. No behavior change to the spawn env the regression harness injects.

- f151e1b: `bos dev`'s log pipeline now promotes rsbuild/rspack build diagnostics (`File: …` and `× …` lines) to error level. rsbuild writes the `Build error:` title to stderr with an empty message and the actual diagnostics to stdout, which the default warn display filter dropped — the dashboard showed an unhelpful bare `Build error:` while the cause was only visible in `.bos/logs/dev-latest-*.log`.
- d57b8f4: `bos logs` resolves the newest session's log by session start time (parsed from the file header) instead of file mtime, with a pid tie-break — fixes wrong-session resolution when mtimes tie on coarse-grained CI filesystems or when an older session has written more recently.
- d57b8f4: Dev-stack origin/precedence fixes, log ergonomics, and composed-SSR hardening.

  - **Generated env wins at spawn time**: the planner's `envGenerated` (CORS_ORIGIN, DB URLs) is now provided to the orchestrator and overlaid on the spawned services' env — a stale `CORS_ORIGIN` pinned in `.env` can no longer break Better Auth's trusted origins when dev ports drift (e.g. host on :3008 while `.env` says :3000, which made every post-login session check fail with "Something went wrong before the app layout could render").
  - **bos-owned `.env` lines auto-refresh** on port drift (only keys the generator owns; user-added lines untouched), with a `[env]` log line per change. `loadProjectEnv` now runs before the env merge so preflight sees the real values.
  - **Auth origin diagnostics**: the host logs the effective Better Auth origin + trustedOrigins at boot and warns when `CORS_ORIGIN` does not include the host origin.
  - **SSR error visibility**: every SSR response carries an `x-request-id`; composition/stream failures log it, the CSR-shell fallback renders it, and the router's `defaultOnCatch` logs caught render errors server-side. The shell also escapes the error message and page title (HTML injection).
  - **Manifest fetch cache**: remote plugin manifests are TTL-cached (30s) with a last-good snapshot fallback — one flaky plugin host no longer 500s every SSR request, and the digest variant cache no longer sits behind per-request fetches.
  - **Variant cache invalidation**: composed SSR variants key on the structural digest PLUS a deployment fingerprint (SSR integrity in prod, local manifest mtime in dev), so code-only redeploys and dev rebuilds recompose instead of serving a stale tree forever. A server-side digest cross-check fails loudly if the engine's digest disagrees with the manifest inputs.
  - **Share-scope + module-cache fixes**: expose loads bypass the MF runtime module cache when a remote's entry URL changed (no more mixed-version composed trees after integrity bumps), and share-scope initialization is serialized across concurrent loads.
  - **Composition guards**: cross-plugin path collisions under the same parent are hard errors (also enforced per-workspace at manifest generation, as the generator docblock always claimed), and layout routes declaring options composition would drop (loader/beforeLoad/head/staticData) fail loudly instead of being silently ignored.
  - **Log ergonomics**: multi-line log entries are prefixed per line in `.bos/logs` (Effect's pretty-printed JSON no longer breaks the `[source]` prefix), MF registration/constructor spam is demoted out of logs and the TUI unless `DEBUG=1`, and a new `bos logs [service] [--follow] [--tail N]` command reads the dev session log.

- d57b8f4: Fix dev process-tree teardown leaking detached service processes.

  - Service kill now signals the child's whole process group (SIGTERM, then group SIGKILL after a 3s grace) instead of SIGTERM-ing only the direct child. The old path relied on a group-SIGKILL fallback that only ran if the direct child ignored SIGTERM — wrappers that exited quickly left their detached grandchildren (rspack/tsx) un-signaled and orphaned.
  - The 5s force-exit now group-SIGKills every known child before exiting, so a slow graceful shutdown can no longer strand services mid-teardown.
  - The PID registry now records child pids per session, and `bos kill` signals each child's process group, so `bos kill --signal SIGKILL` reaps full trees even when the CLI process is already gone.
  - Browser regression harness no longer reuses a pre-existing server (`reuseExistingServer: false`) and kills stale port squatters before boot (mirroring the Go HTTP harness), so aborted runs can't poison the next run with a half-dead stack.

- d57b8f4: Dev-session display/lifecycle defect batch (plan 037 phase 3):

  - Piped/non-TTY sessions no longer freeze after the 100th log event — printing is sequence-based, not array-position-based, so CI and `| tee` runs keep streaming for the whole session.
  - `--interactive` with a non-TTY stdin now falls back to the incremental (non-alt-screen) renderer instead of crashing on `setRawMode`; interactive mode additionally requires the output side to be a TTY.
  - A service child that dies after becoming ready now flips its table row to "failed" (unclean exits only — the polite SIGTERM/SIGINT quit still renders cleanly); previously the row kept showing "running" for a dead service.
  - Status detection: ready patterns win over error patterns on overlapping lines, and the host/ui error patterns no longer match benign lines like "compiled successfully (0 errors)" or "build finished: 0 failed" (`\berror\b(?!s)`, `\bfailed to\b`, `\bbuild failed\b`).
  - A spawn failure (e.g. ENOENT on the command) surfaces immediately as a "Spawn failed" error log + failed row, instead of a silent 90-second "starting" hang.
  - Per-session log filenames (`dev-<ts>-<pid>.log`, `dev-latest-<pid>.log`): two concurrent `bos dev` sessions in one project no longer truncate each other's logs; `bos logs` resolves the newest session's file by mtime.
  - The plugin row's UI annotation no longer renders `ui :0` when the ui port is unset.

- d57b8f4: `bos dev`/`bos start` sessions can now be quit at any lifecycle phase. Previously a shutdown request during startup (services still starting, up to the ~120s readiness window) succeeded a deferred nothing observed and the 5-second force exit ran a no-op kill — orphaning every detached service child (the "zombie session squatting ports" class). The kill finalizer and emergency kill are now registered before the first child spawns and cover each handle incrementally as it spawns, and the startup phase races against shutdown so a quit request interrupts service startup, kills everything spawned so far, and exits cleanly (code 0). Also: remote-host sessions no longer list their own process as a child (a force exit used to SIGKILL the CLI itself, exit 137); unhandled defects now exit non-zero (previously `bos dev` always exited 0, so harnesses could not detect failure); and the 5-second force-exit timer is re-armed at finalizer entry so a large log export is no longer SIGKILLed mid-print.
- d57b8f4: The dev TUI's quit path escalates like signals do: the first `q`/Ctrl+C (or `l`) starts the polite shutdown with the 5-second force-exit timer armed, and a second press force-kills even when graceful teardown is wedged — previously the quit path succeeded the shutdown deferred without any timer and swallowed every further key press, so a hung teardown froze the terminal with no escape. The terminal (cursor, alt-screen, raw mode) is also restored on every exit path, including force exit.

  The interactive repaint is now viewport-bounded: the frame is capped to the terminal height (log tail trims to fit), lines are clipped to the terminal width with ANSI-aware truncation, and repaints no longer clear the whole screen (`\x1b[H` + erase-below instead of `\x1b[2J`) — long log lines no longer overflow the alt-screen into scrollback.

  Also fixes a pre-existing typecheck failure in `service-descriptor.ts` (the `SERVICE_CONFIGS` record indexing made every lookup possibly-undefined under `noUncheckedIndexedAccess`, breaking the descriptor spreads).

- d57b8f4: Dev TUI display hardening: every repaint now erases to end of line (`\x1b[K`), so rows that shrink between frames (the ready summary, status text, log tail) no longer leave residue from earlier frames mid-row. The renderer also stops painting entirely after unmount — late log events and the final flush can no longer repaint a stale frame onto the shell after quitting — and unmount is idempotent, so calling it twice (e.g. from both `restoreView` and the session finalizer) restores the terminal exactly once. Shutdown/force-exit messages now print after the alt-screen is restored, so "[Dev] Shutting down..." is actually visible instead of being written into the TUI frame and destroyed.
- d57b8f4: Harden Device Link sign-in from phone to desktop:

  - The device token endpoint now records a single-use claim for the session token it issues (stored hashed, bound to the client id, ~60s expiry). `/device-link/claim` now requires `client_id`, sets the cookie only for an unconsumed, unexpired claim issued to that client, and consumes it; arbitrary session tokens are refused. `bos login` sends its client id with the claim.
  - Device code requests are accepted only from the configured `deviceLink.clientId` and the bos CLI (`bos-cli`); any other client id is rejected.
  - The desktop session starts in the organization the member most recently joined.
  - The login redirect sanitizer allows the device approval path, so a signed-out phone signs in and returns to approval with its `user_code`; login redirects now navigate by `href` so query strings survive.
  - After a Device Link sign-in the desktop offers "add a passkey on this device"; dismissal is remembered per device.
  - The onboarding success screen replaces "Set up your NEAR wallet" with a "Continue on your computer" step pointing at the Gateway Origin.

- 4d8efd1: Consolidate the plan tree under `docs/plans/`: merge `advisor-plans/` (the advisor audit queue) and `plans/` into one directory — audit plans sit flat, thematic subdirectories (beta-v2, wayfinder, prototypes, deploy-agents-rebuild, extensions, infra, offline, v1-current) and `done/` hold the rest. Plans markdown is now first-class tracked (the old `plans/` gitignore regime silently dropped new files). Rewrite the `/improve` skill to write plans into `docs/plans/` (advisor-plans fallback removed). Fix stale `metadata.sources` in the `api-and-auth`, `plugin-development`, and `ui-integration` skills, and point the scaffolded AGENTS.md text at `GLOSSARY.md` (renamed from `CONTEXT.md` to match the upstream skill ecosystem).
- 95261fe: Pull postgres/redis images from the ECR Public mirror. The CI infra-export plan, the scaffolded `docker-compose.yml`, and this repo's workflows/Dockerfile now reference `public.ecr.aws/docker/library/*` instead of Docker Hub — GitHub-hosted runners (and any CI behind shared egress IPs) were hitting Docker Hub's unauthenticated 100-pulls-per-6h rate limit before any `docker login` step could run. CI service images in this repo's workflows are additionally digest-pinned (`repo:tag@sha256:<digest>`) and kept current by a Renovate regex manager; generated/local artifacts keep floating tags.
- d57b8f4: Effect hardening pass 2 (#151): compose and client-config caches live behind host server-layer services with scoped finalizers; federation/local-dist teardown is owned by `FederationLifecycle` (manual `reset*` exports removed); local-container and orchestrator readiness probes use `Schedule` + `Effect.timeout` with the same cadences. Also skips plugin ui sources with no production URL so SSR composition does not crash on a relative manifest fetch (aligns with open #265).
- 95261fe: Adopt the Effect idioms left after the lint cleanup (port of citynode.app#328): `timedPhase` (Effect.fn + Clock + Effect.exit) replaces the async `timePhase` internals — `ProgressEvent` drops its unused `message` field; `isDebug` consolidates the ad-hoc `DEBUG` checks; `devBootstrap`/`startBootstrap` drop the `BootstrapHelpers` injection (the module-level `resolveProxyUrl` is called directly); host compose, federation, and plugin loading convert to `Effect.fn` generators; core and plugin route configs share one `routeConfigLoaders` validation (a routeConfig expose missing it now fails loudly, including for core ui loads); `enforceCacheLimit` generalizes to the stored value type so the compose variants cache uses it.
- d57b8f4: Add staleness-aware quiet build for the workspace `better-near-auth` package. `bos build` and `bos dev` now build `packages/better-near-auth` dist alongside every-plugin/everything-dev so production rspack plugin builds that bundle `better-near-auth` resolve its `dist` output.
- d57b8f4: Fail-loud sweep in the dev session: descriptor env now rides the generated tier (shell-exported values keep outranking it, as documented and test-pinned) instead of silently outranking everything via a post-spawn `Object.assign`; a failed `.env` load propagates into the database-binding error instead of proceeding fire-and-forget; `bos logs --follow` refuses to watch a missing/unknown log file and stops cleanly when the followed file is rotated or deleted (the readFile rejection is handled); warning suppression around runtime-config builds is failure-safe via a release finalizer at both the development and start sites; `DB_LOCK_TIMEOUT_MS`/`DB_IDLE_TX_TIMEOUT_MS`/`DB_STATEMENT_TIMEOUT_MS` parse defensively (explicit `0` disables, garbage fails the boot); and the start path now passes the generated env tier through to the session instead of silently running with an empty one.
- d57b8f4: Fix dev/regression builds shipping hashed MF entry names, and make the regression start fixture pin its slots. `isBuildInvocation` now keys on an explicit `BOS_DEV_SERVER=1` stamp (dev servers mark their own bundler children) instead of NODE_ENV/DEPLOY — vitest's `test` env and the bundler CLIs' `production` default can no longer misclassify a dev server, and every non-dev build (local, host-test, container, deploy) emits content-hashed entries + build reports. The host rsbuild config adopts the same hashed-entry + report contract, making `app.host` pinnable by the deploy train. Slot pins resolve against the slot's remote base (`remoteUrl`), not the host's listening URL. The regression container-build composes per-slot version manifests (local SRI) and stamps `pin: {manifest, integrity}` into the variant configs — ADR 0009 amendment: pins are the only production slot shape — and the version manifests' `ssr.entry` carries its `ssr/` path segment so derived `ssrEntryUrl` points at the real bytes.
- d57b8f4: Fix stale workspace dist breaking dev servers and false "Process failed" statuses in bos dev.

  After moving plugin sources into the repo, `bos dev` showed TEMPLATE/API as failed although both servers ran: rspack dev servers bundle workspace packages from their `dist` exports, and `bos dev` skipped rebuilding `packages/everything-dev` whenever a dist existed — so new exports (e.g. `isRetryableMigrationError`) were missing from dev bundles, producing ESModulesLinkingWarning and silently inactive fixes. Separately, the plugin error pattern `/error/i` matched the substring "Error" inside identifiers in warning text, marking healthy servers as failed, and the sticky error status ignored later "ready" signals.

  - `bos dev` now rebuilds `everything-dev`/`every-plugin` dists when stale (newest source/package.json mtime vs dist entry) instead of skipping whenever dist exists.
  - Plugin error patterns tightened to real compile-failure signals (`ERROR in`, `failed to compile`, `Module not found`, `Cannot find module`) — no more false failures from warning text.
  - A later "ready" signal now clears an earlier "Process failed" status, matching rspack watch-mode recovery.
  - New `suppressPgQueryQueueDeprecation()` (host + api boot): silences pg's once-per-process query-queue deprecation from pg-pool's internal dispatch while re-printing every other process warning (Node's default warning handler is removed first, since it prints even with listeners attached).

- d57b8f4: Fix the tenant publish plane: the apps plugin no longer overrides the registry namespace, so tenant config publishes (including DAO-owned tenants via the Trezu flow) now target the global `dev.everything.near` registry that `bos://` resolution and the host's tenant loader actually read. Previously the wizard wrote configs into a project-local FastKV trie that the host could never resolve.

  Tenant discovery moves to the project database: a new public `GET /tenants/apps` route lists active tenants with their primary hostname and attached geographic node, and the landing-page directory is now powered by it (rows link via their stored binding hostname instead of deriving `slug.gateway`). The wizard's publish re-check reuses the shared `buildRegistryConfigUrl` helper, and a pinned test guards the publish contract against future namespace drift.

- d57b8f4: Fix hardcoded port 3000 in production runtime config causing binding resolver to fail.

  - `buildRuntimeConfig` hardcoded `host.url` and `host.port` to `http://localhost:3000` in production, ignoring `process.env.PORT`. When Railway (or any platform) sets `PORT` to a different value, the HTTP server listened on the correct port but `config.host.url` still pointed at 3000. The binding resolver uses `config.host.url` to fetch `/api/tenants/bindings` from itself, hitting the wrong port and getting 503.
  - Now reads `process.env.PORT` with a fallback to `DEFAULT_HOST_PORT` (3000) for both `hostListeningUrl` and `host.port`.
  - Also fixes Dockerfile `HEALTHCHECK` and `CMD` to use `${PORT:-3000}` so the container probes and starts on the platform-injected port.
  - Removes remote image reference from `railway.toml` so Railway builds from the local Dockerfile instead of pulling a stale prebuilt image.

- d57b8f4: Add --registry flag to bos start, remove dead postinstall from Dockerfile

  - Thread `--registry` override through `resolveRemoteConfigChain` and `fetchPublishedConfig` so `bos start` can override the FastKV registry contract when fetching remote config.
  - Remove `RUN bun run postinstall` from Dockerfile — the script was removed from package.json in a prior commit but the Dockerfile was never updated, causing Docker builds to fail.

- d57b8f4: Fix testnet FastKV registry namespace defaulting to mainnet account

  - Testnet namespace was hardcoded to `dev.everything.near` (a mainnet account) instead of `dev.allthethings.testnet`. Publishing to testnet submitted transactions against the wrong contract.
  - Remove `REGISTRY_FASTKV_*_NAMESPACE` and `REGISTRY_FASTKV_*_URL` env var overrides — URLs and namespaces are now hardcoded constants.
  - Add `--registry` flag to `bos publish`, `bos deploy`, and `bos key generate` to override the FastKV registry contract account at the CLI level.
  - Clean up `plugins/apps` RegistryConfigService to drop the env var fallback, relying on the `registryNamespace` bos.config.json variable.

- d57b8f4: Add a `backcompat` regression test mode (`bun run test:regression:backcompat`) that boots a local host while loading the last published UI/API/plugin bundles via Module Federation, verifying the new host works against existing published bundles. Regression commands (`dev`, `prod`, `backcompat`) now run both HTTP and browser suites each time instead of stopping when the HTTP suite fails.
- d57b8f4: Fix fresh-clone dev flow: commit docker-compose.yml, boot CLI from source, drop postinstall.

  - Commit `docker-compose.yml` (was gitignored and generated only after preflight, creating a chicken-and-egg where `bun run dev` exited before the file was written). Provisions `postgres-api` (5432/api*db) and `postgres-auth` (5433/auth_db); plugins isolate via `plugin*<pluginId>`schemas sharing`api_db`.
  - Add `paths` to `packages/everything-dev/tsconfig.json` mapping `every-plugin` and subpath exports to source files so bun's runtime resolver finds them without pre-built dist. Fresh clones no longer need a manual `bun run --cwd packages/every-plugin build` before `bun run dev`.
  - Remove `postinstall: "bun run types:gen"` from root `package.json` — it was already dead code (`bunfig.toml` sets `ignore-scripts = true`). Gen files are produced on-demand by `bos dev`, `bos build`, and `bun typecheck`.
  - Update `AGENTS.md` Quick Reference to include `docker compose up -d --wait` and document the plugin schema isolation model.

- d57b8f4: Generate `plugins-client.gen.ts` for local auth plugins during `bos types gen`. Previously the per-plugin client types were only written for entries in the `plugins` map, so a vendored local auth plugin importing generated `PluginsClient` types failed typecheck on fresh checkouts (the file existed only as a gitignored local leftover). The generated-files report now also resolves paths from each plugin's `localPath`, so `_template` is reported correctly and the auth plugin's generated file is listed.
- d57b8f4: Local stacks now export the host origin as `BASE_URL` (dev orchestrator env + regression stack env), so the auth plugin's Better Auth instance stops falling back to the hardcoded `http://localhost:3000`. Previously every baseURL-derived URL — invite-email accept links, passkey RP-id derivation, callback URLs — pointed at port 3000 while the stack actually ran on the configured host port, breaking any non-3000 deployment of a local stack.

  Regression test databases also get a DB-level `lock_timeout` (10s): postgres lock waits are unbounded by default, so one lingering transaction could stall every later request touching the same rows for minutes with no error.

- d57b8f4: Post-sign-in redirect loop fix ("Too many redirects" after a successful login). The login page navigated to the redirect target before the refreshed session landed in the query cache, and the authed route guards read that cache via `ensureQueryData`, which returns a stale value immediately — so the guard bounced the just-signed-in user back to `/login`, the login route bounced them forward again, and the two guards ping-ponged past TanStack Router's 20-redirect limit into a root-boundary "Application error". Three fixes:

  - The login page (and the device-pairing claim path) now refresh the session cache **authoritatively** — `getSession({ query: { disableCookieCache: true } })`, since the Better Auth session cookie cache can still serve the pre-sign-in signed-out snapshot for up to 5 minutes — and seed the `["session"]` query before navigating.
  - Route guards (`requireSession`/`requireAdmin`, `_authenticated`, `_admin`) read the session via `queryClient.query()`, which **awaits** the refetch when the cached value is stale instead of trusting it.
  - Banned users no longer ping-pong: the login route skips its authed-visitor redirect for banned sessions, breaking the `/login#banned` ↔ `/dashboard` cycle.

  Covered by router-level regression tests (plugins/auth/ui `login.test.tsx`, ui `auth-guards.test.ts`) and a browser regression in `tests/regression/browser/specs/auth-redirect.spec.ts`.

- d57b8f4: Modernize the ui plugin remote rsbuild configs to environments-based dual-target builds.

  - `plugins/auth/ui` and the core `ui` workspace now use one `rsbuild.config.ts` with `environments: { web, node }`. The `web` environment emits `remoteEntry.js` (client MF remote); the `node` environment emits `dist/ssr/remoteEntry.server.js` (commonjs container for SSR composition). Both load through the official `@module-federation/rsbuild-plugin` — `target: "node"` applies the upstream SSR recipe (node runtime plugin, CJS container, `async-node` chunk loading) instead of hand-rolled rspack config.
  - Shared singleton contracts unify on `createUiSharedDeps` (`react`, `react-dom`, `@orpc/*`, `@tanstack/react-query/router`), so the core ui remote now also enforces strict version identity (previously `strictVersion: false` locally).
  - Client builds of the core `ui` remote and plugin ui remotes emit rspack `crossOriginLoading: "anonymous"`, so async-chunk load errors from cross-origin plugin remotes surface with real detail instead of a masked `Script error.`.
  - Dev keeps two rsbuild dev processes (`--environment web` / `--environment node`): the SSR dev origin must be the artifact root — with one combined dev server the MF runtime anchors the node environment's `publicPath` at the shared origin root and the node chunks resolve onto the web environment's JSONP chunks (`self is not defined`). The dedicated `ui-ssr` / `plugin-ui-ssr:<id>` dev services and `uiSsr` port allocations remain.
  - `packages/everything-dev` federation tests re-encode the shared-instance invariants (one composition instance per process; integrity bumps re-register the remote in place), and the regression browser suite gains a bounded composed-SSR readiness probe (`REGRESSION_SSR_PROBE_TIMEOUT_MS`, default 90s) for early, diagnostic exits when the stack cannot start.

- d57b8f4: Require platform-admin approval for self-service organizations, expose pending and rejected request status, and prevent unapproved organizations from being activated or linked to tenants. Personal signup organizations remain active.

  Block direct member additions before approval and preserve shared organizations when the original requester's account is removed.

  Enforce organization approval through shared authorization middleware and infer organization status in the UI from the auth API contract.

- d57b8f4: Add organization onboarding stations: an owner/admin creates a capped, expiring onboarding code (named after an event) from the org page's new Onboard tab, and displays it as a QR. People scan it with a phone, land on `/onboard`, and join the organization — plus the event's team (find-or-create by event name) — by signing in with a passkey wallet or an existing NEAR wallet. Includes live redemption status (joined list polled every 2s), code revocation, idempotent redemption, and membership-capacity enforcement. Also fixes the stale `development` export condition for `everything-dev/ui/manifest-generator` left by the manifest refactor.
- d57b8f4: Reorganize `plans/` directory: consolidate prototypes under `plans/prototypes/`, group plans into `beta-v2/`, `extensions/`, `infra/`, `offline/`, `v1-current/` subdirectories. Fetch full prototype source from `prototype/route-merging` branch (85 source files). Fold `react-native-migration.md` into `beta-v2/native.md`. Fix TOML/JSON publishing contradiction in composable plan. Mark wayfinder tickets 01 and 02 as resolved, 06 as partially resolved. Rewrite `plans/README.md` index with new structure and ticket status table.
- f151e1b: `bos init` now pins generated child projects to the parent workspace's pnpm (`pnpm@12.10.1`), matching the pnpm 10 → 12 toolchain cut-over; a unit test pins the constant to the root `package.json` `packageManager` field so the two can't drift again. Previously children were pinned to `pnpm@10.20.0`, whose packageManager auto-switch path fails against the new pin.
- d57b8f4: Harden the #119/#120/#121 landing train: `bos login` registers the credential handoff before the browser can reach the callback (fixes a race that silently dropped the credential) and delivers it via loopback POST instead of URL query (the minted API key no longer appears in browser history), `bos publish --wallet` no longer constructs a dummy signing strategy, generated rspack configs skip `withPluginDeploy` when no `bos.config.json` is reachable and reuse the single shared config-path walker, and UI route grafting shallow-copies plugin subtree roots so cached plugin trees can be recomposed under different mounts.
- d57b8f4: Fix dev sessions being unquittable from their own terminal: Bun's TTY stdin never enters flowing mode from a bare `data` listener attach, so with the TUI's raw mode on (ISIG disabled) neither `q` nor Ctrl-C reached the key handler and no SIGINT was generated either. The renderer now resumes stdin after enabling raw mode (and pauses on unmount). Quit-path hygiene rides along: the signal handler delegates to the same shutdown path the TUI uses, emergency kill reuses `reapGroup`, the force-exit re-arm got an honest name, and `l` (export logs) no longer counts toward the quit escalation. New framework regression tests drive a real pty: press `q`, press Ctrl-C, and assert the whole stack dies.
- d57b8f4: Make host/plugin failures visible and stop one failed plugin from taking down the API.

  Production incident: at boot, `proposals`/`votes`/`template` plugins failed their `CREATE SCHEMA IF NOT EXISTS "drizzle"` migration on the shared journal schema (concurrent boot migrations race on `pg_namespace`; `IF NOT EXISTS` is not race-safe). The API plugin then died because its initialize unconditionally called the failed template plugin's client factory (failed plugins get a throwing stub). The host served `/api/*` as 503, so the BindingResolver's self-fetch of `/api/tenants/bindings` failed and every tenant-domain request (e.g. `chicago.citynode.app`) broke, while Railway healthchecks stayed green.

  - API plugin initialize now tolerates failed dependency plugins: the template client is optional and template-backed routes return their existing clean "not included in this deployment" errors instead of crashing the whole API.
  - Journal migration init (`CREATE SCHEMA`/`CREATE TABLE`) is retried with backoff and tolerates duplicate-object/unique-violation races in `api`, `proposals`, `votes`, and the `_template` scaffold (shared `isRetryableMigrationError` predicate in `everything-dev/db`).
  - `/health` now returns a JSON summary (`status`, `api`, `auth`, error detail) instead of hardcoded `OK` — always 200, so Railway healthchecks stay green and the UI keeps serving, but the degraded state is observable.
  - When the API plugin fails to load, the host logs a prominent startup banner listing available/failed plugins and the consequences (all `/api/*` → 503, tenant bindings unavailable), and the `/api/*` 503 stub body now includes the plugin-load error detail.
  - BindingResolver failure handling: HTTP 503 from `/api/tenants/bindings` is reported as "API plugin is not available on this host" with a pointer to `/api/_health`, failures are negative-cached for 10s to avoid refetch storms, and stale bindings are still served when available.
  - Plugin bootstrap errors are never empty again: `unwrapErrorMessage` falls back through error name, `_tag`/JSON, and finally `"unknown error"`, and any plugin declaring a `*_DATABASE_URL` secret now gets a masked DB-URL hint in the failure log (previously auth/API only).

- d57b8f4: Keep proposal, profile, tenant, Thing, and stake views fresh after mutations; preserve the current session when revoking other sessions; and clean up live subscriptions safely. Split complex dashboard, admin, and settings components while preserving workflow state, and improve shared loading, error, accessibility, and bootstrap behavior.

  Sync the shared document and router fallback components into existing child projects alongside the framework router updates.

- d57b8f4: Fix the browser regression teardown stall. Playwright's webServer shutdown hung ~2 minutes after the last test (the stall watchdog hard-exited, failure output never printed) and left the stack alive as port squatters. Two changes in `start-stack.mjs`:

  - Stack output is written to `.bos/logs/regression-<mode>.log` instead of inheriting the webServer's piped stdio — the service tree held playwright's stdout/stderr fds open, so teardown's EOF wait never resolved until the watchdog killed the run. The log rides the existing `.bos/logs/**` failure artifact.
  - SIGTERM/SIGINT now escalate: the signal is forwarded to the child's process group and, if the stack hasn't exited within 5s, the group is SIGKILLed and the runner exits — a wedged graceful shutdown can no longer hold the webServer open (mirrors the dev orchestrator's own force-exit).
  - The dev/start orchestrator gains an orphan watch: when its parent chain is SIGKILLed out from under it (playwright tree-kills the webServer — no signal handler runs), the orchestrator detects the reparenting within 200ms and force-exits, reaping the whole service tree. This also covers shell aborts leaving zombie stacks that poison the next run's ports.

  The stall watchdog's runner snapshot also works on macOS (`free` and GNU `ps --sort` are Linux-only; BSD `ps -axo` fallback).

- d57b8f4: Config resolution rewritten around an explicit ResolutionSession: `openResolution()` / `fromParts()` replace the process-global config cache and its suppress/drain/resume warning protocol. All bos commands now thread the session explicitly; warnings from config resolution print instead of being silently dropped on some paths; `bos dev` with no config fails before the install/build steps instead of after; `--config-path` boots stage artifacts beside the config file; circular `extends` errors are tagged and carry the full chain for both local and remote chains.
- d57b8f4: Security hardening batch (plan 039):

  - Plugin keys are validated at the config boundary (`[a-zA-Z0-9._-]` required) — keys flow into shell invocations and generated TypeScript imports, so a hostile key from a remote/extended runtime config could execute commands or break out of generated code strings. `bos db studio` no longer spawns drizzle-kit through a shell.
  - TLS certificate verification is now ON by default for non-local database connections (`DB_SSL_REJECT_UNAUTHORIZED=false` is the documented opt-out for self-signed deployments).
  - SRI verification fails closed: a fetch failure during verification now throws instead of counting as verified, and a hash computation failure during deploy retries with backoff and then keeps the previous integrity field instead of deleting it from the published config.
  - The exported NEAR publish key file is tightened to mode 0600; `bos key publish` warns loudly when the private key goes to non-interactive stdout (CI logs persist it).
  - Env-sync drift logs mask credentials in `*_DATABASE_URL`/`*_SECRET`/`*_KEY` values.

- d57b8f4: Add self-deployed development docs to AGENTS.md and child project scaffold.

  - Document the independent self-deployment workflow: create a NEAR account via near-cli-rs, generate a publish key with `bos key generate`, set `extends` in `bos.config.json`, `bos publish --deploy`, and run your own Railway host with `BOS_ACCOUNT` + `BOS_GATEWAY` (same gateway, own account).
  - Explain that `BOS_GATEWAY` is the FastKV lookup key, not the DNS domain — keeping the same gateway while using your own account inherits the base platform via `extends` and overrides only what you change.
  - Document subaccount creation setup with near-cli-rs: named account requirement, full access key export, `NEAR_SUB_ACCOUNT_PARENT_KEY` secrets, and `siwn` variable updates.
  - Add a near-cli-rs quick reference table.
  - Include the self-deploy section in the scaffolded child project AGENTS.md template (`bos init`).
  - Add a "Self-Deployed / Tenant Publishing" subsection to the `publish-sync` skill.

- c520871: A failing `getSession` request no longer caches `null` as "signed out" — the session query errors instead, so a transient auth-service outage can't sign the UI out client-side.
- d57b8f4: fix(auth): single authoritative session read path — post-sign-in redirect loop

  All session reads (route guards, the login route's beforeLoad, useQuery
  observers, the post-sign-in refresh) now share one queryFn that always calls
  `getSession({ query: { disableCookieCache: true } })`, so every redirect
  decision sees the same authoritative answer and the login ↔ dashboard
  ping-pong ("Too many redirects") is structurally impossible. The
  post-sign-in refresh (`refreshSessionCache`) overrides staleness so a fresh
  signed-out cache entry written by an observer moments earlier cannot
  short-circuit it. Removed the redundant authed-redirect triggers on the
  login page (component-level `<Navigate>`, loader prefetch), the dead
  `rejectAuthed` guard, and the bootstrap WeakSet bookkeeping in
  `resolveSessionFromCache`. The server-side better-auth session cookie cache
  is disabled outright: it was prod-only (dev and prod behaved differently)
  and delayed revocation/ban visibility for up to its maxAge. The login
  redirect sanitizer now rejects `/login…` targets, closing the last possible
  self-referential redirect loop.

- d57b8f4: Confirm the SIWN auth relayer is in `RelayerEphemeralConfig` ("Ephemeral with settings") mode: a rich-object `relayer` block in `bos.config.json → app.auth.variables.siwn` with `whitelistedContracts`, `maxGasPerTransaction`, and `maxDepositPerTransaction` and no `accountId` / `privateKey`. better-near-auth 1.9.0's `initRelayer` resolves this to an auto-generated ED25519 keypair on first startup, encrypted with `BETTER_AUTH_SECRET` (HKDF-SHA256 → AES-256-GCM) and persisted in the `relayerKey` table.

  The vestigial `NEAR_RELAYER_PRIVATE_KEY` line is removed from `.env.example` in favor of an inline comment pointing operators at `/admin/relayer` (which surfaces a "needs funding" prompt using `getRelayerInfo().enabled === false` once the auto-generated implicit account has zero balance). Operators funding the implicit account via `authClient.near.getNearClient().transfer()` enables relay without ever leaving the existing ephemeral-mode config.

  AGENTS.md gains a "SIWN Auth Relayer" subsection under "Common Patterns" documenting the operational rules (funding flow, parent-key requirement for sub-account creation, why the implicit relayer account can't own sub-accounts, and the path back to `RelayerExplicitConfig` if a named-account relayer is needed).

- d57b8f4: Fix misleading "UI-SSR running" dashboard line when SSR is off.

  - Gate the `ui-ssr` service descriptor in `buildServiceDescriptors` on `runtimeConfig.ui.ssrUrl` being truthy, aligning the planner path with `service-descriptor.ts` which already correctly omits `ui-ssr` when `ssr === false`.
  - Previously the planner always added `ui-ssr` to `orchestrator.packages` (it only checked `resolvedPorts.uiSsr`, which is always allocated), so the orchestrator treated the missing descriptor as a "Remote" service and immediately marked it `ready` — printing "UI-SSR running" even though no `bun run dev:ssr` process was spawned.

- c520871: Parse the authored `staging` block through `BosConfigInputSchema` — previously the interface accepted it but the schema dropped it during validation.
- d57b8f4: Publish stamps the built MF container name into folder-form plugin ui slots (`app.<id>.ui.name` / `plugins.<id>.ui.name`) so fully-remote boots register the remote under the name the deployed container actually exposes. Previously the config carried only the authored fallback name (e.g. `auth-ui`), which broke SSR compose against CDN bundles built as `_everything_dev_auth_plugin`.
- d57b8f4: Start-command regression stack fixes (the deployment-image path):

  - The regression container's fixture config now injects the auth plugin's `baseUrl` variable (`http://localhost:<port>`, the bos start ingress). The domain-derived `https://` baseURL made better-auth set Secure cookies that no http client (Go jar or browser) can send back: sign-in succeeded but every session-bearing request 401'd. The config variable wins over the host's domain derivation by construction — production stacks are untouched.
  - The auth plugin's better-auth core rate limiter can be disabled via `BETTER_AUTH_RATE_LIMIT_DISABLED=1` — production defaults it on with a single shared per-path bucket when no client IP is resolvable, which the regression suite's `/api/auth/*` traffic trips within seconds.
  - The regression container now forwards the harness's `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`, and `BODY_LIMIT_MAX` into the image — without them the host's middlewares ran defaults, so the oversized-body pin got a 404 (no procedure match for a 70KB text body) instead of 413, and the rate-limit burst never saw a 429.

- d57b8f4: fix(everything-dev): keep localhost origins in local production starts

  The production-start localhost-origin purge now fires only for registry-fetched
  starts (`BOS_ACCOUNT`/`BOS_GATEWAY` — real deployments, where a localhost
  `CORS_ORIGIN`/`BASE_URL` is a stray dev leftover). Explicit `--config-path`
  starts (the regression harness) and bare local `bos start` runs keep their
  injected origins: the in-process host's auth seam reads them from
  `process.env`, and an https fallback there made better-auth issue Secure
  cookies no http client could send back — sign-in succeeded but every
  session-bearing request 401'd, and untrusted origins rejected writes with
  `INVALID_ORIGIN`.

- d57b8f4: Fix the start-command stack mounting auth as a generic plugin: `normalizeToNodes`'s plugins loop overwrote the dedicated `auth` DAG node (kind `"auth"`) with `kind:"plugin"` whenever the runtime config carried the auth mirror — which start/production resolution always does (the mirror's url is filled; in dev it stays empty, so dev was safe only by accident). With the node mistyped, the host never assigned `plugins.auth`/`authClient`, so `/api/auth/*` was never mounted: every better-auth route (anonymous sign-in, get-session, organizations, api keys) returned plain-text 404, and the body-limit/rate-limit regression tests cascaded. The plugins loop now skips the auth mirror — the same rule the host's plugin loading and the service descriptors already apply.
- d57b8f4: Per-PUT retry and 4-way concurrency for bundle storage; storage timeout hint fires for all 408s.

  - **Per-object retry** (`api`): `aws4fetch` signs and sends but never retries — one keep-alive reset over a slow uplink killed entire multi-hundred-file bundle batches (`fetch failed` mid-sequence, after earlier files had already PUT successfully). `S3StorageClient.put/get` now run through a retry helper (3 attempts, 250ms/500ms backoff) that retries transient failures — network errors (undici's `fetch failed`, with the `cause` code surfaced, e.g. `fetch failed (ECONNRESET)`) and 429/5xx responses — and fails fast on definitive rejections (401/403) with the R2 response body included.
  - **4-way PUT concurrency** (`api`): the storage route uploads files through `Effect.forEach(..., { concurrency: 4 })` instead of sequentially — 736 sequential round-trips were minutes of pure latency.
  - **Timeout hint** (`everything-dev`): the `BOS_STORAGE_UPLOAD_TIMEOUT_MS` hint now fires for the storage route's own 408 body ("Bundle upload timed out"), not just the general API timeout's "Request timeout".
  - **Env docs**: `.env.example` regains the ADR 0020 storage section (BOS*STORAGE*\* / CDN deploy vars) plus the new `BOS_STORAGE_UPLOAD_TIMEOUT_MS`.

- d57b8f4: Fix bundle-upload timeouts that broke CDN publishes mid-deploy.

  - **Storage upload timeout**: `/api/storage/bundles` is exempt from the general 30s API timeout and gets its own much longer budget (`BOS_STORAGE_UPLOAD_TIMEOUT_MS`, default 10 min). Large batched uploads (receiving + SRI-hashing + storing the `ui` dist) routinely exceeded 30s, so the host aborted mid-upload with `500 {"error":"Request timeout"}` and the publish died after partially re-uploading workspaces — leaving the CDN serving bytes that no longer matched the published config's SRI hashes.
  - **Upload retries**: `uploadBundle` retries up to 3 attempts with backoff on retryable failures (network errors, 408/429/5xx); non-retryable statuses (401/403/413) fail immediately as before. Retries are idempotent (the storage route overwrites by workspace+path and recomputes SRI server-side). A timeout failure now hints at `BOS_STORAGE_UPLOAD_TIMEOUT_MS`.
  - **Build warning**: `loadAppDescriptorConfig`'s runtime-resolved dynamic import is marked `webpackIgnore` so bundlers stop warning "Critical dependency: the request of a dependency is an expression".

- ed70808: Two-database contract: production deployments now need only `AUTH_DATABASE_URL` and `API_DATABASE_URL`; plugin `*_DATABASE_URL` secrets fall back to the shared API database (per-plugin tables isolate in `plugin_<slug>` schemas). Explicit per-plugin values still win.

  - `bos start` no longer manufactures `.env`/`.env.example`/`.env.test` at boot — the production container previously generated a dev-convention `.env` (localhost Postgres URLs) and dotenv-loaded it, feeding plugin DB secrets unreachable URLs (`ECONNREFUSED`). `bos start` only loads an operator-provided `.env`; `bos dev`/`bos init` keep the bootstrap.
  - Plugin `*_DATABASE_URL` secrets missing from the host environment resolve to `API_DATABASE_URL` (host plugin composition).
  - Generated `.env.example` omits plugin database secrets (they are fallback-covered); `.env.test` keeps explicit test-database values for isolation.

- 8a06f6b: Introduce typed Effect errors across host, CLI, and plugin runtimes. `every-plugin`'s `Plugin.initialize` contract now types its layer error channel as `Error` and its failure channel as `PluginRuntimeError` (mapped via `toPluginRuntimeError`), and `PluginRuntimeError` exposes a readable message. `everything-dev` gains exported `OrchestratorError` and `encodeRuntimeConfig` — `BOS_RUNTIME_CONFIG` is now schema-encoded with undefined fields omitted (undefined array entries become null) instead of raw `JSON.stringify` — plus tagged error conversions in migrations, preflight, integrity, near-cli, and storage-upload, and schema-validated migration journal loading.
- f9d2dce: Trim the core ui's declared MF surface to consumed exposes (drop `./providers` and `./hooks`), construct the core-only tree on the client when a deployment carries no compose payload or a malformed one (plugin-free CSR apps no longer crash on "no route tree"), and correct ownership headers. The ui globals ambient file is trimmed to the rsbuild types reference.
- d57b8f4: Make `app.host.production` optional in the resolved-config schema (ADR 0005 — deploy state, absent until the first publish writes it). This unblocks runtimes authored via `bos.app.ts` without a committed `bos.config.json`: the descriptor-to-config conversion fills `development` only, and deploy legs materialize `production` on first publish.
- d57b8f4: Verification & speed (plan 040): the root `bun run test` chain now includes the framework suites (`test:framework` — everything-dev + every-plugin), so a green root run actually exercises the CLI package. `bos dev`/`bos start` no longer block service spawn on the outdated-packages check (npm registry + FastKV round trips, up to ~10s with retries) — the warning prints late via stderr instead (TTY-preserving). The two config test suites stub their network boundary (`http-client`/`fastkv`/`api-contract`) instead of doing real DNS-resolution retries (~15s saved per run, environment-independent).
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [95261fe]
- Updated dependencies [c520871]
- Updated dependencies [4d8efd1]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [9191ab3]
- Updated dependencies [d57b8f4]
- Updated dependencies [f151e1b]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [9191ab3]
- Updated dependencies [d57b8f4]
- Updated dependencies [c520871]
- Updated dependencies [9191ab3]
- Updated dependencies [4d8efd1]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [f151e1b]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [f9d2dce]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [784fcad]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [d57b8f4]
- Updated dependencies [f5f1a5f]
- Updated dependencies [f5f1a5f]
- Updated dependencies [d57b8f4]
- Updated dependencies [c23dfb6]
- Updated dependencies [ed70808]
- Updated dependencies [8a06f6b]
- Updated dependencies [f9d2dce]
- Updated dependencies [f9d2dce]
- Updated dependencies [9191ab3]
- Updated dependencies [d57b8f4]
  - every-plugin@3.0.0-rc.0
  - better-near-auth@2.0.0-rc.0

## 1.53.2

### Patch Changes

- ad6c462: Fix stale auth type name in type generation by replacing the hard-coded re-export list in `auth-types.gen.ts` with `export type *`. New types added to the auth plugin's `auth-export.ts` now flow through automatically without generator changes, preventing the class of `TS2724` errors caused by stale type names.
- ad6c462: Fix `Deploy` and `Staging` workflows failing with `! [rejected] main -> main (fetch first)` when remote `main` (or `staging`) advances during the long deploy window. The final push step now `fetch` + `rebase` against the remote ref before pushing, retries up to 5 times with exponential backoff, and exits cleanly when there's nothing to push after rebase. This eliminates races with the `Release` workflow's auto-merged `chore: version packages` PR, manual `workflow_dispatch` triggers, Renovate, and human commits landing during deploy.

## 1.53.1

### Patch Changes

- 380f907: Fix stale auth type name in type generation by replacing the hard-coded re-export list in `auth-types.gen.ts` with `export type *`. New types added to the auth plugin's `auth-export.ts` now flow through automatically without generator changes, preventing the class of `TS2724` errors caused by stale type names.

## 1.53.0

### Minor Changes

- ada1cd2: Add a `connectSrc` field to plugin config so plugins can whitelist external WebSocket/HTTPS origins in the host CSP.

  - Plugins can declare `connectSrc: ["wss://relay.damus.io"]` in `bos.config.json`; the host merges these into the CSP `connect-src` directive in both dev and prod
  - `connectSrc` arrays are unioned across `extends` chains (like `secrets`)
  - The field flows through `RuntimePluginConfig`, DAG nodes, and tenant plugin overrides
  - Removes the need for dev-only proxy workarounds (e.g. `relay-proxy.mjs`) to reach third-party relays in production

- ada1cd2: Add tenant lifecycle status to the runtime and gate resolution on it.

  - Add an optional `status` field (`active` | `suspended` | `pending_deletion`) to `BosConfigInput` so it survives config parsing
  - Host `resolveRequestRuntime()` now reads the tenant's published config status and rejects suspended tenants (503) and pending-deletion tenants (410) before serving
  - Tenant suspend/reactivate/delete republish the tenant config with the matching status so the host picks it up without an API round-trip

### Patch Changes

- 25f6d08: `bos dev` now generates `.env.example` and `docker-compose.yml` via the full runtime secret set (`writeGeneratedInfra`) instead of only auto-generated database/redis URLs and `CORS_ORIGIN`. This fixes regenerated files silently dropping host/API/auth/plugin secrets (e.g. `BETTER_AUTH_SECRET`, `CSP_STRICT`, GitHub/Google client secrets) that remain declared in `bos.config.json`.
- ada1cd2: Generate optional `PluginsClient` properties for unresolved `api.dependsOn` plugins.

  When `api.dependsOn` references a plugin that isn't registered in the configuration,
  the generated `PluginsClient` type now includes an optional property with a generic
  `ClientFactory<AnyContractRouter>` signature, instead of silently dropping the
  dependency. This allows the API entry point to use optional chaining
  (`plugins.pluginKey?.()`) without type errors.

  Previously, an unresolved dependency caused `PluginsClient` to be typed as
  `Record<string, never>`, which combined with `noUncheckedIndexedAccess: true` in
  the API's tsconfig produced TS18048/TS2722 errors on any direct access to the
  dependency.

## 1.52.0

### Minor Changes

- e574161: Improve `bos sync` and `bos upgrade` with conflict detection, script cleanup, `--json` flag, and upgrade ordering fix

  - **Conflict detection**: Snapshot-based 3-way hash comparison (local vs source vs snapshot) in sync. Files modified by both user and template are backed up to `.bos/sync-backup/` and overwritten with the template version. User-only changes are respected (left alone). Output includes a "For AI agents" block with version delta, conflict count, backup path, upstream PR link, and intent skills reference.
  - **`--json` flag**: `bos sync --json` and `bos upgrade --json` output machine-parseable JSON for CI integration.
  - **Upgrade ordering fix**: Install new packages BEFORE running migrations by re-executing `bos upgrade --migrations-only --json` from the newly installed package, ensuring migration code runs with the latest version.
  - **Script exclusion**: Parent-only scripts (those not in `buildChildRootScripts`) are automatically cleaned from child project `package.json` during `personalizeConfig` and `migrateChildRootPackageJson`. Self-maintaining via `getParentOnlyScriptKeys()`.
  - **Child root scripts cleaned up**: `node_modules/.bin/bos` replaced with `bos` shorthand. `test` script uses `--if-present` per workspace for flexible test execution when workspaces may or may not have tests.
  - **Dead code removed**: Removed `--force` messaging, stale "Review changes" blocks from sync/upgrade output.
  - **Root app support**: `bos upgrade` now skips sync and parent plugin discovery when there is no `extends` field, instead of silently swallowing a sync error. Framework updates and migrations still run normally in root apps.
  - **No double banner**: Child processes (`bos types gen`, re-exec upgrade) now set `BOS_NO_BANNER=1` to suppress the banner, preventing duplicate output and fixing a latent JSON corruption bug in the re-exec path. The banner is gated on `process.env.BOS_NO_BANNER` being unset.
  - **Safer cleanups**: Removed `.github/renovate.json` from obsolete files list (should be preserved). Changed "Removed" label to "Migrated" in CLI output since the list includes both rewritten and actually-deleted files.
  - **Bug fixes**: Fixed `changelogUrl` always being `undefined` in non-dry-run upgrade results. Fixed `runTypesGen` being called twice. Fixed `skipped` array never being populated in sync results. Removed unused `sharedSync` variable and `existsSync` import.

- 7c71c87: Move to dependency-graph-based plugin composition with manifest stacking and per-plugin type generation

  - **Dependency DAG**: New `dag.ts` module with `normalizeToNodes()`, `topologicalSort()`, `buildDependencyDAG()`, `mergeManifestNodes()`, `getDependenciesForNode()`, and `getSingletonKey()`. API implicitly depends on all non-ui siblings unless `dependsOn` is explicit.
  - **Manifest stacking (one level deep)**: `buildRuntimeConfig` now fetches the API plugin manifest when remote, discovers sub-plugins with secrets/variables, and merges them into the runtime config. Config-declared plugins override manifest-discovered ones.
  - **Per-plugin type generation**: `writeGeneratedFiles()` now generates per-plugin `plugins-client.gen.ts` files in `plugins/{key}/src/` when `dependsOn` is declared, and `plugins-types.gen.ts` is filtered by `apiDependsOn`.
  - **Host DAG-based loading**: `plugins.ts` loads auth, plugins, and API in DAG order with a singleton cache, using `getDependenciesForNode` to wire per-plugin client contexts. Removed `loadedPluginKeys.unshift("api")` hack.
  - **Node-based runtime config**: `RuntimeConfigSchema` gains a `nodes` field populated by `buildRuntimeConfig`, enabling the host to reason about the plugin graph directly.
  - **Async `buildRuntimeConfig`**: Now returns `Promise<RuntimeConfig>` — all callers updated.

- e574161: Improve `bos types gen` with `--remote-plugins` flag, cleaner output, and local paths

  - **`--remote-plugins` flag**: `bos types gen --remote-plugins auth,apps` forces specified plugins to fetch contract types remotely, matching `bos dev --remote-plugins` behavior. The flag is passed through from `runTypesGen` in init.ts, so `bos sync` and `bos upgrade` also benefit.
  - **Cleaner output**: Replaced misleading "Mode: local|remote" (which only reflected the API source) with a "Contract sources:" section that shows each plugin's actual source. Output is now organized as "Written:" (generated files) and "Contract sources:" (per-plugin remote/local status).
  - **Local paths shown**: Local contract sources now display their relative project path (e.g., `api local (api)`, `apps local (plugins/apps)`) instead of just "local".
  - **Removed unused `source` field**: The `source` field was removed from `TypesGenResultSchema` and the handler since it was redundant — each contract source now reports its own status individually.

## 1.51.7

### Patch Changes

- 3be7608: Add PluginIdTag to Effect context for reliable plugin slug derivation in production

  - `every-plugin`: Exports `PluginIdTag` (`Context.Tag<string>`) and provides it via `Effect.provideService` during plugin initialization
  - `api`: Replaces `getMigrationSlug(import.meta.dirname)` with `yield* PluginIdTag` so the slug resolves correctly in Module Federation remotes
  - `everything-dev`: Adds `pg` to dependencies and `neverBundle` to fix module resolution in child projects running `bos db doctor`/`repair`

## 1.51.6

### Patch Changes

- b34b4c6: Fix FastKV config URL construction: append storage key as URL path segment instead of POST body
- 7784fac: Fix Zephyr auth/output logs being silently suppressed during `bos publish --deploy`. Always forward stderr from build processes, broaden Zephyr log detection to catch all `ZEPHYR`-branded lines and `ZE` error codes, and include Zephyr context in upload failure messages.

## 1.51.5

### Patch Changes

- 6bc36f0: Overhaul CI/CD workflow architecture: switch from `workflow_run` triggers to `repository_dispatch` chain to eliminate skipped runs, sequence Deploy after Release+Docker to prevent stale Railway redeploys, gate Docker on actual npm publishes, move framework tests from Release to CI with path-based filtering, add Playwright browser caching, fix unsafe `git rebase -X theirs` in deploy/staging retries, and remove duplicate GitHub release creation from Deploy.

## 1.51.4

### Patch Changes

- 9cabc3a: Strip hash fragment from BOS URL in `parseBosUrl` to fix IntegrityMonitor lookup failure when an `extends` reference includes a JSON pointer target (e.g. `bos://auth.everything.near/auth.everything.dev#app.auth`). The fragment has no meaning in FastKV key resolution and was causing "No config found" errors during integrity checks.

## 1.51.3

### Patch Changes

- d03dd58: Inline `<script>` JSON is now escaped (`</script>`, U+2028, U+2029) to prevent XSS and script-breakage; the CSP nonce is serialized null-safe. Hydration failures now clear `__EVERYTHING_DEV_HYDRATE_PROMISE__` so a retry can succeed instead of permanently returning a rejected promise. An explicit `__EVERYTHING_DEV_SSR__` flag is injected during server render for reliable SSR detection. The `.env.example` template is expanded with all secret placeholders grouped by app section.

## 1.51.2

### Patch Changes

- 9a0220e: Harden the `bos upgrade` scoped-layer codemod to also scan `api/src/index.ts` (previously only `plugins/*/src/index.ts`) and to rewrite the `.pipe(Effect.provide(<Layer>))` form into `tools.buildService(<Tag>, <Layer>)`. This pattern bound `acquireRelease` finalizers to a temporary scope that closed at the end of `initialize`, causing resources like database pools to be released (e.g. `pool.end()`) immediately at startup instead of during graceful shutdown. Children using this form are auto-migrated on upgrade; ambiguous cases emit a warning and are left for manual migration.

## 1.51.1

### Patch Changes

- fee6577: Fixed production host binding to port 443 (derived from the HTTPS CDN URL) instead of the planned listening port (3000, or `--port` flag value). The planner already resolved the correct port, but the `start` command discarded `plan.runtimeConfig` and stored the original — whose `host.port` came from `parsePort(remoteUrl)`. Now `start` uses `plan.runtimeConfig` so each app binds to its allocated port. Also stops deriving the listening port from the remote URL in `buildRuntimeConfig` for production; uses `DEFAULT_HOST_PORT` and lets the planner override.

## 1.51.0

### Minor Changes

- acf134e: Removed the pglite URL validation guard on `API_DATABASE_URL` in production. Added `tsconfig.json` and `tsconfig.contract.json` to the plugin sync template, so plugin tsconfigs are now framework-owned and synced during `bos sync`.

## 1.50.0

### Minor Changes

- 58272ad: ## Infra planner, preflight, and unified allocation

  - `infra/types.ts` (new): `CliPorts`, `ResolvedPorts`, `RuntimeLaunchSpec`, `InfraPlan`, `InfraError`, `ServiceDescriptorPlan`, `ComposeModelPlan`, `DatabasePlan`, `RedisPlan`, `ClaimRecord`, `InfraInput` — typed contract for the entire dev/start infra planning pipeline.
  - `infra/planner.ts` (new): `planInfra(input)` — one scoped Effect that computes service ports, DB/Redis ports, service descriptors, env values, compose model, and launch spec from a single `InfraInput`. Deterministic `workspaceKey` hashing for stable per-workspace port blocks. Replaces disparate allocation in `app.ts`, `cli/infra.ts`, and `plugin.ts` with one authoritative pipeline.
  - `infra/preflight.ts` (new): `preflightLocalInfra(env, overrides?)` — TCP and real Postgres (`SELECT 1`) reachability checks for local `*_DATABASE_URL` and `*_REDIS_URL` entries. Fails fast with descriptive errors before any process starts. Uses merged effective env (plan + process.env).
  - `app.ts`: `prepareDevelopmentRuntimeConfig` now returns `Effect<PreparedDevRuntime, PortAllocationError, PortAllocator>` and `PortAllocatorLive` seeds `usedPorts` from `claimedPorts()`. Bind-based TCP probing and parallel candidate scanning added.
  - `plugin.ts`: dev handler routes through `planInfra(...)` via `Effect.runPromise(...pipe(Effect.provide(PortAllocatorLive)))`. Uses `buildServiceDescriptorMapFromPlan` for descriptor authority. Materializes generated infra from plan via `materializeInfraPlan(...)`. No more duplicated `syncGeneratedInfra` from runtime config.
  - `process-registry.ts`: `PidEntry.ports` widened from fixed `{host,api,ui,auth}` to `Record<string, number>`. `claimedPorts()` iterates `Object.values()`. Removes cast-based port smuggling.
  - `dev-session.ts`: registry registration includes `uiSsr`, plugin, and plugin-ui ports.
  - `cli/infra.ts`: pure helpers `buildDatabaseConfigs`, `buildRedisConfigs`, `buildOriginMap`, `getSecretGroups`, `renderEnvFile`, `renderDockerCompose` now exported. Added `renderEnvFileFromPlan`, `renderDockerComposeFromPlan`, and `materializeInfraPlan(...)` for plan-driven file generation.
  - `service-descriptor.ts`: added `buildServiceDescriptorMapFromPlan(plan, options?)` as the single authority path.
  - `orchestrator.ts`: `ServerInput` extended with `port` and `env`. `spawnRemoteHost` passes explicit planned port and env into `runServer(...)`, fixing the `:443`/`:5100` drift.
  - `host/src/program.ts`: `runServer(...)` applies `input.port` and `input.env` entries to `process.env` before starting the server.

  ## Remote host bind semantics (Patch A)

  - `infra/planner.ts`: host now always receives local bind `port`/`url` from `resolvedPorts.host`, even when `host.source === "remote"`. `remoteUrl` is preserved for remote host. All other services only get localhost rewrite when source is local — remote api/auth/ui/plugin URLs stay untouched.
  - This fixes the bug where remote host was binding `5000`/`5100` instead of the user's `--port` value.

  ## UI/SSR port honoring (Patch B)

  - `ui/package.json`: `dev:ssr` script no longer hardcodes `PORT=3004`.
  - `ui/rsbuild.config.ts`: server port reads `process.env.PORT` first, falling back to `3003`/`3004`. This means the planner-chosen UI/SSR ports are now honored by rsbuild.

  ## DB preflight strengthening (Patch C)

  - `infra/preflight.ts`: preflight now uses merged effective env (`plan.envGenerated` overlaid with `process.env`). Real Postgres connection (`SELECT 1`) for local `*_DATABASE_URL` targets, not just TCP. TCP-only for `*_REDIS_URL`. Differentiates "not listening" from "reachable but pg rejects".

  ## Descriptor authority cleanup (Patch D)

  - `service-descriptor.ts`: `buildServiceDescriptorMapFromPlan(plan, options?)` added. `plugin.ts` now uses it instead of raw `buildServiceDescriptorMap(plan.runtimeConfig, ...)`. One descriptor authority path.

  ## Link: handling for version display, status, and upgrade

  - `cli/framework-version.ts`: added `resolveFrameworkPackage(...)` returning `specifier`, `installedVersion`, `isLinked`, `isWorkspaceLike`. Handles `link:` specifiers by reading actual installed version from `node_modules`.
  - `cli.ts`: banner resolves effective linked version and displays `v1.49.0 (linked)`.
  - `cli/status.ts`: status returns `isLinked` and `specifier` per package.
  - `contract.ts`: Zod schema for status extended with `isLinked` and `specifier`.
  - `cli.ts:warnIfOutdated`: skips linked packages, shows "is linked locally" note instead of bogus upgrade nag.
  - `cli/upgrade.ts`: `readCurrentPackageSpecifier` handles `link:`, `packageObjectNeedsCatalogRefs` exempts `link:`, `setCatalogRef` preserves `link:`.
  - `internal/manifest-normalizer.ts`: preserves `link:` in catalog package normalization during child manifest building.

  ## Root package manifest

  - `package.json`: added `"pg": "catalog:"` to root `dependencies` and `"@types/pg": "catalog:"` to root `devDependencies` for explicit hoisting of Postgres client dep.

  ***

  No breaking changes to published `exports` map. All new types and functions are internal to the package. `link:` handling is additive — existing `workspace:`/`file:`/`catalog:` behavior is preserved.

- f7745f4: Increase default publish key allowance from `0.25NEAR` to `1NEAR` to cover the NEP-642 10x gas purchase price increase. Enforce a minimum of `0.3NEAR` on `--allowance`.

  Rename `bos key publish` → `bos key generate` — "publish" was misleading since nothing is published.

  `bos key generate` now lists existing publish keys, generates the new key first, then prompts to remove the old ones (no more manual `near account delete-keys` step).

  Better error message when the publish key has insufficient allowance — tells the user to run `bos key generate`.

- 58272ad: Route all migration storage access through `getMigrationStorage` and retire `SHARED_MIGRATION_STORAGE`.

  Each DB-enabled workspace (api, each plugin) has its own database via `*_DATABASE_URL`. This change standardizes the migration journal name within each database — it is not cross-plugin sharing. Phase 1 uses the drizzle-kit default journal name (`drizzle.__drizzle_migrations`) within each workspace's DB; phase 2 will slug-namespace the journal name (`__drizzle_migrations_<slug>`) within each DB.

  - `packages/everything-dev/src/db.ts` — `getMigrationStorage(slug?, options?)` is now the single entry point for migration journal coordinates. A `PER_PLUGIN_ISOLATION` boolean gates default-vs-per-plugin journal table naming; phase 1 keeps the default `drizzle.__drizzle_migrations` table, phase 2 flips to `__drizzle_migrations_<slug>` with no caller changes. An `{ isolated?: boolean }` option overrides the default for testing and legacy-migration imports. `SHARED_MIGRATION_STORAGE` is removed; default coords inlined behind the gate as `DEFAULT_MIGRATION_JOURNAL`. The `slug` argument is normalized inside the function (idempotent for already-normalized slugs), so callers can pass raw plugin keys like `@everything-dev/foo-plugin` directly. The returned `slug` is always the caller's plugin slug (not `__drizzle_migrations`), so error messages and reports identify the actual plugin. `getLegacyCandidates()` and `migrateSql()` are removed as dead code — the preflight table-existence check in `migrate()` is the better way to handle legacy journal locations (`public.drizzle_migrations`) and missing journals: it auto-records migrations as applied when their target tables already exist, idempotently, at runtime.
  - `api/src/db/layer.ts` — resolves storage via `getMigrationStorage(getMigrationSlug(import.meta.dirname))`. Drift errors now reference the real plugin slug (e.g. `bos db doctor api`) instead of `__drizzle_migrations`, and the drift-safe-repair message no longer says "isolated" (phase 1 uses the default journal).
  - `api/drizzle.config.ts` — derives `slug` via `getMigrationSlug(import.meta.dirname)` instead of the hardcoded `"api"`, then uses `getMigrationStorage(slug)` for the `migrations` block. The derived value still matches `"api"` in this repo, but synced child plugins now pick up their own package name automatically. **Behavior change for synced child projects**: the `slug` is no longer literal — child projects with a non-`api` package name will see their derived slug in the database secret name and pglite fallback path.
  - `api/src/db/migrate.ts` — `migrate()` and `detectDrift()` accept a `storage` parameter (renamed from `_storage`) and default to `getMigrationStorage()` when none is passed. JSDoc on both directs plugin authors to pass an explicit `getMigrationStorage(getMigrationSlug(import.meta.dirname))` for reliable slug derivation under rspack/Module Federation bundling. `ensureMigrationTable()` now parameterizes the schema name via `storage.schema` instead of hardcoding `"drizzle"`.
  - `packages/everything-dev/src/cli/db-doctor.ts` — derives journal coordinates from `getMigrationStorage(pluginMigrationSlug(info.key))`; the report's `slug` field now shows the actual plugin.
  - `packages/everything-dev/src/cli/db-repair.ts` — reuses the diagnosis's `journalSchema`/`journalTable` (single source of truth) instead of re-importing the shared constant. `recreate` mode refusal message clarified to mention "per-plugin database schemas" (a future phase concern distinct from per-plugin journals).
  - `packages/everything-dev/src/cli/db-studio.ts` — `runStudioRemote` now generates its Drizzle Studio config with `getMigrationStorage(pluginMigrationSlug(info.key))` instead of hardcoding the per-plugin `__drizzle_migrations_<slug>` form. Previously Studio introspected a journal table that didn't exist in phase 1. Mid-file `import { pluginMigrationSlug }` hoisted to the top import block.
  - `packages/everything-dev/src/cli/sync.ts` — removes stale `migration-storage` alternative from the framework-owned sync regex; the file was removed in a prior change.
  - `packages/everything-dev/skills/plugin-development/SKILL.md` — the `migrate()` snippet now shows passing an explicit `storage` resolved from `import.meta.dirname`, with a note that the no-arg fallback relies on `npm_package_name` and is unreliable under bundlers.
  - `packages/everything-dev/tests/unit/db.test.ts` — covers the phase-1 default form, default slug resolution, raw-key normalization, and a new `getMigrationStorage (isolated)` suite that exercises `{ isolated: true }` and `{ isolated: false }` to lock in the phase-2 flip. Removes the `getLegacyCandidates` test (function removed).
  - `package.json`, `api/package.json`, `packages/everything-dev/package.json` — add `engines.node: ">=20.11"` to enforce the `import.meta.dirname` floor (already used in 19 sites across the repo).

  Legacy migration upgrade path: child repos that previously ran `drizzle-kit migrate` against `public.drizzle_migrations` (or have no journal at all) are handled automatically at runtime. `migrate()` creates `drizzle.__drizzle_migrations` if missing, then for each migration checks whether its target tables already exist in the `public` schema — if they do, it records the migration as applied in the new journal without replaying DDL. This is idempotent and handles both legacy journal locations and missing journals without hash import.

  Phase 2 (per-plugin journal isolation) becomes a one-line flip of `PER_PLUGIN_ISOLATION` in `packages/everything-dev/src/db.ts` plus a package republish — no caller changes required. The `{ isolated: true }` option is already exercised by tests, so the flip is verified-by-proxy.

- 58272ad: Introduce `PortAllocator` Effect service, bind-based port probing, parallel candidate scanning, and async registry pruning.

  ## PortAllocator service + tagged errors (A+B)

  - `app.ts`: `PortAllocator` `Context.Tag` with `pickAvailable(preferred, budget?)` returning `Effect<number, PortAllocationError>`. `PortAllocationError` is a `Data.TaggedError` with `preferred`, `budget?`, and `cause?` fields, replacing the bare `RangeError` throws from the prior implementation.
  - `prepareDevelopmentRuntimeConfig` is now an `Effect.gen` that yields `PortAllocator` for each port pick. Returns `PreparedDevRuntime` = `{ runtimeConfig, devPorts }` — the caller no longer re-derives `devPorts` from the runtime config (eliminates duplicated `hasLocalPlugin`/`firstLocalPluginPort` logic in `plugin.ts`).
  - `PortAllocatorLive` layer co-located in `app.ts`, seeds `usedPorts` from `claimedPorts()` (flattened from the global PID registry) so concurrent `bos dev` sessions skip ports already claimed by live sessions. Fixes the multi-instance port collision observed with `overmind`.
  - `plugin.ts` dev handler wraps the call in `Effect.runPromise(...pipe(Effect.provide(PortAllocatorLive)))` and uses the returned `devPorts` directly in `savePortState`.
  - `process-registry.ts`: replaces `claimPorts()` (array of port-maps) with `claimedPorts(): Set<number>` (flattened set for direct `usedPorts` seeding).
  - Tests: `app.test.ts` rewritten with a hermetic `PortAllocatorTest` layer — no real TCP probing. Covers Bug C (remote host preserved), Bug A (remote services → undefined devPorts), budget clamping/success, `claimPorts` seeding, and `PortAllocationError` on budget exhaustion (verified via `Effect.runPromiseExit` + `Cause.pretty`).

  ## Bind-based port probing (smell #2)

  - Replaced connect-based `probeTcpOpen` (which only detected "is something already listening") with bind-based `probePortBindable` using `net.createServer().listen(port, "127.0.0.1")`. This catches `EADDRINUSE` for bound-but-not-listening sockets and `EACCES` for privileged ports — cases connect-based probing missed. The server is closed in the `listening` callback before the Effect resolves, narrowing the TOCTOU window between probe and child bind.

  ## Parallel candidate probing (smell #4)

  - `pickAvailablePort` now probes `PARALLEL_PROBE_WINDOW` (8) candidate ports in parallel via `Effect.forEach` with `concurrency: "unbounded"`, taking the first free one. Eliminates the sequential 250ms-per-busy-port walk that could add 1+ seconds to startup on busy hosts.

  ## Async pruneDead (smell #8)

  - `process-registry.ts`: added `pruneDeadEffect(entries): Effect<PidEntry[]>` that uses `fs.promises.access` (async) instead of `existsSync` (sync) for `configDir` checks, with `Effect.forEach` concurrency unbounded. Sync `pruneDead` retained for low-frequency callers (`registerStandalone`, `unregisterPid`, `claimedPorts`).
  - `plugin.ts`: `ps` and `kill` handlers now use `pruneDeadEffect` via `Effect.runPromise`, avoiding blocking the main thread on sync filesystem syscalls when the registry grows.
  - Test: `process-registry.test.ts` verifies `pruneDeadEffect` filters pid<=1, dead pids, and missing configDirs concurrently.

  ## Constants hoisted (smell #5)

  - `PROBE_TIMEOUT_MS`, `MAX_PORT_SCAN_STEPS`, `PARALLEL_PROBE_WINDOW` are named module-level constants instead of inline magic numbers.

  No breaking changes to the published `exports` map. `prepareDevelopmentRuntimeConfig` is internal (not exported via `package.json` `exports`), so the signature change from `Promise<RuntimeConfig>` to `Effect<PreparedDevRuntime, PortAllocationError, PortAllocator>` is safe.

- 58272ad: Add per-service dev port flags, persist dev port choices, derive CORS_ORIGIN from the actual host port, and add `bos ps`/`bos kill` process management.

  - `packages/everything-dev/src/contract.ts`: extend `DevOptionsSchema` with `apiPort`, `uiPort`, `authPort`, and `pluginPortStart` flags. Add `ps` (GET /ps) and `kill` (POST /kill, options `configDir`/`signal`/`all`) routes with `PsResultSchema`/`KillOptionsSchema`/`KillResultSchema`.
  - `packages/everything-dev/src/app.ts`: `prepareDevelopmentRuntimeConfig` now accepts `apiPort`/`uiPort`/`authPort`/`pluginPortStart`/`portBudget` options, threading each as the preferred value into `pickAvailablePort`. `portBudget` (`{min,max}`) rejects out-of-budget candidates with a `RangeError`, hardening the surface for a future `bos dev --workspaces` orchestrator.
  - `packages/everything-dev/src/plugin.ts`: the dev handler reads persisted dev ports from `.bos/infra-state.json`, prefers explicit input flags, falls back to persisted values, and finally to the bos-config host dev URL. After resolving ports it persists `runtimeConfig.{host,api,ui,auth}.port` plus the first local plugin port under a new `devPorts` key, so subsequent dev sessions pick the same ports without re-probing.
  - `packages/everything-dev/src/cli/infra.ts`: extend `PortState` with `devPorts?: { host?, api?, ui?, auth?, pluginPortStart? }`. `loadPortState`/`savePortState` are now exported for use by `plugin.ts`. `.env.example`'s `CORS_ORIGIN` now derives from `runtimeConfig.host.port` (falling back to `extractPortFromUrl(runtimeConfig.host.url)` then 3000) when `runtimeConfig.env === "development"`. Production/staging no longer override `CORS_ORIGIN` here — domain defaulting still happens in the start handler.
  - `packages/everything-dev/src/process-registry.ts` (new): global PID registry at `~/.cache/everything-dev/pids.json`, keyed by `pid`. Entry shape: `{ pid, configDir, parentPid?, role, ports, budget?, startedAt, description }`. Exports `readRegistry`/`writeRegistry`/`pruneDead`/`isPidAlive`/`registerStandalone`/`registerEntry`/`unregisterPid`/`removeRegistryFile`/`claimPorts`. Atomic write (tmp + rename); reads prune ESRCH PIDs. The entry shape is forward-compatible with a future `bos dev --workspaces` orchestrator (`parentPid`/`role`/`budget` are unused but reserved; only `role:"standalone"` is written today).
  - `packages/everything-dev/src/dev-session.ts`: `runDevSession` registers a standalone PID entry on startup unless `BOS_WORKSPACE_CHILD=1` is set, and unregisters in the scope finalizer. `DevRuntimeConfig` is now read at session start so host/api/ui/auth ports land in the registry.
  - `packages/everything-dev/src/cli.ts`: add print branches for `bos ps` (table with pid, role, age, dir, ports, budget, description) and `bos kill` (killed/skipped counts, plus guidance when no targets match).
  - `packages/everything-dev/src/contract.meta.ts`: register `ps` and `kill` command paths and field metadata so `--help` and `parseCommandInput` pick them up automatically.
  - Tests: `tests/unit/infra.test.ts` covers CORS_ORIGIN derivation from `host.port`, URL fallback, production no-override, and dev-ports persistence/legacy-file tolerance. `tests/unit/parse.test.ts` covers `--api-port`/`--ui-port`/`--auth-port`/`--plugin-port-start`/`--port` parsing on `dev`, plus `--config-dir`/`--signal`/`--all` on `kill`. `tests/unit/process-registry.test.ts` covers atomic write, de-dup, pruneDead, unregisterPid, corruption tolerance.

  Breaking changes: none. All new options are optional with sensible defaults; existing callers of `prepareDevelopmentRuntimeConfig` continue to work unchanged.

- 58272ad: Fix metadata files being blocked by narrowed static asset regex; standardize public file structure; renderClientShell delegates head data to UI's getRouteHead.

  - `host/src/program.ts`: Added `md` and `webmanifest` to `staticAssetPattern` (fixes regression from DDoS narrowing that blocked `.md` and `.webmanifest` from being proxied as static assets). DRY'd inline regex copy to use the named constant.
  - `host/src/program.ts`: Refactored `renderClientShell` to accept `HeadData` from the MF-loaded UI router module via `getRouteHead`. Host no longer hardcodes metadata (favicon, manifest, OG tags) — the UI's `__root.tsx` `head()` is the single source of truth. Minimal fallback shell (charset, viewport, title, boot scripts) when module is unavailable.
  - `packages/everything-dev/src/ui/router.ts`: Added `serializeHeadData` helper to convert structured `HeadData` (meta/links/scripts) to HTML strings for the raw shell.
  - `ui/public/`: Standardized on 15-file public structure. Renamed icon.svg→near.svg, icon_rev.svg→near_rev.svg, android-chrome-192x192.png→web-app-manifest-192x192.png, android-chrome-512x512.png→web-app-manifest-512x512.png. Generated favicon-96x96.png, logo.png. Removed legacy files (favicon-16x16.png, favicon-32x32.png, logo192.png, logo512.png, logo_rev.svg, logo.svg, manifest.json). Replaced manifest.json with site.webmanifest as single PWA manifest.
  - `ui/src/routes/__root.tsx`: Updated icon and manifest references to match new filenames.
  - `ui/public/site.webmanifest`: Merged richer icon set and fields from old manifest.json.

### Patch Changes

- 58272ad: Fix three bugs in the dev port and process-registry feature surfaced by real-world testing with `overmind` running two `bos dev` sessions in a multi-workspace project.

  - **Bug A — remote services wrote port 443/80 into `.bos/infra-state.json`.** `savePortState` in `plugin.ts` now gates each port slot on `runtimeConfig.<service>.source === "local"`, writing `undefined` for remote services. The `pluginPortStart` slot is gated on whether any local plugin exists. Test: `infra.test.ts` round-trips `undefined` devPorts slots for remote `api`/`auth`/`pluginPortStart`.
  - **Bug B — stale PID registry entries from prior test/dev runs survived `bos ps`.** `pruneDead` in `process-registry.ts` now filters entries with `pid <= 1` (init/kernel guards) and entries whose `configDir` no longer exists (`existsSync` check). A `BO_PID_REGISTRY_PATH` env var override is honored by `getRegistryPath`, letting tests isolate the registry without mutating `HOME`. Tests: `process-registry.test.ts` covers the pid≤1 guard, missing-configDir guard, env-var override, and stale fixture cleanup. The test harness now uses `BO_PID_REGISTRY_PATH` instead of `process.env.HOME` mutation, and existing fixture tests use real temp configDirs so they survive the new `existsSync` guard.
  - **Bug C — `prepareDevelopmentRuntimeConfig` clobbered remote `host.url`/`host.port` with `http://localhost:<picked>`.** The function now checks `runtimeConfig.host.source === "local"` before rewriting the host's url/port/entry. The picked host port is still reserved in `usedPorts` for budget accounting. Tests: `app.test.ts` (new) verifies remote host url/port are preserved, remote api service is left unassigned, and that local services still receive picked localhost ports. Also covers `portBudget` clamping and within-budget success.

  No breaking changes. All 172 unit tests pass; `bun run --cwd packages/everything-dev typecheck` is clean. Pre-existing lint findings in `ui/router.ts` and `host/src/program.ts` are unrelated (confirmed via `git stash`).

- 58272ad: Fix db.ts type error and conditionally copy plugin-owned UI routes during bos init.

  - `packages/everything-dev/src/db.ts`: fix TS2345 on `tables.add(tableName)` where `tableName` was `string | undefined` from `String.matchAll()`. Collapsed redundant `if (schemaName)/else if (tableName)` branches into a single `if (tableName)` guard.
  - `packages/everything-dev/src/cli/init.ts`: add `buildPluginRouteExclusions(parentConfig, selectedPlugins)` which returns UI route globs claimed by non-selected plugins. `copyFilteredFiles` and `writeInitSnapshot` now accept an optional `ignore` parameter merged into the glob ignore list.
  - `packages/everything-dev/src/plugin.ts`: the init command now computes route exclusions from the parent config and excludes plugin-owned routes (e.g. `ui/src/routes/_layout/apps/**`) when the corresponding plugin is not selected. This prevents scaffolded routes from referencing unconfigured plugin API namespaces (e.g. `apiClient.apps` without the `apps` plugin).
  - `bos.config.json`: remove `ui/src/routes/_layout/index.tsx` from `plugins.apps.routes` — the home route is a core route, not apps-specific.

- 58272ad: Security and correctness fixes from codebase audit:

  - **Require `API_DATABASE_URL` in production** — Removed the `:memory:` PGlite default from the API plugin schema. Uses a Zod `refine()` that rejects `pglite:` URLs when `NODE_ENV=production`, preventing silent data loss on restart. Updated `drizzle.config.ts` fallback to throw in production.
  - **Add warnings to empty catch blocks** — Added `console.warn` to 5 empty `catch {}` blocks across `config.ts` (\_resolved.json parse, package.json name resolution), `orchestrator.ts` (manifest fetch failure), and `cli/upgrade.ts` (plugin config parse and file deletion), turning silent fallbacks into actionable diagnostics.
  - **Add CSRF protection middleware** — Added `createCsrfMiddleware` to the host server that validates `Origin`/`Referer` headers against the allowed origins list for state-changing methods (POST/PUT/DELETE/PATCH), preventing cross-origin request forgery on cookie-authenticated endpoints.

## 1.49.0

### Minor Changes

- a825b17: Fix plugin DB config generation and migration slug resolution.

  - `packages/everything-dev/src/db.ts` now resolves workspace slugs from the local package directory and returns the correct table name for schema-qualified `CREATE TABLE` statements.
  - `api/drizzle.config.ts` and synced plugin copies now derive the database secret and fallback pglite URL from the local workspace slug.
  - `api/src/db/layer.ts` and `api/src/db/migrate.ts` now use workspace-local migration journals instead of falling back to the root package name.
  - `packages/everything-dev/tests/unit/db.test.ts` covers directory-based slug resolution and the corrected table extraction behavior.

## 1.48.0

### Minor Changes

- d3d5be1: Extract DB convention helpers into shared `everything-dev/db` package export.

  - `packages/everything-dev/src/db.ts` — new subpath export containing pure DB convention helpers:

    - `MigrationStorage` type, `getMigrationSlug()`, `getMigrationStorage()`
    - `getLegacyCandidates()`, `migrateSql()`, `extractExpectedTables()`
    - `pluginMigrationSlug()` for CLI plugin key normalization
    - `getDatabaseUrlSecretName()` for deterministic `*_DATABASE_URL` naming per workspace slug

  - `packages/everything-dev/package.json` — adds `./db` subpath export.

  - `api/src/db/migration-storage.ts` — removed; `api/drizzle.config.ts`, `api/src/db/migrate.ts`, `api/src/db/layer.ts` now import directly from `everything-dev/db`.

  - `api/tests/unit/migration-storage.test.ts` — removed (redundant with package-level tests).

  - `packages/everything-dev/tsdown.config.ts` — added `src/db.ts` entry point.

  - `packages/everything-dev/src/cli/db-studio.ts` — replaces inline `migrationSlug` with `pluginMigrationSlug` from the shared helper.

  - `packages/everything-dev/src/cli/db-doctor.ts` — replaces inline `extractTables` with `extractExpectedTables` from the shared helper.

  - `packages/everything-dev/src/cli/sync.ts` — adds `api/drizzle.config.ts` to framework-owned sync files; syncs it into DB-enabled plugin workspaces; adds plugin `drizzle.config.ts` to owned-file detection.

  - `packages/everything-dev/tests/unit/db.test.ts` — 8 tests covering slug derivation, table naming, table extraction, secret naming, and plugin key normalization.

  This reduces sync churn by centralizing the fragile name-convention logic in the published package instead of scattering it across synced local files.

- d3d5be1: Implement isolated migration journals per plugin workspace and add database diagnostics tools.

  - `api/src/db/migration-storage.ts` — new shared helper that derives a stable slug from the workspace `package.json` name and provides isolated journal table naming (`drizzle.__drizzle_migrations_<slug>`).

  - `api/src/db/migrate.ts` — runtime migrator now accepts an optional `MigrationStorage` config. When provided, uses the isolated journal table. A preflight table-existence check auto-records migrations as applied when their target tables already exist in the `public` schema, handling legacy journal locations (`public.drizzle_migrations`) and missing journals without hash import. Exports `detectDrift()` that checks whether expected tables from migration SQL exist in the `public` schema and classifies the result.

  - `api/src/db/layer.ts` — resolves migration storage on startup, logs the journal table in use, and fails with a clear drift error when the journal says "applied" but tables are missing.

  - `api/drizzle.config.ts` — adds `migrations.schema` and `migrations.table` to keep Drizzle CLI aligned with the runtime journal table.

  - `packages/everything-dev/src/cli/db-doctor.ts` — new CLI command (`bos db doctor <plugin>`) that inspects a plugin's isolated migration journal, local migration files, and expected tables, then reports health diagnosis.

  - `packages/everything-dev/src/cli/db-repair.ts` — new CLI command (`bos db repair <plugin>`) that resets the isolated journal table and reapplies migrations via `drizzle-kit migrate`. Refuses automatic repair for partial drift or unhealthy states.

  - `packages/everything-dev/src/contract.ts`, `contract.meta.ts`, `plugin.ts`, `cli.ts` — wiring for the two new commands.

  - `packages/everything-dev/src/cli/db-studio.ts` — generated remote drizzle configs now include the matching `migrations` block.

  - `packages/everything-dev/src/cli/sync.ts` — adds `api/src/db/migration-storage.ts` to framework-owned sync files. Plugins with `src/db/` directories automatically receive the new helper.

  - `packages/everything-dev/src/cli/init.ts` — child projects get `db:doctor` and `db:repair` root scripts.

  - `api/tests/unit/migration-storage.test.ts` — covers slug derivation, table naming, legacy candidates, and expected table extraction from SQL.

  Migration drift detection: when `api/src/db/layer.ts` detects the journal has applied hashes but expected tables are missing, startup fails with a specific error pointing to `bos db doctor` and `bos db repair`.

### Patch Changes

- ea699cd: Improve database error visibility and migration diagnostics:

  - `api/src/lib/context.ts` — `flattenError` helper walks nested Error.cause chains so Drizzle/pg errors include the real underlying reason instead of just the SQL wrapper message. Mirrored to `plugins/_template/src/lib/context.ts` and `plugins/apps/src/lib/context.ts`.

  - `api/src/db/migrate.ts` — `loadMigrations()` now logs migration source (virtual/disk) and count; `migrate()` returns the number of applied migrations.

  - `api/src/db/layer.ts` — logs precise migration status (applied/total/source) and warns when zero migrations are found.

  - `api/src/db/index.ts` — adds pool-level error listener for surfacing unexpected pg errors; makes `close()` idempotent.

  - `host/src/program.ts` — actually emits the `formatORPCError` output instead of discarding it.

  - `api/tests/unit/context.test.ts` and `api/tests/unit/db.test.ts` — cover cause-chain flattening and database error unwrapping.

## 1.47.3

### Patch Changes

- ef9a319: Sync `api/src/global.d.ts` (virtual drizzle migrations type declaration) from template to child projects with API, and into each plugin's `src/global.d.ts`.

## 1.47.2

### Patch Changes

- 51ee485: Fix non-fast-forward push failure in Deploy and Staging workflows. The `Commit and push bos.config.json updates` step used a naive `git push` that failed when `main` moved forward during the ~80s deploy run. Ported the retry-with-rebase pattern from the template workflows: up to 3 attempts of `git pull --rebase` + `git push` with 3s sleep between attempts.

## 1.47.1

### Patch Changes

- ff101b0: Gate strict `bun audit` failure behind `AUDIT_STRICT` GitHub secret instead of a `workflow_dispatch` input. The audit step now fails CI on critical/high vulnerabilities when `AUDIT_STRICT=true` is set in repo secrets (works on all run types: push, PR, manual dispatch). Without the secret, it warns only — preserving the previous default behavior. Also fix a latent `set -e` bug: GitHub Actions' default shell aborts on non-zero exit codes, so `bun audit` returning 1 (vulnerabilities found) killed the script before the `AUDIT_STRICT` gate could run. Changed to `set +e -o pipefail` so the script captures the exit code and branches explicitly. Updated AGENTS.md, LLM.txt, and SECURITY.md to reflect Renovate (not Dependabot/dependency-review-action) as the active dependency vulnerability scanner, and removed stale references to `.npmrc` and axios `package.json` overrides that no longer exist.
- 17291c3: Upgrade Bun from 1.2.20 to 1.3.14 across all GitHub workflows, workflow templates, the root `package.json` `packageManager` field, and the Dockerfile base image. This also resolves the `bun audit` hang (oven-sh/bun#20800) that affected 1.2.20, making the CI audit timeout workaround no longer strictly necessary. Also fix Docker workflow cache exhaustion (`failed to reserve cache`) by switching from GitHub Actions cache (`type=gha`) to registry cache (`type=registry`) stored in GHCR, which has no size limit.
- 17291c3: Fix `bun audit` hang in CI template and parent workflows. Bun 1.2.20 has a known cycle-detection bug (oven-sh/bun#20800) causing `bun audit` to hang indefinitely. Wrapped the audit step with `timeout 120` and `timeout-minutes: 5` so it fails fast instead of blocking CI. Also added `timeout-minutes: 20` to the `Publish with deploy` step in deploy/staging workflows as a backstop against Zephyr interactive auth hangs when all tokens are missing.

## 1.47.0

### Minor Changes

- c8e9fa8: feat: align db migrations with drizzle-kit, combine migrator files

  - Combine load-migrations.ts + migrator.ts into migrate.ts
  - Move migration table to drizzle.\_\_drizzle_migrations (drizzle schema) to match drizzle-kit
  - Auto-migrate legacy drizzle_migrations table to new location on startup (with dedupe guard)
  - Use migration.when for created_at (aligns with drizzle's folderMillis)
  - Add DatabaseError tagged error for typed error handling
  - Fix PGlite driver to use direct PGlite instance instead of (db as any).$client
  - Fix SSL verification (rejectUnauthorized defaults to true, opt-out via env)
  - Add pool limits (max, connectionTimeoutMillis, idleTimeoutMillis)
  - Use Effect.tryPromise + Effect.logInfo instead of Effect.promise + console.log
  - Per-statement error context with migrationTag and statementIndex
  - Sort migrations by idx, hash compat check (12-char + 64-char)
  - Sync db files to plugins only when src/db/ directory exists
  - Add old db files to OBSOLETE_FILES + plugin-level cleanup in upgrade

- 389a15c: feat: restore release workflow, sync api/src/db/ to plugins

  - Remove `.github/workflows/release.yml` from obsolete files in upgrade — it's a managed sync file now
  - Add `.github/workflows/release.yml` to framework-owned sync files
  - Sync `api/src/db/{index,layer,migrator,load-migrations}.ts` into each plugin's `src/db/` on sync
  - Update `isFrameworkOwnedSyncFile` to recognize plugin-level db files

## 1.46.2

### Patch Changes

- 88e02ad: Fix dead code in CLI publish/deploy error handlers (generic error check fired before specific handlers, hiding per-workspace failure details). Surface build errors as `warnings` in `WorkspaceDeployResult` when Zephyr deploys successfully with non-zero exit code. Tighten Zephyr error regex from `/ZE\d+/` to `/ZE\d{4,}/` to avoid false positives. Preserve original error context when retrying workspace builds. Reorder deploy URL check before ZE error check for more reliable detection.

## 1.46.1

### Patch Changes

- d65d5ed: Don't treat non-zero rspack exit codes as deploy failures when Zephyr deployed successfully (`[BOS_DEPLOY]` lines are present).
- 28b644b: Warn when `[BOS_DEPLOY]` lines are present but rspack exited with errors. Add `DrizzleORMMigrations` plugin and `pg`/`@electric-sql/pglite` externals to plugin rspack configs by default.
- 80b489d: Fix CI build failure caused by tsdown shebang plugin race condition in dual-format unbundle mode.

## 1.46.0

### Minor Changes

- 5a04915: Improve `bos publish --deploy` output, parallelism, and failure detection:

  - Add `--verbose` flag to `publish` and `deploy` commands for full build output
  - Default (non-verbose) mode shows clean per-workspace summary with timing
  - Parallelize non-host workspace builds (UI, API, plugins run concurrently)
  - Detect Zephyr upload failures (ZE errors) and abort publish instead of silently publishing stale URLs
  - Auto-retry once on transient Zephyr network errors
  - Pre-flight NEAR signing and CLI checks before builds to fail fast
  - Better NEAR transaction error messages with actionable hints
  - Deploy result files (`.bos/deploy-results/`) eliminate `bos.config.json` write races during parallel builds
  - `plugins/<id>/rspack.config.js` is now a framework-owned sync file (updated via `bos sync`)

  Refactor `plugin.ts` (2,572 lines) into focused modules:

  - `build.ts` (538 lines): workspace build orchestration — `buildWorkspaceTargets`, `buildOneWorkspace`, `runBuildAttempt` with Zephyr auth detection, `buildEverythingDevQuietly`, `buildEveryPluginQuietly`
  - `publish.ts` (303 lines): NEAR/FastKV publishing — `publishToFastKv`, `waitForPublishedConfig`, `formatNearError`, `extractTransactionHash`
  - `code-artifacts.ts` (40 lines): `generateCodeArtifacts` extracted to break circular dependency
  - Extract `padRight` to `utils/string.ts`
  - Consolidate `formatDuration` in `cli/timing.ts`, removing duplicate
  - Unexport `buildCommands`, `WorkspaceTarget`, `resolveWorkspaceTarget` (internal-only)

### Patch Changes

- 9497062: Fix deploy result capture by switching from env-var-based (`BOS_DEPLOY_RESULT_DIR`) to stdout-based parsing (`[BOS_DEPLOY]` lines):

  - Add `reportDeployResult` and `parseDeployLines` to integrity.ts — build configs print structured deploy info to stdout, orchestrator parses it instead of reading deploy result files
  - Remove `writeDeployResult`, `readDeployResults`, `readAllDeployResults`, `cleanDeployResultDir` (and `BOS_DEPLOY_RESULT_DIR` env var)
  - Remove `label` field from `DeployResultEntry` (unused)
  - Refactor all 5 build configs (`host`, `ui`, `api`, `apps`, `template`) to use `reportDeployResult`, deleting ~150 lines of duplicated `updateBosConfig`/`updateHostConfig` logic
  - Fix `run.ts` — when `capture: true` + `onChunk` are both used, accumulate chunks in-memory to avoid empty stdout/stderr (stream flowing mode conflict with execa)
  - Fix `extractPublishedUrl` to match Zephyr deploy pattern first for more reliable extraction
  - Strip `deployEntries` field from `deployResults` array (internal-only, not part of `WorkspaceDeployResult` schema)

## 1.45.0

### Minor Changes

- 740ecc6: Improve `bos publish --deploy` output, parallelism, and failure detection:

  - Add `--verbose` flag to `publish` and `deploy` commands for full build output
  - Default (non-verbose) mode shows clean per-workspace summary with timing
  - Parallelize non-host workspace builds (UI, API, plugins run concurrently)
  - Detect Zephyr upload failures (ZE errors) and abort publish instead of silently publishing stale URLs
  - Auto-retry once on transient Zephyr network errors
  - Pre-flight NEAR signing and CLI checks before builds to fail fast
  - Better NEAR transaction error messages with actionable hints
  - Deploy result files (`.bos/deploy-results/`) eliminate `bos.config.json` write races during parallel builds
  - `plugins/<id>/rspack.config.js` is now a framework-owned sync file (updated via `bos sync`)

## 1.44.1

### Patch Changes

- 23479fb: Dev startup performance improvements

  - Parallelize npm registry version checks in `bos status` (was sequential)
  - Run `warnIfOutdated` concurrently with dev startup instead of blocking it
  - Parallelize `buildEveryPluginQuietly` and `buildEverythingDevQuietly` builds
  - Parallelize plugin resolution in `resolveRuntimePlugins` and `resolveConfigComposableEntries`
  - Parallelize contract bridge plugin source resolution in `syncApiContractBridge`
  - Skip redundant `loadResolvedConfig` call when no install or build occurred
  - Add in-memory GET response cache to `http-client` (30s TTL) to eliminate duplicate HTTP fetches
  - Remove redundant `ensureEnvFile`/`loadProjectEnv` calls in dev and start handlers
  - Guard `loadProjectEnv` to only load `.env` once per config directory
  - Memoize `findConfigPath` directory walk results
  - Precompute sorted command catalog instead of sorting on every invocation
  - Remove 0-2s random jitter from remote probe startup
  - Add timing summaries to `bos dev` output
  - Fix FastKV config fetches to use retry logic (was falling to no-retry path on transient errors)

- 23479fb: Fix `bos init` plugin file copy when plugin key differs from directory name

  - `buildInitPatterns` now accepts a `pluginDirMap` to resolve plugin keys to actual directory names
  - During init, the plugin's `development` field from parent config is inspected to detect when the on-disk directory name differs from the plugin key (e.g. `template` key → `_template` directory)

- 23479fb: Fix permanent hang when local dev process probe deadline expires

  `spawnDevProcess` in `orchestrator.ts` probed the local HTTP readiness endpoint every 200ms with a 90s deadline. When the deadline expired, the probe fiber exited silently without calling `markError` or failing `readyDeferred` — unlike `spawnRemoteProbe`, which correctly marks the error after its deadline. If the process was running but never became ready (e.g., stuck compilation, port mismatch, unrecognized log format), `waitForReady` hung forever, permanently blocking host startup.

  - Call `markError` after the 90s probe deadline, mirroring `spawnRemoteProbe`
  - Handle `port <= 0` case — deadline fiber now runs regardless of port, preventing hang when readiness depends solely on log patterns
  - Add 120s `Effect.timeout` on `awaitReady` in `dev-session.ts` as defense in depth, with error logging so users see when a dependency fails or times out
  - Guard against empty auth URL in `config.ts` — skip auth probe when both `url` and `localPath` are empty (same guard plugins already had), preventing a 60s wasted probe on relative URLs
  - Consolidate error-marking logic into `markError` helper (was duplicated 4x)
  - Add idempotency guards to `spawnRemoteProbe`'s `markReady`/`markError` (matching `spawnDevProcess`)
  - Move probe timeout/backoff/deadline constants to module level

## 1.44.0

### Minor Changes

- c1d9cc7: Add shared Effect-based HTTP client, fix missing timeouts and silent error swallowing

  Created `http-client.ts` — a shared fetch utility using `Effect.tryPromise`, `Data.TaggedError`, `Effect.retry`, and `Schedule.exponential` for consistent timeout, retry, and error handling across all CLI network calls.

  Fixes three P0 issues (no timeout — could hang indefinitely):

  - `cli/init.ts` GitHub tarball download: no timeout → added 60s via `fetchResponse`
  - `integrity.ts` SRI hash compute/verify: no timeout → added 30s via `fetchResponse`
  - `mf.ts` Module Federation lifecycle hooks: no timeout → added 15s via inline `AbortController`

  Refactored all fetch call sites to use the shared utility via `Effect.runPromise`:

  - `fastkv.ts` — `fetchJson` and `fetchRemotePluginManifest` replaced with `fetchJsonOrNull`
  - `api-contract.ts` — `fetchWithTimeout` replaced with `fetchResponse`; error messages now include URL
  - `config.ts` — `resolveRemotePluginRuntimeName` replaced with `fetchJsonOrNull`, fixing timer leak
  - `cli/status.ts` — `fetchLatestNpmVersion` replaced with `fetchJsonOrNull`

  Error handling improvements:

  - `plugin.ts:1542` — empty `catch {}` now logs a warning on parent config fetch failure
  - `config.ts:213` — re-thrown error now uses `{ cause: error }` to preserve stack trace
  - `api-contract.ts:92,140,182` — fetch error messages now include the URL being fetched

### Patch Changes

- e2407fc: Fix docker-compose port switching with many plugins

  - `resolvePort` now uses `basePort` as a floor to prevent port regression
  - Stale port entries from removed plugins are pruned on each run
  - Database and Redis secrets are sorted by slug for deterministic assignment
  - `.bos/infra-state.json` is no longer gitignored, so port assignments persist across clones

- ffce414: Add retry with backoff to FastKV config fetches

  `fetchJson` in `fastkv.ts` had a 10s timeout but no retry logic. A single transient network failure (DNS hiccup, TLS reset, packet loss) would propagate as a fatal error, killing `bos dev` and `bos sync` entirely. This was especially impactful for users in regions with intermittent connectivity to `kv.main.fastnear.com`.

  - Retry up to 3 times on network errors and 5xx responses (1s → 2s → 4s backoff)
  - Do not retry on 4xx (legitimate "not found" returns null as before)
  - Log a warning when all attempts are exhausted

## 1.43.0

### Minor Changes

- 1368467: Remove auto-generated plugin-sidebar system in favor of manual sidebar items in `_layout.tsx`

  Deleted the entire `sidebar.ts` code generator, `SidebarItem`/`SidebarRole` types, all
  `sidebar` fields from config/resolution schemas, the `plugin-sidebar.gen.ts` generated file,
  and all sidebar migration/passthrough logic in the CLI, host runtime, and tenant runtime.
  Sidebar items are now defined inline in `ui/src/routes/_layout.tsx`.

### Patch Changes

- b04966c: Fix remote plugin probe failures from high-latency regions

  Remote plugin health checks in `bos dev` used a 400ms timeout per HTTP probe, which is insufficient for TLS handshakes from regions with high RTT to the CDN (e.g. Pakistan → US edge ~300ms RTT). This caused deterministic failures where the same plugins always failed while others always succeeded, depending on which CDN edge node they routed to.

  - Increase remote probe timeout from 400ms to 5000ms
  - Add 0-2000ms random jitter before first probe to spread concurrent TLS handshakes
  - Add exponential backoff (1s → 1.5x → cap 15s) to polling interval so failing probes ease off instead of hammering
  - Add 10s timeout to host manifest fetch to prevent indefinite hang if CDN is unreachable

## 1.42.2

### Patch Changes

- be9ca5b: fix(db-studio): load .env before resolving plugin database info

  Added `loadProjectEnv()` call in the `dbStudio` handler before
  `resolvePluginDbInfo()` to ensure `.env` is loaded into `process.env`
  before the database URL check. Previously the `.env` load happened in
  the CLI layer after the handler had already returned, causing a
  spurious "missing AUTH_DATABASE_URL" error when the variable was
  actually present in `.env`.

- bbe77d3: Update `bos init` prompt default extends ref from `bos://dev.everything.near/everything.dev` to `bos://dev.everything.near/dev.everything.dev`

## 1.42.1

### Patch Changes

- 71bf090: feat(everything-dev): mark framework-owned files with header warnings

  - Added `api/src/lib/context.ts` to `FRAMEWORK_OWNED_SYNC_FILES` so it gets
    synced by `bos sync` / `bos upgrade`
  - Added "BE CAREFUL MODIFYING THIS FILE" header comments to 12 framework-owned
    source and build config files, directing users to upstream changes at
    https://github.com/nearbuilders/everything-dev

- 9e08c18: feat(everything-dev): sync shared auth/context lib files to every plugin

  - Refactored `api/src/lib/auth.ts` to remove dead `PluginsClient`-dependent
    exports (`AuthPluginClientFactory`, `AuthPluginClient`, `AuthCapableServices`,
    `getAuthClient`), making the file fully shareable across all workspaces
  - Added per-plugin sync in `sync.ts`: `api/src/lib/auth.ts` and
    `api/src/lib/context.ts` are now synced to each local plugin's `src/lib/`
    directory during `bos sync` / `bos upgrade`
  - Added per-plugin `auth-types.gen.ts` generation in `api-contract.ts` for
    each plugin's `src/lib/` directory
  - Updated `plugins/_template` and `plugins/apps` to import auth/context
    from their local `./lib/auth` and `./lib/context`
  - Fixed merge conflict markers in `host/src/lib/auth.ts` and
    `host/src/services/auth.ts`

- e1f7ff7: fix(everything-dev): restore full AuthRequestContext type from auth plugin contract

  The generated AuthRequestContext type was overriding the full organization
  envelope (member, org metadata, isPersonal, hasOrganization) from the auth
  plugin's getContext() with a narrower { activeOrganizationId } stub. This
  caused type drift between the runtime context and the type system.

  - Remove handwritten organization/apiKey overlay from AuthRequestContext in
    api-contract.ts generator and cli/init.ts scaffold template
  - AuthRequestContext now aliases RawAuthRequestContext directly, preserving
    the full contract shape

  fix(api): add requireOrgRole middleware for organization-level role checks

  Reads context.organization.member.role from the host-injected context.
  No extra round-trips, no type casts, no caching.

  fix(api): remove dead requireUser middleware and AuthenticatedContext type

  requireUser was functionally identical to requireAuth (same condition,
  different error message) and never imported anywhere. AuthenticatedContext
  was defined but never used by any route handler.

  fix(api): correct misleading requireAuth hint

  requireAuth said "Sign in or provide an API key" but never checked for
  API keys. Now says "Sign in to continue". Only requireAuthOrApiKey
  accepts either auth method.

  feat(api): requireAuthOrApiKey now accepts optional permission checks

  requireAuthOrApiKey() — no args, same behavior as before (session or any
  API key). requireAuthOrApiKey({ resource: ["action"] }) — session passes
  through without permission checks, API key requests are scoped to the
  specified permissions. Call site updated to requireAuthOrApiKey().

  fix(host): remove redundant AuthServices interface

  interface AuthServices extends GeneratedAuthServices { auth: ... } re-declared
  auth with the same inherited type. Replaced with type AuthServices = GeneratedAuthServices.

  fix(\_template): remove requireAuth from scaffold plugin

  The template's requireAuth only checked context.userId (not context.user)
  and its userId re-set was a no-op. getById is now public.

## 1.42.0

### Minor Changes

- 047a2d1: Add `bos db:studio [plugin]` command for local and remote plugin databases. Opens Drizzle Studio for any plugin with a `_DATABASE_URL` secret. For local plugins (like `api` with `development: "local:api"`), runs drizzle-kit from the workspace. For remote plugins (like `auth` via `extends: "bos://..."`), introspects schema from the live database via `drizzle-kit pull`, then opens Studio. Default plugin is `api` for backward compatibility.

### Patch Changes

- 7cb0733: Remove `settings` and `projects` plugins, UI routes, and related component. Replace plugin IDs in tests with `example`.
- bb8410e: Fix integrity monitor false positives for extended remotes. When a composable entry (auth, plugin) uses `extends`, its integrity hash is resolved from the parent config at startup. If the parent is redeployed, the running host's monitor checked against the stale hash. Now stores `extendsRef` on RuntimeConfig entries so the monitor can re-fetch the parent config from FastKV to get the latest integrity before verifying. Also runs the first integrity check immediately instead of waiting for the first interval tick.
- 3733ef7: Rename `api/src/lib/plugins.ts` to `api/src/lib/context.ts`. Extract `ContextSchema` as a shared Zod schema with derived `Context` type, replacing the inline schema in `createPlugin`. Add old path to `OBSOLETE_FILES` in upgrade.
- 4772e1f: Simplify API to a thin orchestration layer: replaces the upvotes table with a `things` registry (`thingId`, `pluginId`, `createdAt`, `updatedAt`), adds Effect service layers (Registry, Votes), and introduces plugin dispatch via `getThingProvider()` so the API delegates to plugins by `pluginId`. Adds `createThing`, `getThing`, `deleteThing` (admin-only), `subscribeThings` endpoints with SSE filtering by `pluginId`/`type`/`action`. Adds `deleteThing` to `_template` plugin contract/service/handler. Extracts `ApiContextSchema`, `pluginContext`, `runEffect` into `lib/context.ts`. Renames service files `thing-registry`→`registry`, `thing-votes`→`votes` with matching symbol renames. Removes obsolete `lib/plugins.ts`. Adds frontend thing registry routes under `/things/` (index, create, detail with vote controls, admin delete, live SSE stream). Improves DB Layer with idempotent migrator. Updates api-and-auth and plugin-development skill docs.

## 1.41.0

### Minor Changes

- d46dbee: Pass full organization and NEAR context from host to plugins

  The host's `buildPluginContext()` now forwards the complete `organization`
  and `near` objects from the auth plugin's `getContext()`, not just the
  flat `organizationId` and `walletAddress` strings.

  **Host:**

  - Store full `contextResult.organization` and `contextResult.near` in
    Hono context variables during session middleware
  - Pass both objects through `buildPluginContext()` to all plugins

  **API plugin:**

  - Add `organization` and `near` zod schemas to the context schema so
    routes and middleware can access org metadata (including `daoAccountId`
    from `organization.organization.metadata`) and NEAR capabilities

  **Template & Settings plugins:**

  - Expand context schema to reflect the full surface of available fields:
    `user`, `organization` (with `organization`, `member`, `isPersonal`,
    `hasOrganization`), `near` (with `primaryAccountId`, `linkedAccounts`,
    `hasNearAccount`), `walletAddress`, and `apiKey`
  - Added documentation comment listing all available context fields

  **CLI (everything-dev):**

  - Fix type error in `resolveRemoteConfigChain` where `BosConfig` was
    passed as `BosConfigInput` to `mergeBosConfigWithExtends`
  - Update plugin-development SKILL.md with a comprehensive Request Context
    Reference section documenting all fields, common patterns, and the
    minimal context pattern

## 1.40.0

### Minor Changes

- f50e1f4: Add `--remote-plugins` flag to `bos dev` for per-plugin remote toggle

  ```bash
  bos dev --remote-plugins auth,registry
  ```

  Forces specified plugins to use their production URLs even when a local
  development path exists on disk. Useful when working on a subset of
  plugins locally while using deployed versions for others.

  The flag accepts a comma-separated list of plugin IDs and can be combined
  with existing flags like `--host remote` or `--ui remote`. Remote plugins
  appear in the dev view as "(remote) loaded" and are probed via their
  production mf-manifest.json endpoint rather than started as local processes.

  Adds `DEBUG=true` diagnostic traces in the dev handler and orchestrator
  to help troubleshoot plugin resolution and startup issues.

## 1.39.0

### Minor Changes

- f0f78e4: Generate docker-compose.yml and .env.example Redis services for `_REDIS_URL` secrets (e.g. `CACHE_REDIS_URL`), with `redis:7-alpine`, append-only persistence, and `redis-cli ping` healthchecks.

  Persist port assignments to `.bos/infra-state.json` so adding new database or Redis services never shifts existing ports.

  Remove alphabetical sort of additional `_DATABASE_URL` secrets — secrets now follow the order they appear in `bos.config.json`.

  Add `.env` staleness detection: warns when `DATABASE_URL`/`REDIS_URL` values in `.env` differ from the generated `.env.example`.

## 1.38.0

### Minor Changes

- add6cba: Add `--remote-plugins` flag to `bos dev` for per-plugin remote toggle

  ```bash
  bos dev --remote-plugins auth,registry
  ```

  Forces specified plugins to use their production URLs even when a local
  development path exists on disk. This is useful when you only want to
  work on a subset of plugins locally while ignoring others.

  The flag accepts a comma-separated list of plugin IDs and can be combined
  with existing flags like `--host remote` or `--ui remote`.

## 1.37.0

### Minor Changes

- f53c563: Publish raw bos.config.json to FastKV instead of the fully-resolved config

  Previously the publish flow resolved the entire extends chain and baked all
  inherited fields (like `app.host`) into the published config. This prevented
  parent host updates from flowing through to child configs at runtime, since
  the server-side `resolvePublishedRuntime` would see the child's baked-in
  value and skip the parent's current value.

  Now the raw config (what the child explicitly defines) is published with its
  extends field preserved, and the server resolves inherited fields dynamically
  at read time.

  Also adds `resolveRemoteConfigChain` which recursively resolves the extends
  chain from KV, including nested entry extends for app entries (auth, api)
  and plugins — so callers always receive a complete `BosConfig` with all
  inherited fields and nested extends resolved.

  Exports `resolveConfigComposableEntries` and refactors `getTargetedEntry` to
  handle any `app.*` target path generically.

## 1.36.0

### Minor Changes

- f6f83b6: Publish raw bos.config.json to FastKV instead of the fully-resolved config

  Previously the publish flow resolved the entire extends chain and baked all
  inherited fields (like `app.host`) into the published config. This prevented
  parent host updates from flowing through to child configs at runtime, since
  the server-side `resolvePublishedRuntime` would see the child's baked-in
  value and skip the parent's current value.

  Now the raw config (what the child explicitly defines) is published with its
  extends field preserved, and the server resolves inherited fields dynamically
  at read time.

  Also adds `resolveRemoteConfigChain` to fix the `bos start` command, which
  fetches remote configs from KV — it now recursively resolves the extends
  chain so callers always receive a complete `BosConfig` with all inherited
  fields like `app.host` properly populated.

- 7187183: Add code-style agent skill with kebab-case naming, semantic Tailwind, and file/directory naming conventions. Update style requirements in AGENTS.md and child project scaffolding to include kebab-case/lowercase component naming.

## 1.35.5

### Patch Changes

- caf22b7: Stop overwriting CONTRIBUTING.md during `bos sync`/`bos upgrade`

  Remove `CONTRIBUTING.md` from `FRAMEWORK_OWNED_SYNC_FILES` so user-customized
  contributing guides survive sync and upgrade operations. It is still scaffolded
  for new projects via `bos init`.

  Also add a `DO NOT MODIFY` warning to `ui/src/app.ts` with guidance that imports
  within the file must use relative paths (`./lib/...`), never `@/app`.

- caf22b7: Make AGENTS.md child-appropriate after `bos init`/`bos sync`/`bos upgrade`

  Child projects now receive a personalized AGENTS.md that keeps the parent's
  TanStack intent skill mappings but replaces parent-specific instructions with
  content relevant to the child project (quick start, architecture, dev workflow,
  plugin architecture, testing, troubleshooting).

  AGENTS.md is handled as a special file in the sync flow — it is no longer in
  `FRAMEWORK_OWNED_SYNC_FILES`. Instead, the sync generates the expected child
  content from the parent's current skill mappings and compares against the local
  child version, so it only updates when parent skills change.

## 1.35.4

### Patch Changes

- 4318a1d: Publish raw bos.config.json to FastKV instead of the fully-resolved config

  Previously the publish flow resolved the extends chain and baked all inherited
  fields (like `app.host`) into the published config. This prevented parent host
  updates from flowing through to child configs at runtime, since the server-side
  `resolvePublishedRuntime` would see the child's baked-in value and skip the
  parent's current value.

  Now the raw config (what the child explicitly defines) is published with its
  `extends` field preserved, and the server resolves inherited fields dynamically
  at read time.

## 1.35.3

### Patch Changes

- 4229990: Generate docker-compose.yml with origin-based container names and fixed volume names. Containers/volumes are keyed by their `extends` source account (e.g. `auth.everything.near-postgres-auth`) instead of the local project name, so repos sharing the same extends source reuse the same containers and avoid port conflicts. Generated docker-compose.yml is now gitignored.
- 4761f96: Narrow static asset extension regex to prevent false positives on non-asset routes containing dots

## 1.35.2

### Patch Changes

- 35d1272: fix: inherit parent plugins through extends when child doesn't declare plugins

  Previously, `mergeBosConfigWithExtends` always stripped parent plugins, so a child
  config that only extended a parent (without declaring its own `plugins`) would get
  no plugins at all. This broke the common pattern of extending an app for its API
  without also re-listing every parent plugin.

  Now: parent plugins are inherited when the child doesn't have a `plugins` key.
  Child with explicit `plugins: { ... }` still gets only its own (no inheritance).

## 1.35.1

### Patch Changes

- ca7ddf2: Fix: Skip init typecheck tests in CI and run tests before version bump in release workflow

  The `init.typecheck.test.ts` and `init.full.test.ts` tests run `bun install` which
  requires npm packages. When the release workflow runs after a version bump but before
  publish, the bumped versions don't exist on npm yet, causing the tests to fail.

  - Skip `init.typecheck.test.ts` and `init.full.test.ts` in CI (`process.env.CI === "true"`)
  - Move the `Test everything-dev release` step in `.github/workflows/release.yml` to run
    **before** the `changesets/action` step (version bump), so tests run on the current
    published versions rather than unpublished bumped versions.

## 1.35.0

### Minor Changes

- 4bffb87: Auth types template now uses contract-based `InferOutput` instead of hardcoded `better-auth` fallback types, and adds `apiKey` and `organization.activeOrganizationId` overlay fields to `AuthRequestContext` to reflect what the host middleware injects at runtime.
- 4bffb87: Expose `variables` on `api`, `auth`, and `plugins` in `ClientRuntimeConfig`. Previously `variables` was only available in the server-side `RuntimeConfig` and was stripped when building the client config passed to the UI. This meant external consumers calling `getAuthVariables()` would always throw because `runtimeConfig.auth.variables` was `undefined`. Now all three sections (`api`, `auth`, `plugins[id]`) include their `variables` in the client config, allowing UI code to read client-safe config like auth base URLs, SIWN recipients, passkey RP IDs, and plugin-specific settings. `secrets` remains server-only.
- 4bffb87: Rework shared dependency syncing to use resolved config surfaces (`app.api.shared`, `app.auth.shared`, and `plugins.*.shared`) and make host/plugin MF sharing stricter and more explicit. UI module federation sharing is now static, shared-dep conflicts fail loudly, and unresolved exact versions are rejected instead of skipped.

### Patch Changes

- 4bffb87: Update the UI auth client to a single options object that carries `runtimeConfig`, `headers`, and `cspNonce`, remove the deprecated `auth-utils` helper module during upgrades, and drop the direct `@hot-labs/near-connect` dependency from the UI package.

## 1.34.0

### Minor Changes

- d51b221: Expose `variables` on `api`, `auth`, and `plugins` in `ClientRuntimeConfig`. Previously `variables` was only available in the server-side `RuntimeConfig` and was stripped when building the client config passed to the UI. This meant external consumers calling `getAuthVariables()` would always throw because `runtimeConfig.auth.variables` was `undefined`. Now all three sections (`api`, `auth`, `plugins[id]`) include their `variables` in the client config, allowing UI code to read client-safe config like auth base URLs, SIWN recipients, passkey RP IDs, and plugin-specific settings. `secrets` remains server-only.
- d51b221: Rework shared dependency syncing to use resolved config surfaces (`app.api.shared`, `app.auth.shared`, and `plugins.*.shared`) and make host/plugin MF sharing stricter and more explicit. UI module federation sharing is now static, shared-dep conflicts fail loudly, and unresolved exact versions are rejected instead of skipped.

### Patch Changes

- d51b221: Update the UI auth client to a single options object that carries `runtimeConfig`, `headers`, and `cspNonce`, remove the deprecated `auth-utils` helper module during upgrades, and drop the direct `@hot-labs/near-connect` dependency from the UI package.

## 1.33.7

### Patch Changes

- b09b597: Fix NEAR CLI handling for publish and deploy flows in CI, including explicit workflow installation, clearer manual install guidance, and better publish logging.

## 1.33.6

### Patch Changes

- e2f79ca: Fix NEAR publish signing-mode handling, remove duplicate fallback warnings, and keep publish output link-safe while preserving transaction submission and confirmation behavior.

## 1.33.5

### Patch Changes

- bd25354: Fix publish/deploy to wait for FastKV confirmation, stream NEAR transaction output live, and keep the CLI process alive until publish completes.

## 1.33.4

### Patch Changes

- cd4a448: Fix publish/deploy to wait for FastKV confirmation and stream NEAR transaction output live.

## 1.33.3

### Patch Changes

- 36b6cd7: Tighten CSP nonce handling across SSR, hydration, and fallback shells, and fix the BOS viewer bootstrap path.
- 36b6cd7: Restore public plugin RPC routing for the browser API contract and keep SSR/client hydration aligned under strict CSP.

## 1.33.2

### Patch Changes

- 37f4ded: Use the UI asset origin for executable UI assets so remoteEntry and CSS load from the immutable UI deploy while public assets stay root-relative.

## 1.33.1

### Patch Changes

- 3af34db: Version asset URLs to prevent stale-cache chunk failures

  Client boot assets (`remoteEntry.js`, `style.css`, plugin UI remote entries) now include a `?v=<integrity>` query parameter matching the SSR pattern. This ensures browsers and CDNs serve the correct asset set after each deploy, eliminating `ChunkLoadError` caused by cached `remoteEntry.js` referencing async chunks that no longer exist on the upstream deployment.

  Also fixes the `_viewer` regex from invalid `/^/+/` to `/^\/+/`.

## 1.33.0

### Minor Changes

- 8ef8f56: Support nested JSON values (objects, arrays, numbers, booleans) in plugin `variables` config. Previously `bos.config.json` only accepted flat `Record<string, string>` — any nested Zod objects/arrays were silently dropped at config load time. Now variables preserve their full structure through config resolution, runtime loading, and plugin injection, matching what plugin Zod schemas already validate.

### Patch Changes

- 8ef8f56: Replace UI asset 302 redirects with reverse proxy to fix Cloudflare 403 errors

  The host now proxies all UI public assets (images, CSS, JS, fonts, favicons) through the host origin instead of 302-redirecting browsers to the Zephyr CDN. This eliminates cross-origin requests that Cloudflare blocks with 403 errors.

  **Breaking changes:**

  - `RenderOptions.assetsUrl` removed from `everything-dev/ui/types` — assets are now served from the host origin via root-relative paths
  - `RouterContext.assetsUrl` removed from `everything-dev/ui/types` — no longer needed since assets resolve through the host proxy
  - `getRemoteEntryScript()` removed from `everything-dev/ui/head` — use `getRemoteScripts()` which now returns `{ src: "/remoteEntry.js" }`
  - `RemoteScriptsOptions.assetsUrl` removed — `getRemoteScripts()` no longer needs an assets URL
  - `UnderConstruction` component: `assetsUrl` prop removed — images use rspack module imports directly
  - `ClientRuntimeConfig.assetsUrl` now set to the host origin (`requestUrl.origin`) instead of the CDN URL — existing consumers should note this value change

  **What changed:**

  - Host: `isUiPublicAssetPath()` deleted, logic inlined; `redirectUiAssetRequest()` replaced with `proxyUiAssetRequest()` using `proxyRequest()`
  - Host: `renderClientShell()` uses root-relative paths (`/favicon.ico`, `/remoteEntry.js`) instead of CDN URLs
  - Host: Plugin UI `<script>` tags use `/__mf/plugin-ui/${key}/remoteEntry.js` proxy paths
  - Host: `buildRuntimeClientConfig` sets `assetsUrl` to `requestUrl.origin`
  - UI: All `${assetsUrl}/path` references replaced with `/path` root-relative paths
  - UI: `new URL(importedAsset, assetsUrl)` pattern removed — rspack module imports used directly
  - UI: `/skill.md` fetched via root-relative path, no `assetsUrl` construction needed

## 1.32.0

### Minor Changes

- dea876c: Remove `cspNonce` from ClientRuntimeConfig, fix SSR asset URLs, dissolve style-chrome

  - **everything-dev**: Remove `cspNonce` from `ClientRuntimeConfigSchema` (was leaking server-only value to client). Add `cspNonce` to `RouterContext`. Remove from `CreateRouterOptions`.
  - **ui**: Fix SSR asset URL mismatch — server `assetPrefix` now uses `bosConfig.app.ui.production` CDN URL instead of `/`, so imported assets resolve to the same absolute URL on both SSR and client. Dissolve `style-chrome.tsx` into `_layout.tsx`. Remove all `useClientValue` calls for runtime config reads (now use `runtimeConfig` from route context directly). Move `cspNonce` from L1 prop into `RouterContext`. Remove `getCspNonce()` from auth client. Add `runtimeConfig` prop to `UnderConstruction`.
  - **host**: Stop merging `cspNonce` into `runtimeConfig` for client shell.

## 1.31.1

### Patch Changes

- d26ed95: Pass CSP nonce through SSR pipeline and redirect UI assets instead of proxying to fix Cloudflare Error 1000

  **CSP nonce passthrough (production CSP script/style blocking fix):**

  The host generated a CSP nonce per request but never forwarded it to TanStack Router's SSR renderer, causing all inline scripts and styles to be blocked by `script-src 'nonce-...' 'strict-dynamic'` in production.

  - **everything-dev/types**: Add `cspNonce?: string` to `CreateRouterOptions` and `RenderOptions` interfaces
  - **everything-dev/types**: Add `cspNonce` to `RenderOptionsWithApi` (inherited from `RenderOptions`)
  - **ui/router.server**: Forward `cspNonce` to TanStack Router as `ssr: { nonce }` in `createRouter` and `renderToStream`
  - **ui/\_\_root**: Apply `nonce` from `useRouter().options.ssr?.nonce` to the `<style>` tag for base styles
  - **host/program**: Remove `as any` cast from `renderToStream` call — `cspNonce` is now a typed property
  - **host/tests**: Add regression tests verifying nonce appears on `<script>` and `<style>` tags when `cspNonce` is provided

  **Cloudflare Error 1000 fix (static asset 403s):**

  When both the host (Railway behind Cloudflare) and UI deployment (Zephyr Cloud behind Cloudflare) are orange-clouded, server-to-server proxying triggers Cloudflare Error 1000 "DNS points to prohibited IP". Browser requests to Zephyr Cloud work fine; only the host's `fetch()` proxy was blocked.

  - **host/program**: Replace `proxyUiAssetRequest` (server-to-server `fetch` proxy) with `redirectUiAssetRequest` (HTTP 302 redirect). The browser follows the redirect directly to the Zephyr Cloud origin, bypassing the Cloudflare-to-Cloudflare proxy loop
  - **ui/style-chrome**: Prefix rspack-imported `built_on.png` and `built_on_rev.png` with `assetsUrl` from runtime config so images load directly from the UI deployment origin instead of through the host
  - **ui/skill**: Use `assetsUrl` instead of `hostUrl` to fetch `/skill.md` directly from the UI origin
  - **host/tests**: Update `ui-public-assets.test.ts` — all UI asset tests now verify 302 redirect behavior instead of proxied content

- d26ed95: Fix deploy hanging in CI by preventing NEAR CLI from reading stdin and adding early validation for missing private key. Add logging around Railway redeploy and FastKV publish steps.

  - **near-cli.ts**: Change `stdin: "inherit"` to `stdin: "pipe"` in `executeTransaction` when using `sign-with-plaintext-private-key`, preventing the NEAR process from hanging on stdin in CI environments. Fall back to `stdin: "inherit"` only for interactive keychain signing (when a TTY is available).
  - **near-cli.ts**: Add early error when no private key is provided and no TTY is available, instead of silently falling through to `sign-with-keychain` which hangs indefinitely in CI.
  - **near-cli.ts**: Change `installNearCli` from `stdio: "inherit"` to `{ stdin: "ignore", stdout: "inherit", stderr: "inherit" }` to prevent the installer script from reading stdin.
  - **near-cli.ts**: Change `runNearCommand` from `stdio: "inherit"` to `{ stdin: "pipe", stdout: "inherit", stderr: "inherit" }`.
  - **plugin.ts**: Add private key validation in `publishToFastKv` with clear error message when running in a non-TTY environment.
  - **plugin.ts**: Add logging for Railway redeploy: service name, captured output, success/error status, and a message when `RAILWAY_TOKEN` is not set.
  - **plugin.ts**: Add logging for FastKV publish: registry URL, transaction submission, and transaction hash on success.

## 1.31.0

### Minor Changes

- 82db5c4: Add `bos deploy` command, host secrets, and staging environment support

  - **New `bos deploy` command**: Publishes config to FastKV and triggers Railway redeploy in one step. Reads service name from `ci.railway.service` in `bos.config.json`. Uses `RAILWAY_TOKEN` (environment-scoped) instead of deployment IDs.

  - **New `ci` config section**: `bos.config.json` now accepts `ci.railway.service` for Railway integration. Child projects inherit this via extends.

  - **Staging environment support**: `BOS_ENV=staging` or `--env staging` enables staging mode. `staging.domain` overrides `domain`, FastKV publishes under the staging gateway key, and runtime sets `env = "staging"`.

  - **Host secrets**: Added `secrets` array to `app.host` for tenant-related environment variables (`TENANT_WHITELIST`, `ALLOW_OVERRIDE`, `ALLOW_UNTRUSTED_SSR`, `CSP_STRICT`). Validated during `bos start` and surfaced in `bos infra`.

  - **Workflow simplification**: Replaced `publish.yml` with `deploy.yml`. `release.yml` now only handles npm package releases. `staging.yml` uses `bos deploy --env staging`. All workflows use `railway redeploy` via CLI instead of raw GraphQL API calls.

  - **Removed**: `RAILWAY_PRODUCTION_SERVICE_ID` and `RAILWAY_STAGING_SERVICE_ID` variables — replaced by environment-scoped `RAILWAY_TOKEN` secrets.

### Patch Changes

- 82db5c4: Require ssrIntegrity for tenant SSR — prevent no-cache-per-request MF instance creation

  Tenant SSR now requires both `ssrUrl` and `ssrIntegrity` to be present. Previously, a whitelisted tenant with `ssrUrl` but no `ssrIntegrity` would bypass the router module cache (`shouldCacheRouterModule` returns false without `ssrIntegrity`), causing a new Module Federation instance to be created on every SSR request — the same pattern that caused the production SSR failure.

  Also fixes pre-existing typecheck errors in host test files (Effect Either narrowing, FederationError type annotation).

## 1.30.0

### Minor Changes

- 1adfdee: Support account-relative tenant resolution on shared hosts so subdomains derive from the active runtime account instead of `label.near`, and allow nested tenant labels in the resolver and tests. Expose runtime lineage in the apps registry by deriving parent, root, depth, and extendsChain from `extends`, and add registry list filters for parent and root traversal.

### Patch Changes

- 4518cdb: Fix UI-only `bos init` scaffolding so child apps keep the right workspaces, accept `--no-interactive`, and avoid generating API-only type artifacts when no local `api/` workspace exists. Clarify the public TanStack Intent skill docs for UI-only tenant children, including current scaffold caveats and cleanup guidance.
- ea4b5f2: Fix `bos types:gen` to handle remote plugins that only have a `production` URL (no `development`). Plugin contract fetch failures no longer crash the entire type generation — failed plugins are reported and skipped, and the command shows per-plugin fetched/skipped/failed status instead of only API-level status.

## 1.29.0

### Minor Changes

- b662086: Fix sidebar navigation to derive from plugin sidebar items and include projects

  - Updated `ui/src/routes/_layout.tsx` to properly consume generated `pluginSidebarItems` instead of using hardcoded navigation.
  - Fixed `packages/everything-dev/src/sidebar.ts` so the core `home` item points to `/home` (logo/dot still links to `/` for repository markdown render).
  - Added `plugins.projects.sidebar` to `bos.config.json` so the projects plugin appears in generated navigation.
  - Regenerated `ui/src/lib/plugin-sidebar.gen.ts` via `bos types gen` to include the `projects` sidebar item.
  - Fixed unbalanced JSX structure in `_layout.tsx` and removed stale/unused imports.

## 1.28.12

### Patch Changes

- 2681ec9: Make child project config handling less confusing by showing the local `bos.config.json` by default in `bos config` and reserving `--full` for the fully resolved config. Also preserve existing child auth overrides during sync and upgrade, keep child catalogs aligned with the full extends chain, generate only relevant root scripts for each workspace shape, and base sync snapshots on the actual merged file content.

## 1.28.11

### Patch Changes

- 615298a: Pin `@better-auth/core` alongside the Better Auth client packages and teach `bos upgrade` to add the missing catalog ref in child workspaces while resyncing stale `shared.ui` auth versions from the catalog. This prevents duplicate Better Auth core installs from breaking generated auth client plugin types after init or upgrade.

## 1.28.10

### Patch Changes

- ef08a08: Keep generated local infra files in sync across init, sync, dev, and start by using a single env/docker generation path from resolved `bos.config.json` secrets. Also preserve child project package names and default root scripts during upgrade, prevent catalog values from being downgraded by template sync, ensure child workflow files come from `.github/templates`, and make publish workflows always republish runtime config while still using changesets to decide which app modules deploy.

## 1.28.9

### Patch Changes

- cfbc7dd: Keep generated local infra files in sync across init, sync, dev, and start by using a single env/docker generation path from resolved `bos.config.json` secrets. Also preserve child project package names and default root scripts during upgrade while preventing catalog values from being downgraded by template sync.

## 1.28.8

### Patch Changes

- 86ad34e: Fix `asComposableEntry` crash when extends targets a config path (e.g. `#plugins.myplugin` or `#app.auth`) that doesn't exist in the parent config. Previously threw "Expected config entry object, received undefined"; now treats the missing entry as an empty merge, so child-only values stand alone.

## 1.28.7

### Patch Changes

- 6b72cfd: Add fixed-core tenant UI composition for shared hosts so subdomains can resolve BOS configs per request while keeping the host, auth, and API runtime stable. This also hardens tenant remote integrity verification with bounded streaming, background refresh for asset requests, and safer SSR cache invalidation for updated remotes.

## 1.28.6

### Patch Changes

- 63d0f05: Simplify generated child workflows down to `CI` and `Publish`, and split the parent repo's package release flow from runtime publish/deploy. Parent package staging now publishes all non-private `/packages/*` workspaces instead of hardcoding framework package names.

## 1.28.5

### Patch Changes

- df9b55b: Normalize generated child root `package.json` files for app repos, including child-specific scripts and removal of parent-only manifest fields. Child workflow templates now use a `CI` -> `Packages Release` -> `Release` flow, preserve empty `plugins/*` workspace overrides during sync, and pin reusable release deploys to the CI-validated commit SHA.

## 1.28.4

### Patch Changes

- f4970c0: Make `app.ui.name` optional in `BosConfigSchema` to match `app.api` and `app.auth`. Previously `UiConfigSchema` required `name`, causing `Failed to load config` errors when `bos.config.json` omitted it. The UI name now falls back to `package.json` name or `"ui"` at runtime, consistent with other app entries.

## 1.28.3

### Patch Changes

- 0badff3: Update `bos upgrade` to sync inherited catalog entries from the full root `bos.config.json` extends chain, preserve child-only catalog entries, and rewrite matching workspace dependencies to `catalog:`. This also writes fully derived composable/plugin config into the resolved BOS config artifact, adds the shared TanStack UI tooling packages to the root catalog, removes the explicit `@hot-labs/near-connect` pin so apps follow the transitive `better-near-auth` dependency instead, and makes config loading warn and fall back to production when development targets are missing while still erroring on unreachable `extends` targets without a usable local fallback.
- eaad343: Refactor CI/release workflows: rename `release-sync.yml` template to `release.yml` and make it a reusable `workflow_call`, add `fail_on_critical_high` input to CI audit step, split parent release into `publish` + `deploy` jobs calling the template, and clean up obsolete `release-sync.yml` on upgrade. Improve config logging: collect `[Config]` warnings during `loadConfig` and return them in `ConfigResult.warnings` instead of emitting `console.warn` mid-spinner, suppress warnings around direct `buildRuntimeConfig` calls in the plugin runtime, and log `Resolving "app.auth" from bos://...` instead of the generic "No development target" when an `extends` ref is present.

## 1.28.2

### Patch Changes

- dc0e2f5: Fix `bos dev --host remote` so the CLI loads the project `.env` file before it initializes the in-process remote host and plugin runtime, which restores host-side secret injection for auth and other plugins without requiring users to manually export env vars. This also removes the duplicate `Remote Host` status line before the TUI takes over so the startup output only shows the boxed `REMOTE HOST` heading.

## 1.28.1

### Patch Changes

- c10c3fa: Fix the published `bos` CLI when it is launched via Node. The CLI binary is installed with a Node shebang, but the `dev` code path still used `Bun.spawn()` and `Bun.file()`, which caused `Bun is not defined` at runtime. Process execution now uses `execa`, and file reads in the plugin handler now use standard Node filesystem APIs so the distributed CLI works correctly in its packaged runtime.
- c10c3fa: Fix `bos sync` and `bos upgrade` so child `bos.config.json` files keep their existing local root metadata instead of inheriting parent-only fields during template reconciliation. This also prunes stale unresolved plugin entries before runtime type generation, removing spurious `[API Contract] Skipping plugin ... no URL resolved` warnings, and cleans the synced CI workflow by dropping the obsolete integration-test job and gating Docker builds at the job level.

## 1.28.0

### Minor Changes

- 6b7c0da: Use `plugins/*` workspace glob instead of individual `plugins/X` entries in `package.json`. This prevents `bun install` errors when upgrading projects that reference plugin workspaces that don't exist locally. Also removes `docker-compose.yml` from framework-owned sync files (it's now generated dynamically from runtime config). CI workflow templates no longer include the internal `packages/every-plugin` build step and Docker build steps are conditional on `Dockerfile` existing.
- 6b7c0da: Separate CLI presentation from plugin handler logic. Plugin handlers now emit structured progress events via `EventEmitter` instead of calling `@clack/prompts` directly; the CLI adapter subscribes and renders spinners, prompts, and colors. This makes `everything-dev/plugin` platform-agnostic — it can spawn processes and return data, but no longer imports terminal UI libraries.

  - Removed `src/` from package `files` (halves published size) and added `sideEffects: false`
  - Expanded `neverBundle` list: `@clack/prompts`, `@effect/*`, `@orpc/*`, `@standard-schema/*`, `execa`, `defu`, `openapi-types`
  - Removed `plugin` from barrel export (`everything-dev`) — import `everything-dev/plugin` directly
  - `init` handler no longer prompts or shows spinners — CLI handles interactive `docker compose` confirm, parent config confirmation, and live progress via `pluginEvents`
  - `dev`/`start` handlers store session data via `consumeDevSession()` instead of starting Ink UI directly — CLI launches the terminal session
  - `start` handler returns structured `StartSummary` data instead of printing colored output
  - Added `DevResult` and `StartResult` type exports to contract

### Patch Changes

- 6b7c0da: Fix `bos init` plugin selection: choosing "override plugins" but selecting zero plugins now correctly omits all parent plugins instead of defaulting to all of them. The `init` handler previously treated an empty `plugins` array (`[]`) the same as `undefined` ("not specified"), overwriting the user's explicit choice with all parent plugin keys.

## 1.27.0

### Minor Changes

- 521f85e: Fix SSR auth client injection, proxy test mock shape, and test config resolution

  - **host**: Pass `authClient` to SSR `renderToStream` so the host's pre-resolved auth client
    is reused instead of creating a new one from config. Export `toAuthClientContext` for use
    in program.ts. Proxy test mock updated to use correct `initialized.context` shape instead
    of putting handler directly on `initialized`.

  - **everything-dev**: Add optional `authClient` field to `RenderOptionsWithApi` type so
    callers can provide a pre-configured auth client for SSR rendering.

  - **ui**: `renderToStream` now uses `authClient` from render options when provided, falling
    back to `createAuthClient(runtimeConfig)` when not specified.

  - **host/tests**: Replace `process.env`-based `BOS_UI_URL`/`BOS_UI_SSR_URL` with production
    URL fallbacks from `bos.config.json` (`app.ui.production`, `app.ui.ssr`). Add
    `createMockAuthClient` helper returning a null-session auth client for SSR tests. Pass
    `session: null` and `authClient` in test render options to match production SSR semantics.

### Patch Changes

- 1f75d34: Remove `.templatekeep` and `.templatesync-exclude` during `bos upgrade` — these files belong to the deprecated template sync pattern that has been replaced by `bos sync`.
- 212ea6f: Clean up test infrastructure: proxy mock, dead env plumbing, and type cast

  - **host/tests**: Replace 80-line manual `AuthClient` mock with an 8-line
    `Proxy`-based mock that auto-implements any property, making it resilient
    to auth client API changes.
  - **host/tests**: Remove dead `vitest.setup.ts` and its `setupFiles` entry
    from `vitest.config.ts`. The `BOS_UI_URL`/`BOS_UI_SSR_URL` env var
    plumbing was unused after switching `loadTestRuntimeConfig` to read
    production URLs from `bos.config.json`. Simplify `global-setup.ts` to
    just build the UI dist (no HTTP server or env var setup needed).
  - **ui**: Remove unnecessary type cast in `renderToStream` —
    `renderOptions.authClient` is now typed directly via `RenderOptions`.
    Remove unused `AuthClient` type import.

- f78dcb8: Fix `bos init` to scaffold the selected local surfaces directly from the extended repository, and fix `bos upgrade` to take tool versions from the extended repo's root catalog instead of drifting to newer npm releases.
- 46988c0: Require package typecheck and test gates before publishing framework releases, and allow manual release workflow retries even when there are no fresh changesets to consume.

## 1.26.1

### Patch Changes

- 6475dc4: Improve `bos init` prompt copy by renaming the local override question to customization language and adding a confirmation step that shows the parent app title and description when both are available.

  Fix framework install resolution so `bos init` removes copied `bun.lock` files before install and `bos upgrade` uses `bun install --force`, preventing stale lockfile entries from downgrading `everything-dev` away from the intended version.

## 1.26.0

### Minor Changes

- ab62a37: - **Strip inheritable config fields in init and sync**: `bos init` and `bos sync` now strip `title`, `description`, `testnet`, `staging`, and `repository` from the child `bos.config.json`. These are inherited via `extends` — including them caused child projects to show stale parent metadata.
  - **Strip non-overridden app sections and production fields in sync**: Previously `app.host` and `app.auth` leaked into child configs during sync unless explicitly overridden. Now non-overridden sections are removed, and `production`/`integrity`/`ssr` fields are stripped from overridden entries in both init and sync modes.
  - **Remove empty `plugins: {}`**: Empty plugins objects are now deleted instead of preserved, keeping the config clean.
  - **Fix stale catalog versions**: `personalizeConfig` now merges `resolveFrameworkCatalog()` over the copied `package.json` catalog, so all versions match the currently-running CLI instead of the parent template's versions.
  - **Fix upgrade not applying new versions**: `bos upgrade` uses plain `bun install` (without `--ignore-scripts` or `--force`) instead of `bun install --force`. This avoids bumping unrelated transitive dependencies while correctly resolving changed catalog entries.
  - **Restore lockfile-aware init**: Init uses `stripOrphanedWorkspacesFromLockfile` instead of deleting `bun.lock`, preserving dependency resolutions and making installs fast (~seconds instead of minutes).
  - **Carry `.templatekeep` forward**: `readTemplatekeep` always includes `.templatekeep` itself in returned patterns, and `.templatekeep` was added to the root template. Child projects can now run `bos sync` without "No .templatekeep found" errors.
  - **Add convenience `bos` script**: Both `personalizeConfig` and `scaffoldMinimalProject` add `"bos": "node_modules/.bin/bos"` to `package.json` scripts for `bun run bos <command>`.

### Patch Changes

- fb7e711: Fix child plugin workspace selection during init and sync by replacing `plugins/*` with the concrete selected plugin workspaces and ensuring stripped plugin config is written back to `bos.config.json`.

  Add integration coverage for real parent config personalization, plugin-owned file selection, and sync ownership rules so init/sync reliably preserve app-owned files while keeping framework-owned files in sync.

## 1.25.0

### Minor Changes

- b84cfaa: - **Strip inheritable config fields**: `bos init` no longer duplicates `title`, `description`, `testnet`, `staging`, or `repository` from the parent config into the child project. These are inherited via `extends` — including them caused child projects to show stale parent metadata.
  - **Fix stale catalog versions**: `personalizeConfig` now merges `resolveFrameworkCatalog()` over the copied `package.json` catalog, so all package versions (react, better-auth, @orpc/\*, etc.) match the currently-running CLI instead of the parent template's versions.
  - **Fix upgrade not applying new versions**: `bos upgrade` now uses `bun install --force` (without `--ignore-scripts`) instead of deleting `bun.lock`. This forces Bun to re-resolve changed packages from the registry while preserving the lockfile structure, fixing the bug where `everything-dev v1.15.0` persisted after upgrade to `v1.23.0` — without the slow full-lockfile regeneration that caused upgrades to stall.
  - **Carry `.templatekeep` forward**: `readTemplatekeep` now always includes `.templatekeep` itself in returned patterns, and `.templatekeep` was added to the root template. Child projects can now run `bos sync` without "No .templatekeep found" errors.
  - **Add convenience `bos` script**: Both `personalizeConfig` and `scaffoldMinimalProject` now add `"bos": "node_modules/.bin/bos"` to `package.json` scripts, so `bun run bos <command>` works for ad-hoc CLI calls like `bun run bos status`.
  - **Delete stale lockfile during init**: The init flow now deletes `bun.lock` before `bun install`, ensuring a fresh resolution that matches the updated catalog.

## 1.24.0

### Minor Changes

- e018b05: - **Strip inheritable config fields**: `bos init` no longer duplicates `title`, `description`, `testnet`, `staging`, or `repository` from the parent config into the child project. These are inherited via `extends` — including them caused child projects to show stale parent metadata.
  - **Fix stale catalog versions**: `personalizeConfig` now merges `resolveFrameworkCatalog()` over the copied `package.json` catalog, so all package versions (react, better-auth, @orpc/\*, etc.) match the currently-running CLI instead of the parent template's versions.
  - **Fix upgrade not applying new versions**: `bos upgrade` now deletes `bun.lock` before running `bun install` and runs install without `--ignore-scripts`. This forces Bun to re-resolve dependencies instead of reusing stale lockfile entries, fixing the bug where `everything-dev v1.15.0` persisted after upgrade.
  - **Carry `.templatekeep` forward**: `readTemplatekeep` now always includes `.templatekeep` itself in returned patterns, and `.templatekeep` was added to the root template. Child projects can now run `bos sync` without "No .templatekeep found" errors.
  - **Add convenience `bos` script**: Both `personalizeConfig` and `scaffoldMinimalProject` now add `"bos": "node_modules/.bin/bos"` to `package.json` scripts, so `bun run bos <command>` works for ad-hoc CLI calls like `bun run bos status`.
  - **Delete stale lockfile during init**: The init flow now deletes `bun.lock` before `bun install`, ensuring a fresh resolution that matches the updated catalog.

## 1.23.0

### Minor Changes

- 24314cc: Fix `bos init` hanging during "Installing dependencies...":

  - **Populate full catalog**: Read `workspaces.catalog` from the running CLI's monorepo root and include all 42 entries, so workspace `catalog:` references resolve. Previously the minimal scaffold wrote an empty catalog, causing Bun to hang on resolve.
  - **Seed lockfile**: Add `bun.lock` to `.templatekeep` so the template lockfile is copied during init, giving Bun a warm start instead of resolving everything from scratch.
  - **Strip orphaned workspaces from lockfile**: New `stripOrphanedWorkspacesFromLockfile` removes workspace entries (e.g. `host`, `packages/*`, `plugins/*`) that don't exist in the scaffolded project, preventing resolution errors.
  - **Call `personalizeConfig` in minimal scaffold path**: The minimal scaffold was skipping config personalization, leaving `postinstall` and `types:gen` scripts pointing at the monorepo paths instead of `node_modules/.bin/bos`.
  - **Elapsed-time spinner**: `runBunInstall` and `runTypesGen` now update the spinner with elapsed seconds (e.g. "Installing dependencies... (8s)") while running.
  - **Stream command output**: `bun install`, `bos types gen`, and `docker compose up` now stream their output via `stdio: "inherit"` instead of swallowing it.
  - **Command timeouts**: `execCommand` now applies timeouts (5 min for bun/docker, 1 min for tar, 2 min default) so a hung process can't block the CLI forever.
  - **`fetchRemotePluginManifest` timeout**: Added 10s `AbortController` timeout matching the existing `fetchJson` pattern.
  - **Tests**: New `init.install-progress.test.ts` validates catalog population and lockfile workspace stripping.

## 1.22.0

### Minor Changes

- b0b7b8b: Fix `bos init` hanging during "Installing dependencies..." on minimal scaffolds (no template repository):

  - Populate `workspaces.catalog` with resolved framework versions so `catalog:` deps can be resolved by Bun. Previously the catalog was empty, causing `bun install` to hang or fail silently.
  - Call `personalizeConfig` in the minimal scaffold path so scripts, workspace refs, and gen-file stubs are created — matching the behavior of the full template path.
  - Stream output from `bun install`, `bos types gen`, and `docker compose up` instead of piping to `/dev/null`, so install progress and errors are visible.
  - Add timeouts to `execCommand` calls (5 min for bun/docker, 2 min default) so a hung command can't block the CLI forever.
  - Add a 10s timeout to `fetchRemotePluginManifest` to match the existing `fetchJson` timeout pattern.

## 1.21.0

### Minor Changes

- 52bb6cd: Add `bos init` support for extending any deployed app. The `--extends` flag now accepts `bos://account/gateway` or `account/gateway` shorthand to extend any published app. When the parent config has no `repository`, `bos init` walks the `extends` chain to find one, then falls back to a minimal scaffold inheriting the parent runtime config. Removed `--extends-account` and `--extends-gateway` in favor of the single `--extends` flag. Init now shows progress labels for each phase (fetching config, resolving source, copying files, installing deps, etc.) instead of a single stalled spinner. Outdated package warnings now only show for `everything-dev` and `every-plugin` (framework packages), not transitive deps like rspack or module-federation.
- 52bb6cd: Replace `--withHost` with `--overrides` flag for `bos init`. The new `--overrides` flag accepts a comma-separated list of sections to include locally: `ui`, `api`, `host`, `plugins`. Default is `ui,api` — a minimal config that inherits everything else from the parent at runtime. Use `--overrides=ui,api,host,plugins` to match the old `--withHost` behavior. Specifying `--overrides=plugins` (with or without `--plugins`) controls which plugins get local source. Plugin inheritance via `extends` works without local overrides — `--overrides=plugins` is only needed for local plugin development. Also adds automatic `repository` detection from git remote and produces a minimal `bos.config.json` by default.

## 1.20.0

### Minor Changes

- ebbbffa: Add `bos init` support for extending any deployed app. The `--extends` flag now accepts `bos://account/gateway` or `account/gateway` shorthand to extend any published app. When the parent config has no `repository`, `bos init` walks the `extends` chain to find one, then falls back to a minimal scaffold inheriting the parent runtime config. Removed `--extends-account` and `--extends-gateway` in favor of the single `--extends` flag. Init now shows progress labels for each phase (fetching config, resolving source, copying files, installing deps, etc.) instead of a single stalled spinner.

### Patch Changes

- ebbbffa: Reverted catalog dependencies to stable versions:

  - @rspack/core: 2.0.3 → 1.7.11
  - @rspack/cli: 2.0.3 → 1.7.11
  - @rsbuild/core: 2.0.6 → 1.7.5
  - @rsbuild/plugin-react: 2.0.0 → 1.4.6
  - @module-federation/enhanced: 2.4.0 → 2.3.2
  - @module-federation/node: 2.7.42 → 2.7.40
  - @module-federation/rsbuild-plugin: 2.4.0 → 2.3.2
  - @module-federation/runtime-core: 2.4.0 → 2.3.2
  - @module-federation/sdk: 2.4.0 → 2.3.2
  - @module-federation/dts-plugin: 2.4.0 → 2.3.2

  The 2.0 rspack/rsbuild and 2.4 module-federation upgrades introduced breaking
  dev-server middleware API changes that broke plugin hot-reload. Reverting to
  the last known-good 1.7.x / 2.3.2 line until the ecosystem stabilizes.

## 1.19.0

### Minor Changes

- 2047ace: Add `bos init` support for extending any deployed app. The `--extends` flag now accepts `bos://account/gateway` or `account/gateway` to extend any published app, not just the default template. When the parent config has no `repository` field, `bos init` walks the `extends` chain to find one, then falls back to a minimal scaffold (just `bos.config.json`, `package.json`, `.env.example`, `.gitignore`) inheriting the parent's runtime config. Removed `--extends-account` and `--extends-gateway` in favor of the single `--extends` flag.

### Patch Changes

- 27bfb06: fix(ci): restore empty `NODE_AUTH_TOKEN` env var for npm provenance publishing

  Commit `4c72604` removed `NODE_AUTH_TOKEN` from the npm publish steps when switching to OIDC trusted publishing. However, `actions/setup-node` with `registry-url` generates an `.npmrc` containing `//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}`. When this env var is completely absent, npm fails with `OIDC publish authorize: Invalid token` because the `.npmrc` placeholder is unresolved.

  Restoring `NODE_AUTH_TOKEN: ""` satisfies the `.npmrc` syntax while allowing npm to fall through to the GitHub OIDC token for `--provenance` authentication.

## 1.18.0

### Minor Changes

- faa99d6: Eliminate per-plugin `bos.config.json` files. All plugin metadata (secrets, variables, routes, sidebar, production URLs) now lives directly in root `bos.config.json` under `plugins.<key>`. Plugin rspack configs write deployment URLs to root config. `extends` support remains for cross-app composition. `bos upgrade` migrates plugin configs into root and deletes them.

## 1.17.0

### Minor Changes

- e4e6e3a: Add targeted `extends#path` support for composable app entries, move plugin provider metadata onto `plugins.<id>` entries, and migrate `bos init`/`bos upgrade` to the new plugin config shape. This also fixes local plugin path resolution during scaffolding so selected plugins are copied and wired correctly, including the no-plugins init path.

## 1.16.3

### Patch Changes

- d5b4f00: Lazy-load the dev runtime so `bos types gen` does not pull in `@effect/platform-node` during CLI startup, and add regression coverage for init-generated projects running type generation after install.
- d5b4f00: Stop inheriting parent plugins through `extends`, remove the fake plugin registry path, make `bos upgrade` offer new parent plugins as an explicit opt-in, and fix `bos init` to generate `.env.example`, `.env`, and `docker-compose.yml` from resolved secrets. Also speed up `bos init` by removing duplicate codegen, add timeouts to remote contract fetches, and print per-phase timing summaries for `bos init` and `bos upgrade`.

## 1.16.2

### Patch Changes

- 33bd84e: Stop inheriting parent plugins through `extends`, remove the fake plugin registry path, make `bos upgrade` offer new parent plugins as an explicit opt-in, and fix `bos init` to generate `.env.example`, `.env`, and `docker-compose.yml` from resolved secrets.

## 1.16.1

### Patch Changes

- 0e1c067: Stop inheriting parent plugins through `extends`, remove the fake plugin registry path, and make `bos upgrade` offer new parent plugins as an explicit opt-in.

## 1.16.0

### Minor Changes

- 4bd76f7: Remove hardcoded plugin list and fix bos.config.json field ordering

  - **Dynamic plugin discovery**: The `AVAILABLE_PLUGINS` hardcoded array (containing only "settings") is gone. Plugin options are now discovered from the parent config's `plugins` key, so `bos init` shows whatever plugins the parent template actually offers.

  - **Removed `["settings"]` fallback**: `bos init` no longer defaults to `["settings"]` when no plugins are specified. The user selects plugins or gets none.

  - **Fixed config field ordering**: `title` and `description` are now placed after `domain` in `bos.config.json` (was: after `shared`), matching the intended order: `extends → account → domain → title → description`.

  - **Fixed plugin leakage during sync/upgrade**: `personalizeConfig` now correctly filters out unwanted plugins when `opts.plugins` is an empty array (previously skipped filtering, letting all parent plugins through).

  - **Removed `plugins/settings/**`from`.templatekeep`**: Plugin source files are no longer hard-coded into the template; only `plugins/\*/bos.config.json` is included so init/sync can set up plugin configs for selected plugins.

### Patch Changes

- 4bd76f7: Replace `node:child_process` spawn with `shell: true` by `execa` for cross-platform command execution, eliminating the DEP0190 deprecation warning

## 1.15.0

### Minor Changes

- 81f2599: Add `title` and `description` fields to `bos.config.json`, runtime config, and `ClientRuntimeInfo`. SEO head metadata now reads `title`/`description` from `runtimeConfig.runtime` instead of hardcoded defaults. Also removes a debug console.log, fixes an outdated comment in app.ts, adds a Dockerfile comment, and adds a workflow comment for FCAK creation.

## 1.14.4

### Patch Changes

- 81f90a3: Fix `bos upgrade` to create missing catalog entries for tool packages (rspack, rsbuild, module-federation). Previously `updateRootCatalogVersion` skipped packages not already in the catalog, causing `catalog:` refs to resolve to nothing and `bun install` to fail with "failed to resolve" errors.

## 1.14.3

### Patch Changes

- 5599b35: Remove dead modules and unused sub-path exports

  Delete `src/host.ts`, `src/api.ts`, and `src/federation.server.ts` — superseded by the `host/` workspace with zero consumers.

  Remove `./api`, `./host`, `./orchestrator`, and `./shared` sub-path exports from package.json (no external consumers).

  Remove `@hono/node-server`, `hono`, `@orpc/contract`, `@orpc/openapi`, `@orpc/server`, and `@orpc/zod` from dependencies (no runtime references remain). Update tsdown.config.ts accordingly.

## 1.14.2

### Patch Changes

- b7cf8f3: Remove dead host, api, and federation.server modules

  Delete `src/host.ts` (573-line Hono server), `src/api.ts` (181-line plugin loader), and `src/federation.server.ts` (43-line SSR module loader). These were superseded by the `host/` workspace and had zero consumers.

  Also removes the `./api` and `./host` sub-path exports from package.json, and drops `@hono/node-server`, `hono`, `@orpc/contract`, `@orpc/openapi`, `@orpc/server`, and `@orpc/zod` from dependencies (no runtime references remain).

## 1.14.1

### Patch Changes

- 8d2a27e: Consolidate code generation into `generateCodeArtifacts` — single function replaces scattered `writeResolvedConfig`, `writePluginSidebarGen`, and `syncApiContractBridge` calls across all CLI handlers (dev, start, build, publish, init, sync, typesGen, pluginAdd, pluginRemove, pluginPublish). Fixes CI build failure where `publish --deploy` skipped sidebar generation.
- Fix Docker container `bos: not found` — use explicit path in start script

  The Docker build runs `bun install` before `dist/cli.mjs` exists, so `node_modules/.bin/bos` symlinks are broken. The `start` script now uses `bun ./node_modules/everything-dev/dist/cli.mjs start` directly — no bin symlink dependency.

  Also adds `packages/everything-dev/cli.js` to `OBSOLETE_FILES` so `bos upgrade` cleans it up in child projects.

## 1.14.0

### Minor Changes

- ffa8200: Catalog-ify rspack/rsbuild packages and propagate via bos upgrade/sync

  - Add @rspack/core, @rspack/cli, @rsbuild/core, @rsbuild/plugin-react to root package.json catalog
  - Convert all workspace package.json rspack/rsbuild deps from version ranges to catalog: refs
  - Change every-plugin @rspack/core peerDep from exact 1.7.4 to range ^1.7.4
  - Add CATALOG_TOOL_PACKAGES to manifest-normalizer for catalog: conversion during init/sync
  - Extend bos upgrade to also bump catalog tool packages to latest npm versions
  - Extend bos status to report catalog tool package versions

- 8a441fe: Eliminate cli.js shim — bin entry points directly to dist/cli.mjs

  The `cli.js` shim was a dual-purpose entry that fell back between `dist/` and `src/`, creating a shebang conflict (npm needs `#!/usr/bin/env node`, Bun needed `#!/usr/bin/env bun` for TS). This caused `bunx everything-dev upgrade` to fail with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` because Node can't strip TS from node_modules.

  - Delete `cli.js` — the shim is eliminated
  - `src/cli.ts` shebang → `#!/usr/bin/env node` (tsdown carries it to `dist/cli.mjs`)
  - `bin.bos` → `dist/cli.mjs` (Node-compatible, no fallback needed)
  - Root scripts → `packages/everything-dev/src/cli.ts` (Bun handles TS natively)
  - CI workflows → `packages/everything-dev/src/cli.ts`
  - `init.ts` rewrite rules updated for new script paths

### Patch Changes

- Updated dependencies [ffa8200]
  - every-plugin@2.5.9

## 1.13.1

### Patch Changes

- 4c72604: Switch npm publishing from NPM_TOKEN to OIDC trusted publishing

  - Add `id-token: write` permission for OIDC token generation
  - Remove `NODE_AUTH_TOKEN` / `NPM_TOKEN` from publish steps — npm CLI ≥11.5.1 auto-detects OIDC
  - Fix `cli.js` shebang from `#!/usr/bin/env bun` to `#!/usr/bin/env node` so npm accepts the bin entry (npm auto-corrected/removed bin entries with non-node shebangs)

  One-time manual step required: configure trusted publisher on npmjs.com for both `every-plugin` and `everything-dev` (Settings → Trusted Publisher → GitHub Actions → NEARBuilders/everything-dev → release.yml).

## 1.13.0

### Minor Changes

- ca92870: Harden template workflows and eliminate Renovate config drift

  Template CI and release-sync workflows now match the security posture of live workflows: SHA-pinned GitHub Actions, `--ignore-scripts` on bun install, `permissions:` at job/top level, dependency review, `bun audit` (fails on critical/high), secrets scoped to step-level `env:`, and `id-token: write` removed.

  `.github/renovate.json` is now a symlink to `.github/templates/renovate.json` — single source of truth, no drift possible.

  `bos upgrade` will clean up `.github/dependabot.yml` and `.github/templates/dependabot.yml` from child projects (added to `OBSOLETE_FILES`).

  `bos sync` now treats `.github/renovate.json` and `.github/workflows/ci.yml` as framework-owned files (always overwritten on sync).

- 0882f5d: Plugin-as-bosconfig architecture with sidebar generation and plugin UI remotes

  **Features:**

  - `extends` field supports object form `{ development?, production?, staging? }` for env-specific parent configs with fallback chain
  - `defu`-based deep merge for extends chains: child overrides parent scalars, shared deps deep-merge, secrets union, null/false sentinel removes inherited plugins
  - Resolved config lifecycle: `bos dev`/`bos build` write to `.bos/bos.resolved-config.json` (gitignored) instead of mutating `bos.config.json`
  - Plugin bos.config.json files are standalone (no `extends`) — define `domain`, `app`, `sidebar`, `routes` independently
  - Root plugin entries use `extends: "bos://..."` to resolve production config from remote registry
  - String shorthand for plugin entries: `"key": "bos://account/domain"` normalizes to `{ extends: "bos://..." }`
  - Sidebar generation from plugin configs with `roleRequired` ("anon"|"member"|"admin") filtering
  - Plugin UI remotes: host loads sub-FederationEntry from `app.ui` in plugin config
  - `bos publish --deploy` publishes both root and plugin bos.config.json to registry
  - `pluginPublish` prefers plugin config `domain` field over extends parsing for registry path
  - `personalizeConfig` creates standalone plugin bos.config.json files (domain + app + sidebar + routes)
  - Plugin UI support: `detectLocalPackages` discovers plugin UI, `prepareDevelopmentRuntimeConfig` assigns ports
  - Canonical key ordering enforced everywhere via shared `rebuildOrderedConfig()`
  - Config validation in shared sync via `BosConfigSchema.parse`
  - Staging env support in `RuntimeConfig` and `ClientRuntimeConfig` schemas

  **Refactors:**

  - Renamed `registry` → `apps`, `_template` → `settings`
  - Organizations moved to auth sidebar
  - `resolveRuntimePlugins` no longer recursively resolves nested plugins from extends chains
  - Plugin rspack configs: removed `updateRootConfig` (plugins never update root), generalized `updateLocalConfig` to `updateLocalConfigSection` for any `app.{section}`
  - Release workflows commit `**/bos.config.json` (root + plugins) instead of just root
  - `personalizeConfig` strips `extends` and production URLs from plugin bos.config.json in both init and sync modes
  - Extract `isPathExcluded`, `saveBosConfig`, `generateAuthTypesTemplate()` utilities
  - Replace `(pluginInput as any)` with proper typing, add `getPluginRef()` helper
  - Remove unused `resolveBosConfigInput` helper

  **Tests:** 31 new integration tests (88 total, up from 57)

### Patch Changes

- 6425196: Upgrade hono to >=4.12.18 to resolve 5 security vulnerabilities (CSS injection, JWT validation, cache leakage, XSS, bodyLimit bypass). Soften CI audit step to warn instead of fail on high/critical findings for build-time-only dependencies.
- 519ded7: Security hardening: switch to Renovate, pin actions to SHAs, remove pull_request_target, scope secrets

  - Replace Dependabot with Renovate (minimumReleaseAge 3 days general, 5 days @tanstack/\*, minor bumps never automerged, helpers:pinGitHubActionDigests)
  - Pin all GitHub Actions to commit SHAs to prevent tag-hijacking attacks
  - Remove pull_request_target from preview.yml to prevent Pwn Request cache-poisoning
  - Scope secrets to individual steps (not job-level env), remove id-token:write from job-level permissions
  - Add dependency-review-action to CI for PRs
  - Make bun audit fail on critical/high findings
  - Document shared singleton trust model and supply chain incident response

## 1.12.4

### Patch Changes

- 6f693df: Consolidate `buildRuntimeConfig` into single canonical implementation in config.ts

  The `repository` field from `bos.config.json` was missing from the browser runtime config because `app.ts` had a duplicate `buildRuntimeConfig` that omitted it. This consolidates the two implementations into one, eliminating field drift risk. Also fixes integrity/ssrUrl to be source-based rather than only env-based.

## 1.12.3

### Patch Changes

- b5e684b: Preserve catalog references in scaffolded projects so framework versions update from a single root catalog entry.
- 21836cb: Remove legacy UI generator plumbing and tighten the scaffold surface so fresh projects and upgrades do not ship references to missing files.

## 1.12.2

### Patch Changes

- 482cca9: Expand shared UI auth dependency policy so downstream apps inherit singleton better-auth, better-near-auth, and Better Auth client addons through template sync. Declare the UI's direct Better Auth addon dependencies explicitly to avoid duplicate installs and nominal type mismatches.

## 1.12.1

### Patch Changes

- 9b69858: Expand the shared auth dependency policy so downstream apps inherit singleton `better-auth`, `better-near-auth`, and Better Auth client addons through template sync. Also declare the UI's direct Better Auth addon dependencies explicitly to avoid duplicate installs and nominal type mismatches.

## 1.12.0

### Minor Changes

- cd7692f: Strengthen the generated auth surface and remove duplicate client facades so downstream packages rely on the canonical typed auth client.

### Patch Changes

- Updated dependencies [cd7692f]
  - every-plugin@2.5.8

## 1.11.5

### Patch Changes

- e2b4b85: Remove host/api/ui/plugins source from Docker image (loaded remotely at runtime). Remove deprecated `GATEWAY_DOMAIN` environment variable in favor of consistent `BOS_GATEWAY`.

## 1.11.4

### Patch Changes

- 6189953: Compile CLI to standalone binary in Dockerfile for faster cold starts. Remove deprecated `GATEWAY_DOMAIN` environment variable in favor of consistent `BOS_GATEWAY`.
- Updated dependencies [b193ad6]
  - every-plugin@2.5.7

## 1.11.3

### Patch Changes

- d920486: Export `Auth` type from generated auth-types.gen.ts for inferAdditionalFields

  The `auth-types.gen.ts` file now re-exports `Auth` from better-auth so
  the UI can use `inferAdditionalFields<Auth>()` instead of
  `inferAdditionalFields<typeof createAuthInstance>()`.

- b77bb9e: Fix auth-types.gen.ts fallback when auth plugin is remote or missing locally

  Previously `auth-types.gen.ts` always fell back to `plugins/auth/src/auth-export.ts` regardless of whether that file existed, causing typecheck errors in projects without a local auth plugin. Now uses a three-tier fallback: (1) local `plugins/auth/src/auth-export.ts` if it exists on disk, (2) cached `.bos/generated/auth/auth-export.d.ts` from a previous remote fetch, (3) `better-auth` stub as final fallback. Once the auth plugin includes `additionalExports` in its manifest, the remote fetch path will also resolve automatically.

- Updated dependencies [13f68ff]
  - every-plugin@2.5.6

## 1.11.2

### Patch Changes

- 60398aa: Fix `bos init` ordering: ensure env, install, types, and migrations run in correct sequence

  - `ensureEnvFile` now runs before `bun install` so secrets are available for postinstall
  - `bun install` uses `--ignore-scripts` to prevent postinstall from disrupting dependency installation (which caused incomplete `node_modules` and rsbuild/rspack "command not found")
  - `bos types gen` runs explicitly after install via `node_modules/.bin/bos`
  - `ensureEnvFile` now populates `CORS_ORIGIN` from the project domain (required by auth plugin)
  - Added `CORS_ORIGIN` to `.env.example`
  - Init "Next steps" now includes `docker compose up -d --wait`
  - Same install/types-gen ordering applied to `bos sync` and `bos upgrade`

## 1.11.1

### Patch Changes

- 473ec2a: Fix `bos init` to always set `postinstall` and `types:gen` scripts in scaffolded projects

  Previously `postinstall` was only set if the source `package.json` already had it, and `types:gen` was never rewritten from the monorepo path. This caused scaffolded projects to have missing or broken type generation, leaving `.gen.ts` stubs empty and breaking `rsbuild`/`rspack` startup when `bun install` failed silently.

  - `postinstall` is now unconditional: `node_modules/.bin/bos types gen || true`
  - `types:gen` script is now always added: `node_modules/.bin/bos types gen`
  - `|| true` prevents a failing type gen from blocking `bun install` completion

## 1.11.0

### Minor Changes

- 231fab5: Add environment variable support to `bos start` for containerized deployments

  The `start` command now reads `BOS_ACCOUNT` and `BOS_GATEWAY` from `process.env` when CLI flags are not provided, enabling config-less Docker containers that fetch runtime configuration directly from the NEAR FastKV registry.

  Also removed `bos.config.json` from the Dockerfile so the image no longer bakes in local configuration.

## 1.10.0

### Minor Changes

- 8a7eca9: Add runtime account and domain overrides to `bos start`

  - `bos start --account <id> --domain <domain>` now attempts to fetch the config from the FastKV registry first
  - If the remote fetch fails, it gracefully falls back to the local `bos.config.json` instead of erroring
  - The `--account` and `--domain` values are applied as overrides to whichever config is used (remote or local)
  - The `start` npm script passes through `BOS_ACCOUNT` and `GATEWAY_DOMAIN` environment variables as CLI flags
  - Added `packages/everything-dev/tests` to `.dockerignore`

## 1.9.9

### Patch Changes

- 99660fa: Fix FastDATA KV publish for mainnet accounts and eliminate false txHash extraction.

  **Namespace mismatch:** `getRegistryNamespaceForAccount` previously defaulted to the publishing account itself on mainnet (e.g., `auth.everything.near`), while the registry plugin expected `dev.everything.near`. This caused `bos publish` to write data to `dev.everything.near` but verify from the account's own namespace, resulting in missing apps.

  **False txHash:** The fallback regex `/([A-HJ-NP-Za-km-z1-9]{43,44})/` greedily matched receipt IDs, block hashes, or other base58 strings from NEAR CLI error output. This reported fake txHashes and "published" status even when the transaction never reached the network.

  - **fastkv.ts**: Changed mainnet default from `accountId` to `"dev.everything.near"`.
  - **near-cli.ts**: Removed greedy base58 fallback. `softSuccess` (FastDATA `CodeDoesNotExist`) now requires an explicit `Transaction ID:` in NEAR CLI output. Returns `undefined` instead of fake hashes.
  - **plugin.ts**: `extractTransactionHash` no longer matches random base58 strings.
  - **.env.example**: Documented `REGISTRY_FASTKV_*` environment variables.

## 1.9.8

### Patch Changes

- de2c76b: Fix FastDATA KV publish namespace default for mainnet accounts.

  `getRegistryNamespaceForAccount` in `packages/everything-dev/src/fastkv.ts` previously defaulted to the publishing account itself on mainnet (e.g., `auth.everything.near`), while the registry plugin and the publish transaction both used `dev.everything.near`. This mismatch caused `bos publish` to write data to the shared `dev.everything.near` namespace but then verify (and the registry discovery to read) from the account's own namespace, resulting in missing apps for any account other than `dev.everything.near`.

  - **fastkv.ts**: Changed mainnet default from `accountId` to `"dev.everything.near"` so all mainnet accounts publish to the shared registry namespace by default.
  - **.env.example**: Added `REGISTRY_FASTKV_MAINNET_NAMESPACE`, `REGISTRY_FASTKV_TESTNET_NAMESPACE`, `REGISTRY_FASTKV_MAINNET_URL`, and `REGISTRY_FASTKV_TESTNET_URL` to document overrides.

## 1.9.7

### Patch Changes

- Updated dependencies [7e498bb]
  - every-plugin@2.5.5

## 1.9.6

### Patch Changes

- 369c59b: Remove redundant auth plugin variables from `bos.config.json` and inject them at runtime instead.

  - **`host/src/services/plugins.ts`**: Added `baseVariables` parameter to `loadPluginEntry` so runtime-derived values can be merged before explicit `variables` from `bos.config.json`. When loading the auth plugin, the host now injects `account` (from `config.account`) and `domain` (from `config.domain`, defaulting to `"localhost:3000"` in development) as base variables. Explicit values in `bos.config.json` still take precedence if present.

  - **`bos.config.json`**: Removed the `app.auth.variables` block. `account`, `hostUrl`, and `uiUrl` are no longer required here since the host provides `account` and `domain` automatically at plugin initialization time.

- 369c59b: Fix `bos init` failing on fresh projects due to missing database migration files.

  - **`.templatekeep`**: Add `api/src/db/load-migrations.ts`, `api/src/db/migrator.ts`, and `api/src/global.d.ts` to the template allowlist. These source files are imported by `api/src/index.ts` and are required for the API to compile.
  - **`src/cli/init.ts`**: Export `execCommand` and add `generateDatabaseMigrations()`. This function scans the initialized project for any `drizzle.config.ts` (excluding `node_modules`), checks if the workspace has a `db:generate` script, and runs it.
  - **`src/plugin.ts`**: Call `generateDatabaseMigrations()` after `runBunInstall()` during `bos init`. This ensures fresh projects have their Drizzle migrations generated from the schema before the first build, fixing both `MODULE_NOT_FOUND` errors for missing source files and `ENOENT` errors for missing `_journal.json`.

- 369c59b: Fix plugins with `local:` development targets falling back to production URL when the local path is missing.

  - **`src/config.ts` (`resolveRuntimeTarget`)**: When a `local:` path does not exist, return `source: "local"` instead of `source: defaultSource` (which was always `"remote"`). This preserves the semantic intent that the config value is a local reference, allowing `resolveDevelopmentTarget` to detect the missing path and fall back to the production URL.
  - **`src/config.ts` (`buildRuntimePluginConfig`)**: Use `resolveDevelopmentTarget` for the development environment instead of calling `resolveRuntimeTarget` directly. This gives plugins the same production-fallback behavior already used by `app.*` entries (host, ui, api, auth) when a local development path is absent.

- 00df0ce: Fix false-positive outdated package warnings when installed and latest versions are identical.

  - `status.ts`: Fix the regex in `readInstalledVersion` that strips semver prefixes. The negated character class `/^[^^~>=]+/` was accidentally leaving the `^` prefix intact, so `^1.9.5` was never stripped and always compared unequally to `1.9.5`.
  - `cli.ts`: Introduce `normalizeVersion()` helper that strips `^`, `~`, `>=`, and `v` prefixes from both sides before comparing. Applied to `warnIfOutdated`, the `status` command display, and the `status` footer check to prevent all edge-case false positives.

- 2c58902: Remove stale `auth-client.gen.ts` and fix UI implicit-any TypeScript errors.

  - **everything-dev**: Removed `api/src/auth-client.gen.ts` from the `typesGen` generated file list in `plugin.ts`. This file was consolidated into `plugins-client.gen.ts` in a previous release but the metadata still referenced it, causing confusion when the stale file was left in workspaces.

  - **ui**: Added explicit type annotations to callback parameters in:
    - `src/routes/_layout/login.tsx`: `onError` callbacks for NEAR sign-in, passkey, anonymous, email, phone OTP, and GitHub social login.
    - `src/routes/_layout/apps/$accountId/$gatewayId.tsx`: `TransactionBuilder` parameter in two `buildSignedDelegateAction` calls.

  These fixes resolve `noImplicitAny` errors under `strict` mode without changing runtime behavior.

- ddb9952: Extract auth plugin from monorepo and remove `BETTER_AUTH_URL` env dependency.

  - **Deleted `plugins/auth/`**: The auth plugin is now maintained as an external package and loaded at runtime via Module Federation. The `app.auth` entry in `bos.config.json` remains intact for runtime loading.

  - **`host/src/services/plugins.ts`**: Added `normalizeDomain(domain, env)` helper that:

    - Returns as-is if the domain already has `http://` or `https://`
    - Prepends `http://` for `localhost` / `127.0.0.1` in development
    - Prepends `https://` for everything else
    - Applied to `domain` and `hostUrl` base variables when loading the auth plugin.

  - **Removed `BETTER_AUTH_URL`**: Dropped from `.env.example` and `packages/everything-dev/src/plugin.ts` env generation. The auth plugin now derives its base URL from the normalized `hostUrl` variable passed by the host at initialization time.

## 1.9.5

### Patch Changes

- 428f5a0: Fix `init` pinning stale versions and `status` nagging on workspace references.

  - `manifest-normalizer.ts`: Prefer the running CLI's own package version over the downloaded template source when resolving `everything-dev`/`every-plugin` versions during `bos init`. Generated projects now get the version of the CLI that created them (e.g. `^1.9.3` instead of a potentially newer/unavailable `^1.9.4`), preventing `bun install` failures when the template source is ahead of the cached CLI.
  - `status.ts`: Skip `workspace:*`, `catalog:*`, and `file:` specifiers in `readInstalledVersion`. Prevents `bos status` / `warnIfOutdated` from treating local workspace references as outdated packages.

## 1.9.4

### Patch Changes

- b1adcb2: Fix SSR crash: pass runtimeConfig from router context to auth client instead of reading window.**RUNTIME_CONFIG** during server-side route matching

## 1.9.3

### Patch Changes

- f99047b: Fix plugins not loading in production: `bos start` now always resolves plugin URLs for production mode instead of using development-resolved configs with empty URLs

## 1.9.1

### Patch Changes

- fc15802: Fixed CLI log message during `bos init` to use `p.log.info` instead of `console.log`, preventing it from breaking the clack spinner output.

  Prevented stale local `packages/every-plugin` copies in generated projects by ensuring `.templatekeep` excludes `packages/*`.

  Added proactive outdated-package warning in CLI when running `dev`, `build`, or `start` commands. Warns users when `every-plugin` or `everything-dev` are behind the latest npm version and suggests running `bos upgrade`.

## 1.9.0

### Minor Changes

- 333ceda: Add `bos types gen` command for remote-first type generation and consolidate generated type files.

  - New CLI command `bos types gen` for unified type generation from configured API and plugin contracts.
    - Respects `NODE_ENV` (default development, `production` forces remote URLs).
    - `--dry-run` flag previews what would be fetched without writing files.
    - Fetches oRPC contract types and `additionalExports` (e.g. `auth-export.d.ts`) from deployed plugin manifests.
  - `packages/everything-dev/src/api-contract.ts`:
    - Extended `ApiPluginManifest` with `additionalExports` support.
    - Added `fetchAuthAdditionalExports` to pull `auth-export.d.ts` from remote auth plugins.
    - Auth contract types now included in `api/src/plugins-client.gen.ts` (single file), removing the separate `api/src/auth-client.gen.ts` file.
  - `ui/src/lib/auth-client.ts`:
    - Now imports `createAuthInstance` from `../auth-types.gen` instead of the local `plugins/auth/src/auth-export` path.
  - `packages/everything-dev/src/cli/init.ts` (`personalizeConfig`):
    - Sets `postinstall` to `"bos types gen"` instead of deleting it.
    - Creates `ui/src/auth-types.gen.ts` stub alongside other `.gen.ts` stubs.
    - Removed `api/src/auth-client.gen.ts` stub creation (consolidated into `plugins-client.gen.ts`).
  - Gitignore updated: `**/*.gen.ts` and `.bos/generated/` instead of per-directory rules.
  - Added integration test `init.typecheck.test.ts` that scaffolds a project, installs, and verifies typecheck produces zero unexpected errors.

## 1.8.13

### Patch Changes

- 30323b6: Fix typecheck failures in `bos init` output.

  - Keep `sync:api-contract` as a standalone script (remove only from premature `typecheck` / `postinstall` chains).
  - Strip deleted workspace references (`packages/everything-dev`, `host`) from the generated `typecheck` script.
  - Prune missing `"files"` entries in `api/tsconfig.json` after template copy.
  - Remove local `plugins/auth` import and `inferAdditionalFields` usage from copied `ui/src/lib/auth-client.ts`.
  - Generate `api/src/auth-client.gen.ts` and `api/src/plugins-client.gen.ts` stubs so API compiles without local plugin types.
  - Expand `.templatekeep` to include `api/tests/types.d.ts`, `ui/src/routes/_layout/apps/**`, and `ui/src/routes/_layout/_authenticated/organizations/**`.
  - Update `init.structure.test.ts` assertions for newly included route files.

- 03bb4a0: Fix orchestrator crash cascade from MF DTS plugin failures.

  - `everything-dev`: Add `Effect.catchAllDefect` boundary to `dev-session.ts` so an unhandled rejection in one process (e.g., Module Federation DTS `EISDIR`) no longer tears down the entire `Effect.scoped` scope and kills all child processes.
  - `everything-dev`: Add process-level `unhandledRejection` and `uncaughtException` handlers in `orchestrator.ts` to prevent Node.js from aborting the orchestrator on internal plugin errors.
  - `every-plugin`: Add `.catch()` to the plugin dev server async IIFE in `dev-server-middleware.ts` so fatal middleware setup errors are logged instead of becoming unhandled rejections that crash the child process.

  This prevents the scenario where a TYPE-001 error in one plugin's MF DTS plugin would, within 1-2 minutes, cascade via `EISDIR` into killing the UI and all other plugins simultaneously.

- Updated dependencies [03bb4a0]
  - every-plugin@2.5.4

## 1.8.12

### Patch Changes

- ae127c6: Fix dev session process failure race condition and boot-up resilience

  - Prevent double-completion of `readyDeferred` when a process fails by treating `"error"` as a terminal state in both the exit handler and the log-line handler.
  - Make `awaitReady` resilient so a single failed process (e.g. a plugin with a TypeScript build error) no longer aborts the entire boot-up sequence; the host and other services continue starting.

## 1.8.11

### Patch Changes

- 6dff104: Remove artificial startup timeout, fix TCP false-positive, and auth pglite initialization

  - `packages/everything-dev/src/dev-session.ts`: Remove the hardcoded 30-second `awaitReady` timeout so the host genuinely waits until local plugins (auth, api, template) finish rspack compilation and serve their remote entry.
  - `packages/everything-dev/src/orchestrator.ts`: Remove the TCP-port fallback in `spawnDevProcess` readiness probing. A plugin is now only considered "ready" when its HTTP endpoint returns 200, eliminating false positives where rspack opens its listen port before compilation is complete.
  - `plugins/auth/src/db/driver.ts`: Add `mkdirSync(..., { recursive: true })` before initializing `@electric-sql/pglite`, fixing "PGlite failed to initialize properly" errors caused by PGlite's internal non-recursive `mkdirSync`.

## 1.8.10

### Patch Changes

- 2e79fea: Fix init config ordering, parent plugin leakage, auth pglite resolution, and plugin selection

  - `packages/everything-dev/src/cli/init.ts`: Fix `bos.config.json` key ordering so `extends` is always first and trailing group (`app`, `plugins`, `shared`) is last. Prevent parent plugin leakage by writing `"plugins": {}` instead of deleting the key when no plugins are selected.
  - `packages/everything-dev/src/cli/prompts.ts`: Remove `registry` from `AVAILABLE_PLUGINS` since `.templatekeep` only includes `plugins/_template/**`.
  - `plugins/auth/package.json`, `host/package.json`, `package.json`: Move `@electric-sql/pglite` to runtime `dependencies` so the auth plugin can resolve it when loaded remotely via Module Federation.

- 2e79fea: Fix `syncApiContractBridge` to correctly include local plugins in generated contract types. Previously, plugins with `local:` development paths were skipped because the sync script checked `!plugin.url` — but local plugins intentionally have empty URLs. The guard now checks `!plugin.url && !plugin.localPath`, allowing the contract sync to read `src/contract.ts` directly from disk for locally-developed plugins.

## 1.8.9

### Patch Changes

- fea84e1: Fix `bos upgrade` destroying local `bos.config.json` and crashing on missing plugin directories

  - Guard `syncApiContractBridge` against empty plugin URLs when local directories are missing and no production URL is configured, preventing `fetch() URL is invalid` crashes
  - Make `syncTemplate` merge `bos.config.json` instead of overwriting, preserving local key order and values
  - New template keys are inserted before the canonical trailing group (`app`, `plugins`, `shared`) with `shared` always last
  - `extends` is always preserved as the first key
  - `personalizeConfig` now respects `mode: "sync"` to avoid stripping `production`, `integrity`, `ssr`, and `ssrIntegrity` during upgrades

## 1.8.8

### Patch Changes

- 543c595: Buffer startup and streaming view headers into single console.log writes.

  Replaces scattered `console.log()` calls in `bos start` summary and
  `renderStreamingView` header/ready block with single buffered strings.
  Prevents stdout interleaving when multiple streams write concurrently
  in non-interactive / Docker / CI environments.

## 1.8.7

### Patch Changes

- ac564ad: Fix `resolveWorkspaceTarget` to respect `development` path for app entries.

  Previously, app entries (host, ui, api, auth) were hardcoded to `${configDir}/${key}`, ignoring the `development` field in `bos.config.json`. This caused the auth plugin to be skipped during deploy because it lives at `plugins/auth/` rather than the workspace root.

  Now, if an app entry has a `development` field (e.g., `"local:plugins/auth"`), the path is resolved correctly before falling back to the hardcoded root path.

- ac564ad: Improve `bos start` non-interactive logging and startup summary.

  - Add a clear startup summary showing Config Source (with clickable FastKV URL when loading from registry), Account, Domain, and loaded Modules (HOST, UI, API, AUTH).
  - Consolidate warnings (missing secrets, CORS_ORIGIN defaulting) into the summary instead of scattered log lines.
  - Expand `LOG_NOISE_PATTERNS` to suppress host-internal chatter: Module Federation loading, `[IntegrityMonitor]`, `[Plugins]` internals, separator dumps, and empty `{}` lines.
  - Skip whitespace-only lines in `renderStreamingView` to prevent blank log output.

## 1.8.6

### Patch Changes

- a0c5784: Upgrade `@hono/node-server` to `^2.0.1` across host and everything-dev packages.

  Bump dev dependencies group:

  - `@biomejs/biome` `2.4.10` → `2.4.14`
  - `@effect/language-service` `^0.84.3` → `^0.85.1`
  - `@electric-sql/pglite` `^0.2.0` → `^0.4.5`
  - `@vitest/ui` `4.1.2` → `4.1.5`

- Updated dependencies [a0c5784]
  - every-plugin@2.5.3

## 1.8.5

### Patch Changes

- Updated dependencies [a38288d]
  - every-plugin@2.5.2

## 1.8.4

### Patch Changes

- 5a31eff: Remove noisy `[SRI] Integrity verified for ...` console.log from `verifySriForUrl`.

  The success log fired on every integrity check (plugin loads, SSR boot, and periodic production monitor), producing excessive output. Failures still throw descriptive errors. Silent success, loud failure.

- Updated dependencies [f185a6c]
  - every-plugin@2.5.1

## 1.8.3

### Patch Changes

- edb7258: Fix `resolveContractSource` localPath truthiness bug caused by Zod optional keys.

  Zod includes optional keys as `undefined` on parsed objects, which made the `localPath` truthiness checks in `resolveContractSource` evaluate to `false` even when the key was present. This caused the contract-source resolver to skip local fallbacks for `api` and `auth` keys and incorrectly fall through to `remoteContractSource` with an empty base URL, producing `fetch() URL is invalid` during postinstall.

  Changed the gate conditions for `api` and `auth` keys to always enter their local-handling blocks, and switched the inner/localPath checks from truthiness to explicit `!= null` plus empty-string guards.

- 516376e: Make Module Federation shared dependencies config-driven and fix Docker production runtime crash.

  **Problem:** `every-plugin` hardcoded `drizzle-orm` and `better-auth` as shared MF deps, but these are app-specific packages. In Docker's isolated linker mode, `import("drizzle-orm")` from `every-plugin` failed because the generic framework package does not declare them as dependencies.

  **Solution:**

  - **Core shared deps** (`every-plugin`, `effect`, `zod`, `@orpc/contract`, `@orpc/server`) remain hardcoded in `every-plugin` — these are what the framework itself needs.
  - **App-specific shared deps** moved to `bos.config.json` under `shared.plugins` (same shape as existing `shared.ui`).
  - `ModuleFederationService` now accepts runtime `appShared` config via Effect Context (`AppSharedDepsTag`) and dynamically imports configured packages with `import(name)`.
  - `PluginRuntimeConfig` gains optional `shared` field; `PluginService.Live` threads it through the layer chain.
  - `RuntimeConfigSchema` validates `shared.plugins` alongside `shared.ui`.

  **Build-time cleanup:**

  - Removed `better-auth`/`drizzle-orm` from `pluginSharedDependencies` in `packages/every-plugin/src/build/shared-deps.ts`.
  - Host `rsbuild.config.ts` now merges `bosConfig.shared.plugins` into build-time shared deps.

  **Production startup hardening:**

  - Added preflight validation in `bos start`: checks `shared.plugins` packages are resolvable, validates required secrets from auth/api/plugin configs, warns on missing values.
  - `CORS_ORIGIN` defaults to `https://<config.domain>` when unset in production.
  - Fixed empty error messages in plugin loading by adding `formatError()` helper that properly extracts Effect Cause chains.
  - Removed duplicate secret warnings from `secretsFromEnv` — consolidated in pre-startup validation.

  **Files changed:**

  - `packages/every-plugin/src/runtime/mf-config.ts`
  - `packages/every-plugin/src/runtime/services/module-federation.service.ts`
  - `packages/every-plugin/src/runtime/services/plugin.service.ts`
  - `packages/every-plugin/src/runtime/index.ts`
  - `packages/every-plugin/src/types.ts`
  - `packages/every-plugin/src/build/shared-deps.ts`
  - `packages/everything-dev/src/types.ts`
  - `packages/everything-dev/src/plugin.ts`
  - `host/src/services/plugins.ts`
  - `host/rsbuild.config.ts`
  - `bos.config.json`

- Updated dependencies [516376e]
  - every-plugin@2.5.0

## 1.8.2

### Patch Changes

- Updated dependencies [b20445f]
  - every-plugin@2.4.3

## 1.8.1

### Patch Changes

- Updated dependencies [fac9cf6]
  - every-plugin@2.4.2

## 1.8.0

### Minor Changes

- e53af6e: Add CSP with feature flag, integrity registry, on-chain attestation, and safe plugin client factory

  CSP: Add `CSP_STRICT` const (default false) that toggles between relaxed mode (`'unsafe-inline'` + `'unsafe-eval'`) and strict mode (nonce + `'strict-dynamic'`). Relaxed mode is the default because Module Federation requires `'unsafe-eval'`, making strict inline script enforcement moot. All other CSP directives (object-src, base-uri, frame-ancestors, connect-src, etc.) remain enforced regardless of mode. When strict mode is enabled, nonces are injected into HTML script tags and the runtime config.

  Integrity: Add `IntegrityRegistry` class for SRI hash tracking, `installIntegrityFetchHook` for MF lifecycle fetch interception, `verifyConfigAgainstChain` for on-chain attestation checks, and `startIntegrityMonitor` for periodic background re-verification.

  Safety: Wrap plugin client factories with `createSafeClientFactory` to prevent arbitrary context injection. Merge CSP headers into SSR responses.

- 0a67206: Refactor dev orchestrator to service-descriptor architecture; add NEAR auth contract routes (nonce, verify, profile, relay, view); consolidate session queries in UI; add source-map devtool for plugin builds
- 34207e4: Reorganize dev port assignments: host=3000, api=3001, auth=3002, ui=3003, ui-ssr=3004, plugins=3010+

  Fix dev TUI display: host always shows "running" with port, remote non-host services show "loaded" without port. Strip ANSI codes from log files, only tag stderr as [ERR] when content is actually error-like, and replace Effect.logInfo with console.log in host logger for clean output.

### Patch Changes

- Updated dependencies [0a67206]
  - every-plugin@2.4.1

## 1.7.2

### Patch Changes

- 3ce93d9: `bos upgrade` now bumps `every-plugin` and `everything-dev` in **all workspace `package.json`s**, not just the root. It also updates `peerDependencies` and `workspaces.catalog` while correctly skipping `workspace:*` and `catalog:` references.

## 1.7.1

### Patch Changes

- 1744ec3: Remove duplicate `zod` from `dependencies` (already in `peerDependencies`). Add `@tanstack/router-plugin>zod` override to root `package.json` so the TanStack Router plugin resolves `zod` v3 instead of the hoisted v4 during build.

## 1.7.0

### Minor Changes

- ab0a308: Move auth from plugin to app-level infrastructure with oRPC contract generation

  Auth is now `app.auth` in bos.config.json instead of `plugins.auth`. The host loads the auth plugin as Phase 0 (app-level infrastructure) before other plugins. Session resolution and auth HTTP handler are provided through the auth plugin's oRPC client and initialized context, eliminating direct Better Auth coupling in the host. The `syncApiContractBridge` now generates typed auth contract clients in `api/src/plugins-client.gen.ts` and `ui/src/api-contract.gen.ts`, enabling plugins to call auth routes via `services.plugins.auth()` instead of importing the raw `Auth` type.

- 368c872: Improve plugin lifecycle cleanup, add additionalExports, and share BosConfigInput

  Plugin shutdown now logs warnings instead of silently swallowing errors. DB layers use Effect acquireRelease for proper connection cleanup. Build system supports additionalExports for bundling extra type files. BosConfigInput is now exported from everything-dev/types for shared use. Registry plugin validates private key format before creating relay clients.

- c0452e7: Renamed `productionIntegrity` to `integrity` across all schemas, build configs, and `bos.config.json`. Added `name` and `version` fields to `BosPluginRef`. Enhanced `bos plugin add` with `bos://account/plugins/name` registry resolution, manifest validation, and automatic integrity computation. Enhanced `bos plugin publish` with manifest validation, integrity computation, and FastKV plugin registry writes. Added generic KV routes (`kvGet`, `kvList`, `kvPrepareWrite`, `kvRelayWrite`) to the registry plugin.

### Patch Changes

- 069cb6a: Upgrade better-near-auth from local file import to published v1.0.0

  Switches the workspace catalog entry from `file:../../lib/better-near-auth` to `^1.0.0`, consuming the official npm release. The v1.0.0 package already includes the near-kit + @hot-labs/near-connect migration and the relay API shape used by the gateway page, so no source code changes are required.

  - `relayer: {}` in server config continues to use all defaults (ephemeral auto-generated keypair)
  - Client `siwnClient({ recipient, networkId })` remains valid
  - `auth.near.buildSignedDelegateAction()` and `auth.near.relayTransaction({ payload })` APIs unchanged

- c038761: Move consumer workflow templates from `.templates/` to `.github/templates/` and update prefix logic so `.github/templates/` is replaced with `.github/` on copy
- Updated dependencies [368c872]
  - every-plugin@2.4.0

## 1.6.0

### Minor Changes

- d96b5d3: Enforce effect and zod as singleton shared dependencies across Module Federation runtime

  - Add `effect` and `zod` as direct dependencies in api, host, and ui packages with catalog-pinned exact versions
  - Move `every-plugin` from devDependencies to dependencies in api and ui (runtime import)
  - Add `effect` and `zod` to `bos.config.json` `shared.ui` as singleton MF shared deps to prevent duplicate runtime instances
  - Pin `effect`, `zod`, and `@orpc/*` to exact versions in workspace catalog and add overrides to eliminate version drift
  - Unify `@orpc/*` version refs across api, host, and ui to use catalog instead of mixed ranges
  - Update `every-plugin` mf-config to resolve effect/zod versions from installed packages instead of hardcoded ranges
  - Merge `overrides` field in sync flow's `mergePackageJson` to preserve user overrides during upgrade

### Patch Changes

- Updated dependencies [d96b5d3]
  - every-plugin@2.3.0

## 1.5.0

### Minor Changes

- 8582862: Add plugin-owned routes via `routes` field in `bos.config.json`, protect user-owned files on upgrade, resolve `catalog:` refs

  **Plugin routes:**

  - Each plugin in `bos.config.json` can declare a `routes` array (e.g. `"routes": ["ui/src/routes/_layout/apps/**"]`)
  - During init, only routes for selected plugins are copied
  - During sync, routes are dynamically included/excluded based on the child project's plugin config
  - Removed plugin-owned routes from `.templatekeep` — they're now managed via `routes`

  **Upgrade protection (`.templatesync-exclude`):**

  - `ui/src/components/**` and `ui/src/styles.css` — never overwritten
  - `ui/src/routes` — managed dynamically via plugin `routes`; removed blanket `ui/src/routes/**` exclude so enabled plugin routes can sync
  - `api/src/contract.ts`, `api/src/index.ts`, `api/src/db/schema.ts` — core business logic protected
  - `api/drizzle.config.ts`, `api/tsconfig.*` — project-specific config protected
  - `api/package.json`, `api/plugin.dev.ts`, `api/rspack.config.js` now syncable on upgrade (with package.json merge)

  **`catalog:` resolution:**

  - `resolveCatalogRefs: true` during init — `catalog:` version refs are resolved to actual versions so consumer projects don't need a workspace catalog

- 8582862: Redesign `bos init` flow and improve `bos sync`/`bos upgrade` safety

  **Init prompt redesign:**

  - Domain is now the first prompt
  - Single "Extend from" field accepts `account/gateway` format (e.g. `dev.everything.near/everything.dev`) instead of separate prompts
  - Plugin selection prompt with toggle-by-number UI; only `_template` is selected by default, `registry` is opt-in
  - Directory defaults to full domain name (e.g. `sample.com`)
  - Output shows relative directory path instead of absolute

  **Plugin handling:**

  - Only selected plugins are copied, configured in `bos.config.json`, and included in workspaces
  - `bos sync` filters plugin files based on the child project's `bos.config.json` plugins list
  - `plugins/registry/**` removed from `.templatekeep`; `plugins/_template/**` is the only plugin carried by default

  **Sync/upgrade safety:**

  - `.templatesync-exclude` now protects all API config files: `drizzle.config.ts`, `package.json`, `plugin.dev.ts`, `rspack.config.js`, `tsconfig.json`, `tsconfig.contract.json`
  - `.github/workflows/**` added to `.templatekeep` so CI workflows carry forward
  - `.gitignore` added to `.templatekeep`

### Patch Changes

- 8582862: Allow `api/package.json`, `api/plugin.dev.ts`, and `api/rspack.config.js` to sync on upgrade with package.json merge logic that preserves project-specific deps and scripts; protect `ui/src/components/**` and all `api/src/**` from sync overwrite
- 8445bc2: Fix `bos init` output: default directory to full domain name instead of first segment, and show relative path instead of absolute
- 8582862: Add helpful merge guidance to upgrade and sync output, use `.github/templates/` directory for consumer workflows

  **Upgrade/sync output:**

  - "Upgrade successful" with categorized guidance: never overwritten (safe), replaced (review), merged (deps preserved), skipped (already yours)
  - Sync output includes similar review prompt when files are updated

  **Consumer workflow templates (`.github/templates/`):**

  - `release-sync.yml` — build, deploy, publish, Docker (no monorepo-specific steps)
  - `ci.yml` — lint, typecheck, Docker build
  - `dependabot.yml` — dependency updates
  - `.github/templates/` prefix replaced with `.github/` on copy so files land at correct paths

  **Sync exclude refinements:**

  - Removed `AGENTS.md`, `api/drizzle.config.ts`, `api/tsconfig.*` from exclude — these are replaced/merged on upgrade
  - Only core business logic remains protected: `api/src/contract.ts`, `api/src/index.ts`, `api/src/db/schema.ts`

- 8582862: Add consumer-friendly workflow templates (`.github/templates/`), remove AGENTS.md and API config from sync exclude, add `routes` to plugin schema

  **Workflow templates:**

  - `.github/templates/workflows/release-sync.yml` — consumer build/deploy/publish pipeline (no monorepo-specific steps)
  - `.github/templates/workflows/ci.yml` — consumer lint/typecheck/docker workflow
  - `.github/templates/dependabot.yml` — consumer dependency updates
  - `.github/templates/` prefix is replaced with `.github/` on copy so files land at correct paths

  **Sync exclude changes:**

  - Removed `AGENTS.md` — synced on upgrade, user can merge or revert
  - Removed `api/drizzle.config.ts`, `api/tsconfig.json`, `api/tsconfig.contract.json` — replaced/merged on upgrade
  - Only `api/src/contract.ts`, `api/src/index.ts`, `api/src/db/schema.ts` remain protected (core business logic)

  **Schema:**

  - Added `routes` field to `BosPluginRefSchema` — each plugin can declare route patterns it owns

## 1.4.1

### Patch Changes

- ab66f0d: Add `@libsql/client` to root dependencies so `bos init` carries it forward to consumer projects, fixing Module Federation resolution error when loading remote host

## 1.4.0

### Minor Changes

- fd85af1: Add `bos sync`, `bos upgrade`, and `bos status` commands; redesign `bos init` prompts

  **New commands:**

  - `bos sync` — Sync template files from parent project with hash-based change detection, file backup, and local exclusion support
  - `bos upgrade` — Upgrade `everything-dev` and `every-plugin` packages from npm, then auto-sync template files
  - `bos status` — Show project health: extends ref, package versions, update availability, last sync time, .env status, parent reachability

  **Breaking changes to `bos init`:**

  - `account` → `extendsAccount` (parent NEAR account)
  - `gateway` → `extendsGateway` (parent gateway)
  - `name` → `account` (new project's NEAR account)
  - `destination` → `directory` (target directory)
  - Prompt order changed: domain first, then account/directory auto-derived from domain, extends shown last
  - Validates extends reference on-chain before downloading tarball
  - Writes `.bos/sync-snapshot.json` for future sync baseline

  **Other improvements:**

  - `.templatesync-exclude` defines user-owned files (routes, api contract, db schema) that sync never overwrites
  - `.bos/sync-local-exclude` lets projects add their own sync exclusions
  - Sync backs up files to `.bos/sync-backup/` before overwriting
  - `.bos/sync-snapshot.json` unignored from `.gitignore` for team sharing
  - Init next steps now show `cp .env.example .env` and `bun run dev`

### Patch Changes

- fd85af1: Fix first publish failure: wrap FastKV verification in try/catch so a valid txHash is accepted as proof of success when config doesn't exist yet on-chain

## 1.3.7

### Patch Changes

- 71bbd2d: Fix init template: add missing `postcss.config.mjs`, `ui/src/assets/**`, integrations, and `_authenticated` route children; remove phantom entries; add `api-contract.gen.ts` stub generation; strip `development` exports from published every-plugin; align `zod` dependency to `^4.3.6` to match every-plugin shared scope

## 1.3.6

### Patch Changes

- 466664d: Fix init template: add missing `postcss.config.mjs`, `ui/src/assets/**`, integrations, and `_authenticated` route children; remove phantom entries; add `api-contract.gen.ts` stub generation; strip `development` exports from published every-plugin
- Updated dependencies [466664d]
  - every-plugin@2.2.6

## 1.3.5

### Patch Changes

- f276764: Fix Docker image to install framework packages from npm instead of local symlinks
- Updated dependencies [f276764]
  - every-plugin@2.2.5

## 1.3.4

### Patch Changes

- Updated dependencies [ce2c9fe]
  - every-plugin@2.2.4

## 1.3.3

### Patch Changes

- 2b86efd: Fix npm manifests — resolve workspace/catalog refs for published packages
- Updated dependencies [2b86efd]
  - every-plugin@2.2.3

## 1.3.2

### Patch Changes

- 1859d7f: Fix npm trusted publishing provenance verification by aligning package repository metadata with the GitHub repository URL.
- Updated dependencies [1859d7f]
  - every-plugin@2.2.2

## 1.3.1

### Patch Changes

- Updated dependencies [01aec75]
  - every-plugin@2.2.1

## 1.3.0

### Minor Changes

- 5edf2fa: Rewrite package exports to dual conditional format (`development` → source, default → dist). Add `buildEverythingDevQuietly()` to CLI to ensure dist is built before workspace builds. Add missing tsdown entries for `every-plugin/orpc/client` and `every-plugin/orpc/openapi`. Add `prepublishOnly` and `customConditions: ["development"]` to all consumer tsconfigs. Move re-exported `@orpc/*` packages to `peerDependencies` in `every-plugin`.
- b666191: Restructure Docker build and release pipeline

  - **Multi-stage Docker build** excludes `packages/` from the final image. The builder stage resolves `workspace:*` refs to npm versions (via `scripts/resolve-workspace-refs.ts`), installs from npm, then the final stage copies only app code + node_modules.
  - **Release pipeline** is now a single sequential job: npm publish gates Zephyr deploy and Docker build. If npm publish fails, nothing else runs.
  - **Start command** uses `bos start` (binary from npm) instead of `bun packages/everything-dev/cli.js`. Account and domain are read from `bos.config.json`.
  - **`everything-dev` and `every-plugin`** moved to `dependencies` in root `package.json` (runtime deps in Docker).
  - **`docker.yml`** is now `workflow_dispatch` only — the release workflow builds Docker inline.

### Patch Changes

- Updated dependencies [5edf2fa]
  - every-plugin@2.2.0

## 1.2.0

### Minor Changes

- cffb977: Add `bos init` command for scaffolding new projects from any bos-configured repo template
- d4df05d: ## Infrastructure: CI optimization, Docker hardening, staging environments, config-driven architecture

  ### CI/CD improvements

  - **Consolidated lint + typecheck** into a single job (was 2 sequential), removing ~1-2 minutes per CI run
  - **Replaced `bun lint` + `bun format:check`** with single `biome ci .` command
  - **Pinned Bun version** to `"1.4"` in all workflows (was `latest`)
  - **Added native caching** via `setup-bun@v2` cache option (removed redundant `actions/cache`)
  - **Upgraded `actions/checkout`** from v6 to v4
  - **Parallelized typecheck** across packages using background processes (`& wait`)
  - **Staging deployment workflow** (`.github/workflows/staging.yml`) — builds `:staging` image on merge to main
  - **Preview deployment workflow** (`.github/workflows/preview.yml`) — builds `:pr-N` image per PR, comments preview URL
  - **CI workflows read domain from `bos.config.json`** via `jq` instead of hardcoding

  ### Docker hardening

  - **Non-root user**: Container now runs as `appuser` (UID 1001) instead of root
  - **Layer caching**: Dependencies installed before source code copy for better cache hits
  - **Bun 1.4**: Updated base image from `oven/bun:1.3.9-alpine` to `oven/bun:1.4-alpine`
  - **Added `curl` and `/health` healthcheck** with 30s interval
  - **Removed `Dockerfile.dev`**: Development flow uses `bos dev`, not a dev Docker image
  - **Added `railway.json`** for Railway deployment configuration with health checks

  ### Staging environment support

  - **Added `staging` field** to `BosConfigSchema` for staging domain configuration
  - **Added `--env` flag** to CLI start command supporting `production` and `staging` environments
  - **Updated `start` script** to accept `APP_ENV` environment variable for environment selection
  - **Staging mode** sets `GATEWAY_DOMAIN` from `config.staging.domain` and labels process as "Staging Mode"

  ### Config-driven architecture

  `bos.config.json` is now the single source of truth. All hardcoded values have been eliminated in favor of deriving from config at runtime or build time:

  - **Removed hardcoded defaults** from `package.json` start script — `--account` and `--domain` no longer have shell fallbacks; config is read from `bos.config.json`
  - **`BETTER_AUTH_URL`** now defaults to `config.hostUrl` instead of hardcoded `localhost:3000`
  - **`fastkv.ts`** mainnet fallback uses the actual `accountId` parameter instead of hardcoded `"dev.everything.near"`
  - **Host page title** uses `config.domain` instead of hardcoded `"everything.dev"`
  - **UI app name** is injected at build time from `bos.config.json` via rsbuild `source.define` (was hardcoded `"everything.dev"` in 15+ route files)
  - **UI `about.tsx`** registry query params use `activeRuntime.accountId`/`gatewayId` instead of hardcoded values

  ### Breaking changes

  - `BOS_ACCOUNT` and `GATEWAY_DOMAIN` are no longer default-encoded in Docker image — config comes from `bos.config.json`
  - Docker `CMD` no longer passes `--account` / `--domain` — use `APP_ENV` env var to switch environments
  - `BosConfigSchema` now includes optional `staging` field — existing configs are unaffected
  - `StartOptionsSchema` now includes optional `env` field — existing invocations are unaffected
  - UI `branding.ts` `APP_NAME` now reads from `import.meta.env.APP_NAME` with `"everything.dev"` fallback

- d1a56cb: ## API pluginsClient: in-process plugin composition

  The API plugin receives a `pluginsClient` map of typed client factories via `createPlugin.withPlugins<PluginsClient>()`, enabling in-process calls to other plugin routers without HTTP roundtrips.

  - **New**: `createPlugin.withPlugins<P>()` on `every-plugin` — pre-binds the plugins type generic, eliminating the `plugins: null as unknown as P` hack
  - **New**: Generated types now live alongside their consumers — `api/src/plugins-client.gen.ts` and `ui/src/api-contract.gen.ts` instead of `.bos/generated/`
  - **New endpoint**: `GET /api/demo/plugins` — demonstrates variable flow from `bos.config.json` and in-process plugin client usage
  - **Config-driven**: API variables (`app.api.variables`) and plugin variables (`plugins.{key}.variables`) configured in `bos.config.json`
  - **Generic host**: No plugin-specific code in the host — it loads plugins from config and injects client factories

  ### Usage

  ```typescript
  import type { PluginsClient } from "./plugins-client.gen";

  export default createPlugin.withPlugins<PluginsClient>()({
    initialize: (config, plugins) =>
      Effect.sync(() => ({
        plugins,
        demoMessage: config.variables.demoMessage,
      })),
    createRouter: (services, builder) => ({
      pluginDemo: builder.pluginDemo.handler(async () => {
        const status = await services.plugins.registry().getRegistryStatus();
        return {
          apiVariable: services.demoMessage,
          registryStatus: status,
          availablePlugins: Object.keys(services.plugins),
        };
      }),
    }),
  });
  ```

- 7e1286a: ## Security hardening: SRI integrity, CORS tightening, and config cleanup

  ### Subresource Integrity (SRI) for remote entries

  - **New `everything-dev/integrity` module** with `computeSriHash`, `computeSriHashForUrl`, and `verifySriForUrl` — single source of truth for all integrity operations
  - **Deploy hooks** now compute SHA-384 hashes of `remoteEntry.js` and write `productionIntegrity`/`ssrIntegrity` to `bos.config.json` on deploy
  - **Client-side SRI**: `<script>` tags for remote entries now include `integrity` and `crossorigin="anonymous"` attributes
  - **Server-side SRI verification** before loading SSR modules, API plugins, and UI federation remotes
  - **Integrity plumbing**: `productionIntegrity` and `ssrIntegrity` fields flow through `BosConfig` → `RuntimeConfig` → `ClientRuntimeConfig` → HTML rendering

  ### CORS hardening

  - **`host/src/services/auth.ts`**: Better Auth `trustedOrigins` now falls back to `[hostUrl, ...uiUrl]` instead of `[]` when `CORS_ORIGIN` is unset, aligning with Hono CORS middleware
  - **`host/src/program.ts`**: Production warning when `CORS_ORIGIN` is unset; fixed bug where empty `uiConfig.url` could be included as a CORS origin
  - **`packages/everything-dev/src/host.ts`**: CORS origins now include UI URL in fallback; production warning added
  - **Production warning** added for missing `BETTER_AUTH_SECRET`

  ### Config / type cleanup

  - **Removed `resolvedConfig` and `canonicalConfigUrl`** from `ClientRuntimeInfo` — these leaked arbitrary config data to the client
  - **Renamed `ActiveRuntimeInfo`** to `ClientRuntimeInfo` everywhere for consistency
  - **Deduplicated `SharedDepConfigSchema`** — now an alias for `SharedConfigSchema`
  - **Added `productionIntegrity`** to `BosConfigInput` interface, removing `as any` cast
  - **Added `testnet`** to `BosConfigSchema`

  ### Bug fixes

  - Fixed trailing slash inconsistency in host's SSR URL construction
  - Fixed SRI integrity check being inside Effect retry scope (now fails fast, only module loading is retried)
  - Added `integrity` verification to API plugin loading (`everything-dev/src/api.ts` and `host/src/services/plugins.ts`)

  ### Breaking changes

  - `ActiveRuntimeInfo` type removed — use `ClientRuntimeInfo`
  - `resolvedConfig` and `canonicalConfigUrl` removed from `ClientRuntimeInfo`
  - `BetterAuth` `trustedOrigins` default changed from `[]` to `[hostUrl, ...uiUrl]`

### Patch Changes

- 96a492e: Fix bos init: add interactive prompts, fix --with-host, separate noInstall/noInteractive

  - `account` and `gateway` are now optional — running `bos init` without them shows interactive prompts defaulting to `dev.everything.near` / `everything.dev`
  - `--with-host` now correctly copies host files (was broken: `.templatekeep` doesn't include `host/**`)
  - `--no-install` no longer implied by `--no-interactive` — they are independent controls
  - `name` and `domain` fall back to `account` / `gateway` when not provided, so generated `bos.config.json` is personalized instead of retaining parent values
  - Prompts for project directory name (defaults to gateway)

- Updated dependencies [8e378e3]
- Updated dependencies [d1a56cb]
  - every-plugin@2.1.0

## 1.1.0

### Minor Changes

- 5524246: Refactor CLI and plugin orchestration: remove standalone `packages/cli`, absorb its responsibilities into `everything-dev`, restructure the BOS plugin and contract generation pipeline, overhaul the API registry, and update the plugin build system with a new rspack config format and data-URI fix.

### Patch Changes

- Updated dependencies [5524246]
  - every-plugin@2.0.0

## 1.0.3

### Patch Changes

- 1cea1e1: Fix mixed content errors when behind reverse proxy (Railway, etc.)

  Added support for `X-Forwarded-Proto` and `X-Forwarded-Host` headers to correctly determine the request URL when the server is behind a reverse proxy. This fixes mixed content errors where HTTPS pages were making HTTP API requests.

  Also added `secureHeaders` middleware for additional security headers (X-Content-Type-Options, X-Frame-Options, etc.).

## 1.0.2

### Patch Changes

- 53ac5f1: Fix CLI shutdown and streamed process output so terminal formatting stays intact during interactive runs and progress updates.

## 1.0.1

### Patch Changes

- 20cb357: Add a local `bos key publish` command for creating a restricted publish key and make publish fall back to local keychain signing when no plaintext key is provided.

## 1.0.0

### Major Changes

- f080b87: Release v1.0.0 of the everything-dev toolchain.

  - Promote api, ui, everything-dev, and every-plugin to stable 1.0.0
  - Promote the plugin template package to stable 1.0.0

### Minor Changes

- 9cb973d: Abstract UI runtime into everything-dev package

  - Moved router creation, SSR rendering, and hydration into everything-dev/ui
  - Split package exports into ./ui/client (browser-safe) and ./ui/server (SSR)
  - Added networkId derivation from account suffix (testnet/mainnet)
  - Created canonical ui/src/app.ts barrel for apiClient, authClient, runtime helpers
  - Deleted ui/src/remote/\* indirection layer
  - Added API contract manifest with checksum for type sync
  - Added everything-dev types sync CLI command

### Patch Changes

- 44393e7: Fix published app discovery and FastKV publish flow so registry reads use the stored manifest data, publish can succeed after FastKV indexing, and the app explorer links directly to the FastKV config record.
- 44393e7: Add plugin support with improved module federation service, shared dependencies handling, and auth client integration
- 44393e7: Refresh the splash-based social metadata and brand assets so the UI ships a stable preview image and matching black-dot favicon set.
- 44393e7: Add under construction page with NEAR CLI integration for session management and development tooling
- Updated dependencies [44393e7]
- Updated dependencies [f080b87]
  - every-plugin@1.0.0
