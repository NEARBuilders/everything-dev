---
"everything-dev": patch
---
feat(build-train): per-member input manifests replace whole-tree hashing (#480)

The content-hash staleness oracle now hashes only declared inputs — tsconfig-resolved sources, package.json, and the build configs the member consumes — instead of the entire workspace tree. Docs/test/changelog edits no longer force prerequisite rebuilds; generated `src/**/*.d.ts` strays stop invalidating; ambiguity resolves toward building. One-time cache miss on first run after upgrade (the selfHash scheme changed).
