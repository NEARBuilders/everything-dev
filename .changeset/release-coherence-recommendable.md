---
"everything-dev": patch
---

One recommendable-release check: a release is recommendable only when it is composable (its version record is published in the extends chain). `bos status` no longer prints "Run bos upgrade" for an npm-only release — it reports a blocked note naming the skew (#1349). `bos init --source` now refuses an unreleased source tree by default and stamps `release:` when the source's version record verifies; `--allow-unreleased-source` restores today's pin-less scaffold explicitly (#1332).
