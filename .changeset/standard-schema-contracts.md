---
"everything-dev": patch
"every-plugin": patch
---

Contract layer accepts any Standard Schema v1 (ADR 0060, drafted for review): `createAuthMiddleware`'s `orgMetaSchema` takes any `StandardSchemaV1` — Zod stays the default authoring format and inference is unchanged for Zod inputs — and the plugin dev server's OpenAPI spec registers the Effect Schema JSON-Schema converter so raw Effect Schema contracts no longer degrade to empty schemas. The pilot migrates one proposals route input; per-plugin migration continues per ADR 0050.
