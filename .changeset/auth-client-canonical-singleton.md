---
"everything-dev": minor
---

The auth client gets one canonical name: `authClient` (exported from `everything-dev/ui/auth` and re-exported from `@/app`) — a page singleton on the browser, read in components via the unchanged `useAuthClient()` hook, which the router context carries (request-scoped on the server, the singleton on the client). `authClientFromContext` becomes framework-internal plumbing: router factories and the SSR pipeline mint through it, and it throws a named error on the server if an app calls `authClient()` there instead.
