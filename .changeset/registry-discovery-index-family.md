---
"everything-dev": minor
---

Discovery index family (plan 089, ADR 0066): the publish train writes a tiny `index/<account>/<gateway>.json` record — `{account, gateway, network, publishedAt, configDigest}` — in the same atomic batch as the config key, and the registry plugin's directory lists `index/` first, resolving apps by ref (config fetched only when the resolver needs it), falling back to the legacy `apps/` namespace scan when the index yields zero entries (the pre-plan-089 namespace marker). Resolution fan-out is capped at 8 concurrent. New `discovery` key kind in the typed key model; the two-segment and `apps/` wire forms are unchanged.
