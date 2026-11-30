---
"everything-dev": patch:
---

Child workflow wrappers are stamped with the release-pinned ref (`v<version>`) at init and rewritten by upgrade; `@main` references no longer ship in generated children.

`bos init` now runs the same release-pin rewrite the template sync builds into its content over the copied `.github/workflows/*.yml` (ADR 0034 pt 4, ticket #1069), deriving the pin from the release tarball's resolved tag (or sha). A `--source` scaffold resolves no pin and keeps `@main` with a loud warning; `bos upgrade` re-points the refs in the same step that moves the authored release, so they never drift apart.

`bos upgrade --check` now asserts the stamped refs locally against the authored release pin (no release tarball pull): drift (`@main`, an older tag, a hand edit) flags the dry-run report's notes and `workflowRefDrift` field and exits nonzero; a `--source` scaffold without a resolved pin stays a documented non-drift posture, and the fix remains the upgrade re-stamp.
