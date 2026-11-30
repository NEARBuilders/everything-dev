---
"everything-dev": patch
---

The auth client is derived from context, never constructed ad hoc: a new `authClientFromContext` export in `everything-dev/ui/auth` is the single derivation every router mint site uses (client bootstrap, SSR router, route-head, hydration stream) — it reuses the client already on the context and constructs from runtime config only when the context carries none. The duplicated `?? createAuthClient(...)` fallbacks are gone; `@/app` re-exports the helper. Skills (`ui-integration`, `api-and-auth` — including a duplicated "Auth on the Client" block, `plugin-client`, better-near-auth `client`/`tanstack`) now teach the canonical path; standalone apps keep their direct-construction guidance. No behavior change: the minted clients are byte-identical in each plane.
