---
"everything-dev": patch
---

`bos start --config-path` derives `BOS_ACCOUNT`/`BOS_GATEWAY` from the mounted config when the operator env carries none — the same identity the identity-driven boot gets from its env. Namespace-scoped surfaces (the auth middleware's own-namespace guard, node binding creation into the runtime's own zone, verify, upgrade) read those variables; a config-mounted boot without them refused its own zone's writes with 403 and refused namespace-scoped actions outright.
