---
"everything-dev": patch
---
feat(platform): per-dep compat windows on release manifests (plan 079 phase 2) (#586)

`sharedDeps.<name>.compat` lets a release express what it tolerates per dependency — `checkPlatformCompat` enforces the window where present and falls back to the global floor otherwise; strict singletons and the federation pluginVersion gate are untouched. Range pins are now floor-aware in production: resolution skips candidates whose own compat floor exceeds the child's framework version.
