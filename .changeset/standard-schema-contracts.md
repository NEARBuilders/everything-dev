---
"everything-dev": patch
"every-plugin": patch
---

Contract layer accepts any Standard Schema v1 (ADR 0060, accepted by maintainer decision 2026-11-30): `createAuthMiddleware`'s `orgMetaSchema` takes any `StandardSchemaV1` — existing Zod contracts stay unchanged and inference is identical for Zod inputs — and the plugin dev server's OpenAPI spec registers the Effect Schema JSON-Schema converter so raw Effect Schema contracts no longer degrade to empty schemas. Forward contracts author against Standard Schema v1 directly (simplest form); the pilot migrates one proposals route input, and per-plugin migration continues per ADR 0050.
