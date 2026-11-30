---
"everything-dev": patch
---

`bos db studio`/`db` drizzle-kit sessions no longer bypass the PGlite cross-process lock: `pglite:` bindings run the drizzle-kit child under the same data-dir lockfile the runtime driver takes (issue #1112), so a session against a dir a live dev stack holds open fails loud with the holder's identity instead of corrupting committed data. Lock holder records gain a boot id — a holder from a previous OS boot reads as dead even when a recycled pid looks live — and the seed phase's comments/wording now describe the shipped lock instead of the old no-lock reality. The lockfile test suite gains the real two-process repro (a child process attempting an actual open against a parent-held dir is refused). Upstream NodeFS data-dir locking (electric-sql/pglite#892) is tracked for adoption when it ships.
