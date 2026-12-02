# 068 — The spawn loop: a reusable `bos init` app-spawn skill, exercised by the ejlbraem.com portfolio

Written 2026-11-28. Executes plan [067](./067-init-starter-quality-and-scaffold-regression.md)'s
deferred **Phase 5** (the portfolio consumer) and adds the missing half: a reusable
skill + prompt so any fresh idea becomes a spawned app in one session, with every
spawn's friction fed back into the framework until the default canvas is the best
empty canvas it can be.

## The loop

```
spawn → strip → verify → capture → fix the framework → (next spawn starts cleaner)
```

1. **Spawn** — non-interactive `bos init` (the contract below) into `apps/<domain>`.
2. **Strip** — the default canvas ships the parent's landing/about; the spawn
   reduces `ui/src/routes/` to exactly the authored surface the idea needs.
3. **Verify** — the born-healthy gates from 067, run by hand: child
   `pnpm run typecheck` green, `pnpm run dev` boots, UI answers 200.
4. **Capture** — every friction point lands in the ledger below. Each row is
   either an authored-surface fix (stays in the child) or a framework fix
   (issue/PR here — this repo is the framework home).
5. **Improve the default** — framework fixes land in the starter template, the
   CLI, and the skills, so the next spawn starts from a better canvas.

**Genericity rule (inherited from 067):** the portfolio is a consumer of
`simple`; its friction becomes issues, never template special-cases.

## The spawn contract

From the framework home (this repo):

```bash
pnpm bos init --no-interactive \
  --extends bos://dev.everything.near/everything.dev \
  --source . \
  --directory apps/<domain> \
  --domain <domain> \
  --account <near-account> \
  --overrides ui \
  --level simple
```

| Flag | Meaning |
|---|---|
| `--extends` | parent runtime (`bos://account/gateway`); defaults to `dev.everything.near/everything.dev` |
| `--source .` | template source = this checkout; skips the GitHub tarball download. Without it, init downloads the release-tagged tarball named by the extends chain's repository (ADR 0034), or falls to the minimal config-only scaffold when the chain names none |
| `--directory` | where the child lands (`apps/*` is already a workspace glob here) |
| `--domain` | the child's public ingress; stamped in `bos.app.ts` |
| `--account` | the child's NEAR account — the tenant namespace root |
| `--overrides` | which workspaces the child owns locally: `ui`, `api`, `host`, `plugins`; everything else resolves from the parent at runtime |
| `--level` | `simple` (public shell) or `advanced` (adds `_authenticated` dashboard, `_admin`); simple strips `_authenticated*` and `_admin*` routes plus the parent-coupled product routes (`STARTER_PRODUCT_EXCLUSIONS`) |

`--no-interactive` requires `--extends` (or accepts the default parent) and skips
all prompts. Init then: fetches the parent config from FastKV → resolves the
platform release manifest → copies `ui/**` through the level/override filters →
personalizes manifests and `bos.app.ts` → writes the snapshot → generates `.env` →
installs, generates types, migrates (skip with `--no-install`).

Outside the framework home the same command runs via the published CLI
(`pnpm dlx everything-dev init …`, bin `bos`) — omit `--source` to spawn from the
published release bytes.

## Consumer: ejlbraem.com (this loop's first turn)

Identity: `account ejlbraem.near`, `domain ejlbraem.com`, directory
`apps/ejlbraem.com`, `--overrides ui`, `--level simple`.

Authored surface (everything else is inherited):

