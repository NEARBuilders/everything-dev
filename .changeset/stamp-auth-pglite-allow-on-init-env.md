---
"everything-dev": patch
---

generated child `.env` stamps `AUTH_ALLOW_PGLITE_DEFAULT=1` — the auth plugin refuses a fresh empty PGlite data dir in a production-mode host, so every CLI-spawned child's auth failed on first `bos dev` boot (the flag was documented but never landed in the env template)
