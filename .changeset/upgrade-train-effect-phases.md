---
"everything-dev": patch
---

The upgrade train's orchestration is Effect-native: each phase (resolve → packages → report → preflight → apply → install → migrate → sync → realign) is an `Effect.gen` pipeline failing through a typed `UpgradePhaseError` union that carries its phase, replacing the single `Effect.tryPromise` body. The network legs (registry resolve, parent-plugin listing, pnpm install/approve, owned-slot realign) run under fiber deadlines, so a hung leg now fails with a remediation message instead of hanging the train forever. Handler behavior, result shapes, phase timings, and every CLI message are unchanged.
