# Runtime map — who owns which screen, and who serves what

A runtime is composed: some code lives in local workspaces, some arrives as a remote
Module Federation bundle inherited through `extends`. In the platform repository every
source is local — `bos.app.ts` points each slot at a workspace here — while a generated
app inherits most of its sources remotely from the published platform. The **facts** about
that split are generated; the **conventions** are here.

Companions: [`how-it-fits.md`](how-it-fits.md) — the drawn tour (authored → published → resolved → served; mounts, core-wins, shadows) · **this page** — the generated facts: who owns what, who serves what · [`change-placement.md`](change-placement.md) — what to do about it: where a change belongs.

## Generated artifacts (never hand-edit)

| Artifact | What it is |
|---|---|
| `.bos/generated/runtime-map.json` | Full inventory: ui sources, **backends** (host, api, the auth server, and plugin backends — remote ones carry the composed plugin version + contract hash; the host ships no manifest asset and is inventoried source-level only), mounts, every composed route with its owner and full path, declined claims, content sources, unresolved sources. Plugin records carry their placement `origin` (ADR 0057): `app` — beside `host`/`ui`/`api` — or `declared` — the `plugins` map |
| `ui/src/lib/runtime-map.gen.ts` | Typed view: `REMOTE_ROUTES`, `RemotePath` (the composed plugin paths as a literal union), `RUNTIME_SOURCES`, `RUNTIME_BACKENDS`, `RUNTIME_MOUNTS`, `SHADOWED_ROUTES`, `UNRESOLVED_SOURCES` |
| `ui/src/routeTree.gen.ts` (widened) | `bos types gen` appends the composed plugin paths to the core route tree's *types* (`route-tree-composed.ts`) so literal `to="/settings"` and friends type-check natively (#346, ADR 0010 decision 5). The fabricated nodes exist for typing only — they are not wired into the tree value, so core-only fallbacks keep their documented 404-on-plugin-path behavior. Search schemas are a loose record until schemas ride the manifests (#345's limit). Re-applied idempotently on every generation; core route edits that re-trigger the stock generator are re-widened on the next `bos types gen` / `bos dev` boot, and plugin route changes land on the next generation the same way. The union freezes at generation time — runtime tenant overrides (`plugins.<id>.ui`) stay outside it (`as string` remains the documented escape). The widening matches the stock generator's layout by anchors and fails loud when a TanStack Router release reshapes it (ADR 0067) |

Both are gitignored. `bos types gen` regenerates them — the generator is
`packages/everything-dev/src/services/codegen/runtime-map.ts` — as does every path that
runs it: `bos typecheck` (so `pnpm run typecheck`), `bos dev`, `bos build` and `bos deploy`.
The typed module needs a local core ui; a remote-only core ui skips it. A missing map
means generation has not run since checkout, or that `bos clean` removed `.bos/generated/`
— run `bos types gen`.

The map is a **static model** of `constructTree`
(`packages/every-plugin/src/ui/manifest/construct.ts`), kept honest by a framework test that
runs the real engine over fixture manifests and asserts the composed full-path sets are
identical (`packages/everything-dev/tests/unit/runtime-map.test.ts`).

Remote route manifests are served at `<ui.production>/manifest.gen.json` — for the auth-ui a
generated app inherits, `https://cdn.everything.dev/bundles/dev.everything.near/everything.dev/auth-ui/manifest.gen.json`.
The generator derives that URL from the ui source's base, not from the MF `entry`, and it is
**not** the plugin manifest (`plugin.manifest.json`, which the backend inventory reads for
versions and contract hashes).

**Loud by default.** In `bos types gen`, an unresolvable remote manifest fails the run — a
route renamed in the platform breaks an app's typecheck instead of silently shrinking its map.
Dev, build and deploy paths degrade to a warning. For offline work, set
`BOS_MAP_ALLOW_UNRESOLVED=1` (the map is still written, with the unresolved sources listed).

## Investigation workflows — the agent's quick lookups

**"Who owns `/settings`?"** — read the map, don't reverse-engineer `constructTree` or grep `node_modules`:

```sh
jq '.routes[] | select(.fullPath == "/settings")' .bos/generated/runtime-map.json
# → { "owner": "auth", "mount": "authenticated", ... }
```

