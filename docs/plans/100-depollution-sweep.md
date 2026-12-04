# Plan 100: De-pollution sweep — one name for the release pin, no living retirements, docs that teach `bos init` (#1340, #1351, #1348; #1315 deferred)

> **Executor instructions**: Follow this plan step by step. This is mostly a
> mechanical sweep with exact targets — verify each grep gate before moving on. STOP
> conditions at the bottom. Update the `docs/plans/README.md` status row when done
> unless your dispatcher maintains the index.
>
> **Drift check (run first)**: `git diff --stat a3d35ae7..HEAD -- packages/everything-dev/src/services/registry/resolution.ts packages/everything-dev/src/services/deploy/ packages/everything-dev/skills/ .agents/skills/everything-dev-app/ plugins/docs/tsconfig.json AGENTS.md`
> On mismatch, re-locate the exact lines with the greps below before editing; STOP if
> the vocabulary has already been swept.

## Status

- **Priority**: P2
- **Effort**: S-M
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs / tech-debt / dx
- **Planned at**: commit `a3d35ae7`, 2026-12-04
- **Issues**: https://github.com/everything-project/everything-dev/issues/1340, https://github.com/everything-project/everything-dev/issues/1351, https://github.com/everything-project/everything-dev/issues/1348

## Why this matters

Retired vocabulary is not cosmetic debt — it actively teaches agents and authors the
wrong model, and each miss costs a wasted cycle:

- The `everything-dev-app` skill tells agents to pin `platform:`; the schema retired
  `platform` in favor of `release:`; an agent following the skill pins the dead word
  and the pin silently resolves to nothing (one wasted boot cycle before a loud
  failure teaches the right word). GLOSSARY.md already lists "platform pin" as an
  avoid-term — the skills and five CLI error strings never got the memo.
- The retired `plugin.dev.ts` probe in rc.46 *caused an author to create a file under
  the retired name*, which current main then refuses to load — the retirement caused
  the confusion it exists to prevent. Main fixed the probe; leftovers remain in a
  tsconfig include and published skill artifacts.
- An agent arriving from another tool hand-wrote an entire app (~25 files) instead of
  running `bos init`, then spent hours rediscovering what the scaffolder produces —
  because nothing an author reads first says "never hand-write an app" or explains
  the two app shapes.

## Current state (exact targets)

### `platform:` → `release:` vocabulary (#1340)

