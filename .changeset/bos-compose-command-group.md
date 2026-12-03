---
"everything-dev": minor
---

`bos compose status|log|explain` — the renegotiation ledger made readable (plan 082 phase 2). `status` pairs the frozen lockfile against `/.well-known/version` per slot (parity / differ / pointerless / unlocked + restart flags). `log` reads the publish ledger newest-first with per-entry config change summaries. `explain <remote|route>` renders the decision trace for one subject — pin, serving state, route ownership, declined claims, and guard verdicts surfaced verbatim from `/health` — sourced only from durable state, never a parallel explanation layer.
