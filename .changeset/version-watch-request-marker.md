---
"everything-dev": patch
---

The soft-refresh poller marks its `/.well-known/version` requests with `x-everything-version-watch: 1`, so deploy diagnostics and regression tests can distinguish them from the admin version card and host inspector reads.