Schema is authoritative: `packages/everything-dev/src/descriptor/schema.ts:123-129` —
`release` (:124) + `platform` kept only so pre-`release:` files still parse, with
strict gates failing it via the migration hint
(`services/scaffold/upgrade-migration.ts:56,79-80`). GLOSSARY.md:87-89 defines
**Release pin** and lists "platform pin" as retired. Already-correct example:
`packages/everything-dev/src/handlers/deploy.ts:45-58` ("unknown authored key
`platform` — run `bos upgrade` to migrate your config to `release:`").

Outdated CLI error strings:
- `packages/everything-dev/src/services/registry/resolution.ts:684` —
  `` `platform pin "${authored}": not a supported release pin …` ``
- `resolution.ts:339` — `platform range "${range}": …`
- `resolution.ts:764` — `platform pin ${query.release}: the version record read failed …`
- `packages/everything-dev/src/services/deploy/composition.ts:178` and `:198` —
  "realigns the platform pin" / "realign your platform pin with bos deploy"
- `packages/everything-dev/src/services/deploy/legs.ts:281` — `platform pin ${…} resolved but …`

Outdated skill text:
- `.agents/skills/everything-dev-app/SKILL.md:36` — "One platform pin … `platform: "<framework-version>"` … `bos platform manifest`" (the installed copy; the published twin is `packages/everything-dev/skills/everything-dev-app/` — check whether it carries the same text and fix both)
- `packages/everything-dev/skills/extends-config/SKILL.md:170` ("Stamps/moves the `platform` pin"), :199 (field list item "10. `platform`") — :36 is a marked historical note, keep
- `packages/everything-dev/skills/init-upgrade/SKILL.md:163` ("derives the child's `platform` field"), :173 ("Stamp the new `platform` pin"), :203 (heading "the `platform` pin"), :357 ("re-pins `platform`") — :205 already says the authored key is `release:`
- `packages/everything-dev/skills/cli-reference/SKILL.md:108` ("moving the `platform` pin"), :120 ("diffs the recorded `platform` pin") — :207 already correct
- `packages/everything-dev/skills/publish-sync/SKILL.md:88` ("re-pins the child's `platform` field"), :93 ("the `platform` pin and the catalog"), :149 (field list "`platform` — the framework release pin")

Historical mentions that must stay: `docs/adr/0021-universal-runtime-image.md:182`,
CHANGELOGs, `.changeset/*`.

### `plugin.dev.ts` retirement leftovers (#1351)

Verified inventory (35 repo matches; keep-list first):
- **Keep (behavior)**: fail-loud-on-presence guards `packages/every-plugin/src/dev/serve.ts:129-134` and
  `packages/every-plugin/src/build/ui/generated-config.ts:114-122` (the latter is the
  guard, not a live legacy branch); migration leg
  `packages/everything-dev/src/services/scaffold/dev-overlay-migration.ts`;
  pinning test `packages/every-plugin/tests/unit/legacy-dev-overlay-name.test.ts`;
  accurate retirement notice `AGENTS.md:341`; historical changesets/CHANGELOGs.
- **Fix**: `plugins/docs/tsconfig.json:35` — include list still names
  `plugin.dev.ts`; every sibling (incl. `plugins/_template/tsconfig.json:35`) lists
  `bos.dev.ts`. `plugins/docs/bos.dev.ts` exists.
- **Fix**: `packages/better-near-auth/skills/_artifacts/skill_tree.yaml:102` (artifact
  path `…/plugins/auth/plugin.dev.ts`) and
  `packages/better-near-auth/skills/auth-plugin/SKILL.md:32` (same path) + `:130`
  ("`plugin.dev.ts` reads env vars …" — stale guidance; the overlay is `bos.dev.ts`).
  Check whether `skill_tree.yaml` is generated (regenerate from its generator if so).
- **Fix (stale reference text)**: `docs/adr/0028-config-declared-permissions.md:88`;
  `docs/adr/0032-framework-owned-files.md:39,42` (line 42 pins guard-test text that
  now uses `bos.dev.ts`) — ADRs are a ledger: append a dated correction note, do not
  silently rewrite history (see the ADR README conventions).
- **Fix (comment)**: `tests/regression/framework/env.go:70`.
- **Already fixed on main** (verify, don't redo): the rc.46 probe that warned when
  `plugin.dev.ts` was absent — current main probes `bos.dev.ts` (`serve.ts:129,135`).

### Docs that teach the first step (#1348)

- `AGENTS.md` quick reference has no "create an app" line (`bos init` appears only in
  passing).
- The two app shapes are documented nowhere an author reads: (a) extend the base and
  add plugins (inherits pages/login/brand), (b) own `ui/` and `api/` (standalone).
  `bos init --overrides/--level` express this today.
- Dev-session notices use internal vocabulary ("REMOTE UI", "release-composition
  divergence", "the pin trails the chain serving this remote") with no
  consequence-and-fix decode anywhere.
- The generator overlay contract (which dirs a third-party generator may add to after
  init; `bos upgrade`/sync leaves them alone — snapshot conflict detection) is
  implemented but not written down for tool authors.

### #1315 — pluginPath transitional regex: condition NOT met

`packages/everything-dev/src/services/capability-recipes.ts:47-51` (`LOGIN_PATH_MARKER`
with the `pluginPath(`/login`)` alternative and the `TODO(#1315)`): the retirement
commit `53711b80` (#1314) is in **no tag** and its changeset
`.changeset/plugin-path-retirement.md` is still pending. The TODO's removal
condition ("at least one framework release cycle shipped since #1314") is unmet —
**do not touch the regex**. Record the re-entry condition in the README row.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Docs consistency check | `pnpm run docs:check` | exit 0 |
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Framework suites | `pnpm run test:framework` | all pass (error-string changes can break message assertions) |

## Scope

**In scope**:
- The five CLI error-string sites listed above (message text only — no behavior)
- The skill files listed above (`.agents/skills/everything-dev-app/` installed copy +
  `packages/everything-dev/skills/*` published twins)
- `plugins/docs/tsconfig.json`, `packages/better-near-auth/skills/**` (stale artifact
  refs), `tests/regression/framework/env.go` (comment), `docs/adr/0028` + `0032`
  (dated correction notes)
- `AGENTS.md` (quick-reference line) and one docs home for the two-shapes/notices/
  overlay-contract content (see Step 4)
- `GLOSSARY.md` if a term needs adding (dev-notice names)

**Out of scope**:
- The `LOGIN_PATH_MARKER` regex (#1315, condition unmet)
- CHANGELOGs, `.changeset/*`, historical ADR narrative (0021:182 stays)
- Any change to the `platform` legacy-parse branch in `descriptor/schema.ts` (it is
  the migration ramp; its removal is a future retirement-release decision)
- CLI copy beyond the five error strings (broader notice-decoding in CLI output is
  intentionally docs-side per #1348)

## Git workflow

- Branch: `agent/100-depollution-sweep`
- Conventional commits per step, e.g. `docs(skills): the authored release pin is release:, not platform: (#1340)`.

## Steps

### Step 1: CLI error strings say `release`

Fix the five sites (`resolution.ts:339,684,764`; `deploy/composition.ts:178,198`;
`deploy/legs.ts:281`) to say `release pin` / `release` per GLOSSARY.md, keeping the
technical content identical. Then grep for test assertions on the old strings and
update them: `grep -rn "platform pin" packages/*/tests/ packages/*/src`.

**Verify**: `grep -rn "platform pin" packages/everything-dev/src/` → only historical
files (ADR narrative/CHANGELOG) remain; `pnpm run test:framework` green.

### Step 2: Skills teach `release:`

Fix every outdated skill line listed in Current state (installed copy AND published
twins). Keep genuinely historical notes only when explicitly marked as history
(e.g. extends-config :36). Wording: "the authored release pin (`release:`)" and
`bos manifest`/`bos upgrade` as the derivation surfaces — match the already-correct
lines in the same files (:205 in init-upgrade, :207 in cli-reference).

**Verify**: `grep -rn "platform:" packages/everything-dev/skills/ .agents/skills/everything-dev-app/ | grep -v "release" | grep -v -i historic` → no instructional hits.

### Step 3: Finish the `plugin.dev.ts` sweep

1. `plugins/docs/tsconfig.json:35`: `plugin.dev.ts` → `bos.dev.ts`.
2. better-near-auth skills: fix the artifact path references and the :130 guidance to
   `bos.dev.ts`; regenerate `skill_tree.yaml` from its generator if one exists
   (look for the script that emits it under `packages/better-near-auth/skills/`),
   otherwise edit in place.
3. ADR 0028:88 / 0032:39,42: append a dated correction note (e.g.
   "**Correction (2026-12-04)**: the overlay file is `bos.dev.ts` …") rather than
   rewriting the recorded decision text.
4. `tests/regression/framework/env.go:70` comment update.

**Verify**: `grep -rn "plugin\.dev\.ts" --include="*.ts" --include="*.json" --include="*.md" --include="*.yaml" . | grep -v CHANGELOG | grep -v .changeset | grep -v node_modules` → only the keep-list (fail-loud guards, migration, pinning test, AGENTS.md:341, ADR correction notes).

### Step 4: Docs teach the first step (#1348)

1. `AGENTS.md` quick reference gains: `bos init` — "Start an app: `bos init`
   (flags `--extends/--domain/--overrides/--level/--no-interactive`). Never
   hand-write an app; hand-written apps have no sync baseline and `bos upgrade`
   cannot update them cleanly."
2. Write the short doc the issue asks for — recommended home: a new section in the
   init-upgrade skill (`packages/everything-dev/skills/init-upgrade/SKILL.md`, so it
   ships to `/skills` and agents read it), with three subsections:
   - **The two app shapes** — extend-the-base (inherits landing/login/brand; SSR and
     identity follow the parent) vs own-ui-and-api (standalone shell); which flags
     produce which (`--overrides`, `--level`), and how to choose.
   - **Reading the dev notices** — plain-language decode of each dev-session notice
     (REMOTE UI, release-composition divergence, pin-trails-the-chain, the SSR-intent
     notice from plan 094): what it means, what breaks, what to do.
   - **The overlay contract for generators** — which directories a third-party
     generator may add files to after `bos init`, and the guarantee that
     `bos upgrade`/sync leaves them alone (snapshot-based conflict detection).
3. Link the new section from `docs/agents/` (the doc map) so humans find it too.

**Verify**: `pnpm run docs:check` exit 0; the section renders in the docs reader
(routes/links resolve).

## Test plan

- No new behavior; the verification is the grep gates above plus
  `pnpm run test:framework` (message-assertion updates), `pnpm run docs:check`, and
  the docs-reader link check.

## Done criteria

- [ ] `grep -rn "platform pin" packages/everything-dev/src/` returns no live error strings
- [ ] Skills: no instructional `platform:` references outside marked history
- [ ] `plugin.dev.ts` grep limited to the keep-list
- [ ] `AGENTS.md` carries the start-an-app line; the two-shapes/notices/overlay doc exists and `pnpm run docs:check` passes
- [ ] The #1315 regex is untouched (diff shows no change to `capability-recipes.ts`)
- [ ] `pnpm run typecheck` / `lint` / `test:framework` green; README row updated with
      the #1315 re-entry condition

## STOP conditions

- A skill line you would edit turns out to be generated from a source of truth you
  cannot find (e.g. `skill_tree.yaml` has no generator and no owner) — report the
  file and how you believe it is produced.
- The `platform` legacy-parse branch interacts with the error strings in a way your
  edits would change (i.e. a test asserts the migration hint contains "platform pin")
  — update the assertion to the new wording only if the migration hint's intent
  survives; otherwise report.
- `pnpm run docs:check` flags pre-existing breaks unrelated to your edits — report
  them; do not fix unrelated doc drift in this sweep.

## Maintenance notes

- Reviewers should scrutinize: wording-only changes must not alter error semantics —
  tests asserting message substrings are the safety net; keep assertions on the
  stable part (the fix instruction), not the retired word.
- Re-entry for #1315: when the release carrying #1314 has shipped and a full cycle
  passed (children are expected to have migrated via `bos upgrade`), simplify
  `LOGIN_PATH_MARKER` to the native `to="/login"` shape and delete the TODO. The
  path itself derives from `LOGIN_PATH` (`packages/everything-dev/src/ui/login-contract.ts`),
  so it cannot drift.
- Future retirement hygiene (not this plan): a lint/docs check that fails when
  GLOSSARY avoid-terms appear in new src/skills strings would have caught #1340 at
  write time — propose as a follow-up if the sweep shows repeated drift.
