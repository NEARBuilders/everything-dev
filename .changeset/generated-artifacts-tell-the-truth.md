---
"everything-dev": patch
"every-plugin": patch
---

Generated artifacts tell the truth (#1336): `generateCodeArtifacts` now runs an authoring pass keyed on the authored config and workspace presence instead of the resolved environment — the core ui's five bootstrap stubs (and declared plugin ui manifests) are emitted whenever their workspace exists on disk, even when the slot classifies remote (the unstamped-ui child shape, #1337), and never created for absent workspaces. `bos typecheck` no longer lies when it checks nothing: every skipped workspace carries a reason (`no authored local target` / `localPath missing on disk` / `no tsconfig.json`), a zero-checked run fails with the full list and a remediation hint, and the CLI renders skip reasons. Stub headers and the `bos types gen` report describe enforced reality.