The TS surface is the typed version: `REMOTE_ROUTES` lists every non-core route (local
plugin UIs included) with `id`, `path` (the full path), `owner`, `mount` and `type`.

**"Why does my plugin route not render (or did my change just decline one)?"** — `DECLINED_CLAIMS` (and `.declined` in the JSON). Composition resolves competing claims by core-wins precedence (ADR 0010 decision #1); each declined claim names the loser (`owner`, `id`), the `cause` (`core-wins` — a core claim superseded it; `mount-not-declared` — its mount doesn't exist in this runtime, a level mismatch; `parent-declined` — cascaded), and a human `detail`. A plugin route that vanished is here — not deleted, declined.

**"Which auth-plugin version am I actually composing?"** — the backend inventory:

```sh
jq '.backends[] | select(.key == "auth")' .bos/generated/runtime-map.json
# local:  { "source": "local", "location": "plugins/auth" }
# remote: { "source": "remote", "pluginVersion": "…", "contractSha256": "…", "location": "https://cdn.everything.dev/bundles/dev.everything.near/everything.dev/auth/" }
```

In a generated app, a `pluginVersion` that disagrees with the `release:` pin is a drift alarm.

**"Is this plugin app-level or declared?"** — plugin records carry their placement `origin` ([ADR 0057](../adr/0057-plugin-composition-policy.md) rule 1 — placement is the taxonomy, no marker flag):

```sh
jq '.sources[] | select(.origin != null) | {key, kind, origin}' .bos/generated/runtime-map.json
# → { "key": "auth",   "kind": "auth-ui",   "origin": "app" }      — beside host/ui/api
#   { "key": "votes",  "kind": "plugin-ui", "origin": "declared" } — the plugins map
```

`origin: "app"` is the app composition — entries beside `host`/`ui`/`api` (`auth` today), platform capabilities that flow to children through ordinary app-section inheritance, exactly as `app.ui`/`app.api` do. `origin: "declared"` is the declared composition — the `plugins` map, whose entries compose because the runtime declares them. Host, api, and the core ui are not plugins and carry no origin. The taxonomy is enforced at resolution (ADR 0057): `extends` never contributes plugin entries across the map — a runtime that declares no `plugins` map composes zero declared plugins, and the runtime map stays in parity because it reads the resolved composition.

**"Where does this change land?"** — the map gives the owner; the owner gives the place:

- owner is `ui` (core) or a **local** workspace → its source is in the repository you are standing in (`ui/src/`, or `plugins/<id>/` for a plugin)
- owner is a **remote** whose source the platform repository also holds (auth, registry, the rest of `plugins/`) → edit it under `plugins/` in the platform repository and land it in a release
- owner is a **remote** published by someone else → change it where its source lives and release

In both remote cases, consuming apps take the change when they `bos upgrade` to that release.
[`change-placement.md`](change-placement.md) has the full decision tree (bug / missing capability / pattern improvement).

## Sources, backends, content

`sources` lists every **ui** source (`key`, `kind` — `core`, `auth-ui` or `plugin-ui` — local or remote, `location`, and `origin` — `app` or `declared` for plugin sources, `null` for the core). `backends` lists every **serving** slot: `host` (source-level only), `api`, `auth` and each plugin backend; remote entries add `pluginVersion` and `contractSha256` from the published `plugin.manifest.json`, and plugin backends carry the same `origin`. `content` is the non-code inventory, by directory convention:

- the composing app's `docs/` tree → `name: "app"`, `mount: "/"`
- a local plugin workspace's `docs/` dir → `name: <pluginId>`, `mount: "plugins/<id>"`
- a remote plugin whose published `plugin.manifest.json` carries `docs.dir` → same mount, `declaredByManifest: true`

**"Where does this doc come from?"** — `jq '.content[]' .bos/generated/runtime-map.json`. In the platform repository that is only the `app` record (no plugin here ships a `docs/` dir). The mount-qualified slug scheme is [ADR 0053](../adr/0053-docs-content-sources.md); the manifest's `docs.dir` declaration is [ADR 0054](../adr/0054-content-collections-framework-primitive.md).
