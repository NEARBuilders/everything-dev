---
"everything-dev": patch
---

Session reads get one shared source in the framework: `useSession()` (the `["session"]` query via `sessionQueryOptions`) and `useSessionPending()` (its pending state) are exported from `everything-dev/ui/auth` and re-exported through `@/app`, and the core UI surfaces (`_public` layout, dashboard, `use-identity`) stop hand-rolling `useQuery(sessionQueryOptions(...))` and their own pending derivations. TanStack dedupes the shared key, so every component read participates in the same fetch; consumers of both session systems read the same `SessionData`. The plugin-UI surfaces migrate to the helpers in a follow-up; the cross-system dedupe (better-auth's session atom vs the query cache) and the server-side `session.cookieCache` flip stay open on #1037 — both change freshness semantics that need a deliberate call.
