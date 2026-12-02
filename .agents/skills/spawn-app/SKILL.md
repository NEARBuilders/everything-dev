---
name: spawn-app
description: Spawn a new everything.dev app from a fresh idea — bos init a child runtime into apps/ (or a standalone directory), strip the default canvas down to the idea's authored surface, verify it boots, and feed every friction point back to the framework so the default app gets better each turn. Use when asked to init/create/spawn an app on the everything.dev runtime, turn a one-line idea into a working child repo, or run the "improve the default app" loop.
argument-hint: "<one-line app idea> [target-directory]"
---

# Spawn an everything.dev app

Turn one line of idea into a spawned, verified child runtime — and make the
framework's default canvas better as a side effect.

## The prompt (paste into any agent session)

```text
Spawn an everything.dev app for: <idea>.

1. Read AGENTS.md in the repo you're in. If it is the framework home
   (everything-dev monorepo), spawn into apps/<domain>; otherwise spawn a
   standalone directory. Load the workflow skill `/everything-dev-app` and the
   framework intents you need (`pnpm dlx @tanstack/intent@latest load everything-dev#init-upgrade`).
2. Spawn with the init recipe below. Pick the smallest overrides and the
   `simple` level unless the idea needs auth/admin/api.
3. Read the spawn summary's **Composition** section: it lists what is inherited
   at app level (core, host, ui, api, auth) and the plugins the child declares —
   with their mounts and secret names. The declared `plugins` map in
   `bos.app.ts` is the whole composition (ADR 0057): delete lines to slim it,
   add entries with `--compose` (or `bos plugin add`) — never by inheriting.
4. Strip the default canvas: keep only the routes and config fields the idea
   needs. Delete parent product surface (about/skill/dashboard routes) rather
   than reworking it.
5. Verify born-healthy: `pnpm run typecheck` green, `pnpm run dev` boots, the UI
   answers 200. `bos kill` when done.
6. Capture every friction point (missing docs, broken default, extra hand-edits,
   workspace/install weirdness) in a ledger under `.scratch/spawn-loop/` — then
   file framework issues or PRs against the everything-dev repo. Never patch the
   framework by forking template files locally.
7. Report: what spawned (extends/account/domain), the declared composition,
   what you stripped, what verified green, what you filed.
```

## The init recipe

From the framework home:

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

Outside the framework home, drop `--source` (init downloads the release-pinned
template tarball named by the extends chain) and run via the published CLI
(`pnpm dlx everything-dev init …`). Add `--compose <keys>` to declare plugins
beyond the level default — simple declares none, advanced declares `ai,docs` —
and read the composition section of the spawn output before booting.

Decision rules:

- **Level**: `simple` = public shell (no `_authenticated`, no `_admin`) with an
  **empty declared plugins map** — a pure static shell composing nothing beyond
  app-level inheritance; use `advanced` only when the idea needs the
  dashboard/admin surfaces. Advanced also declares the parent's starter plugin
  set (`ai`, `docs` on the everything.dev parent) explicitly.
- **Composition** (`--compose <keys>`): the declared plugins map, written
  verbatim into `bos.app.ts`. Omit it to take the level default; pass it to name
  the exact set (`--compose docs` on simple, `--compose ai,docs,agent-connect`
  on advanced). Plugins not declared compose nowhere (ADR 0057) — local
  workspaces without a declaration are dead weight. Entries the child doesn't
  own locally resolve as `bos://<parent>#plugins.<key>` refs to the parent's
  deployed plugin.
- **Overrides**: start `ui` only. Add `api` when the idea stores or computes
  data (you get the slim shell + Drizzle/PGlite), `plugins` only for real
  plugin work (then pick which composed plugins to own locally), `host` almost
  never.
- **Account**: the tenant namespace root stamped in `bos.app.ts`. Use the
  owner's named account when known; a derived subaccount works for throwaways.
- **Directory**: `apps/<domain>` inside the framework home; `<domain>` or the
  idea's name standalone.

What init does for you: fetches the parent config, resolves the platform
release manifest (ADR 0034), copies and filters the template (level + override
exclusions), personalizes manifests and `bos.app.ts` — writing the declared
`plugins` map per the level default and your `--compose` flags — then prints
the composition (inherited app-level slots, declared plugins with their mounts
and declared secret names, so you know what you'll be asked for before first
boot). It writes the upgrade snapshot, generates `.env`, installs, generates
types, migrates databases. `--no-install` skips the last four when you want to
control the install. The runtime map (`bos types gen`) is the post-boot
inspection surface — it must agree with the authored declaration.

## The strip

The default canvas is the parent's landing page — good for proving the runtime,
wrong for the idea. The child's authored surface is exactly:

- `bos.app.ts` — identity fields (title, description, account, domain), the
  `app.ui`/`app.api` sections, and the **declared composition** (`plugins` map —
  under ADR 0057 only `auth` auto-flows; everything else composes because this
  config declares it)
- `ui/src/routes/**`, `ui/src/components/**`, `ui/src/lib/**`
- `api/src/contract.ts` + `api/src/index.ts` (when the api override exists)
- `plugins/<key>/` (when the plugins override exists)

Everything else — host, auth, federation, shared singletons — resolves from the
parent via `extends`. Never edit `*.gen.ts`; never hand-edit files carrying the
`FRAMEWORK-OWNED` header without filing the upstream issue (`docs/agents/change-placement.md`).

## Verify

```bash
cd apps/<domain>
pnpm run typecheck   # generates types, then checks — self-sufficient
pnpm run dev         # boots the stack; UI answers 200 on its derived port
bos kill             # free the ports when done
```

## The feedback loop (the point of the exercise)

Every spawn is a consumer test of the default app. Keep a ledger
(`.scratch/spawn-loop/ledger.md`) of each friction point, then classify it:

1. **Authored-surface problem** — fix it in the child; the framework owes
   nothing.
2. **Starter/template gap** — the default canvas itself is wrong (dead route,
   parent-coupled content, missing prune). File an issue at
   https://github.com/everything-project/everything-dev/issues, or fix it here when
   this repo *is* the framework home (PR + changeset per AGENTS.md).
3. **CLI/scaffold bug** — init misbehaved. Same destination, label it clearly.

The rule: **friction becomes issues, never template special-cases.** A spawn
that quietly patches its own copy of the framework has broken the loop — the
next spawn inherits the same hole.

## Deploy (when the idea is ready)

`docs/self-deploy.md`: `bos login --custody` (TEE custody wallet; the authored
`account` must equal it) or your own NEAR key, then `bos deploy` — preflight,
build, upload, publish to FastKV, smoke, Railway. Children inherit the platform
image; only your overrides ship.