- `bos.app.ts` — title "Elliot Braem", description, domain/account as above.
- `ui/src/routes/_public/index.tsx` — the link tree: name + tagline header, three
  link cards (GitHub [@elliotBraem](https://github.com/elliotBraem),
  X [@elliot_braem](https://x.com/elliot_braem),
  LinkedIn [in/elliot-braem](https://www.linkedin.com/in/elliot-braem/)).
- Delete `ui/src/routes/_public/about.tsx` and `_public/skill.tsx` — parent
  product surface, not profile content. Slim `_public.tsx` chrome to bare
  page-frame (no nav/footer chrome a link tree doesn't want).
- `ui/public/` icons/meta — swap parent branding where cheap (favicon/og), else
  leave for a later turn.

Out of scope this session: deploy (needs `bos login --custody` or account keys
per `docs/self-deploy.md`), DNS for ejlbraem.com, a `/projects` route, OG images.

## Friction ledger

Filled as the loop runs; each row becomes a framework issue/PR or a child fix.

| # | Friction | Disposition |
|---|---|---|
| 1 | Child root `package.json` is named `monorepo` — identical to the framework home's root. `apps/*` is a workspace glob of the parent, so the nested child joins the parent's workspace graph | **Confirmed** — the parent lock absorbed the spawned child (61 lock lines: catalog entries for `every-plugin`/`everything-dev` + a full importer block; parent `pnpm install` now installs the child's whole dep tree). No name-collision error — pnpm tolerates root-vs-member duplicate names. Framework candidate: workspace exclusion for spawned children (`!apps/<child>` style) or a spawn flag that registers the exclusion automatically |
| 2 | `simple`-level spawn off the published npm framework fails `bos types gen` at boot: `mount "authenticated" is not declared by any source (route "_authenticated/chat" in "ai")`. The #935 omit-with-warning fix (`fecb9d74`) exists in the framework home but is unreleased — the child installed `everything-dev@2.0.0-rc.46`, which predates it. Every simple spawn is broken until the next rc cut | Framework — release lever (merge the pending version PR → rc.47); unblock for this spawn: workspace `overrides:` link to the local framework dists (the fixture's own `linkLocalFramework` mechanism) |
| 3 | A child spawned inside the framework home defaults to the published npm framework, not the checkout it was spawned from — the loop's dev phase needs the fixture's manual `overrides:` link dance every time | Framework candidate — `bos init --source` could offer `--link-framework` (or default the link when `--source` is a parent checkout) |
| 4 | **Simple-level children have never been typechecked.** The born-healthy matrix gates structure + install + `bos build` + boot (no tsc). First real typecheck of a `simple` child: red — the default landing's "Open the app" CTA, `team-workspace.ts`, and framework `auth-guards.ts` all navigate to `/dashboard`, a route the simple level strips | Framework — fixed here: `requireAdmin` redirects via untyped `href: "/"` (`require-session` change + changeset); landing CTA is the consumer's strip problem. Matrix follow-up: add a tsc gate per level cell |
| 5 | **The pruner is init-phase only.** `pruneUnusedUiFiles` runs once at scaffold; the strip after init is a manual cascade (24 chrome files, 13 ui primitives, 10 lib modules deleted by hand with barrel pruning). No `bos ui prune` (or `--prune` on an existing child) exists | Framework candidate — expose the pruner as a re-runnable CLI so strips stay cheap and honest |
| 6 | **Cross-workspace `link:` splits the type universe.** Linked framework src resolves `@types/react`/`csstype` from the parent's hoisted node_modules (csstype 3.2.3) while child files resolve their own (3.2.4) → `CSSProperties` incompatible across copies; `CSSProperties` errors on `sonner.tsx` etc. Fixed by pinning `csstype` in the child's `ui/tsconfig.json` paths to the child's copy — a hand-edit every linked spawn will need | Framework candidate — the `--link-framework` flow (row 3) should write the pin (or dedupe versions) automatically |
| 7 | The scaffolded `components/index.ts` barrel contained duplicate exports (ThemeToggle/UserNav/RootError/Avatar/Breadcrumb/Button/Logo/Markdown each exported twice) — copy+prune artifact shipped to children | Framework candidate — barrel dedupe in the pruner |
| 8 | **Every CLI-spawned child's auth fails on first `bos dev`.** The auth plugin refuses a fresh empty PGlite data dir in a production-mode host unless `AUTH_ALLOW_PGLITE_DEFAULT=1`; plan 067 credited that flag to `.env.example`, but it never landed in the env template — the generated child `.env` carries an empty `AUTH_DATABASE_URL` and no flag | **Fixed here** — root `.env.example` documents the flag; `makeProjectEnv.ensureFile` stamps it into every generated child `.env` (changeset `stamp-auth-pglite-allow-on-init-env`) |
| 9 | Console noise on a clean `simple` child: a React script-in-component hydration warning (remote scripts) and `[siwn] No wallet selected` (auth client restore without a wallet). 067's Phase 3 browser gate asserts console clean — the parent's own surfaces would fail it | Framework candidate — guard the script hydration path and soften the siwn restore log when no wallet is connected |
| 10 | `bos kill` after a SIGTERM'd pipeline leaves the dev session untracked (orphans bound the ports; the next boot reaps them, but `bos ps` shows nothing in between) | TBD — low priority; observe on next spawn |
| 11 | **Baseline suite is red independent of the loop**: 16 pre-existing failures across `config-resolved` / `resolution-session` / `composable-entry` / `dev-session` (hermetic outbound-network guard firing inside tests that expect stubbed fetches; dev-session shutdown timeouts) — identical on a stashed baseline. Attributing spawn-loop regressions needs a green baseline first | Framework — triage the hermetic-guard violations (likely upstream fetch-seam drift) before the loop's next framework-verification pass |
| 12 | Repo-wide invariant scans don't know spawned children: the ADR 0032 marker guardrail flagged the child's `.env.example` / `.gitignore` / `postcss.config.mjs` copies as offenders | **Fixed here** — `sync.structure.test.ts` skips nested workspace roots under `apps/` (a directory with its own `pnpm-workspace.yaml` is an independent runtime, never framework surface) |
| 13 | **ui readiness probe misfires on healthy servers**: two boots in a row logged `Readiness deadline exceeded: ui` / `✗ UI (local) failed :3003` while the ui dev server was actually serving on :3003 — the cold first build (~87s) outlives the deadline and the host proceeds without marking the ui ready. UI HMR itself is excellent: edit → live-swap in 238 ms, revert in 215 ms (react-refresh, no full reload) through the host at :3000 | Framework candidate — extend the ui readiness budget on first build or probe on compiler-ready instead of a fixed deadline |
| 14 | **#1026 receipt, spawn leg: init's install fails in the inter-release window.** The scaffold pins the spawning tree's framework version (`everything-dev@^2.0.0-rc.47` — the local tree runs ahead of npm's rc.46), so the init-driven `pnpm install` dies with `ERR_PNPM_NO_MATCHING_VERSION` after a fully successful scaffold. Unblocked the 068 way: workspace `overrides:` links to the local dists (`linkLocalFramework`'s mechanism), then re-ran init — the child workspace yaml merges instead of clobbering, so the links survive | Framework — the `--link-framework` candidate (rows 3/6); init could detect the pinned-version-absent-from-registry case and offer the link itself |
| 15 | **#1026 receipt: the type-universe split (row 6) is wider than csstype.** `@types/react` (19.3.3 child vs 19.3.0 parent-hoisted) split the same way (`Ref` incompatibilities in field/skeleton), and the row-6 tsconfig-paths fix would leak into vitest (`resolve.tsconfigPaths: true` reads paths at test runtime). Fixed by overriding `@types/react`, `@types/react-dom`, `csstype` to `link:` into the parent's copies — one filesystem path, one type universe, invisible to bundlers | Framework — fold into `--link-framework` (write the type-package links automatically) |
| 16 | **#1026 receipt: `catalog:` specs inside a linked framework package cannot resolve through overrides.** The linked `everything-dev` → `@everything-dev/upload-app` chain carries `@ast-grep/napi: "catalog:"`; pnpm fails the whole install with `ERR_PNPM_SPEC_NOT_SUPPORTED_BY_ANY_RESOLVER` (catalog lookup doesn't follow into override-linked packages). Needed a concrete `@ast-grep/napi: 0.51.3` override in the child to install at all | Framework — same `--link-framework` bucket; or concrete pins instead of `catalog:` in the packages that linked spawns consume |
| 17 | **The runtime-map generator emitted data its own interface rejects — every remote-composing child failed tsc on its generated file.** `RUNTIME_BACKENDS` entries carried `integrity`/`pluginManifestUrl` (written for remote backends only — the parent composes local, so the sprint tip stayed green) while the emitted `RuntimeBackendEntry` lacked both fields | **Fixed here** — the emitted interface declares both fields (changeset `runtime-map-backend-entry-emission-skew`; regression assertions in `runtime-map.test.ts`) |
| 18 | **#1026 receipt, boot leg: the remote host boot is structurally blocked in the inter-release window.** The child supervisor's MF runtime discovers the `every-plugin` shared singleton from the running framework package's resolution root — the parent tree (rc.19, through the `everything-dev` symlink) — while the newest servable chain bytes (rc.46) require exactly rc.18. Child-side pins cannot re-root the provider (`link:` preserves the parent realpath; `file:` breaks on row 16's catalog specs), and the release pin aligns the composition audit but not the ambient discovery. `bos upgrade --check` names the realign (rc.47 → rc.46); the window closes when the train publishes rc.47 | Framework — the boot could seed the MF instance's shared config from the pinned release record's embedded versions instead of ambient package discovery (issue); the born-healthy lanes dodge this by booting fixture chains built from the same tree |
| 19 | **#1026 receipt: the auth client cannot degrade — the first ui-only render ever crashed.** `createAuthClient` requires `runtimeConfig.auth.variables`; router creation (client, server, hydrate) builds the auth client unconditionally, so a runtime that omits auth died with `Missing auth runtime configuration` before rendering anything. No composed child ever hit it — every child to date inherited auth at app level | **Fixed here** — `authClientFromContext` returns `undefined` when auth variables are absent (changeset `auth-client-graceful-without-auth-plugin`); composed children are unchanged (their config carries auth variables) |
| 20 | **#1026 receipt: the standalone ui dev document is an empty MF container** — `:3003` serves rsbuild's shell and an entry that only exposes `./Hydrate` for the host to load, so no render is possible without the host document. With row 18 blocking the host, the receipt rendered through the ui's own SSR router module (`scripts/verify-ssr.mjs`, node + tsx + `--preserve-symlinks`): the full server document — head, link tree, 404s, zero console surface — with no federation layer involved | Observation, no framework action (host documents are the product); the child-side SSR driver is a candidate born-healthy gate that boots without the host |
| 21 | `bos kill --all` reaches across worktrees: the shared PID registry handed this session a sibling sprint's leftover fixture process (`sprint-1024-capability-recipes/apps/recipe-test`) | TBD — observe; scoped `bos kill` (cwd-based) is the safe default, `--all` should print which worktrees it touches |

## Verification

- Child: `pnpm run typecheck` green (generates types first — self-sufficient), `pnpm run dev`
  boots with host 200 on the derived block, and a Playwright render check confirms the link tree
  (title "Elliot Braem", 3 link cards with the correct hrefs, built-on credit) with only
  framework-inherited console noise (ledger row 9).
- Framework home: the touched suites pass (`project-env`, `spawn-env`, `auth-guards`,
  `materializer`, `infra`, `init.relative-directory`), the two guardrail updates pass
  (`mount-guards` 30 green with the new `href: "/"` assertion, `sync.structure` green with the
  child exclusion); full-suite triage in ledger rows 11–12 (16 pre-existing baseline failures,
  identical on a stashed baseline — not this loop's regression).
- Parent working tree shows the new `apps/ejlbraem.com` subtree, the docs/skill files, two
  framework fixes with changesets, and the parent-lock absorption documented in row 1.

## Deploy pointer

`docs/self-deploy.md` — `bos login --custody` mints the custody wallet whose
implicit account becomes the machine identity (authored `account` must equal it),
`bos deploy` runs the full train; the image is inherited from the platform
release (`platform` pin), children never ship images.
