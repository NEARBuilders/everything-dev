---
"everything-dev": patch:
---

Child workflow wrappers are stamped with the release-pinned ref (`v<version>`) at init and rewritten by upgrade; `@main` references no longer ship in generated children.

`bos init` now runs the same release-pin rewrite the template sync builds into its content over the copied `.github/workflows/*.yml` (ADR 0034 pt 4, ticket #1069), deriving the pin from the release tarball's resolved tag (or sha). A `--source` scaffold resolves no pin and keeps `@main` with a loud warning; `bos upgrade` re-points the refs in the same step that moves the authored release, so they never drift apart.
