---
"everything-dev": patch
---

`bos upgrade --from v1` stops destroying three kinds of authored config: api `variables` now survive the descriptor translation (the `BosConfig` surface carried the field for plugins but not for `app.api`, so a v1 config's api variables vanished), the `port-route-guards` maintenance step skips and flags custom `_authenticated`/`_admin` bodies instead of rewriting them whole (the inline-resolution pattern still rewrites), and the local router-client shim is opt-in behind `--ui-seam-shim` with a loud note when skipped — moving off the shim stays manual by design, so scaffolding it for every migrated app no longer forks the seam silently. The v1-upgrade integration suite covers all three (#1040).
