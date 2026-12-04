# Plan 096: Authored writes validate themselves — plugin add, resolution loudness, secrets as metadata, init stamping (#1333, #1337)

> **Executor instructions**: Follow this plan step by step. Verify each step before
> moving on. STOP conditions at the bottom. Update the `docs/plans/README.md` status
> row when done unless your dispatcher maintains the index.
>
> **Drift check (run first)**: `git diff --stat a3d35ae7..HEAD -- packages/everything-dev/src/services/plugins-admin.ts packages/everything-dev/src/services/plugin-composition.ts packages/everything-dev/src/services/resolution/runtime.ts packages/everything-dev/src/services/scaffold/init.ts packages/every-plugin/src/build/rspack/plugin.ts packages/everything-dev/src/services/scaffold/dev-overlay-migration.ts`
> On mismatch with the excerpts below, STOP.

## Status

- **Priority**: P1
- **Effort**: L
- **Risk**: MED
- **Depends on**: none (093 is a consumer of the ui-stamping fix, not a prerequisite)
- **Category**: bug / dx
- **Planned at**: commit `a3d35ae7`, 2026-12-04
- **Issues**: https://github.com/everything-project/everything-dev/issues/1333, https://github.com/everything-project/everything-dev/issues/1337

## Why this matters

Every failure in this plan has the same shape: the toolchain **writes or resolves
something to nothing, silently**.

- rc.46 `plugin add store --source local:plugins/store` authored `store: { name: "store" }`;
  resolution treated it as a parent-chain lookup and **silently dropped it** — dev
  composed nothing, no error named the key.
- `plugin add` doesn't register the plugin dir in `pnpm-workspace.yaml`, so the
  plugin's dependencies (including its real runtime deps) never install.
- A plugin declaring six `STORAGE_*` secrets shows `secrets=none` in the composition
  delta; `.env` gets no placeholders; the names are only discoverable by reading
  source.
- `init --overrides ui` copies the `ui/` workspace but stamps no authored `ui:` entry,
  so dev resolves UI as remote and never runs the local workspace — which is also a
  trigger for the #1336 stub gap.
- Vendoring a plugin still carrying the retired `plugin.dev.ts` fails at boot with a
  rename instruction the tool could have performed itself.

The launch rule: **every authored write re-resolves and fails loud; every declared
constraint surfaces at write time.**

## Current state

