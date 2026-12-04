---
"everything-dev": major
---

Removed the self-contained bundle tier end-to-end: the resolver's staged namespace (`BOS_BUNDLE_DIR` — `bundleUrlToStagedPath`, `bundleUrlToLocalPath`, `BundleResolver`, the `./resolution/resolver` export) and the staged-manifest boot preference. Boot is registry-tier only — pin-verified CDN fetch; the bundle cache survives as the federation loader's SRI last-known-good under an implicit root, and the `BOS_BUNDLE_CACHE_DIR` knob is gone. The regression fixture boots over HTTP like production, and the runtime image build now verifies every framework-dist import resolves after the prune.
