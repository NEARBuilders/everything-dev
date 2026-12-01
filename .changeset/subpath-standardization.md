---
"everything-dev": minor
---

Subpath standardization (rc-stage, no aliases — same posture as the ADR 0040 wire cutover): every export path is now `domain/thing`, mirroring the `ui/*` and `hosting/*` families that already followed the rule. Renames — `dev-adopt` → `dev/adopt`, `dev-log-pipeline` → `dev/logs`, `integrity` → `deploy/integrity`, `version-manifest-resolve` → `deploy/version-manifest`, `dag` → `registry/dag`, `resolution` → `resolution/session`, `resolver` → `resolution/resolver` — hard removal, importers update at the upgrade (`bos upgrade` rewrites the one child-authored path, `everything-dev/integrity`, via the import-rewrite table). The dead `everything-dev/lockfile` subpath is removed outright: it never found an importer; the schema stays in-package (ADR 0042 amended). Nothing moves on disk — only export keys, the tsdown entry list loses the lockfile chunk, and the ADR prose naming the old paths is corrected (0002, 0003, 0027, 0040, 0042).
