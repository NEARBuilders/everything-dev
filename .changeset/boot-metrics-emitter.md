---
"everything-dev": patch
---

Boot-metrics emitter: every dev and start session now writes `.bos/boot-metrics.json` at session-ready — mode, startedAt, ssr, totalToReadyMs, the bootstrap and spawn phase timings, and per-service spawn/ready timings — the machine-readable boot record the Go timing harness consumes, and `bos clean` removes it as regenerable state.
