---
"everything-dev": patch
---

Consolidate the upgrade train's eleven per-phase error classes into one parameterized `UpgradePhaseFailure` (`phase` is data; the `UpgradePhaseError` union and `isUpgradePhaseError` keep working). Deadline legs now abort their `AbortSignal` at the deadline — the install and approve legs terminate their execa child instead of leaving a hung `pnpm` running with live stdio pipes after `UpgradeDeadlineError` fires (issue #1113) — and the deadline message is now honest per phase: cancelled legs say the child was terminated, abandoned legs (reads / the blocking realign publish) say nothing was left half-applied. The upgrade handler's inline `"Unknown error"` fallback is unified with the shared `renderCause`.
