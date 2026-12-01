---
"everything-dev": patch
---
feat(build-train): opt-in remote content-addressed build cache (#484)

When `BOS_BUILD_CACHE_REMOTE=1` (+ the deploy storage credentials), the train publishes each member's dist keyed by its input hash after a build and restores it on a cold local cache — restoring only ever marks a member fresh after the recorded per-file hashes verify. Upload or restore failures are non-fatal; the default (env unset) stays local-only.
