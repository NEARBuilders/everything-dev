---
"everything-dev": minor
---

Staleness doctor (plan 013 + #350): `checkEnvironmentStaleness` probes the workspace for the stale-state classes that keep biting — nested `node_modules` singleton shadowing (catalog-driven, symlink-aware) and stale framework dists fail `bos dev` preflight with remediation text; the stale `bos` binary, a drifted effect-tsgo patch (fix: `pnpm run prepare`), and a live sibling session sharing the tree (concurrent `bos types gen` race — now also a non-blocking prelude warning on `bos typecheck`) warn only. `bos status` gains a non-blocking staleness section.
