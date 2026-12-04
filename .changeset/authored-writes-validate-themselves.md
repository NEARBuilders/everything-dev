---
"everything-dev": patch
"every-plugin": patch
---

Authored writes validate themselves (#1333, #1337): resolution now fails loud naming the key when a plugin entry authored in the active config resolves to neither a local path nor a production URL (inherited drops warn aggregated instead of vanishing); `bos plugin add` existsSync-checks local sources, re-reads and re-resolves the written entry (rolling the authored config back byte-exactly on failure), registers the plugin dir in pnpm-workspace.yaml and runs the install, renames a vendored `plugin.dev.ts` to `bos.dev.ts` with a backup, and surfaces a built `plugin.manifest.json`'s declared secret names into the authored entry, the composition delta, and commented `.env` placeholders (no manifest → one loud notice; `EmitPluginManifest` now stamps `secrets: string[]` from the definition's zod schema, names only); `bos init --overrides ui` stamps `ui: { path: "ui" }` so the copied workspace actually runs in dev.
