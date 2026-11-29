---
"everything-dev": patch
---

Fix the deploy train's promote leg, which failed every deploy after #1017. It now asks Railway for the status of the deployment it triggered (`FAILED`/`CRASHED` fails at once), then confirms in one or two requests that a different process is serving the published pointer. A runtime that reports a `bootId` is confirmed in about two seconds once Railway reports the deployment live; the 8-minute budget applies only when Railway cannot say. Runtimes without a boot identity keep the previous uptime-based check.
