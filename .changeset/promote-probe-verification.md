---
"everything-dev": patch
---

The Railway promote leg now verifies its own rotation instead of trusting the CLI's exit code: after the redeploy, `bos deploy` polls the runtime's `/.well-known/version` and `/health` until a fresh process is serving this train's published pointer (baseline pre-redeploy sample, 3-consecutive-samples stable within an 8-minute budget), and fails the train loud with a Railway-dashboard diagnosis when the redeploy never lands — a crashed replacement, a wrong service/environment target, or an old deployment still taking traffic all used to report green while production served a stale generation. The probe targets `https://<runtimeConfig.domain>` (override with `probeBaseUrl` in tests); legs without a published pointer digest skip it, so existing embedders are unaffected.