- **`plugin add` core**: `packages/everything-dev/src/services/plugins-admin.ts`
  (`add` :80-279). The `--source` write path (:233-278) writes
  `development: "local:<path>"` (isLocal branch :239-250); the authored `path:` shape
  emerges from serialization (`utils/save-config.ts:13-33` →
  `descriptor/resolve.ts:359-393`, `entryToAttachment` :366-368 converts
  `development` → `path`). **No `existsSync` check anywhere in plugins-admin.ts**;
  after save the only follow-up is `regenerate()` (:111-117). Never touches
  `pnpm-workspace.yaml`. Delta line via `formatCompositionDelta`
  (`services/plugin-composition.ts:38-48`), secrets read only from the authored
  entry (`entryMountsAndSecrets`, plugin-composition.ts:192-198 — reads
  `entry.secrets`, which fresh local sources don't have).
- **The silent drop**: `packages/everything-dev/src/services/resolution/runtime.ts:646-658`:
  ```ts
  if (!pluginRuntime.localPath && !pluginRuntime.url) {
    if (forceSource === "remote") { throw new ConfigExtendsError({...}); }
    return null;   // ← silently dropped unless --remote-plugins forced
  }
  ```
  The collector (:677-682) skips `null`; the plugin vanishes from the resolved
  config. Only a soft warning exists (`resolveDevelopmentTarget` :85-93).
- **Secrets are a zod schema, not a list**: `packages/every-plugin/src/plugin.ts:13-21,51-99`
  (`createPlugin({ secrets })`). **No build artifact carries secret names**:
  `plugin.manifest.json` is emitted by
  `packages/every-plugin/src/build/rspack/plugin.ts:44-156` (`EmitPluginManifest`,
  fields :109-143: plugin name/version, runtime.remoteEntry, contract.types + sha,
  content, docs, additionalExports — no secrets). `types/contract.d.ts` is generated
  from `src/contract.ts` only. Remote discovery surfaces secrets via
  `ApiPluginManifest.plugins[].secrets` read at `runtime.ts:323-352` — but nothing in
  this repo writes that manifest's `plugins[]` array.
- **Retired overlay rename machinery exists**:
  `packages/everything-dev/src/services/scaffold/dev-overlay-migration.ts`
  (`LEGACY_NAME = "plugin.dev.ts"`, renames to `bos.dev.ts` with backup under
  `.bos/sync-backup/`). `plugin add` does not invoke it. Fail-loud guards:
  `packages/every-plugin/src/dev/serve.ts:129-134`,
  `packages/every-plugin/src/build/ui/generated-config.ts:114-122`.
- **Workspace writer**: `writeChildWorkspaceYaml`
  (`packages/everything-dev/src/services/scaffold/init.ts:51-119`) — ensures
  `packages` globs, catalog, `nodeLinker: hoisted`. Used by init/upgrade, not plugin add.
- **init ui stamping**: `services/scaffold/init.ts` — `scaffoldMinimalProject`
  :1399-1421 copies `app.ui` from the **published parent config** then
  `stripProductionFields` (:468-474) deletes production fields; the published payload
  strips `development: local:` refs, so the entry reduces to `{}` — and
  `descriptor/resolve.ts` `slot()` (:316) drops pathless entries at serialization
  (`if (!entry.development && key !== "api") return undefined;`). `personalizeConfig`
  (:756-784, :856-884) never stamps `path: "ui"` either.
- **Tests**: `packages/everything-dev/tests/unit/plugin-add-remove.test.ts`
  (explicit-source shapes at :302-347); `packages/every-plugin/tests/unit/legacy-dev-overlay-name.test.ts`.
  No tests for local-source validation, workspace glob, secrets discovery.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Typecheck | `pnpm run typecheck` | exit 0 |
| Lint | `pnpm run lint` | exit 0 |
| Framework suites | `pnpm run test:framework` | all pass |
| Build train | `pnpm run build` | exit 0 (run before integration/CLI smoke after touching packages) |
| Plugin-add units | `pnpm --filter everything-dev test -- plugin-add` | all pass |

## Scope

**In scope**:
- `packages/everything-dev/src/services/plugins-admin.ts`, `services/plugin-composition.ts`
- `packages/everything-dev/src/services/resolution/runtime.ts` (the silent-drop branch only)
- `packages/everything-dev/src/services/scaffold/init.ts` (ui stamping; workspace-yaml reuse)
- `packages/everything-dev/src/services/scaffold/dev-overlay-migration.ts` (reuse from plugin add)
- `packages/every-plugin/src/build/rspack/plugin.ts` (manifest secrets field)
- `packages/everything-dev/src/utils/save-config.ts` only if the re-resolve gate needs it
- Tests: `packages/everything-dev/tests/unit/plugin-add-remove.test.ts` (extensions), new resolution-loudness unit test, every-plugin manifest test

**Out of scope**:
- `forceSource === "remote"` behavior (`--remote-plugins`) — keep exactly as is.
- The remote `ApiPluginManifest` producer (other repo/app).
- Auth slot resolution and the extends-chain merge order (`resolveComposableReference`).
- `slot()`'s pathless-entry drop for `api` and other keys — the fix stamps intent, it
  does not relax serialization.

## Git workflow

- Branch: `agent/096-authored-writes-validate`
- Conventional commits per step. This plan is L-sized: land as a sequence of small
  PRs (steps 1-2, 3-4, 5-6) if your dispatcher prefers.

## Steps

### Step 1: Resolution refuses to drop authored entries silently

In `runtime.ts:646-658`, distinguish authored-from-inherited (the resolution already
merges parent-chain and local entries in `resolveComposableReference`,
`services/resolution/load.ts:552-646`; thread an `authoredInActiveConfig` boolean —
or an authored-key set — from the merge result):

- An entry **authored in the active app config** resolving to neither `localPath`
  nor `url` → fail loud (`ConfigError`-class tagged error) naming the key and the
  fix (`"plugins.store is authored as a local plugin but resolves to nothing — check
  the path exists, or pin a production URL"`).
- An **inherited-only** entry that doesn't resolve → keep today's `null` drop, but
  collect it and emit one aggregated loud warning after collection:
  `"dropped N inherited plugins that resolve to nothing: a, b, c"`.

**Verify**: new unit test beside `tests/unit/plugin-add-remove.test.ts` (or a
resolution-focused file — follow neighbor naming): authored-missing → tagged error
naming the key; inherited-missing → drop + aggregated warning.

### Step 2: `plugin add` validates before and after writing

In `plugins-admin.ts` `add`:

1. Before writing: for `local:` sources, `existsSync` the resolved dir; missing →
   fail loud with remediation (no config written).
2. After `saveBosConfig`: re-open the authored config and re-resolve the single new
   entry through the same resolution path; unresolved → roll the authored config
   back (restore the pre-add bytes, kept in memory) and fail loud. This is the
   write-validates-itself gate.
3. Surface the outcome in the delta renderer (`cli/commands/publish.ts:99-111`) —
   the delta already prints; add the resolved ref line when resolution succeeded.

**Verify**: unit tests: valid local source → entry resolves, config gains the
plugin; bogus path → loud failure, config byte-identical to pre-add.

### Step 3: `plugin add` registers the workspace and installs

Reuse `writeChildWorkspaceYaml`'s glob-ensuring logic (extract the
packages-glob-ensure part if the whole function is init-specific): after a successful
add, ensure `pnpm-workspace.yaml` `packages` covers the plugin dir, then run the
standard install (`pnpm install` via the same exec path init uses). Skip loudly (one
notice) when the workspace file is absent entirely (non-workspace child shapes).

