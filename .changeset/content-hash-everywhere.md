---
"everything-dev": patch
---
feat(build-train): the content-hash staleness oracle judges all prerequisite builds (#1176)

Non-deploy `bos build` trains and dev boot's `ensureFreshDeps` stop judging prerequisites by mtime — the mtime oracle's blind spot (content changed under fresh mtimes, e.g. fresh checkouts) is judged correctly now, and all three verbs (dev, build, deploy) share one verdict per workspace state. The mtime oracle remains the fallback where no workspace root resolves. Recorded in the ADR 0022 addendum; implementation of its decision (1).
