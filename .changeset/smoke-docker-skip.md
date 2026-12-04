---
"everything-dev": patch
---

`bos deploy --smoke` no longer destroys its own publish on hosts without a docker daemon: the deploy plan probes docker for every runtime tier, and when the daemon is absent the smoke step is planned as a loud skip ("docker is not available — boot gate not run") instead of a boot attempt that fails and rolls the just-published config back. The new `--require-smoke` flag lets CI demand the gate actually ran — it fails the deploy before publish (nothing published, nothing to roll back) when the smoke cannot run on the host.