**Verify**: integration-style unit test with a temp child fixture: add a plugin →
workspace yaml contains the glob; install invoked (assert via the existing exec
seam/mock used by init tests, e.g. `tests/unit/init-install.test.ts` pattern).

### Step 4: Declared secrets become build metadata

1. In `packages/every-plugin/src/build/rspack/plugin.ts` (`EmitPluginManifest`):
   derive secret **names** from the plugin definition's zod `secrets` schema
   (introspect object-shape keys — `Object.keys(z.shape)` for a `z.object`; for
   non-object schemas emit `[]`) and emit `secrets: string[]` into
   `plugin.manifest.json`. Never emit values — names only.
2. In `plugin add` (and the composition delta path): when the source is local and a
   built `plugin.manifest.json` exists, read `secrets` and merge the names into the
   authored entry's `secrets` array; print them in the delta; write `.env` placeholder
   lines (`NAME=` commented) for names not already present.
3. When no manifest exists (plugin not yet built): print a loud notice —
   `"run pnpm <plugin> build to surface declared secrets"` — and continue. Do **not**
   regex-parse source files.

**Verify**: every-plugin manifest test: a plugin with `secrets: z.object({ FOO: z.string() })`
emits `secrets: ["FOO"]`; plugin-add unit test: manifest present → authored entry +
delta + `.env` placeholders; absent → notice only.

### Step 5: `plugin add` renames the retired overlay

When vendoring (copying) a local plugin dir containing `plugin.dev.ts`, invoke the
`dev-overlay-migration` rename (to `bos.dev.ts`, with the `.bos/sync-backup/`
preservation) before first dev boot, with a one-line notice naming the rename.

**Verify**: unit test: fixture dir with `plugin.dev.ts` → after add, `bos.dev.ts`
exists, old name gone, backup recorded, notice emitted.

### Step 6: `init --overrides ui` stamps authoring intent

In `services/scaffold/init.ts` (`scaffoldMinimalProject` :1399-1421 and
`personalizeConfig` :756-784/:856-884): when the `ui` workspace is copied
(`has("ui")`), stamp the authored entry as `ui: { path: "ui" }` (merge over any
inherited fields instead of inherit-then-strip leaving `{}`). Do not relax `slot()`.

**Verify**: extend `tests/unit/init-composition.test.ts` (or
`personalize-config.test.ts`): a child initialized with the ui override carries
`ui: { path: "ui" }` in the authored config; serialization keeps it.

## Test plan

- Per-step tests as listed; structural pattern:
  `packages/everything-dev/tests/unit/plugin-add-remove.test.ts` for service-level
  fixtures (temp dirs, authored-config round-trip).
- Resolution loudness: model after existing resolution unit tests (search
  `tests/unit` for `resolveRuntimePlugins` / config-resolution fixtures).

## Done criteria

- [ ] Authored-but-unresolvable plugin → loud tagged error naming the key (test)
- [ ] Inherited unresolvable plugins → aggregated loud warning (test)
- [ ] `plugin add` with a bogus local path writes nothing and fails loud (test)
- [ ] Successful add → workspace glob + install + resolved-ref delta line (test)
- [ ] Built plugin's declared secrets surface as authored-entry names + delta + `.env`
      placeholders (test); no secret values ever appear in output
- [ ] Vendored `plugin.dev.ts` renamed with notice (test)
- [ ] `--overrides ui` child carries `ui: { path: "ui" }` (test)
- [ ] `pnpm run typecheck` / `lint` / `test:framework` green; README row updated

## STOP conditions

- Authored-vs-inherited cannot be distinguished at the :646 branch without refactoring
  the merge (i.e. no authored-key set survives into `resolveRuntimePluginsEffect`) —
  report the merge shape you found; propose the threading before implementing.
- The zod secrets schema in real plugins is not `z.object`-shaped (nested/transformed)
  in a way that makes name derivation ambiguous — report the encountered shapes; do
  not guess names.
- Re-resolution after `plugin add` fails for reasons unrelated to the new entry
  (pre-existing config problems) — report; the gate must not mask unrelated errors as
  add-failures.

## Maintenance notes

- Reviewers should scrutinize: the rollback path in Step 2 must restore the authored
  config bytes exactly (the atomic-write convention from
  `services/resolution/serialize.ts` applies).
- The secrets-metadata step creates the single source of truth for secret names;
  future work can drop the authored `secrets` array duplication once remote manifests
  (produced by the api app's own build) also carry it.
- Deferred from this plan: `bos secrets` UI management (#1341 wish), init-time
  `.env` scaffolding for inherited plugins' declared secrets (needs the same
  metadata from remote manifests first).
